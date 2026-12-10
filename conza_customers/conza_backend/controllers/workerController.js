// conza_backend/controllers/workerController.js
const Worker             = require('../models/Worker');
const ServiceCategory    = require('../models/ServiceCategory');
const { withCache, withSWR } = require('../utils/cacheHelpers');
const { getRedis }       = require('../config/redis');

// ── Coordinate rounding helper (groups nearby users into same bucket) ─────────
const round3 = (n) => Math.round(parseFloat(n) * 1000) / 1000;

// ── Distance (km) → ETA (minutes) helper ───────────────────────────────────
const kmToMinutes = (km) => {
  if (km === null || km === undefined || isNaN(km)) return null;
  const base  = km * 1.5;
  const extra = Math.floor(km / 5) * 3;
  return Math.max(1, Math.round(base + extra));
};

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const categoryMatcher = (category) =>
  category ? { $regex: `^${escapeRegex(category.trim())}$`, $options: 'i' } : undefined;

const pickCategoryEntry = (worker, categoryName) => {
  const list = worker.categories || [];
  if (!categoryName) {
    if (list[0]) return list[0];
    if (worker.category) {
      return {
        name: worker.category,
        minCharge: worker.minCharge || 0,
        baseCharge: worker.baseCharge || 0,
        perDayCharge: worker.perDayCharge || 0,
      };
    }
    return null;
  }
  const target = categoryName.trim().toLowerCase();
  const found = list.find((c) => (c.name || '').trim().toLowerCase() === target);
  if (found) return found;
  if ((worker.category || '').trim().toLowerCase() === target) {
    return {
      name: worker.category,
      minCharge: worker.minCharge || 0,
      baseCharge: worker.baseCharge || 0,
      perDayCharge: worker.perDayCharge || 0,
    };
  }
  return list[0] || (worker.category ? {
    name: worker.category,
    minCharge: worker.minCharge || 0,
    baseCharge: worker.baseCharge || 0,
    perDayCharge: worker.perDayCharge || 0,
  } : null);
};

// ── GET /api/workers/nearby ────────────────────────────────────────────────────
// Ephemeral presence check via Redis heartbeat (Issue #29)
// GeoJSON coordinate matching (Issue #28)
// Short cache strategy (Issue #27)
const getNearbyWorkers = async (req, res) => {
  try {
    const { category, lat, lng, debug } = req.query;

    const isDev = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
    if (debug && isDev) {
      const query = {};
      if (category) {
        query.$or = [
          { 'categories.name': categoryMatcher(category) },
          { category: categoryMatcher(category) },
        ];
      }
      const workers = await Worker.find(query).lean();
      const serviceCategories = await ServiceCategory.find({ active: true }).select('name radius').lean();

      const radiusMapLower = serviceCategories.reduce((acc, sc) => { acc[sc.name.toLowerCase().trim()] = sc.radius; return acc; }, {});

      const parsedLat = lat ? parseFloat(lat) : null;
      const parsedLng = lng ? parseFloat(lng) : null;

      const report = workers.map((w) => {
        const reasons = [];
        if (w.isOnline !== true)     reasons.push('isOnline is false');
        if (w.isAvailable === false)  reasons.push('isAvailable is false');
        if (w.status === 'suspended') reasons.push('status is suspended');
        if (w.isVerified !== true)    reasons.push(`isVerified=${w.isVerified} (needs true)`);

        const [wLng, wLat] = w.location?.coordinates || [0, 0];
        if (wLng === 0 && wLat === 0) reasons.push('location is [0,0]');

        const entry = pickCategoryEntry(w, category);
        const wCategoryName = entry?.name || '';
        const key = wCategoryName.toLowerCase().trim();
        const maxKmLower = radiusMapLower[key];

        let distKm = null;
        if (parsedLat !== null && parsedLng !== null && !(wLng === 0 && wLat === 0) && maxKmLower > 0) {
          const R    = 6371;
          const dLat = ((wLat - parsedLat) * Math.PI) / 180;
          const dLng = ((wLng - parsedLng) * Math.PI) / 180;
          const a    = Math.sin(dLat / 2) ** 2 + Math.cos((parsedLat * Math.PI) / 180) * Math.cos((wLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
          distKm     = parseFloat((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(3));
          if (distKm > maxKmLower) reasons.push(`TOO FAR: ${distKm}km > radius ${maxKmLower}km`);
        }

        return {
          name: w.fullName,
          categories: (w.categories || []).map((c) => c.name),
          category: wCategoryName,
          isAvailable: w.isAvailable, isVerified: w.isVerified, status: w.status,
          location: w.location?.coordinates,
          serviceRadius_km: maxKmLower,
          distanceFromCustomer_km: distKm,
          wouldShow: reasons.length === 0,
          reasons,
        };
      });

      return res.json({
        success: true, debug: true,
        customer: { lat: parsedLat, lng: parsedLng },
        serviceCategories: serviceCategories.map((sc) => ({ name: sc.name, radius_km: sc.radius })),
        workerCount: workers.length, report,
      });
    }

    const hasLat = lat !== undefined && lat !== null && String(lat).trim() !== '';
    const hasLng = lng !== undefined && lng !== null && String(lng).trim() !== '';

    if (hasLat || hasLng) {
      if (!hasLat || !hasLng) {
        return res.status(400).json({ success: false, message: 'Both latitude and longitude are required for location-based search.' });
      }
      const parsedLat = parseFloat(lat);
      const parsedLng = parseFloat(lng);
      if (isNaN(parsedLat) || isNaN(parsedLng) || parsedLat < -90 || parsedLat > 90 || parsedLng < -180 || parsedLng > 180) {
        return res.status(400).json({ success: false, message: 'Invalid latitude or longitude coordinates.' });
      }
    }

    let clientRadiusMeters = null;
    if (req.query.radius !== undefined && req.query.radius !== null && String(req.query.radius).trim() !== '') {
      const parsedRadius = parseInt(req.query.radius, 10);
      if (isNaN(parsedRadius) || parsedRadius <= 0) {
        return res.status(400).json({ success: false, message: 'Radius must be a positive number.' });
      }
      clientRadiusMeters = Math.min(parsedRadius, 100000);
    }

    // Fallback when coordinates are omitted
    if (!hasLat || !hasLng) {
      const safeQuery = {
        isOnline:    true,
        isAvailable: { $ne: false },
        status:      { $not: { $eq: 'suspended' } },
        isVerified:  true,
      };
      if (category) {
        safeQuery.$or = [
          { 'categories.name': categoryMatcher(category) },
          { category: categoryMatcher(category) },
        ];
      }
      const FALLBACK_LIMIT = 50;
      const workers = await Worker.find(safeQuery)
        .sort({ rating: -1, totalJobs: -1 })
        .limit(FALLBACK_LIMIT)
        .select(
          'fullName username profileImage categories category minCharge baseCharge perDayCharge skills locationText experience bio isOnline lastLocationAt rating totalJobs memberSince location'
        )
        .lean();

      // Check ephemeral online status in Redis (Issue #29)
      const redis = getRedis();
      const onlineMap = new Map();
      try {
        const p = redis.pipeline();
        for (const w of workers) {
          p.get(`worker:heartbeat:${w._id.toString()}`);
        }
        const hb = await p.exec();
        for (let i = 0; i < workers.length; i++) {
          onlineMap.set(workers[i]._id.toString(), hb[i]?.[1] !== null);
        }
      } catch (_) {
        for (const w of workers) {
          const lastPingMs = w.lastLocationAt ? Date.now() - new Date(w.lastLocationAt).getTime() : Infinity;
          onlineMap.set(w._id.toString(), Boolean(w.isOnline && lastPingMs < 300000));
        }
      }

      const mapped = workers.map((w) => {
        const entry = pickCategoryEntry(w, category);
        const isOnline = onlineMap.get(w._id.toString()) ?? false;
        return {
          id:           w._id,
          _id:          w._id,
          name:         w.fullName,
          initials:     w.fullName.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase(),
          category:     entry?.name || '',
          categories:   (w.categories || []).map((c) => c.name),
          skills:       w.skills,
          pricePerDay:  entry?.minCharge || 0,
          minCharge:    entry?.minCharge || 0,
          baseCharge:   entry?.baseCharge || 0,
          perDayCharge: entry?.perDayCharge || 0,
          rating:       w.rating,
          totalJobs:    w.totalJobs,
          distance:     w.locationText || 'Nearby',
          distanceKm:   null,
          available:    w.isAvailable !== false && isOnline,
          isOnline,
          bio:          w.bio,
          experience:   w.experience,
          locationText: w.locationText,
          memberSince:  w.memberSince,
          profileImage: w.profileImage,
        };
      });
      const onlineWorkers = mapped.filter((w) => w.isOnline);
      return res.json({ success: true, count: onlineWorkers.length, workers: onlineWorkers });
    }

    // ── Geospatial location search ───────────────────────────────────────────
    const userLat = parseFloat(lat);
    const userLng = parseFloat(lng);
    const EARTH_RADIUS_KM = 6371;
    const R = EARTH_RADIUS_KM;

    const baseFilter = {
      isOnline:    true,
      isAvailable: { $ne: false },
      status:      { $not: { $eq: 'suspended' } },
      isVerified:  true,
    };

    const cacheKey = `workers:nearby:${round3(userLat)}:${round3(userLng)}:${category || 'all'}:${clientRadiusMeters || 'def'}`;
    const TTL = 10; // 10s short cache for live workers (Issue #27)

    const findNearbyWorkers = async () => {
      let candidateWorkers = [];
      let radiusMap = {};

      if (category) {
        const serviceCategory = await ServiceCategory.findOne({
          active: true,
          name: categoryMatcher(category),
        }).select('name radius').lean();

        if (!serviceCategory) return [];

        const scName = serviceCategory.name;
        const radiusKm = serviceCategory.radius || (clientRadiusMeters ? clientRadiusMeters / 1000 : 5);
        const radiusRadians = radiusKm / EARTH_RADIUS_KM;

        candidateWorkers = await Worker.find({
          ...baseFilter,
          $or: [
            { 'categories.name': categoryMatcher(scName) },
            { category: categoryMatcher(scName) },
          ],
          location: {
            $geoWithin: {
              $centerSphere: [[userLng, userLat], radiusRadians],
            },
          },
        }).select(
          'fullName username profileImage categories category minCharge baseCharge perDayCharge skills locationText experience bio isOnline lastLocationAt rating totalJobs memberSince location'
        ).lean();

        radiusMap[scName.toLowerCase()] = radiusKm;
      } else {
        const serviceCategories = await ServiceCategory.find({ active: true }).select('name radius').lean();
        if (!serviceCategories.length) return [];

        const maxRadiusKm = Math.max(
          ...serviceCategories.map((sc) => sc.radius || 0),
          clientRadiusMeters ? clientRadiusMeters / 1000 : 5
        );
        if (!maxRadiusKm || maxRadiusKm <= 0) return [];

        serviceCategories.forEach((sc) => {
          if (sc.name) radiusMap[sc.name.trim().toLowerCase()] = sc.radius || 5;
        });

        const activeCategoryNames = serviceCategories.map((sc) => sc.name.trim());
        const activeRegexes = activeCategoryNames.map((name) => new RegExp(`^${escapeRegex(name)}$`, 'i'));

        candidateWorkers = await Worker.find({
          ...baseFilter,
          $or: [
            { 'categories.name': { $in: activeRegexes } },
            { category: { $in: activeRegexes } },
          ],
          location: {
            $geoWithin: {
              $centerSphere: [[userLng, userLat], maxRadiusKm / EARTH_RADIUS_KM],
            },
          },
        }).select(
          'fullName username profileImage categories category minCharge baseCharge perDayCharge skills locationText experience bio isOnline lastLocationAt rating totalJobs memberSince location'
        ).lean();
      }

      if (!candidateWorkers.length) return [];

      // Check online presence via Redis heartbeat (Issue #29)
      const redis = getRedis();
      const onlineMap = new Map();
      try {
        const p = redis.pipeline();
        for (const w of candidateWorkers) {
          p.get(`worker:heartbeat:${w._id.toString()}`);
        }
        const hb = await p.exec();
        for (let i = 0; i < candidateWorkers.length; i++) {
          onlineMap.set(candidateWorkers[i]._id.toString(), hb[i]?.[1] !== null);
        }
      } catch (_) {
        for (const w of candidateWorkers) {
          const lastPingMs = w.lastLocationAt ? Date.now() - new Date(w.lastLocationAt).getTime() : Infinity;
          onlineMap.set(w._id.toString(), Boolean(w.isOnline && lastPingMs < 300000));
        }
      }

      const results = [];
      for (const w of candidateWorkers) {
        const [wLng, wLat] = w.location?.coordinates || [0, 0];
        const dLat   = ((wLat - userLat) * Math.PI) / 180;
        const dLng   = ((wLng - userLng) * Math.PI) / 180;
        const a      =
          Math.sin(dLat / 2) ** 2 +
          Math.cos((userLat * Math.PI) / 180) *
            Math.cos((wLat * Math.PI) / 180) *
            Math.sin(dLng / 2) ** 2;
        const distKm = parseFloat((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1));

        const entry = pickCategoryEntry(w, category);
        const catName = entry?.name || category || '';
        const allowedRadius = radiusMap[catName.toLowerCase()] || 10;

        if (distKm <= allowedRadius) {
          const isOnline = onlineMap.get(w._id.toString()) ?? false;
          if (!isOnline) continue;
          results.push({
            id:           w._id,
            _id:          w._id,
            name:         w.fullName,
            initials:     w.fullName.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase(),
            category:     catName,
            categories:   (w.categories || []).map((c) => c.name),
            skills:       w.skills,
            pricePerDay:  entry?.minCharge || 0,
            minCharge:    entry?.minCharge || 0,
            baseCharge:   entry?.baseCharge || 0,
            perDayCharge: entry?.perDayCharge || 0,
            rating:       w.rating,
            totalJobs:    w.totalJobs,
            distance:     `${kmToMinutes(distKm)} min away`,
            distanceKm:   distKm,
            available:    w.isAvailable !== false && isOnline,
            isOnline,
            bio:          w.bio,
            experience:   w.experience,
            locationText: w.locationText,
            memberSince:  w.memberSince,
            profileImage: w.profileImage,
          });
        }
      }

      results.sort((a, b) => a.distanceKm - b.distanceKm);
      return results;
    };

    const workersWithDistance = await withCache(cacheKey, TTL, findNearbyWorkers);
    return res.json({ success: true, count: workersWithDistance.length, workers: workersWithDistance });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── GET /api/workers/categories ───────────────────────────────────────────────
const getCategories = async (req, res) => {
  try {
    const { lat, lng } = req.query;

    const parsedLat = parseFloat(lat);
    const parsedLng = parseFloat(lng);

    if (!isNaN(parsedLat) && !isNaN(parsedLng)) {
      const rLat     = round3(parsedLat);
      const rLng     = round3(parsedLng);
      const cacheKey = `workers:categories:${rLat}:${rLng}`;
      const TTL      = 15;

      const categories = await withCache(cacheKey, TTL, async () => {
        const serviceCategories = await ServiceCategory.find({ active: true })
          .select('name image radius description workers')
          .sort({ name: 1 })
          .lean();

        const EARTH_RADIUS_KM = 6371;
        const baseFilter = {
          isOnline:    true,
          isAvailable: { $ne: false },
          status:      { $not: { $eq: 'suspended' } },
          isVerified:  true,
        };

        const categoryCounts = await Promise.all(
          serviceCategories.map(async (sc) => {
            if (!sc.radius) return { sc, workers: [] };
            const radiusRadians = sc.radius / EARTH_RADIUS_KM;
            const workers = await Worker.find({
              ...baseFilter,
              $or: [
                { 'categories.name': categoryMatcher(sc.name) },
                { category: categoryMatcher(sc.name) },
              ],
              location: {
                $geoWithin: {
                  $centerSphere: [[parsedLng, parsedLat], radiusRadians],
                },
              },
            }).select('rating').lean();
            return { sc, workers };
          })
        );

        return categoryCounts.map(({ sc, workers }) => {
          const avgRating = workers.length
            ? workers.reduce((s, w) => s + w.rating, 0) / workers.length
            : 0;
          return {
            id:           sc._id,
            label:        sc.name,
            image:        sc.image,
            description:  sc.description || '',
            workersCount: sc.workers || workers.length,
            available:    workers.length,
            rating:       parseFloat(avgRating.toFixed(1)),
          };
        });
      });

      return res.json({ success: true, categories });
    }

    const categories = await withSWR('categories:services:all', 300, 600, async () => {
      const serviceCategories = await ServiceCategory.find({ active: true })
        .select('name image description workers')
        .sort({ name: 1 })
        .lean();

      return serviceCategories.map((sc) => ({
        id:           sc._id,
        label:        sc.name,
        image:        sc.image,
        description:  sc.description || '',
        workersCount: sc.workers || 0,
        available:    0,
        rating:       0,
      }));
    });

    res.json({ success: true, categories });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ── GET /api/workers/search ───────────────────────────────────────────────────
const searchWorkers = async (req, res) => {
  try {
    const { q, lat, lng } = req.query;
    const cleanRadius = Math.min(Math.max(1000, parseInt(req.query.radius, 10) || 50000), 100000);
    const cleanLimit  = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 20), 50);

    if (!q || !q.trim()) return res.json({ success: true, workers: [] });

    const isSimpleQuery = q.length <= 30 && /^[\w\s]+$/.test(q);
    const rLat     = lat ? round3(lat) : 'x';
    const rLng     = lng ? round3(lng) : 'x';
    const cacheKey = `workers:search:${q.toLowerCase().trim()}:${rLat}:${rLng}:${cleanRadius}:${cleanLimit}`;
    const TTL      = isSimpleQuery ? 20 : 0;

    const doSearch = async () => {
      const filter = {
        $text:       { $search: q },
        isOnline:    true,
        isAvailable: { $ne: false },
        status:      { $not: { $eq: 'suspended' } },
        isVerified:  true,
      };

      if (lat && lng) {
        filter.location = {
          $near: {
            $geometry:    { type: 'Point', coordinates: [parseFloat(lng), parseFloat(lat)] },
            $maxDistance: cleanRadius,
          },
        };
      }

      const workers = await Worker.find(filter)
        .limit(cleanLimit)
        .select('fullName username profileImage categories skills locationText isOnline lastLocationAt rating totalJobs memberSince location')
        .lean();

      const userLat = lat ? parseFloat(lat) : null;
      const userLng = lng ? parseFloat(lng) : null;

      return workers.map((w) => {
        let distanceKm = null;
        if (userLat && userLng) {
          const [wLng, wLat] = w.location.coordinates;
          const R    = 6371;
          const dLat = ((wLat - userLat) * Math.PI) / 180;
          const dLon = ((wLng - userLng) * Math.PI) / 180;
          const a    =
            Math.sin(dLat / 2) ** 2 +
            Math.cos((userLat * Math.PI) / 180) *
              Math.cos((wLat * Math.PI) / 180) *
              Math.sin(dLon / 2) ** 2;
          distanceKm = parseFloat((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1));
        }

        const list  = w.categories || [];
        const ql    = q.toLowerCase();
        const entry = list.find((c) => (c.name || '').toLowerCase().includes(ql) || ql.includes((c.name || '').toLowerCase())) || list[0] || null;
        return {
          id:           w._id,
          _id:          w._id,
          name:         w.fullName,
          initials:     w.fullName.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase(),
          category:     entry?.name || '',
          categories:   list.map((c) => c.name),
          skills:       w.skills,
          pricePerDay:  entry?.minCharge || 0,
          minCharge:    entry?.minCharge || 0,
          baseCharge:   entry?.baseCharge || 0,
          perDayCharge: entry?.perDayCharge || 0,
          rating:       w.rating,
          totalJobs:    w.totalJobs,
          distance:     distanceKm ? `${kmToMinutes(distanceKm)} min away` : '',
          distanceKm,
          available:    w.isOnline,
          isOnline:     w.isOnline,
          locationText: w.locationText,
          memberSince:  w.memberSince,
          profileImage: w.profileImage,
        };
      });
    };

    const workers = TTL > 0
      ? await withCache(cacheKey, TTL, doSearch)
      : await doSearch();

    res.json({ success: true, workers });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

module.exports = { getNearbyWorkers, getCategories, searchWorkers };
