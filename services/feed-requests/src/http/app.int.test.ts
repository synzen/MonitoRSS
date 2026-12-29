import { deflate } from 'zlib';
import { promisify } from 'util';
import dayjs from 'dayjs';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert';
import type { FastifyInstance } from 'fastify';
import { createApp } from './app';
import { createFeedFetcherService } from '../feed-fetcher/feed-fetcher';
import { createHostRateLimiterService } from '../host-rate-limiter/host-rate-limiter';
import { createPartitionedRequestsStore } from '../stores/postgres/partitioned-requests-store';
import {
  RequestSource,
  RequestStatus,
  type PartitionedRequestInsert,
} from '../feed-fetcher/types';
import {
  truncatePartitionedTables,
  setupPostgresTests,
  teardownPostgresTests,
  getTestPool,
} from '../stores/postgres/setup-postgres-tests';
import { silenceLogger } from '../test/helpers/silence-logger';

silenceLogger();

const deflatePromise = promisify(deflate);

const API_KEY = 'test-api-key';
const url = 'https://example.com/feed.xml';

// Deterministic deflate('feed contents') — the seeded body contents and its
// sha1 (computed by the store over the exact seeded string) are hardcoded so
// expectations never recompute the code's own derivations.
const SEEDED_CONTENTS = 'eJxLS01NUUjOzytJzSspBgAiiAUj';
const SEEDED_CONTENTS_SHA1 = '091d9d3d99faee4adff2cd0673366bd34c72582b';

describe('HTTP app (Integration)', () => {
  let app: FastifyInstance;
  let store: ReturnType<typeof createPartitionedRequestsStore>;
  let feedFetcher: ReturnType<typeof createFeedFetcherService>;

  before(async () => {
    await setupPostgresTests();

    store = createPartitionedRequestsStore(getTestPool());

    feedFetcher = createFeedFetcherService({
      defaultUserAgent: 'MonitoRSS',
      requestTimeoutMs: 15000,
      objectFileStorage: {} as never,
      cacheStorage: {} as never,
      partitionedRequestsStore: store,
    });
    mock.method(feedFetcher, 'canReuseCachedResponse', () => true);
    const hostRateLimiter = createHostRateLimiterService({} as never);

    app = createApp({
      apiKey: API_KEY,
      feedFetcher,
      partitionedRequestsStore: store,
      hostRateLimiter,
      isPlatformUrl: () => false,
      resolvePlatformUrl: () => null,
    });
    await app.ready();
  });

  afterEach(async () => {
    await truncatePartitionedTables();
  });

  after(async () => {
    mock.restoreAll();
    await app.close();
    await teardownPostgresTests();
  });

  const buildInsert = (
    overrides: Partial<PartitionedRequestInsert> = {},
  ): PartitionedRequestInsert => ({
    id: '11111111-1111-4111-8111-111111111111',
    status: RequestStatus.OK,
    source: RequestSource.Schedule,
    fetchOptions: null,
    url,
    lookupKey: url,
    createdAt: new Date(),
    nextRetryDate: null,
    errorMessage: null,
    requestInitiatedAt: new Date(),
    response: null,
    ...overrides,
  });

  const buildStoredResponse = (
    contents: string,
    hashKey: string,
  ): NonNullable<PartitionedRequestInsert['response']> => ({
    statusCode: 200,
    textHash: null,
    s3ObjectKey: null,
    redisCacheKey: 'legacy-cache-key',
    headers: {},
    body: { hashKey, contents },
  });

  describe('GET /v1/feed-requests', () => {
    it('renders a seeded history row from real pg types', async () => {
      // Fresh absolute dates keep the row inside the partitions the template
      // database creates; expectations derive from the seed value itself.
      const hourStart = dayjs().startOf('hour').toDate();
      const retryDate = dayjs(hourStart).add(10, 'minute').toDate();

      await store.flushInserts([
        buildInsert({
          status: RequestStatus.BAD_STATUS_CODE,
          createdAt: hourStart,
          requestInitiatedAt: hourStart,
          nextRetryDate: retryDate,
          fetchOptions: {
            userAgent: 'MonitoRSS',
            headers: { 'user-agent': 'MonitoRSS/1.0' },
          },
          response: {
            statusCode: 500,
            textHash: null,
            s3ObjectKey: null,
            redisCacheKey: null,
            headers: {
              'content-type': 'application/xml',
              'cache-control': 'public, max-age=300',
            },
            body: null,
          },
        }),
      ]);

      const res = await app.inject({
        method: 'GET',
        url: `/v1/feed-requests?limit=10&skip=0&url=${encodeURIComponent(url)}`,
        headers: { 'api-key': API_KEY },
      });

      assert.strictEqual(res.statusCode, 200);

      const body = res.json();
      assert.deepStrictEqual(body.result.requests[0], {
        // request_partitioned.id is TEXT; the rendered id stays the string
        // that was seeded rather than a coerced number.
        id: '11111111-1111-4111-8111-111111111111',
        url,
        status: RequestStatus.BAD_STATUS_CODE,
        headers: { 'user-agent': 'MonitoRSS/1.0' },
        createdAt: Math.floor(hourStart.getTime() / 1000),
        createdAtIso: hourStart.toISOString(),
        finishedAtIso: hourStart.toISOString(),
        nextRetryAtIso: retryDate.toISOString(),
        response: {
          statusCode: 500,
          headers: {
            'content-type': 'application/xml',
            'cache-control': 'public, max-age=300',
          },
        },
        freshnessLifetimeMs: 300000,
      });
      assert.strictEqual(
        body.result.nextRetryTimestamp,
        Math.floor(retryDate.getTime() / 1000),
      );
      assert.strictEqual(body.result.feedHostGlobalRateLimit, null);
    });
  });

  const compressed = 'application/vnd.monitorss.feed.deflate';
  const headers = {
    'api-key': API_KEY,
    accept: compressed + ', application/json;q=0.9',
    'accept-encoding': 'gzip, deflate',
  };

  describe('POST /v1/feed-requests', () => {
    for (const path of [
      '/v1/feed-requests',
      '/v1/feed-requests/external-content',
    ]) {
      it(`returns the stored hash on the first and subsequent reads of ${path}`, async (t) => {
        const fetch = t.mock.method(
          feedFetcher,
          'fetchFeedResponse',
          async () => new Response('feed contents'),
        );
        const lookup = t.mock.method(store, 'getLatestRequestWithResponseBody');
        const request = {
          method: 'POST' as const,
          url: path,
          headers,
          payload: { url },
        };

        const first = await app.inject(request);
        assert.strictEqual(first.statusCode, 200);
        assert.strictEqual(first.headers['x-feed-hash'], SEEDED_CONTENTS_SHA1);
        assert.strictEqual(
          first.rawPayload.toString('base64'),
          SEEDED_CONTENTS,
        );
        assert.strictEqual(lookup.mock.callCount(), 1);

        const cached = await app.inject(request);
        assert.strictEqual(
          cached.headers['x-feed-hash'],
          first.headers['x-feed-hash'],
        );
        assert.deepStrictEqual(cached.rawPayload, first.rawPayload);
        const unchanged = await app.inject({
          ...request,
          payload: { url, hashToCompare: SEEDED_CONTENTS_SHA1 },
        });
        assert.deepStrictEqual(unchanged.json(), {
          requestStatus: 'MATCHED_HASH',
        });
        assert.strictEqual(fetch.mock.callCount(), 1);
      });
    }

    it('includes the same committed hash in a first-fetch JSON response', async (t) => {
      t.mock.method(
        feedFetcher,
        'fetchFeedResponse',
        async () => new Response('feed contents'),
      );
      const first = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests',
        headers: { 'api-key': API_KEY },
        payload: { url },
      });
      assert.deepStrictEqual(first.json().response, {
        statusCode: 200,
        body: 'feed contents',
        hash: SEEDED_CONTENTS_SHA1,
      });
    });

    it('matches only successful bodies on a cache miss', async (t) => {
      t.mock.method(
        feedFetcher,
        'fetchFeedResponse',
        async (target: string) =>
          new Response('feed contents', { status: target === url ? 200 : 503 }),
      );
      const check = (target: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/feed-requests',
          headers,
          payload: { url: target, hashToCompare: SEEDED_CONTENTS_SHA1 },
        });
      assert.deepStrictEqual((await check(url)).json(), {
        requestStatus: 'MATCHED_HASH',
      });

      for (let i = 0; i < 2; i++) {
        assert.deepStrictEqual((await check(url + '?failed')).json(), {
          requestStatus: 'BAD_STATUS_CODE',
          response: { statusCode: 503 },
        });
      }
    });

    it('does not return a hash or a body when the write fails', async (t) => {
      t.mock.method(
        feedFetcher,
        'fetchFeedResponse',
        async () => new Response('feed contents'),
      );
      t.mock.method(store, 'flushInserts', async () => {
        throw new Error('write failed');
      });
      const result = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests',
        headers,
        payload: { url },
      });
      assert.strictEqual(result.statusCode, 500);
      assert.strictEqual(result.headers['x-feed-hash'], undefined);
      assert.strictEqual(result.json().response?.body, undefined);
    });

    it('passes through the stored bytes and hash only for changed feeds', async () => {
      await store.flushInserts([
        buildInsert({
          response: buildStoredResponse(SEEDED_CONTENTS, 'compressed-body'),
        }),
      ]);

      const request = {
        method: 'POST' as const,
        url: '/v1/feed-requests',
        headers,
      };

      for (const hashToCompare of [undefined, '0'.repeat(40)]) {
        const result = await app.inject({
          ...request,
          payload: { url, hashToCompare },
        });

        assert.strictEqual(result.statusCode, 200);
        assert.strictEqual(result.headers['content-type'], compressed);
        assert.strictEqual(result.headers['content-encoding'], undefined);
        assert.strictEqual(result.headers['x-feed-hash'], SEEDED_CONTENTS_SHA1);
        assert.strictEqual(result.headers['x-feed-status'], '200');
        assert.strictEqual(
          result.rawPayload.toString('base64'),
          SEEDED_CONTENTS,
        );
      }

      const matched = await app.inject({
        ...request,
        payload: { url, hashToCompare: SEEDED_CONTENTS_SHA1 },
      });
      assert.deepStrictEqual(matched.json(), { requestStatus: 'MATCHED_HASH' });
      assert.strictEqual(matched.headers['x-feed-hash'], undefined);
    });

    it('keeps JSON when the caller does not explicitly prefer compressed feeds', async () => {
      await store.flushInserts([
        buildInsert({
          response: buildStoredResponse(SEEDED_CONTENTS, 'json-body'),
        }),
      ]);

      for (const [accept, encoding] of [
        ['*/*', 'deflate'],
        ['application/json', 'deflate'],
        [compressed + ';q=0, */*', 'deflate'],
        [compressed + ';q=0.5, application/json', 'deflate'],
        [compressed, 'gzip'],
        [compressed, 'deflate;q=0, gzip'],
      ]) {
        const result = await app.inject({
          method: 'POST',
          url: '/v1/feed-requests',
          headers: { 'api-key': API_KEY, accept, 'accept-encoding': encoding },
          payload: { url },
        });

        assert.strictEqual(result.json().response.body, 'feed contents');
        assert.strictEqual(result.headers['x-feed-hash'], undefined);
      }
    });

    it('returns the same hash match and full body responses for cached content', async () => {
      await store.flushInserts([
        buildInsert({
          response: buildStoredResponse(SEEDED_CONTENTS, 'first-body'),
        }),
      ]);

      const request = {
        method: 'POST' as const,
        url: '/v1/feed-requests',
        headers: { 'api-key': API_KEY },
      };
      const match = await app.inject({
        ...request,
        payload: { url, hashToCompare: SEEDED_CONTENTS_SHA1 },
      });
      assert.strictEqual(match.statusCode, 200);
      assert.deepStrictEqual(match.json(), { requestStatus: 'MATCHED_HASH' });

      for (const hashToCompare of ['0'.repeat(40), 'previous\0hash']) {
        const mismatch = await app.inject({
          ...request,
          payload: { url, hashToCompare },
        });
        assert.strictEqual(mismatch.statusCode, 200);
        assert.deepStrictEqual(mismatch.json(), {
          requestStatus: 'SUCCESS',
          response: {
            hash: SEEDED_CONTENTS_SHA1,
            body: 'feed contents',
            statusCode: 200,
          },
        });
      }
    });

    it('refreshes a stale hash match when requested and returns the new body', async (t) => {
      const staleAt = dayjs().subtract(10, 'minute').toDate();
      await store.flushInserts([
        buildInsert({
          createdAt: staleAt,
          requestInitiatedAt: staleAt,
          response: buildStoredResponse(SEEDED_CONTENTS, 'stale-body'),
        }),
      ]);

      const updatedBody = (
        await deflatePromise(Buffer.from('updated contents'))
      ).toString('base64');
      const fetch = t.mock.method(
        feedFetcher,
        'fetchAndSaveResponse',
        async () => ({
          request: buildInsert({
            id: '22222222-2222-4222-8222-222222222222',
            response: buildStoredResponse(updatedBody, 'updated-body'),
          }),
        }),
      );

      const result = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests',
        headers: { 'api-key': API_KEY },
        payload: {
          url,
          hashToCompare: SEEDED_CONTENTS_SHA1,
          executeFetchIfStale: true,
          stalenessThresholdSeconds: 300,
        },
      });

      assert.strictEqual(result.statusCode, 200);
      assert.strictEqual(fetch.mock.callCount(), 1);
      const body = result.json();
      assert.strictEqual(body.requestStatus, 'SUCCESS');
      assert.notStrictEqual(body.response.hash, SEEDED_CONTENTS_SHA1);
      assert.strictEqual(body.response.body, 'updated contents');
    });
  });

  describe('POST /v1/feed-requests/delivery-preview', () => {
    it('serves a fresh stored request without fetching', async () => {
      await store.flushInserts([
        buildInsert({
          lookupKey: 'lookup-key',
          status: RequestStatus.OK,
          response: {
            statusCode: 200,
            textHash: null,
            s3ObjectKey: null,
            redisCacheKey: null,
            headers: {},
            body: {
              hashKey: '22222222-2222-4222-8222-222222222222',
              contents: SEEDED_CONTENTS,
            },
          },
        }),
      ]);

      const encoded = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests/delivery-preview',
        headers,
        payload: { url, lookupKey: 'lookup-key' },
      });
      assert.strictEqual(encoded.headers['content-type'], compressed);
      assert.strictEqual(encoded.headers['x-feed-status'], '200');
      assert.strictEqual(
        encoded.rawPayload.toString('base64'),
        SEEDED_CONTENTS,
      );

      const res = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests/delivery-preview',
        headers: { 'api-key': API_KEY },
        payload: { url, lookupKey: 'lookup-key' },
      });

      assert.strictEqual(res.statusCode, 200);
      assert.deepStrictEqual(res.json(), {
        requestStatus: 'SUCCESS',
        response: {
          hash: SEEDED_CONTENTS_SHA1,
          body: 'feed contents',
          statusCode: 200,
        },
      });
    });

    it('falls back to the last body-bearing request when the latest is a 304', async () => {
      const previousBody = (
        await deflatePromise(Buffer.from('previous body'))
      ).toString('base64');

      await store.flushInserts([
        buildInsert({
          lookupKey: 'lookup-key-304',
          status: RequestStatus.OK,
          createdAt: dayjs().subtract(2, 'hour').toDate(),
          requestInitiatedAt: dayjs().subtract(2, 'hour').toDate(),
          response: {
            statusCode: 200,
            textHash: null,
            s3ObjectKey: null,
            redisCacheKey: null,
            headers: {},
            body: {
              hashKey: '44444444-4444-4444-8444-444444444444',
              contents: previousBody,
            },
          },
        }),
        buildInsert({
          id: '55555555-5555-4555-8555-555555555555',
          lookupKey: 'lookup-key-304',
          status: RequestStatus.OK,
          response: {
            statusCode: 304,
            textHash: null,
            s3ObjectKey: null,
            redisCacheKey: null,
            headers: {},
            body: null,
          },
        }),
      ]);

      const encoded = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests/delivery-preview',
        headers,
        payload: { url, lookupKey: 'lookup-key-304' },
      });
      assert.strictEqual(encoded.headers['content-type'], compressed);
      assert.strictEqual(encoded.headers['x-feed-status'], '304');
      assert.strictEqual(encoded.rawPayload.toString('base64'), previousBody);

      const res = await app.inject({
        method: 'POST',
        url: '/v1/feed-requests/delivery-preview',
        headers: { 'api-key': API_KEY },
        payload: { url, lookupKey: 'lookup-key-304' },
      });

      assert.strictEqual(res.statusCode, 200);

      const body = res.json();
      // The hash derivation for this dynamically deflated body is pinned by
      // the hardcoded literal in the previous test; here only its presence
      // is asserted.
      assert.strictEqual(body.requestStatus, 'SUCCESS');
      assert.strictEqual(body.response.statusCode, 304);
      assert.strictEqual(body.response.body, 'previous body');
      assert.ok(
        typeof body.response.hash === 'string' && body.response.hash.length > 0,
      );
    });
  });
});
