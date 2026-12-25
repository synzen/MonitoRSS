import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { it, mock, type TestContext } from "node:test";
import { deflateSync } from "node:zlib";
import { MockAgent } from "undici";
import {
  fetchFeed,
  fetchExternalPage,
  fetchFeedForDeliveryPreview,
} from "../../services/user-feeds-next/src/feed-fetcher/feed-fetcher";
import { RequestBudgetExceededException } from "../../services/user-feeds-next/src/feed-fetcher/exceptions";
import {
  FeedRequestFetchException,
  FeedRequestServerStatusException,
} from "../../services/user-feeds-next/src/feed-fetcher/exceptions";
import { publicAddressDispatcher } from "../../services/feed-requests/src/feed-fetcher/public-address";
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
    platformRouter?: PlatformProviderRouter;
    requestBudgetLimiter?: HttpAppDeps["requestBudgetLimiter"];
    allowedFeedIpRanges?: string;
    allowedExternalIpRanges?: string;
    blockedIpRanges?: string;
    requests?: Map<string, Request>;
  },
) {
  const requests = options?.requests ?? new Map<string, Request>();
  const partitionedRequestsStore = {
    async flushInserts(rows) {
      for (const {
        id,
        url,
        lookupKey,
        createdAt,
        status,
        response,
        fetchOptions,
      } of rows) {
        requests.set(lookupKey ?? url, {
          id,
          url,
          lookupKey,
          createdAt,
          status,
          fetchOptions: fetchOptions as Request["fetchOptions"],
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
    async getLatestRequestNon304(key) {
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
    | "getLatestRequestNon304"
  >;
  const store =
    partitionedRequestsStore as HttpAppDeps["partitionedRequestsStore"];
  const feedFetcher = createFeedFetcherService({
    defaultUserAgent: "MonitoRSS",
    requestTimeoutMs: 1_000,
    allowedFeedIpRanges: options?.allowedFeedIpRanges ?? "127.0.0.0/8",
    allowedExternalIpRanges: options?.allowedExternalIpRanges ?? "",
    blockedIpRanges: options?.blockedIpRanges ?? "",
    objectFileStorage: {} as never,
    cacheStorage: {} as never,
    partitionedRequestsStore: store,
    platformSourceRouterFactory: options?.platformRouter
      ? () => options.platformRouter!
      : undefined,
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

for (const [name, fetchRequest] of [
  ["feed", fetchFeed],
  ["delivery preview", fetchFeedForDeliveryPreview],
] as const) {
  it(`refuses private ${name} URLs and old unguarded cache entries`, async (t) => {
    const { serviceHost, requests } = await createTestApp(t, {
      allowedFeedIpRanges: "",
    });
    let originRequests = 0;
    const origin = createServer((_request, response) => {
      originRequests++;
      response.end("private content");
    });
    t.after(() => origin[Symbol.asyncDispose]());
    origin.listen(0, "127.0.0.1");
    await once(origin, "listening");
    const address = origin.address();
    assert(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}/feed.xml`;
    requests.set(url, {
      id: "legacy",
      url,
      lookupKey: url,
      createdAt: new Date(),
      nextRetryDate: null,
      status: RequestStatus.OK,
      response: {
        id: "legacy",
        statusCode: 200,
        createdAt: new Date(),
        responseHashKey: null,
        content: deflateSync("legacy secret").toString("base64"),
        isCloudflare: false,
      },
    });
    await assert.rejects(
      fetchRequest(url, { serviceHost }),
      FeedRequestFetchException,
    );
    assert.equal(originRequests, 0);
  });
}

it("allows configured private feeds while keeping external content guarded", async (t) => {
  const { serviceHost } = await createTestApp(t);
  let requests = 0;
  const origin = createServer((_request, response) => {
    requests++;
    response.end("private page");
  });
  t.after(() => origin[Symbol.asyncDispose]());
  origin.listen(0, "127.0.0.1");
  await once(origin, "listening");
  const address = origin.address();
  assert(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/page`;
  assert.equal(
    (await fetchFeed(url, { serviceHost })).requestStatus,
    "SUCCESS",
  );
  await assert.rejects(
    fetchExternalPage(url, { serviceHost }),
    FeedRequestFetchException,
  );
  assert.equal(requests, 1);
});

it("allows an explicitly configured external range without allowing private feeds", async (t) => {
  const { serviceHost } = await createTestApp(t, { allowedFeedIpRanges: "", allowedExternalIpRanges: "127.0.0.0/8" });
  let requests = 0;
  const origin = createServer((_request, response) => { requests++; response.end("private page"); });
  t.after(() => origin[Symbol.asyncDispose]());
  origin.listen(0, "127.0.0.1");
  await once(origin, "listening");
  const address = origin.address();
  assert(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/page`;
  assert.equal((await fetchExternalPage(url, { serviceHost })).body, "private page");
  await assert.rejects(fetchFeed(url, { serviceHost }), FeedRequestFetchException);
  assert.equal(requests, 1);
});

it("shares guarded external-content cache entries across service instances", async (t) => {
  const requests = new Map<string, Request>();
  const first = await createTestApp(t, { allowedFeedIpRanges: "", requests });
  const second = await createTestApp(t, { allowedFeedIpRanges: "", requests });
  const agent = new MockAgent();
  agent.disableNetConnect();
  let originRequests = 0;
  agent
    .get("http://8.8.8.8")
    .intercept({ path: "/page" })
    .reply(() => {
      originRequests++;
      return { statusCode: 200, data: "external page" };
    });
  const dispatch = mock.method(
    publicAddressDispatcher,
    "dispatch",
    agent.dispatch.bind(agent),
  );
  try {
    assert.equal(
      (
        await fetchExternalPage("http://8.8.8.8/page", {
          serviceHost: first.serviceHost,
        })
      ).body,
      "external page",
    );
    assert.equal(
      (
        await fetchExternalPage("http://8.8.8.8/page", {
          serviceHost: second.serviceHost,
        })
      ).body,
      "external page",
    );
    assert.equal(originRequests, 1);
  } finally {
    dispatch.mock.restore();
    await agent.close();
  }
});

it("does not reuse cached content after the address policy becomes stricter", async (t) => {
  const requests = new Map<string, Request>();
  const first = await createTestApp(t, { allowedFeedIpRanges: "", requests });
  const second = await createTestApp(t, {
    allowedFeedIpRanges: "",
    blockedIpRanges: "8.8.8.0/24",
    requests,
  });
  const agent = new MockAgent();
  agent.disableNetConnect();
  agent
    .get("http://8.8.8.8")
    .intercept({ path: "/page" })
    .reply(200, "external page");
  const dispatch = mock.method(
    publicAddressDispatcher,
    "dispatch",
    agent.dispatch.bind(agent),
  );
  try {
    assert.equal(
      (
        await fetchExternalPage("http://8.8.8.8/page", {
          serviceHost: first.serviceHost,
        })
      ).body,
      "external page",
    );
    await assert.rejects(
      fetchExternalPage("http://8.8.8.8/page", {
        serviceHost: second.serviceHost,
      }),
      FeedRequestFetchException,
    );
  } finally {
    dispatch.mock.restore();
    await agent.close();
  }
});

it("fails closed when the feed-requests service predates guarded endpoints", async (t) => {
  const paths: string[] = [];
  const oldServer = createServer((request, response) => {
    paths.push(request.url || "");
    response.writeHead(404, { "content-type": "application/json" }).end("{}");
  });
  t.after(() => oldServer[Symbol.asyncDispose]());
  oldServer.listen(0, "127.0.0.1");
  await once(oldServer, "listening");
  const address = oldServer.address();
  assert(address && typeof address === "object");
  const serviceHost = `http://127.0.0.1:${address.port}/v1/feed-requests`;
  for (const fetchRequest of [
    fetchFeed,
    fetchFeedForDeliveryPreview,
    fetchExternalPage,
  ]) {
    await assert.rejects(
      fetchRequest("http://127.0.0.1/secret", { serviceHost }),
      FeedRequestServerStatusException,
    );
  }
  assert.deepEqual(paths, [
    "/v1/feed-requests/guarded",
    "/v1/feed-requests/guarded-delivery-preview",
    "/v1/feed-requests/external-content",
  ]);
});
