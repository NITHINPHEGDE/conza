// bp_backend/services/workerService.js
const Worker           = require('../models/Worker');
const Counter          = require('../models/Counter');
const ServiceCategory  = require('../models/ServiceCategory');
const AppError         = require('../utils/AppError');
const generateToken    = require('../utils/generateToken');
const { getRedis }     = require('../config/redis');
const { getDistanceInMeters } = require('../utils/geoUtils');
const { resolveReferrer } = require('./referralService');

// ── GPS Write Buffer & Worker Presence (Issues #28, #29) ────────────────────
// Live coordinates are stored in Redis sorted set (GEO_KEY) and periodically
// synced to MongoDB. Heartbeat key worker:heartbeat:<id> maintains ephemeral
// online presence with a 90-second TTL.

const GEO_KEY        = 'worker:geo';
const FLUSH_INTERVAL = parseInt(process.env.LOCATION_BUFFER_FLUSH_MS || '15000', 10);
const HEARTBEAT_TTL  = 90; // seconds

let _flushTimer = null;

const startLocationFlush = () => {
  if (_flushTimer) return;
  _flushTimer = setInterval(flushLocationBuffer, FLUSH_INTERVAL);
  console.log(`🗺️  [BP] GPS buffer flush started — every ${FLUSH_INTERVAL / 1000}s`);
};

const flushLocationBuffer = async () => {
  const redis = getRedis();
  try {
    const members = await redis.zrange(GEO_KEY, 0, -1);
    if (!members.length) return;

    // Check heartbeat and positions in parallel pipeline
    const pipeline = redis.pipeline();
    for (const workerId of members) {
      pipeline.geopos(GEO_KEY, workerId);
      pipeline.get(`worker:heartbeat:${workerId}`);
    }
    const results = await pipeline.exec();

    const bulkOps = [];
    const expiredWorkerIds = [];

    for (let i = 0; i < members.length; i++) {
      const posResult       = results[i * 2];
      const heartbeatResult = results[i * 2 + 1];

      const pos       = posResult?.[1]?.[0];
      const hasHeartbeat = heartbeatResult?.[1] !== null;

      const workerId = members[i];

      if (!hasHeartbeat) {
        // Heartbeat expired — mark worker offline and prune from live GEO set
        expiredWorkerIds.push(workerId);
        bulkOps.push({
          updateOne: {
            filter: { _id: workerId },
            update: { $set: { isOnline: false } },
          },
        });
      } else if (pos) {
        // Active worker with valid location
        const [lng, lat] = pos.map(parseFloat);
        bulkOps.push({
          updateOne: {
            filter: { _id: workerId },
            update: {
              $set: {
                location:       { type: 'Point', coordinates: [lng, lat] },
                lastLocationAt: new Date(),
                isOnline:       true,
              },
            },
          },
        });
      }
    }

    if (bulkOps.length) {
      await Worker.bulkWrite(bulkOps, { ordered: false });
    }

    // Prune expired workers from live GEO set without destroying active ones
    if (expiredWorkerIds.length) {
      const prunePipeline = redis.pipeline();
      for (const expId of expiredWorkerIds) {
        prunePipeline.zrem(GEO_KEY, expId);
        prunePipeline.del(`worker:session:${expId}`);
      }
      await prunePipeline.exec();
    }
  } catch (err) {
    console.error('⚠️  [BP] Location buffer flush failed (will retry next interval):', err.message);
  }
};

const invalidateWorkerCache = async (categories) => {
  const redis = getRedis();
  const list  = Array.isArray(categories) ? categories.filter(Boolean) : (categories ? [categories] : []);
  try {
    const patterns = [
      'workers:nearby:*',
      'workers:categories:*',
    ];
    list.forEach((cat) => patterns.push(`workers:search:${cat.toLowerCase()}:*`));

    for (const pattern of patterns) {
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
        cursor = next;
        if (keys.length) {
          await redis.del(...keys);
        }
      } while (cursor !== '0');
    }
  } catch (err) {
    console.warn('[BP] Cache invalidation failed (non-fatal):', err.message);
  }
};

const resolveCategoriesArray = async (categoryNames) => {
  const uniqueNames = [...new Set((categoryNames || []).map((n) => String(n).trim()).filter(Boolean))];
  if (uniqueNames.length === 0) {
    throw new AppError('Select at least one category.', 400);
  }

  const categoryDocs = await ServiceCategory.find({ name: { $in: uniqueNames }, active: true });
  const foundNames   = new Set(categoryDocs.map((c) => c.name));
  const missing      = uniqueNames.filter((n) => !foundNames.has(n));
  if (missing.length) {
    throw new AppError(`Category not available: ${missing.join(', ')}`, 400);
  }

  return categoryDocs.map((c) => ({
    name:         c.name,
    baseCharge:   c.baseCharge    || 0,
    minCharge:    c.perHourCharge || 0,
    perDayCharge: c.perDayCharge  || 0,
  }));
};

const MAX_WORKER_SKILLS = 10;

const validateSkillsSelection = async (skills, categoryNames) => {
  const list = Array.isArray(skills)
    ? [...new Set(skills.map((s) => String(s).trim()).filter(Boolean))]
    : [];

  if (list.length > MAX_WORKER_SKILLS) {
    throw new AppError(`You can select at most ${MAX_WORKER_SKILLS} skills.`, 400);
  }
  if (list.length === 0) return list;

  const uniqueCategoryNames = [...new Set((categoryNames || []).map((n) => String(n).trim()).filter(Boolean))];
  const categoryDocs = await ServiceCategory.find({ name: { $in: uniqueCategoryNames } }).select('skills');
  const allowedSkills = new Set(categoryDocs.flatMap((c) => c.skills || []));

  const invalid = list.filter((s) => !allowedSkills.has(s));
  if (invalid.length) {
    throw new AppError(`Invalid skill selection: ${invalid.join(', ')}`, 400);
  }

  return list;
};

const generateLabourId = async () => {
  const counter = await Counter.findByIdAndUpdate(
    'labourId',
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `cbl${String(counter.seq).padStart(4, '0')}`;
};

const signUpWorker = async (data) => {
  const {
    fullName, username, password, phone, email,
    categories, skills, locationText,
    experience, bio, profileImage, govtDocumentImage,
    referralCode,
  } = data;

  if (!govtDocumentImage) {
    throw new AppError('Government document for proof is required.', 400);
  }

  const existing = await Worker.findOne({
    $or: [
      { phone },
      { username: username.toLowerCase() },
      ...(email ? [{ email: email.toLowerCase() }] : []),
    ],
  });

  if (existing) {
    if (existing.phone === phone)
      throw new AppError('Phone number is already registered.', 400);
    if (existing.username === username.toLowerCase())
      throw new AppError('Username is already taken.', 400);
    if (email && existing.email === email.toLowerCase())
      throw new AppError('Email is already registered.', 400);
  }

  const referrer        = await resolveReferrer(referralCode, { phone, username, email });
  const categoriesArray = await resolveCategoriesArray(categories);
  const validatedSkills = await validateSkillsSelection(skills, categoriesArray.map((c) => c.name));
  const labourId        = await generateLabourId();

  const worker = await Worker.create({
    labourId,
    fullName,
    username: username.toLowerCase(),
    password,
    phone,
    email: email ? email.toLowerCase() : undefined,
    categories: categoriesArray,
    skills: validatedSkills,
    locationText: locationText || '',
    experience: experience ? parseInt(experience) : null,
    bio: bio || '',
    profileImage: profileImage || null,
    govtDocumentImage,
    referralCode: referrer ? referrer.labourId : '',
    referredBy: referrer ? referrer._id : null,
    isOnline: true,
  });

  try {
    const redis = getRedis();
    await redis.set(`worker:heartbeat:${worker._id.toString()}`, '1', 'EX', HEARTBEAT_TTL);
  } catch (_) {}

  const token = generateToken(worker._id);
  return { worker: worker.toSafeObject(), token };
};

const updateWorkerCategories = async (workerId, categoryNames) => {
  const categoriesArray = await resolveCategoriesArray(categoryNames);

  const existingWorker = await Worker.findById(workerId).select('skills');
  if (!existingWorker) throw new AppError('Worker not found.', 404);

  const categoryDocs  = await ServiceCategory.find({ name: { $in: categoriesArray.map((c) => c.name) } }).select('skills');
  const allowedSkills = new Set(categoryDocs.flatMap((c) => c.skills || []));
  const prunedSkills  = (existingWorker.skills || []).filter((s) => allowedSkills.has(s)).slice(0, MAX_WORKER_SKILLS);

  const worker = await Worker.findByIdAndUpdate(
    workerId,
    { $set: { categories: categoriesArray, skills: prunedSkills } },
    { new: true, runValidators: true, select: '-password' }
  );
  if (!worker) throw new AppError('Worker not found.', 404);

  await invalidateWorkerCache(categoriesArray.map((c) => c.name));
  return worker;
};

const loginWorker = async (identifier, password) => {
  const worker = await Worker.findOne({
    $or: [
      { phone: identifier },
      { username: identifier.toLowerCase() },
      { email: identifier.toLowerCase() },
      { labourId: identifier.toLowerCase() },
    ],
  });

  if (!worker) {
    throw new AppError('No account found with that username or phone.', 401);
  }

  const match = await worker.matchPassword(password);
  if (!match) {
    throw new AppError('Incorrect password.', 401);
  }

  let needsSave = false;
  if (!worker.labourId) {
    worker.labourId = await generateLabourId();
    needsSave = true;
  }

  if (worker.status !== 'suspended') {
    worker.isOnline = true;
    needsSave = true;
    try {
      const redis = getRedis();
      await redis.set(`worker:heartbeat:${worker._id.toString()}`, '1', 'EX', HEARTBEAT_TTL);
      await redis.del(`worker:session:${worker._id.toString()}`);
      await redis.zrem(GEO_KEY, worker._id.toString());
    } catch (_) {}
    await invalidateWorkerCache((worker.categories || []).map((c) => c.name));
  }

  if (needsSave) {
    await worker.save();
  }

  const token = generateToken(worker._id);
  return { worker: worker.toSafeObject(), token };
};

const getWorkerProfile = async (workerId) => {
  const worker = await Worker.findById(workerId).select('-password');
  if (!worker) throw new AppError('Worker not found.', 404);
  if (!worker.labourId) {
    worker.labourId = await generateLabourId();
    await worker.save();
  }
  return worker;
};

// ── Toggle online status (Issue #29) ─────────────────────────────────────────
const toggleOnlineStatus = async (workerId) => {
  const worker = await Worker.findById(workerId).select('-password');
  if (!worker) throw new AppError('Worker not found.', 404);

  if (worker.status === 'suspended') {
    throw new AppError('Suspended workers cannot go online.', 403);
  }

  const newStatus = !worker.isOnline;
  worker.isOnline = newStatus;
  await worker.save();

  try {
    const redis = getRedis();
    const workerIdStr = workerId.toString();
    if (newStatus) {
      await redis.set(`worker:heartbeat:${workerIdStr}`, '1', 'EX', HEARTBEAT_TTL);
      await redis.zrem(GEO_KEY, workerIdStr);
    } else {
      await redis.del(`worker:heartbeat:${workerIdStr}`);
      await redis.zrem(GEO_KEY, workerIdStr);
    }
    await redis.del(`worker:session:${workerIdStr}`);
  } catch (_) {}

  await invalidateWorkerCache((worker.categories || []).map((c) => c.name));
  return worker;
};

// ── Update location with Redis GEO & Heartbeat (Issues #28, #29) ─────────────
// A real move (>= MOVE_WRITE_THRESHOLD_M) is always written straight to MongoDB
// so customers never keep seeing the old position, and a move of
// >= MOVE_CACHE_BUST_THRESHOLD_M also drops the cached "nearby workers" lists
// (which hold distances computed from the OLD position).
const MOVE_WRITE_THRESHOLD_M      = 50;
const MOVE_CACHE_BUST_THRESHOLD_M = 100;

const updateWorkerLocation = async (workerId, latitude, longitude) => {
  const workerIdStr = workerId.toString();
  const existing = await Worker.findById(workerId)
    .select('location lastLocationAt isOnline categories')
    .lean();
  if (!existing) throw new AppError('Worker not found.', 404);

  // Do not let an in-flight location ping flip an offline worker back online
  if (!existing.isOnline) {
    return Worker.findById(workerId).select('-password');
  }

  let buffered = false;

  try {
    const redis = getRedis();
    await redis.geoadd(GEO_KEY, longitude, latitude, workerIdStr);
    await redis.set(`worker:heartbeat:${workerIdStr}`, '1', 'EX', HEARTBEAT_TTL);
    buffered = true;
  } catch (redisErr) {
    console.warn('[BP] Redis geo buffer unavailable, writing directly to MongoDB:', redisErr.message);
  }

  const [storedLng, storedLat] = existing.location?.coordinates || [0, 0];
  const isAtOrigin = storedLng === 0 && storedLat === 0;
  const movedMeters = isAtOrigin
    ? Infinity
    : getDistanceInMeters(storedLat, storedLng, latitude, longitude);
  const lastPingMs = existing.lastLocationAt
    ? Date.now() - new Date(existing.lastLocationAt).getTime()
    : Infinity;

  const shouldWrite =
    !buffered ||
    isAtOrigin ||
    !existing.isOnline ||
    movedMeters >= MOVE_WRITE_THRESHOLD_M ||
    lastPingMs > 30000;

  let worker;
  if (shouldWrite) {
    worker = await Worker.findByIdAndUpdate(
      workerId,
      {
        $set: {
          location:       { type: 'Point', coordinates: [longitude, latitude] },
          lastLocationAt: new Date(),
          isOnline:       true,
        },
      },
      { new: true, select: '-password' }
    );
    if (!worker) throw new AppError('Worker not found.', 404);
  } else {
    worker = await Worker.findById(workerId).select('-password');
    if (!worker) throw new AppError('Worker not found.', 404);
    worker.location = { type: 'Point', coordinates: [longitude, latitude] };
    worker.isOnline = true;
  }

  if (shouldWrite && movedMeters >= MOVE_CACHE_BUST_THRESHOLD_M) {
    invalidateWorkerCache((existing.categories || []).map((c) => c.name)).catch(() => {});
  }

  return worker;
};

const checkAndAutoOffline = async (worker) => {
  try {
    const redis = getRedis();
    const hasHeartbeat = await redis.get(`worker:heartbeat:${worker._id.toString()}`);
    if (!hasHeartbeat && worker.isOnline) {
      worker.isOnline = false;
      await worker.save();
      await redis.del(`worker:session:${worker._id.toString()}`);
      await invalidateWorkerCache((worker.categories || []).map((c) => c.name));
    }
  } catch (_) {}
  return worker;
};

const updateProfileImage = async (workerId, imageUrl) => {
  const worker = await Worker.findByIdAndUpdate(
    workerId,
    { profileImage: imageUrl },
    { new: true, select: '-password' }
  );
  if (!worker) throw new AppError('Worker not found.', 404);
  return worker;
};

module.exports = {
  resolveCategoriesArray,
  validateSkillsSelection,
  MAX_WORKER_SKILLS,
  updateWorkerCategories,
  signUpWorker,
  loginWorker,
  getWorkerProfile,
  toggleOnlineStatus,
  updateWorkerLocation,
  checkAndAutoOffline,
  updateProfileImage,
  startLocationFlush,
  flushLocationBuffer,
};
