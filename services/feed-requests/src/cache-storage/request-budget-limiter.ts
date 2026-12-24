import { createHash, randomUUID } from 'node:crypto';
import type { CacheClient } from './cache-storage';
import type { RequestBudget } from '@monitorss/contracts';

const reserveScript = `
local now = tonumber(ARGV[1])
local day = 86400000
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - day)
local retry = 0
for i = 1, tonumber(ARGV[3]) do
  local window = tonumber(ARGV[2 * i + 2]) * 1000
  local limit = tonumber(ARGV[2 * i + 3])
  local count = redis.call('ZCOUNT', KEYS[1], '(' .. (now - window), '+inf')
  if count >= limit then
    local oldest = redis.call('ZRANGEBYSCORE', KEYS[1], '(' .. (now - window), '+inf', 'WITHSCORES', 'LIMIT', count - limit, 1)
    retry = math.max(retry, math.ceil((tonumber(oldest[2]) + window - now) / 1000))
  end
end
if retry > 0 then return retry end
redis.call('ZADD', KEYS[1], now, ARGV[2])
redis.call('PEXPIRE', KEYS[1], day)
return 0
`;

export function createRequestBudgetLimiter(client: CacheClient) {
  return {
    async reserve(
      budget: Extract<RequestBudget, { mode: 'limited' }>,
    ): Promise<{ retryAfterSeconds: number }> {
      const digest = createHash('sha256').update(budget.key).digest('hex');
      const retryAfterSeconds = await client.eval(reserveScript, {
        keys: [`feed-requests:request-budget-limiter:${digest}`],
        arguments: [
          String(Date.now()),
          randomUUID(),
          String(budget.limits.length),
          ...budget.limits.flatMap(({ windowSeconds, count }) => [
            String(windowSeconds),
            String(count),
          ]),
        ],
      });

      if (typeof retryAfterSeconds !== 'number') {
        throw new Error('Invalid request budget response');
      }

      return { retryAfterSeconds };
    },
  };
}
