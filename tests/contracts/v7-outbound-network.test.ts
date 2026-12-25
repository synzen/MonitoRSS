import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../../services/feed-requests/src/http/app";
import { createFeedFetcherService } from "../../services/feed-requests/src/feed-fetcher/feed-fetcher";
import { fetchExternalContent } from "../../services/user-feeds-next/src/feed-fetcher/fetch-external-content";

describe("v7 outbound network contract", () => {
  let userAgent: string | undefined;
  const page = createServer((request, response) => {
    userAgent = request.headers["user-agent"];
    response.end("article");
  });
  let pageUrl: string;
  before(async () => {
    await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
    pageUrl = `http://127.0.0.1:${(page.address() as AddressInfo).port}/`;
  });
  after(async () => {
    await new Promise<void>((resolve, reject) =>
      page.close((error) => (error ? reject(error) : resolve())),
    );
  });

  async function run(
    enforceNetworkPolicy: boolean,
    allowedExternalIpRanges = "",
  ) {
    const feedFetcher = createFeedFetcherService({
      defaultUserAgent: "test",
      requestTimeoutMs: 1000,
      enforceNetworkPolicy,
      allowedExternalIpRanges,
      objectFileStorage: {} as never,
      cacheStorage: {} as never,
      partitionedRequestsStore: {} as never,
    });
    const app = createApp({
      apiKey: "test-key",
      feedFetcher,
      partitionedRequestsStore: {} as never,
      hostRateLimiter: {} as never,
    });
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    let legacyCalls = 0;
    const oldKey = process.env.USER_FEEDS_FEED_REQUESTS_API_KEY;
    process.env.USER_FEEDS_FEED_REQUESTS_API_KEY = "test-key";
    try {
      const result = await fetchExternalContent(
        pageUrl,
        `${url}/v1/feed-requests`,
        async () => {
          legacyCalls++;
          const response = await fetch(pageUrl);
          return { body: await response.text(), statusCode: response.status };
        },
      );
      return { result, legacyCalls };
    } finally {
      if (oldKey === undefined)
        delete process.env.USER_FEEDS_FEED_REQUESTS_API_KEY;
      else process.env.USER_FEEDS_FEED_REQUESTS_API_KEY = oldKey;
      await app.close();
    }
  }

  it("keeps the original path with protection disabled", async () => {
    assert.deepEqual(await run(false), {
      result: { body: "article", statusCode: 200 },
      legacyCalls: 1,
    });
  });

  it("blocks private pages when protection is enabled", async () => {
    assert.deepEqual(await run(true), {
      result: { body: null },
      legacyCalls: 0,
    });
  });

  it("allows a configured private page through the guarded service", async () => {
    assert.deepEqual(await run(true, "127.0.0.1/32"), {
      result: { body: "article", statusCode: 200 },
      legacyCalls: 0,
    });
    assert.equal(userAgent, "test");
  });
});
