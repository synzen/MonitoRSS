import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { RedisClientType } from 'redis';
import { claimTestRedisClient } from '../test/helpers/redis-test-claims';
import { createRequestBudgetLimiter } from './request-budget-limiter';

describe('premium lookup budget', () => {
  let redis: RedisClientType;
  before(async () => {
    redis = await claimTestRedisClient();
  });
  after(async () => {
    await redis.disconnect();
  });

  it('atomically enforces the burst limit across concurrent requests', async () => {
    const budget = createRequestBudgetLimiter(redis as never);
    const scope = {
      mode: 'limited' as const,
      key: 'user:concurrent',
      limits: [
        { count: 10, windowSeconds: 86400 },
        { count: 3, windowSeconds: 60 },
      ],
    };
    const results = await Promise.all(
      Array.from({ length: 12 }, () => budget.reserve(scope)),
    );
    assert.equal(
      results.filter((result) => result.retryAfterSeconds === 0).length,
      3,
    );
    assert.ok(
      results
        .filter((result) => result.retryAfterSeconds > 0)
        .every((result) => result.retryAfterSeconds <= 60),
    );
    assert.equal(
      (await budget.reserve({ ...scope, key: 'user:other' })).retryAfterSeconds,
      0,
    );
  });

  it('enforces the rolling daily allowance and lets expired reservations go', async () => {
    const budget = createRequestBudgetLimiter(redis as never);
    const scope = {
      mode: 'limited' as const,
      key: 'user:daily',
      limits: [
        { count: 10, windowSeconds: 86400 },
        { count: 3, windowSeconds: 60 },
      ],
    };
    const key = `feed-requests:request-budget-limiter:${createHash('sha256').update('user:daily').digest('hex')}`;
    const now = Date.now();
    await redis.zAdd(
      key,
      Array.from({ length: 10 }, (_, i) => ({
        score: now - 120000 - i * 1000,
        value: `attempt-${i}`,
      })),
    );
    assert.ok((await budget.reserve(scope)).retryAfterSeconds > 0);
    await redis.del(key);
    await redis.zAdd(key, [{ score: now - 86400001, value: 'expired' }]);
    assert.equal((await budget.reserve(scope)).retryAfterSeconds, 0);
  });

  it('enforces Personal and shared Team burst limits independently', async () => {
    const budget = createRequestBudgetLimiter(redis as never);
    for (const [scope, expected] of [
      [
        {
          mode: 'limited' as const,
          key: 'user:personal',
          limits: [
            { count: 30, windowSeconds: 86400 },
            { count: 5, windowSeconds: 60 },
          ],
        },
        5,
      ],
      [
        {
          mode: 'limited' as const,
          key: 'workspace:team',
          limits: [
            { count: 100, windowSeconds: 86400 },
            { count: 10, windowSeconds: 60 },
          ],
        },
        10,
      ],
    ] as const) {
      const results = await Promise.all(
        Array.from({ length: 15 }, () =>
          budget.reserve({ ...scope, limits: [...scope.limits] }),
        ),
      );
      assert.equal(
        results.filter((result) => result.retryAfterSeconds === 0).length,
        expected,
      );
    }
  });

  it('returns the longer retry when both windows are exhausted', async () => {
    const budget = createRequestBudgetLimiter(redis as never);
    const scope = {
      mode: 'limited' as const,
      key: 'user:both-windows',
      limits: [
        { count: 10, windowSeconds: 86400 },
        { count: 3, windowSeconds: 60 },
      ],
    };
    const key = `feed-requests:request-budget-limiter:${createHash('sha256').update('user:both-windows').digest('hex')}`;
    const now = Date.now();
    await redis.zAdd(key, [
      ...Array.from({ length: 7 }, (_, i) => ({
        score: now - 86400000 + 5000 + i,
        value: `old-${i}`,
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        score: now - 1000 + i,
        value: `recent-${i}`,
      })),
    ]);
    const { retryAfterSeconds } = await budget.reserve(scope);
    assert.ok(retryAfterSeconds >= 58 && retryAfterSeconds <= 60);
  });

  it('waits until enough reservations expire after the limit is lowered', async () => {
    const budget = createRequestBudgetLimiter(redis as never);
    const key = `feed-requests:request-budget-limiter:${createHash('sha256').update('user:downgrade').digest('hex')}`;
    const now = Date.now();
    await redis.zAdd(key, [
      { score: now - 59000, value: 'first' },
      { score: now - 30000, value: 'second' },
      { score: now - 10000, value: 'third' },
    ]);
    const result = await budget.reserve({
      mode: 'limited',
      key: 'user:downgrade',
      limits: [{ count: 2, windowSeconds: 60 }],
    });
    assert.ok(result.retryAfterSeconds >= 29 && result.retryAfterSeconds <= 30);
  });
});
