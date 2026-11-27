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
    if (cached !== null) {
      const parsed = JSON.parse(cached);
      // If previously stored by withSWR, unwrap data transparently
      if (parsed && typeof parsed === 'object' && parsed.__swr === true && 'data' in parsed) {
        return parsed.data;
      }
      return parsed;
    }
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
        if (cached !== null) {
          const parsed = JSON.parse(cached);
          if (parsed && typeof parsed === 'object' && parsed.__swr === true && 'data' in parsed) {
            return parsed.data;
          }
          return parsed;
        }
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
    const isEmpty =
      storeValue === null ||
      (Array.isArray(storeValue) && storeValue.length === 0) ||
      (storeValue && typeof storeValue === 'object' && 'total' in storeValue && storeValue.total === 0);
    const jitter     = Math.floor(Math.random() * Math.max(1, Math.ceil(ttl * 0.2)));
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
 * Stale-While-Revalidate (SWR) helper (Issue #26).
 * Serves fresh data if within `ttl`.
 * Serves valid stale data immediately if between `ttl` and `ttl + swrWindow`,
 * while triggering an asynchronous background refresh guarded by a mutex.
 * Never used for financial, auth, booking-state or payment data.
 *
 * @param {string} key - Cache key
 * @param {number} ttl - Freshness window in seconds
 * @param {number} swrWindow - Stale window in seconds
 * @param {Function} fetcher - Async data fetcher
 */
const withSWR = async (key, ttl, swrWindow, fetcher) => {
  const redis = getRedis();

  try {
    const cached = await redis.get(key);
    if (cached !== null) {
      const parsed = JSON.parse(cached);
      if (parsed && typeof parsed === 'object' && parsed.__swr === true) {
        const ageMs = Date.now() - parsed.cachedAt;
        const isFresh = ageMs < parsed.ttlMs;
        const isStaleValid = ageMs < (parsed.ttlMs + (swrWindow * 1000));

        if (isFresh) {
          return parsed.data;
        }

        if (isStaleValid) {
          // Serve stale immediately and trigger background refresh (with mutex lock)
          setImmediate(async () => {
            const swrLockKey = `lock:swr:${key}`;
            const swrLockVal = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            try {
              const acquired = await redis.set(swrLockKey, swrLockVal, 'EX', 10, 'NX');
              if (acquired === 'OK') {
                try {
                  const freshData = await fetcher();
                  const storeValue = freshData !== undefined && freshData !== null ? freshData : null;
                  const envelope = {
                    __swr: true,
                    data: storeValue,
                    cachedAt: Date.now(),
                    ttlMs: ttl * 1000,
                  };
                  const totalTTL = ttl + swrWindow;
                  await redis.set(key, JSON.stringify(envelope), 'EX', totalTTL);
                } finally {
                  await redis.eval(RELEASE_LOCK_LUA, 1, swrLockKey, swrLockVal).catch(() => {});
                }
              }
            } catch (_) {}
          });

          return parsed.data;
        }
      } else {
        // Legacy flat format found in cache
        return parsed;
      }
    }
  } catch (_) {
    // Redis down — fall through to DB fetcher
    return fetcher();
  }

  // ── Cache miss or fully expired — perform stampede-guarded synchronous fetch ──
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
        if (cached !== null) {
          const parsed = JSON.parse(cached);
          if (parsed && typeof parsed === 'object' && parsed.__swr === true) {
            return parsed.data;
          }
          return parsed;
        }
      } catch (_) {
        return fetcher();
      }
    }
    return fetcher();
  }

  try {
    const freshData = await fetcher();
    const storeValue = freshData !== undefined && freshData !== null ? freshData : null;
    const envelope = {
      __swr: true,
      data: storeValue,
      cachedAt: Date.now(),
      ttlMs: ttl * 1000,
    };
    const totalTTL = ttl + swrWindow;

    try {
      await redis.set(key, JSON.stringify(envelope), 'EX', totalTTL);
    } catch (_) {}

    return freshData;
  } finally {
    try {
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

module.exports = { withCache, withSWR, invalidateCache };
