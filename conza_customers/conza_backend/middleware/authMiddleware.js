const { verifyToken, decodeToken } = require('../utils/jwt');
const User         = require('../models/User');
const { getRedis } = require('../config/redis');

const USER_CACHE_TTL = 60; // 1 minute

const protect = async (req, res, next) => {
  let token;
  if (req.headers.authorization?.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }
  if (!token) {
    return res.status(401).json({ success: false, message: 'Not authorized — no token' });
  }

  try {
    const decoded = verifyToken(token);
    const redis   = getRedis();
    const cacheKey = `user:session:${decoded.id}`;

    // ── Pipeline: Blacklist check + Cache-aside in one single Redis roundtrip (Issue #38) ──
    let isRevoked = false;
    let cachedUser = null;

    try {
      const pipeline = redis.pipeline();
      pipeline.get(`blacklist:${token}`);
      pipeline.get(cacheKey);
      const results = await pipeline.exec();
      if (results && results.length >= 2) {
        isRevoked = results[0][1] !== null;
        cachedUser = results[1][1];
      }
    } catch (_) {
      // Redis down — fall through to database lookup
    }

    if (isRevoked) {
      return res.status(401).json({ success: false, message: 'Token has been revoked' });
    }

    if (cachedUser) {
      req.user = JSON.parse(cachedUser);
      return next();
    }

    // ── DB lookup (only on cache miss) ─────────────────────────────────────
    req.user = await User.findById(decoded.id).select('-password').lean();
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }

    // Store in Redis for subsequent requests
    try {
      await redis.set(cacheKey, JSON.stringify(req.user), 'EX', USER_CACHE_TTL);
    } catch (_) {}

    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Token invalid or expired' });
  }
};

const revokeToken = async (token) => {
  try {
    const decoded    = decodeToken(token);
    const ttlSeconds = decoded?.exp ? decoded.exp - Math.floor(Date.now() / 1000) : 86400;
    if (ttlSeconds > 0) {
      const redis = getRedis();
      await redis.set(`blacklist:${token}`, '1', 'EX', ttlSeconds);
      if (decoded?.id) {
        await redis.del(`user:session:${decoded.id}`);
        await redis.del(`user:me:${decoded.id}`);
      }
    }
  } catch (_) {}
};

// ── Blocks suspended accounts from performing any action ────────────────────
const checkSuspended = (req, res, next) => {
  if (req.user && req.user.status === 'suspended') {
    return res.status(403).json({
      success: false,
      code: 'SUSPENDED',
      message: 'Your account has been suspended. Please contact nr.conza@gmail.com for further assistance.',
    });
  }
  next();
};

module.exports = { protect, revokeToken, checkSuspended };
