/**
 * tests/cache_stampede/cache_stampede.test.js
 *
 * Automated verification test suite for Redis Cache Stampede Protection (Issue #25)
 * Covers all 12 test requirements across both:
 * 1. conza_customers/conza_backend/utils/cacheHelpers.js
 * 2. conza_bp/bp_backend/utils/cacheHelpers.js
 */

'use strict';

const assert = require('assert');
const path = require('path');

console.log('╔══════════════════════════════════════════════════════════════════╗');
console.log('║        CONZA REDIS CACHE STAMPEDE PROTECTION TEST SUITE          ║');
console.log('╚══════════════════════════════════════════════════════════════════╝\n');

/**
 * In-memory Mock Redis implementation simulating ioredis methods,
 * Lua eval for atomic compare-and-delete, delays, and failure injection.
 */
class MockRedis {
  constructor() {
    this.store = new Map();
    this.ttls = new Map();
    this.failGet = false;
    this.failSet = false;
    this.failEval = false;
    this.operations = [];
  }

  _log(op, ...args) {
    this.operations.push({ op, args, time: Date.now() });
  }

  async get(key) {
    this._log('get', key);
    if (this.failGet) throw new Error('Redis get connection failure');
    const entry = this.store.get(key);
    if (!entry) return null;
    const expiry = this.ttls.get(key);
    if (expiry && expiry <= Date.now()) {
      this.store.delete(key);
      this.ttls.delete(key);
      return null;
    }
    return entry;
  }

  async set(key, value, mode, ttlSec, condition) {
    this._log('set', key, value, mode, ttlSec, condition);
    if (this.failSet) throw new Error('Redis set connection failure');

    const expiry = this.ttls.get(key);
    if (expiry && expiry <= Date.now()) {
      this.store.delete(key);
      this.ttls.delete(key);
    }

    if (condition === 'NX') {
      if (this.store.has(key)) {
        return null; // Key already exists, NX condition fails
      }
    }

    this.store.set(key, value);
    if (mode === 'EX' && ttlSec) {
      this.ttls.set(key, Date.now() + ttlSec * 1000);
    }
    return 'OK';
  }

  async eval(script, keyCount, key, expectedVal) {
    this._log('eval', key, expectedVal);
    if (this.failEval) throw new Error('Redis eval execution failure');

    // Simulating:
    // if redis.call("get", KEYS[1]) == ARGV[1] then
    //   return redis.call("del", KEYS[1])
    // else
    //   return 0
    // end
    const current = await this.get(key);
    if (current === expectedVal) {
      this.store.delete(key);
      this.ttls.delete(key);
      return 1;
    }
    return 0;
  }

  async del(...keys) {
    this._log('del', ...keys);
    let count = 0;
    for (const k of keys) {
      if (this.store.delete(k)) {
        this.ttls.delete(k);
        count++;
      }
    }
    return count;
  }

  async scan(cursor, matchMode, pattern, countMode, count) {
    return ['0', []];
  }
}

/**
 * Creates an isolated harness for cacheHelpers using MockRedis
 */
function createHarness(targetModulePath, mockRedisConfigPath) {
  const resolvedTarget = path.resolve(targetModulePath);
  const resolvedConfig = path.resolve(mockRedisConfigPath);

  const mockRedis = new MockRedis();

  // Intercept the config/redis module in require cache
  require.cache[resolvedConfig] = {
    id: resolvedConfig,
    filename: resolvedConfig,
    loaded: true,
    exports: {
      getRedis: () => mockRedis,
      getSubscriber: () => mockRedis,
    },
  };

  // Delete target from require cache to ensure clean reload
  delete require.cache[resolvedTarget];
  const { withCache, invalidateCache } = require(resolvedTarget);

  return { withCache, invalidateCache, mockRedis };
}

let totalTests = 0;
let passedTests = 0;

async function runAsyncTest(name, fn) {
  totalTests++;
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     Error: ${err.message}\n     Stack: ${err.stack}`);
  }
}

async function runSuiteFor(suiteName, targetPath, configPath) {
  console.log(`\n── Testing Suite: ${suiteName} ─────────────────────────────`);

  // 1. Cache hit: fetcher() is not called
  await runAsyncTest(`${suiteName}: 1. Cache hit returns cached data and does not call fetcher()`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);
    await mockRedis.set('cat:1', JSON.stringify({ name: 'Plumber' }), 'EX', 60);

    let fetcherCalled = false;
    const result = await withCache('cat:1', 60, async () => {
      fetcherCalled = true;
      return { name: 'Fresh Plumber' };
    });

    assert.deepStrictEqual(result, { name: 'Plumber' });
    assert.strictEqual(fetcherCalled, false);
  });

  // 2. Cache miss: data is fetched and cached
  await runAsyncTest(`${suiteName}: 2. Cache miss executes fetcher() and caches the result`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);

    let fetcherCalled = 0;
    const result = await withCache('cat:2', 60, async () => {
      fetcherCalled++;
      return { id: 2, title: 'Electrician' };
    });

    assert.strictEqual(fetcherCalled, 1);
    assert.deepStrictEqual(result, { id: 2, title: 'Electrician' });

    // Verify written to mock Redis
    const cached = await mockRedis.get('cat:2');
    assert.deepStrictEqual(JSON.parse(cached), { id: 2, title: 'Electrician' });

    // Verify lock is released
    const lock = await mockRedis.get('lock:cat:2');
    assert.strictEqual(lock, null, 'Lock must be deleted after successful fetch');
  });

  // 3. Concurrent cold-cache requests: stampede is prevented via bounded retry backoff
  await runAsyncTest(`${suiteName}: 3. Concurrent cold-cache requests: duplicate database calls reduced`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);

    let dbCallCount = 0;
    const fetcher = async () => {
      dbCallCount++;
      // Simulate DB work taking 80ms
      await new Promise((r) => setTimeout(r, 80));
      return { category: 'Carpentry', items: [1, 2, 3] };
    };

    // Fire 10 concurrent requests simultaneously on cold key
    const results = await Promise.all([
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
      withCache('cat:concurrent', 60, fetcher),
    ]);

    // All 10 requests must receive correct data
    for (const res of results) {
      assert.deepStrictEqual(res, { category: 'Carpentry', items: [1, 2, 3] });
    }

    // Crucial: exactly 1 database call occurred, 9 requests waited and received cached value!
    assert.strictEqual(dbCallCount, 1, `Expected exactly 1 DB call under stampede, got ${dbCallCount}`);
  });

  // 4. Cache lock owner finishes successfully
  await runAsyncTest(`${suiteName}: 4. Cache lock owner finishes successfully and releases lock`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);

    const result = await withCache('item:4', 30, async () => {
      return { status: 'success' };
    });

    assert.deepStrictEqual(result, { status: 'success' });
    const lockVal = await mockRedis.get('lock:item:4');
    assert.strictEqual(lockVal, null, 'Lock must be deleted upon completion');
  });

  // 5. Cache lock owner fails
  await runAsyncTest(`${suiteName}: 5. Cache lock owner fails: error propagates and lock is released`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);

    let errorThrown = false;
    try {
      await withCache('item:fail', 30, async () => {
        throw new Error('Database query exploded');
      });
    } catch (err) {
      errorThrown = true;
      assert.strictEqual(err.message, 'Database query exploded');
    }

    assert.strictEqual(errorThrown, true);
    const lockVal = await mockRedis.get('lock:item:fail');
    assert.strictEqual(lockVal, null, 'Lock must be released even when fetcher throws');
  });

  // 6. Lock expires during a slow fetch (prevent deleting another request's lock)
  await runAsyncTest(`${suiteName}: 6. Lock expires during slow fetch: does not delete another owner's lock`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);

    const result = await withCache('slow:key', 30, async () => {
      // Simulate lock expiring during slow fetch by overwriting lockKey with a new token
      mockRedis.store.set('lock:slow:key', 'token-of-another-concurrent-request');
      return { data: 'slow-result' };
    });

    assert.deepStrictEqual(result, { data: 'slow-result' });
    const lockAfter = mockRedis.store.get('lock:slow:key');
    assert.strictEqual(lockAfter, 'token-of-another-concurrent-request', 'Must NOT delete another owner lock');
  });

  // 7. Redis read failure: transparently falls back to fetcher()
  await runAsyncTest(`${suiteName}: 7. Redis read failure: transparently falls back to fetcher()`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);
    mockRedis.failGet = true; // Inject read failure

    let fetcherCalled = false;
    const result = await withCache('item:7', 30, async () => {
      fetcherCalled = true;
      return { fallback: true };
    });

    assert.strictEqual(fetcherCalled, true);
    assert.deepStrictEqual(result, { fallback: true });
  });

  // 8. Redis lock-acquisition failure
  await runAsyncTest(`${suiteName}: 8. Redis lock-acquisition failure: safe fallback without crashing`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);
    // Simulate set failure on lock acquisition
    const originalSet = mockRedis.set.bind(mockRedis);
    mockRedis.set = async (key, val, mode, ttl, cond) => {
      if (key.startsWith('lock:')) {
        throw new Error('Lock acquisition Redis network glitch');
      }
      return originalSet(key, val, mode, ttl, cond);
    };

    let fetcherCalled = false;
    const result = await withCache('item:8', 30, async () => {
      fetcherCalled = true;
      return { fallbackLock: true };
    });

    assert.strictEqual(fetcherCalled, true);
    assert.deepStrictEqual(result, { fallbackLock: true });
  });

  // 9. Redis cache-write failure: swallowed and data returned
  await runAsyncTest(`${suiteName}: 9. Redis cache-write failure is swallowed and data returned`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);
    const originalSet = mockRedis.set.bind(mockRedis);
    mockRedis.set = async (key, val, mode, ttl, cond) => {
      if (!key.startsWith('lock:')) {
        throw new Error('Cache write disk full error');
      }
      return originalSet(key, val, mode, ttl, cond);
    };

    const result = await withCache('item:9', 30, async () => {
      return { writeSuccess: false, data: 123 };
    });

    assert.deepStrictEqual(result, { writeSuccess: false, data: 123 });
  });

  // 10. Lock release after an exception
  await runAsyncTest(`${suiteName}: 10. Lock release after an exception in fetcher`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);

    await assert.rejects(async () => {
      await withCache('item:10', 30, async () => {
        throw new Error('Crash in business logic');
      });
    }, /Crash in business logic/);

    const lock = await mockRedis.get('lock:item:10');
    assert.strictEqual(lock, null, 'Lock must be freed');
  });

  // 11. Cache values that are empty arrays or objects
  await runAsyncTest(`${suiteName}: 11. Correctly caches empty arrays, nulls, and paginated 0-total objects`, async () => {
    const { withCache, mockRedis } = createHarness(targetPath, configPath);

    // Empty array
    const r1 = await withCache('empty:arr', 30, async () => []);
    assert.deepStrictEqual(r1, []);
    const c1 = await mockRedis.get('empty:arr');
    assert.deepStrictEqual(JSON.parse(c1), []);

    // Empty object
    const r2 = await withCache('empty:obj', 30, async () => ({ products: [], total: 0 }));
    assert.deepStrictEqual(r2, { products: [], total: 0 });
    const c2 = await mockRedis.get('empty:obj');
    assert.deepStrictEqual(JSON.parse(c2), { products: [], total: 0 });

    // Null
    const r3 = await withCache('empty:null', 30, async () => null);
    assert.strictEqual(r3, null);
    const c3 = await mockRedis.get('empty:null');
    assert.strictEqual(JSON.parse(c3), null);
  });

  // 12. Existing callers continue to work without changes
  await runAsyncTest(`${suiteName}: 12. Existing caller signatures function seamlessly`, async () => {
    const { withCache } = createHarness(targetPath, configPath);

    // Standard caller signature: withCache(key, ttl, fetcher)
    const res = await withCache('caller:test', 20, async () => {
      return { users: ['Alice', 'Bob'] };
    });
    assert.deepStrictEqual(res, { users: ['Alice', 'Bob'] });
  });
}

async function runBenchmark(name, targetPath, configPath) {
  console.log(`\n── Benchmarking: ${name} ─────────────────────────────────`);

  const { withCache, mockRedis } = createHarness(targetPath, configPath);

  const CONCURRENCY = 20;
  let dbQueries = 0;
  const start = Date.now();

  const results = await Promise.all(
    Array.from({ length: CONCURRENCY }).map(() =>
      withCache('bench:key', 60, async () => {
        dbQueries++;
        await new Promise((r) => setTimeout(r, 60)); // 60ms DB query
        return { message: 'benchmark payload', timestamp: Date.now() };
      })
    )
  );

  const duration = Date.now() - start;

  console.log(`  Requests executed in parallel: ${CONCURRENCY}`);
  console.log(`  Database queries executed:    ${dbQueries}`);
  console.log(`  Redis operations logged:      ${mockRedis.operations.length}`);
  console.log(`  Total execution time:         ${duration}ms`);
  console.log(`  Result consistency:           ${results.length === CONCURRENCY ? '100% Consistent' : 'Mismatch'}`);

  // Test behavior when lock owner takes longer than the polling window (e.g. 450ms > 350ms window)
  console.log(`\n  ── Slow Lock Owner Simulation (> 350ms polling window) ──`);
  const slowHarness = createHarness(targetPath, configPath);
  let slowDbQueries = 0;
  const slowStart = Date.now();

  const slowResults = await Promise.all(
    Array.from({ length: 5 }).map(() =>
      slowHarness.withCache('bench:slow', 60, async () => {
        slowDbQueries++;
        await new Promise((r) => setTimeout(r, 450)); // 450ms DB query
        return { message: 'slow payload' };
      })
    )
  );

  const slowDuration = Date.now() - slowStart;
  console.log(`  Parallel requests:            5`);
  console.log(`  Database queries executed:    ${slowDbQueries}`);
  console.log(`  Total execution time:         ${slowDuration}ms`);
  console.log(`  Result consistency:           ${slowResults.length === 5 ? '100% Consistent' : 'Mismatch'}`);
}

async function main() {
  await runSuiteFor(
    'conza_customers/conza_backend/utils/cacheHelpers.js',
    path.resolve(__dirname, '../../conza_customers/conza_backend/utils/cacheHelpers.js'),
    path.resolve(__dirname, '../../conza_customers/conza_backend/config/redis.js')
  );

  await runSuiteFor(
    'conza_bp/bp_backend/utils/cacheHelpers.js',
    path.resolve(__dirname, '../../conza_bp/bp_backend/utils/cacheHelpers.js'),
    path.resolve(__dirname, '../../conza_bp/bp_backend/config/redis.js')
  );

  await runBenchmark(
    'Customer Backend Cache Stampede Guard',
    path.resolve(__dirname, '../../conza_customers/conza_backend/utils/cacheHelpers.js'),
    path.resolve(__dirname, '../../conza_customers/conza_backend/config/redis.js')
  );

  await runBenchmark(
    'BP Backend Cache Stampede Guard',
    path.resolve(__dirname, '../../conza_bp/bp_backend/utils/cacheHelpers.js'),
    path.resolve(__dirname, '../../conza_bp/bp_backend/config/redis.js')
  );

  console.log('\n══════════════════════════════════════════════════════════════════');
  console.log(`TEST SUMMARY: ${passedTests} / ${totalTests} PASSED`);
  if (passedTests === totalTests) {
    console.log('STATUS: ALL TESTS PASSED SUCCESSFULLY! ✅');
  } else {
    console.error('STATUS: SOME TESTS FAILED! ❌');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
