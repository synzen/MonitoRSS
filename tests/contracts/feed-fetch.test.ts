import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { it, type TestContext } from "node:test";
import {
  fetchFeed,
  fetchFeedForDeliveryPreview,
} from "../../services/user-feeds-next/src/feed-fetcher/feed-fetcher";
import { RequestBudgetExceededException } from "../../services/user-feeds-next/src/feed-fetcher/exceptions";
import { createFeedFetcherService } from "../../services/feed-requests/src/feed-fetcher/feed-fetcher";
import {
  RequestStatus,
  type Request,
} from "../../services/feed-requests/src/feed-fetcher/types";
import {
  createApp,
  type HttpAppDeps,
} from "../../services/feed-requests/src/http/app";
import type { PlatformProviderRouter } from "../../services/feed-requests/src/platform-providers/types";
import { silenceLogger } from "../../services/feed-requests/src/test/helpers/silence-logger";

silenceLogger();

const lookupKey = "test-lookup";
const authorization = "Bearer test-token";
const feedXml =
  '<rss version="2.0"><channel><title>Test</title></channel></rss>';

async function createTestApp(
  t: TestContext,
  options?: {
    platformRouter: PlatformProviderRouter;
    requestBudgetLimiter: HttpAppDeps["requestBudgetLimiter"];
  },
) {
  const requests = new Map<string, Request>();
  const partitionedRequestsStore = {
    async flushInserts(rows) {
      for (const { id, url, lookupKey, createdAt, status, response } of rows) {
        requests.set(lookupKey ?? url, {
          id,
          url,
          lookupKey,
          createdAt,
          status,
          nextRetryDate: null,
          response: response && {
            id,
            createdAt,
            statusCode: response.statusCode,
            textHash: response.textHash,
            isCloudflare: false,
            responseHashKey: response.body?.hashKey ?? null,
            content: response.body?.contents ?? null,
          },
        });
      }
    },
    async getLatestRequestAnyStatus(key) {
      return requests.get(key) ?? null;
    },
    async getLatestRequestWithResponseBody(key) {
      const request = requests.get(key);

      return request?.response?.content ? request : null;
    },
  } satisfies Pick<
    HttpAppDeps["partitionedRequestsStore"],
    | "flushInserts"
    | "getLatestRequestAnyStatus"
    | "getLatestRequestWithResponseBody"
  >;
  const store =
    partitionedRequestsStore as HttpAppDeps["partitionedRequestsStore"];
  const feedFetcher = createFeedFetcherService({
    defaultUserAgent: "MonitoRSS",
    requestTimeoutMs: 1_000,
    objectFileStorage: {} as never,
    cacheStorage: {} as never,
    partitionedRequestsStore: store,
    platformSourceRouterFactory: options && (() => options.platformRouter),
  });
  const app = createApp({
    apiKey: process.env.USER_FEEDS_FEED_REQUESTS_API_KEY || "",
    partitionedRequestsStore: store,
    feedFetcher,
    hostRateLimiter: {} as never,
    isPlatformUrl: () => false,
    resolvePlatformUrl: () => null,
    requestBudgetLimiter: options?.requestBudgetLimiter,
  });
  t.after(() => app.close());
  const address = await app.listen({ host: "127.0.0.1", port: 0 });

  return { serviceHost: `${address}/v1/feed-requests`, requests };
}

it("authenticates a stale delivery preview and reuses the fresh response", async (t) => {
  const { serviceHost, requests } = await createTestApp(t);
  let originRequests = 0;
  const origin = createServer((request, response) => {
    originRequests++;

    if (request.url !== "/feed.xml") {
      response.writeHead(404).end();
      return;
    }

    if (request.headers.authorization !== authorization) {
      response.writeHead(401).end();
      return;
    }

    response
      .writeHead(200, { "content-type": "application/rss+xml" })
      .end(feedXml);
  });
  t.after(() => origin[Symbol.asyncDispose]());
  origin.listen(0, "127.0.0.1");
  await once(origin, "listening");
  const originAddress = origin.address();
  assert(originAddress && typeof originAddress === "object");
  const feedUrl = `http://127.0.0.1:${originAddress.port}/feed.xml`;
  requests.set(lookupKey, {
    id: "stale-request",
    url: feedUrl,
    lookupKey,
    status: RequestStatus.BAD_STATUS_CODE,
    createdAt: new Date(Date.now() - 60 * 60 * 1_000),
    nextRetryDate: null,
    response: null,
  });
  const options = {
    serviceHost,
    stalenessThresholdSeconds: 120,
    lookupDetails: {
      key: lookupKey,
      headers: { Authorization: authorization },
    },
  };
  const fresh = await fetchFeedForDeliveryPreview(feedUrl, options);
  assert.equal(fresh.requestStatus, "SUCCESS");
  assert.equal(fresh.body, feedXml);
  assert.equal(originRequests, 1);

  const cached = await fetchFeedForDeliveryPreview(feedUrl, options);
  assert.deepEqual(cached, fresh);
  assert.equal(originRequests, 1);
});

for (const [name, fetchRequest] of [
  ["article fetch", fetchFeed],
  ["delivery preview", fetchFeedForDeliveryPreview],
] as const) {
  it(`returns the retry delay when a limited ${name} exhausts its budget`, async (t) => {
    const budget = {
      mode: "limited" as const,
      key: "scope:test",
      limits: [{ count: 3, windowSeconds: 60 }],
    };
    const { serviceHost } = await createTestApp(t, {
      platformRouter: {
        route: () => ({
          identity: { platform: "test", kind: "feed", value: "test" },
          adapter: {
            async fetchFeedDocument() {
              assert.fail(
                "A rate-limited request should never reach the provider",
              );
            },
          },
        }),
      },
      requestBudgetLimiter: {
        async reserve(scope) {
          assert.deepEqual(scope, budget);

          return { retryAfterSeconds: 42 };
        },
      },
    });

    await assert.rejects(
      fetchRequest(new URL("/feed.xml", serviceHost).href, {
        serviceHost,
        executeFetch: true,
        usePlatformProvider: true,
        requestBudget: budget,
      }),
      (error) =>
        error instanceof RequestBudgetExceededException &&
        error.retryAfterSeconds === 42,
    );
  });
}
