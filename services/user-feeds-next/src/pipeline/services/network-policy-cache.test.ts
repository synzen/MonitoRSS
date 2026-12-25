import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { findOrFetchFeedArticles } from "./articles.service";
import type { ParsedArticlesCacheStore } from "../../stores/interfaces/parsed-articles-cache";

describe("article cache network policy", () => {
  it("does not reuse articles cached under another network policy", async () => {
    let cacheKey = "legacy";
    let feedRequests = 0;
    const entries = new Map<string, string>();
    const store: ParsedArticlesCacheStore = {
      get: async (key) => entries.get(key) ?? null,
      set: async (key, value) => { entries.set(key, value); },
      exists: async (key) => entries.has(key),
      del: async (key) => { entries.delete(key); },
      ttl: async () => 300,
      expire: async () => {},
    };
    const fetchMock = mock.method(globalThis, "fetch", async (input) => {
      if (String(input).endsWith("/network-policy")) {
        return Response.json({ enforced: cacheKey !== "legacy", cacheKey });
      }
      feedRequests++;
      if (cacheKey !== "legacy") return Response.json({ requestStatus: "FETCH_ERROR" });
      return Response.json({
        requestStatus: "SUCCESS",
        response: { body: '<rss version="2.0"><channel><title>Example</title><item><guid>1</guid><title>Article</title></item></channel></rss>', hash: "hash" },
      });
    });
    try {
      const options = { feedRequestsServiceHost: "http://service/v1/feed-requests", parsedArticlesCacheStore: store };
      const first = await findOrFetchFeedArticles("http://10.1.2.3/feed", options);
      assert.equal(first.output.articles.length, 1);
      const cached = await findOrFetchFeedArticles("http://10.1.2.3/feed", options);
      assert.equal(cached.output.articles.length, 1);
      assert.equal(feedRequests, 1);
      cacheKey = "protected";
      await assert.rejects(findOrFetchFeedArticles("http://10.1.2.3/feed", options));
      assert.equal(feedRequests, 2);
    } finally {
      fetchMock.mock.restore();
    }
  });
});
