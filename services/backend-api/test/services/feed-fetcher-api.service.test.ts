import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { deflateSync } from "node:zlib";
import type { Config } from "../../src/config";
import { FeedFetcherApiService } from "../../src/services/feed-fetcher-api/feed-fetcher-api.service";
import { UnexpectedApiResponseException } from "../../src/shared/exceptions/feed-fetcher.exceptions";

describe("feed request transport", () => {
  const client = new FeedFetcherApiService({
    BACKEND_API_FEED_REQUESTS_API_HOST: "http://feed-requests",
    BACKEND_API_FEED_REQUESTS_API_KEY: "test-key",
  } as Config);
  const url = "https://example.com/feed";
  const type = "application/vnd.monitorss.feed.deflate";
  const headers = {
    "content-type": type,
    "x-feed-status": "203",
    "x-feed-hash": "a".repeat(40),
  };
  const body = "\uFEFF<rss>\u2603</rss>";
  const compressed = deflateSync(body);
  const expected = {
    requestStatus: "SUCCESS",
    response: { body, statusCode: 203 },
  };
  afterEach(() => mock.restoreAll());

  it("accepts compressed and legacy responses for cached and forced requests", async () => {
    const request = mock.method(
      globalThis,
      "fetch",
      async (_url: string, init: RequestInit) => {
        const sent = new Headers(init.headers);
        assert.ok(sent.get("accept")?.includes(type));
        assert.ok(sent.get("accept")?.includes("application/json"));
        assert.ok(sent.get("accept-encoding")?.includes("deflate"));
        return JSON.parse(String(init.body)).executeFetch
          ? new Response(compressed, { headers })
          : Response.json(expected);
      },
    );
    assert.deepEqual(await client.fetchAndSave(url, null), expected);
    assert.deepEqual(
      await client.fetchAndSave(url, null, { getCachedResponse: true }),
      expected,
    );
    assert.equal(request.mock.callCount(), 2);
  });

  it("rejects malformed metadata and truncated payloads without retrying", async () => {
    const responses = [
      new Response(compressed, {
        headers: { ...headers, "x-feed-status": "500" },
      }),
      new Response(compressed, { headers: { ...headers, "x-feed-hash": "" } }),
      new Response(compressed.subarray(0, -4), { headers }),
    ];
    const request = mock.method(globalThis, "fetch", async () =>
      responses.shift(),
    );
    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        client.fetchAndSave(url, null),
        UnexpectedApiResponseException,
      );
    }
    assert.equal(request.mock.callCount(), 3);
  });
});
