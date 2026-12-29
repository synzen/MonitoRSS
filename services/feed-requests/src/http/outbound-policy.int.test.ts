import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { it, type TestContext } from 'node:test';
import { deflateSync } from 'node:zlib';
import { createFeedFetcherService } from '../feed-fetcher/feed-fetcher';
import { RequestStatus, type Request } from '../feed-fetcher/types';
import { createApp, type HttpAppDeps } from './app';
import { silenceLogger } from '../test/helpers/silence-logger';

silenceLogger();

function createTestApp(
  t: TestContext,
  options: {
    requests?: Map<string, Request>;
    allowedFeedIpRanges?: string;
    allowedExternalIpRanges?: string;
    blockedIpRanges?: string;
    requestBudgetLimiter?: HttpAppDeps['requestBudgetLimiter'];
    platformSourceRouterFactory?: Parameters<
      typeof createFeedFetcherService
    >[0]['platformSourceRouterFactory'];
  } = {},
) {
  const requests = options.requests ?? new Map<string, Request>();
  const store: Pick<
    HttpAppDeps['partitionedRequestsStore'],
    | 'flushInserts'
    | 'getLatestRequestAnyStatus'
    | 'getLatestRequestNon304'
    | 'getLatestRequestWithResponseBody'
  > = {
    async flushInserts(rows) {
      for (const row of rows) {
        requests.set(row.lookupKey ?? row.url, {
          id: row.id,
          url: row.url,
          lookupKey: row.lookupKey,
          createdAt: row.createdAt,
          status: row.status,
          fetchOptions: row.fetchOptions as Request['fetchOptions'],
          nextRetryDate: null,
          response: row.response && {
            id: row.id,
            createdAt: row.createdAt,
            statusCode: row.response.statusCode,
            textHash: row.response.textHash,
            isCloudflare: false,
            responseHashKey: row.response.body?.hashKey ?? null,
            content: row.response.body?.contents ?? null,
          },
        });
      }

      return new Map<string, string>();
    },
    async getLatestRequestAnyStatus(key) {
      return requests.get(key) ?? null;
    },
    async getLatestRequestNon304(key) {
      return requests.get(key) ?? null;
    },
    async getLatestRequestWithResponseBody(key) {
      const request = requests.get(key);

      return request?.response?.content ? request : null;
    },
  };
  const partitionedRequestsStore =
    store as HttpAppDeps['partitionedRequestsStore'];
  const feedFetcher = createFeedFetcherService({
    defaultUserAgent: 'MonitoRSS',
    requestTimeoutMs: 1000,
    allowedFeedIpRanges: options.allowedFeedIpRanges ?? '',
    allowedExternalIpRanges: options.allowedExternalIpRanges ?? '',
    blockedIpRanges: options.blockedIpRanges ?? '',
    objectFileStorage: {} as never,
    cacheStorage: {} as never,
    partitionedRequestsStore,
    platformSourceRouterFactory: options.platformSourceRouterFactory,
  });
  const app = createApp({
    apiKey: 'test-api-key',
    partitionedRequestsStore,
    feedFetcher,
    hostRateLimiter: {} as never,
    isPlatformUrl: () => false,
    resolvePlatformUrl: () => null,
    requestBudgetLimiter: options.requestBudgetLimiter,
  });
  t.after(() => app.close());

  return { app, requests };
}

async function origin(t: TestContext, handler: RequestListener) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server[Symbol.asyncDispose]());
  const address = server.address();
  assert(address && typeof address === 'object');

  return `http://127.0.0.1:${address.port}/content`;
}

const headers = { 'api-key': 'test-api-key' };

for (const path of [
  '/v1/feed-requests/guarded',
  '/v1/feed-requests/guarded-delivery-preview',
]) {
  it(`does not expose the retired POST ${path} route`, async (t) => {
    const { app } = createTestApp(t);
    const response = await app.inject({
      method: 'POST',
      url: path,
      headers,
      payload: { url: 'https://example.com/feed.xml' },
    });

    assert.equal(response.statusCode, 404);
  });
}

it('authenticates a stale delivery preview and reuses the fresh response', async (t) => {
  const { app, requests } = createTestApp(t, {
    allowedFeedIpRanges: '127.0.0.0/8',
  });
  let calls = 0;
  const url = await origin(t, (request, response) => {
    calls++;

    if (request.headers.authorization === 'Bearer test-token') {
      response.end('feed content');
    } else {
      response.writeHead(401).end();
    }
  });
  requests.set('lookup-key', {
    id: 'old',
    url,
    lookupKey: 'lookup-key',
    status: RequestStatus.BAD_STATUS_CODE,
    createdAt: new Date(Date.now() - 3600000),
    nextRetryDate: null,
    response: null,
  });
  const request = () =>
    app.inject({
      method: 'POST',
      url: '/v1/feed-requests/delivery-preview',
      headers,
      payload: {
        url,
        lookupKey: 'lookup-key',
        headers: { authorization: 'Bearer test-token' },
        stalenessThresholdSeconds: 120,
      },
    });
  assert.equal((await request()).json().response.body, 'feed content');
  assert.equal((await request()).json().response.body, 'feed content');
  assert.equal(calls, 1);
});

for (const endpoint of [
  '/v1/feed-requests',
  '/v1/feed-requests/delivery-preview',
]) {
  it(`rejects old unguarded cached content for ${endpoint}`, async (t) => {
    const { app, requests } = createTestApp(t);
    let calls = 0;
    const url = await origin(t, (_request, response) => {
      calls++;
      response.end('private');
    });
    requests.set(url, {
      id: 'legacy',
      url,
      lookupKey: url,
      status: RequestStatus.OK,
      createdAt: new Date(),
      nextRetryDate: null,
      response: {
        id: 'legacy',
        statusCode: 200,
        createdAt: new Date(),
        responseHashKey: null,
        content: deflateSync('legacy secret').toString('base64'),
        isCloudflare: false,
      },
    });
    const result = await app.inject({
      method: 'POST',
      url: endpoint,
      headers,
      payload: { url },
    });
    assert.equal(result.json().requestStatus, 'FETCH_ERROR');
    assert.equal(calls, 0);
  });
}

for (const [allowedPurpose, allowedFeedIpRanges, allowedExternalIpRanges] of [
  ['feed', '127.0.0.0/8', ''],
  ['external', '', '127.0.0.0/8'],
] as const) {
  it(`applies the ${allowedPurpose} exception separately`, async (t) => {
    const { app } = createTestApp(t, {
      allowedFeedIpRanges,
      allowedExternalIpRanges,
    });
    let calls = 0;
    const url = await origin(t, (_request, response) => {
      calls++;
      response.end('private content');
    });
    const feed = await app.inject({
      method: 'POST',
      url: '/v1/feed-requests',
      headers,
      payload: { url },
    });
    const external = await app.inject({
      method: 'POST',
      url: '/v1/feed-requests/external-content',
      headers,
      payload: { url },
    });
    assert.equal(
      feed.json().requestStatus,
      allowedPurpose === 'feed' ? 'SUCCESS' : 'FETCH_ERROR',
    );
    assert.equal(
      external.json().requestStatus,
      allowedPurpose === 'external' ? 'SUCCESS' : 'FETCH_ERROR',
    );
    assert.equal(calls, 1);
  });
}

it('shares external cache across instances but rejects it after the policy changes', async (t) => {
  const requests = new Map<string, Request>();
  const first = createTestApp(t, {
    requests,
    allowedExternalIpRanges: '127.0.0.0/8',
  });
  const second = createTestApp(t, {
    requests,
    allowedExternalIpRanges: '127.0.0.0/8',
  });
  const stricter = createTestApp(t, {
    requests,
    allowedExternalIpRanges: '127.0.0.0/8',
    blockedIpRanges: '127.0.0.0/8',
  });
  let calls = 0;
  const url = await origin(t, (_request, response) => {
    calls++;
    response.end('external content');
  });
  const request = (app: typeof first.app) =>
    app.inject({
      method: 'POST',
      url: '/v1/feed-requests/external-content',
      headers,
      payload: { url },
    });
  assert.equal(
    (await request(first.app)).json().response.body,
    'external content',
  );
  assert.equal(
    (await request(second.app)).json().response.body,
    'external content',
  );
  assert.equal(
    (await request(stricter.app)).json().requestStatus,
    'FETCH_ERROR',
  );
  assert.equal(calls, 1);
});

for (const endpoint of [
  '/v1/feed-requests',
  '/v1/feed-requests/delivery-preview',
]) {
  it(`returns a retry delay when the ${endpoint} budget is exhausted`, async (t) => {
    let calls = 0;
    const { app } = createTestApp(t, {
      platformSourceRouterFactory: () =>
        ({
          route: () => ({
            identity: { platform: 'test', kind: 'feed', value: 'test' },
            adapter: {
              async fetchFeedDocument() {
                calls++;
                throw new Error('unexpected call');
              },
            },
          }),
        }) as never,
      requestBudgetLimiter: {
        reserve: async () => ({ retryAfterSeconds: 42 }),
      },
    });
    const result = await app.inject({
      method: 'POST',
      url: endpoint,
      headers,
      payload: {
        url: 'https://example.com/feed',
        usePlatformProvider: true,
        requestBudget: {
          mode: 'limited',
          key: 'scope:test',
          limits: [{ count: 3, windowSeconds: 60 }],
        },
      },
    });
    assert.equal(result.statusCode, 429);
    assert.equal(result.json().retryAfterSeconds, 42);
    assert.equal(calls, 0);
  });
}
