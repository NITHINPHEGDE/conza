// conza_backend/utils/cacheHelpers.js
const crypto = require('crypto');
const { getRedis } = require('../config/redis');

const DEFAULT_TTL = 10; // seconds

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const RETRY_DELAYS_MS = [50, 100, 200];

/**
 * Generic cache-aside helper with stampede protection via a mutex lock.
 * Falls back transparently to `fetcher()` if Redis is unavailable.
 */
const withCache = async (key, ttl, fetcher) => {
  const redis = getRedis();

  // ── Try reading from cache ──────────────────────────────────────────────
  try {
    const cached = await redis.get(key);
    if (cached !== null) return JSON.parse(cached);
  } catch (_) {
    // Redis down — fall through to DB
    return fetcher();
  }

  // ── Stampede guard: acquire a short mutex lock ──────────────────────────
  const lockKey  = `lock:${key}`;
  const lockVal  = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const lockTTL  = 2; // seconds
  let   acquired = false;

  try {
    const result = await redis.set(lockKey, lockVal, 'EX', lockTTL, 'NX');
    acquired = result === 'OK';
  } catch (_) {}

  if (!acquired) {
    // Another request is populating the cache. Poll with bounded backoff.
    for (const delayMs of RETRY_DELAYS_MS) {
      await new Promise((r) => setTimeout(r, delayMs));
      try {
        const cached = await redis.get(key);
        if (cached !== null) return JSON.parse(cached);
      } catch (_) {
        // Redis down or error — fall through to DB
        return fetcher();
      }
    }
    return fetcher();
  }

  // ── We hold the lock — fetch from DB and cache ──────────────────────────
  try {
    const data = await fetcher();

    // Null-cache protection: cache null too (short TTL)
    const storeValue = data !== undefined && data !== null ? data : null;
    // Paginated list responses (e.g. { products, total, page, pages }) wrap
    // the actual array — without unwrapping them here, an empty result page
    // (0 products, e.g. right after a filter change) gets cached with the
    // full TTL instead of the short "self-healing" empty TTL below, so a
    // transient empty response can stick around for the whole cache window.
    const isEmpty =
      storeValue === null ||
      (Array.isArray(storeValue) && storeValue.length === 0) ||
      (storeValue && typeof storeValue === 'object' && 'total' in storeValue && storeValue.total === 0);
    // Jitter is capped at 20% of TTL (not a flat 60 s) — otherwise an 8-second
    // TTL becomes up to 68 seconds, keeping stale empty results far too long.
    const jitter     = Math.floor(Math.random() * Math.max(1, Math.ceil(ttl * 0.2)));
    // Empty / null results use a very short TTL so "no workers" fixes itself
    // within a few seconds rather than persisting for a full cache window.
    const finalTTL   = (isEmpty ? 5 : ttl) + jitter;

    try {
      await redis.set(key, JSON.stringify(storeValue), 'EX', finalTTL);
    } catch (_) {}

    return data;
  } finally {
    try {
      // Atomically release lock only if we still own it
      await redis.eval(RELEASE_LOCK_LUA, 1, lockKey, lockVal);
    } catch (_) {}
  }
};

/**
 * Delete cache keys by exact key or by prefix pattern.
 * Failures are swallowed — never block a write operation.
 */
const invalidateCache = async (...keys) => {
  const redis = getRedis();
  for (const key of keys) {
    try {
      if (key.includes('*')) {
        // Pattern scan — use SCAN to avoid blocking KEYS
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