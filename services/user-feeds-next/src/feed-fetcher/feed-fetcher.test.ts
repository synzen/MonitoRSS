import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { deflateSync } from "node:zlib";
import {
  fetchExternalPage,
  fetchFeed,
  fetchFeedForDeliveryPreview,
} from "./feed-fetcher";
import { FeedResponseRequestStatus } from "./types";
import {
  FeedRequestInternalException,
  FeedRequestServerStatusException,
  RequestBudgetExceededException,
} from "./exceptions";

const serviceHost = "http://feed-requests:8000/v1/feed-requests";

describe("feed-fetcher request bodies", () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl: string | undefined;
  let capturedBody: string | undefined;

  beforeEach(() => {
    capturedUrl = undefined;
    capturedBody = undefined;

    globalThis.fetch = (async (
      input: Parameters<typeof fetch>[0],
      init?: RequestInit,
    ) => {
      capturedUrl = input.toString();
      capturedBody = init?.body as string;

      return new Response(
        JSON.stringify({
          requestStatus: FeedResponseRequestStatus.Success,
          response: {
            statusCode: 200,
            body: "<rss></rss>",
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

  it("fetchFeed forwards lookup details headers to feed requests", async () => {
    await fetchFeed("https://oauth.reddit.com/r/test/.rss", {
      serviceHost,
      lookupDetails: {
        key: "lookup-key",
        url: "https://oauth.reddit.com/r/test/.rss",
        headers: { Authorization: "Bearer token" },
      },
    });

    const body = JSON.parse(capturedBody as string);

    assert.deepEqual(body.lookupDetails, {
      key: "lookup-key",
      url: "https://oauth.reddit.com/r/test/.rss",
      headers: { Authorization: "Bearer token" },
    });
  });

  it("fetchFeedForDeliveryPreview forwards lookup details headers to feed requests", async () => {
    await fetchFeedForDeliveryPreview("https://oauth.reddit.com/r/test/.rss", {
      serviceHost,
      stalenessThresholdSeconds: 120,
      lookupDetails: {
        key: "lookup-key",
        url: "https://oauth.reddit.com/r/test/.rss",
        headers: { Authorization: "Bearer token" },
      },
    });

    assert.ok(capturedUrl?.endsWith("/delivery-preview"));

    const body = JSON.parse(capturedBody as string);

    assert.equal(body.lookupKey, "lookup-key");
    assert.deepEqual(body.headers, { Authorization: "Bearer token" });
  });

  it("fetchFeedForDeliveryPreview forwards platform provider routing", async () => {
    await fetchFeedForDeliveryPreview("https://www.instagram.com/test", {
      serviceHost,
      stalenessThresholdSeconds: 120,
      usePlatformProvider: true,
    });

    const body = JSON.parse(capturedBody as string);

    assert.equal(body.usePlatformProvider, true);
  });

  for (const preview of [false, true]) {
    it(`forwards the lookup scope and retry time for ${preview ? "delivery previews" : "article fetches"}`, async () => {
      const scope = {
        mode: "limited" as const,
        key: "user:user-id",
        limits: [{ count: 3, windowSeconds: 60 }],
      };
      globalThis.fetch = (async (
        _input: Parameters<typeof fetch>[0],
        init?: RequestInit,
      ) => {
        capturedBody = init?.body as string;
        return new Response(JSON.stringify({ retryAfterSeconds: 42 }), {
          status: 429,
        });
      }) as typeof fetch;

      const options = {
        serviceHost,
        usePlatformProvider: true,
        requestBudget: scope,
      };
      const request = preview
        ? fetchFeedForDeliveryPreview("https://x.com/test", {
            ...options,
            stalenessThresholdSeconds: 120,
          })
        : fetchFeed("https://x.com/test", options);

      await assert.rejects(
        request,
        (err: unknown) =>
          err instanceof RequestBudgetExceededException &&
          err.retryAfterSeconds === 42,
      );
      assert.deepEqual(JSON.parse(capturedBody as string).requestBudget, scope);
    });
  }

  const compressedType = "application/vnd.monitorss.feed.deflate";
  const hash = "a".repeat(40);
  const headers = {
    "content-type": compressedType,
    "x-feed-status": "200",
    "x-feed-hash": hash,
  };
  const options = { serviceHost };
  const url = "https://example.com/feed";

  for (const fetchRequest of [
    fetchFeed,
    fetchFeedForDeliveryPreview,
    fetchExternalPage,
  ]) {
    it(
      fetchRequest.name +
        " negotiates by default and preserves compressed text and hash",
      async () => {
        const text = "\uFEFF<rss>" + "a".repeat(65529) + "\u2603</rss>";
        const status =
          fetchRequest === fetchFeedForDeliveryPreview ? "304" : "200";
        globalThis.fetch = async (_, init) => {
          const sent = new Headers(init?.headers);
          assert.ok(sent.get("accept")?.includes(compressedType));
          assert.ok(sent.get("accept")?.includes("application/json"));
          assert.ok(sent.get("accept-encoding")?.includes("deflate"));
          return new Response(deflateSync(text), {
            headers: { ...headers, "x-feed-status": status },
          });
        };
        assert.deepStrictEqual(await fetchRequest(url, options), {
          requestStatus: FeedResponseRequestStatus.Success,
          body: text,
          bodyHash: hash,
        });
      },
    );

    it(
      fetchRequest.name + " reads legacy JSON on the first request",
      async () => {
        let calls = 0;
        globalThis.fetch = async () => {
          calls++;
          return Response.json({
            requestStatus: FeedResponseRequestStatus.Success,
            response: { statusCode: 200, body: "<rss/>", hash },
          });
        };
        assert.deepStrictEqual(await fetchRequest(url, options), {
          requestStatus: FeedResponseRequestStatus.Success,
          body: "<rss/>",
          bodyHash: hash,
        });
        assert.equal(calls, 1);
      },
    );
  }

  it("rejects malformed metadata, corrupt and truncated compressed feeds", async () => {
    const body = deflateSync("<rss/>");
    for (const response of [
      new Response(body, { headers: { ...headers, "x-feed-hash": "" } }),
      new Response(body, { headers: { ...headers, "x-feed-status": "500" } }),
      new Response("broken", { headers }),
      new Response(body.subarray(0, -4), { headers }),
    ]) {
      globalThis.fetch = async () => response;
      await assert.rejects(
        fetchFeed(url, options),
        FeedRequestInternalException,
      );
    }
  });

  it("rejects missing feed-requests endpoints", async () => {
    const paths: string[] = [];
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      paths.push(new URL(input.toString()).pathname);
      return new Response("{}", { status: 404 });
    }) as typeof fetch;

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
      "/v1/feed-requests",
      "/v1/feed-requests/delivery-preview",
      "/v1/feed-requests/external-content",
    ]);
  });
});
