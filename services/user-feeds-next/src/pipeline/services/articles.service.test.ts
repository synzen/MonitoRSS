import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { findOrFetchFeedArticles } from "./articles.service";
import { FeedResponseRequestStatus } from "../../feed-fetcher";
import type { ParsedArticlesCacheStore } from "../../stores/interfaces/parsed-articles-cache";

const feedRequestsServiceHost = "http://feed-requests:8000";

const stubCacheStore = (): ParsedArticlesCacheStore =>
  ({
    exists: async () => false,
    get: async () => null,
    set: async () => undefined,
  }) as never;

describe("findOrFetchFeedArticles URL passthrough", () => {
  const originalFetch = globalThis.fetch;
  let capturedBody: string | undefined;

  beforeEach(() => {
    capturedBody = undefined;

    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      capturedBody = init?.body as string;

      return new Response(
        JSON.stringify({
          requestStatus: FeedResponseRequestStatus.Success,
          response: {
            statusCode: 200,
            body: `<rss><channel><title>t</title>
              <item><guid>g1</guid><title>Post</title><link>https://example.com/1</link></item>
            </channel></rss>`,
            hash: "hash",
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("passes reddit destination URLs through unchanged for feed-requests to route", async () => {
    await findOrFetchFeedArticles("https://www.reddit.com/r/javascript", {
      feedRequestsServiceHost,
      parsedArticlesCacheStore: stubCacheStore(),
    });

    const body = JSON.parse(capturedBody as string);

    assert.strictEqual(body.url, "https://www.reddit.com/r/javascript");
  });

  it("passes legacy reddit RSS URLs through unchanged", async () => {
    const legacyUrl = "https://www.reddit.com/r/javascript.rss";

    await findOrFetchFeedArticles(legacyUrl, {
      feedRequestsServiceHost,
      parsedArticlesCacheStore: stubCacheStore(),
    });

    const body = JSON.parse(capturedBody as string);

    assert.strictEqual(body.url, legacyUrl);
  });

  it("passes non-reddit URLs through unchanged", async () => {
    const feedUrl = "https://example.com/feed.xml";

    await findOrFetchFeedArticles(feedUrl, {
      feedRequestsServiceHost,
      parsedArticlesCacheStore: stubCacheStore(),
    });

    const body = JSON.parse(capturedBody as string);

    assert.strictEqual(body.url, feedUrl);
  });
});

describe("findOrFetchFeedArticles external content caching", () => {
  it("re-enriches cached articles and returns current errors without stale content", async () => {
    const cached = new Map<string, string>();
    const store = {
      get: async (key: string) => cached.get(key) ?? null,
      set: async (key: string, value: string) => { cached.set(key, value); },
    } as ParsedArticlesCacheStore;
    const originalFetch = globalThis.fetch;
    let feedRequests = 0;
    let externalRequests = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const isExternal = String(input).endsWith("/external-content");
      if (isExternal) {
        externalRequests++;
        return new Response(JSON.stringify(externalRequests === 1
          ? { requestStatus: "SUCCESS", response: { statusCode: 200, body: "<p>previous content</p>" } }
          : { requestStatus: "FETCH_ERROR" }), { status: 200 });
      }
      feedRequests++;
      return new Response(JSON.stringify({ requestStatus: "SUCCESS", response: { statusCode: 200, body: `<rss><channel><title>t</title><item><guid>one</guid><title>Article</title><link>https://example.com/article</link></item></channel></rss>` } }), { status: 200 });
    }) as typeof fetch;
    try {
      const options = { feedRequestsServiceHost, parsedArticlesCacheStore: store,
        externalFeedProperties: [{ sourceField: "link", label: "content", cssSelector: "p" }] };
      const first = await findOrFetchFeedArticles("https://example.com/feed", options);
      const second = await findOrFetchFeedArticles("https://example.com/feed", options);
      assert.equal(first.output.articles[0]?.flattened["external::link::content0"], "<p>previous content</p>");
      assert.equal(second.output.articles[0]?.flattened["external::link::content0"], undefined);
      assert.equal(second.output.externalContentErrors?.[0]?.errorType, "FETCH_FAILED");
      assert.equal(feedRequests, 1);
      assert.equal(externalRequests, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
