// bp_backend/utils/cacheHelpers.js
const crypto = require('crypto');
const { getRedis } = require('../config/redis');

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const RETRY_DELAYS_MS = [50, 100, 200];

const withCache = async (key, ttl, fetcher) => {
  const redis = getRedis();

  try {
    const cached = await redis.get(key);
    if (cached !== null) return JSON.parse(cached);
  } catch (_) {
    return fetcher();
  }

  const lockKey  = `lock:${key}`;
  const lockVal  = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const lockTTL  = 2;
  let   acquired = false;

  try {
    const result = await redis.set(lockKey, lockVal, 'EX', lockTTL, 'NX');
    acquired = result === 'OK';
  } catch (_) {}

  if (!acquired) {
    for (const delayMs of RETRY_DELAYS_MS) {
      await new Promise((r) => setTimeout(r, delayMs));
      try {
        const cached = await redis.get(key);
        if (cached !== null) return JSON.parse(cached);
      } catch (_) {
        return fetcher();
      }
    }
    return fetcher();
  }

  try {
    const data     = await fetcher();
    const jitter   = Math.floor(Math.random() * 30);
    const finalTTL = (data === null ? 15 : ttl) + jitter;
    try {
      await redis.set(key, JSON.stringify(data ?? null), 'EX', finalTTL);
    } catch (_) {}
    return data;
  } finally {
    try {
      await redis.eval(RELEASE_LOCK_LUA, 1, lockKey, lockVal);
    } catch (_) {}
  }
};

const invalidateCache = async (...keys) => {
  const redis = getRedis();
  for (const key of keys) {
    try {
      if (key.includes('*')) {
        let cursor = '0';
        do {
          const [next, found] = await redis.scan(cursor, 'MATCH', key, 'COUNT', 100);
          cursor = next;
          if (found.length) await redis.del(...found);
        } while (cursor !== '0');
      } else {
        await redis.del(key);
      }
    } catch (_) {}
  }
};

module.exports = { withCache, invalidateCache };