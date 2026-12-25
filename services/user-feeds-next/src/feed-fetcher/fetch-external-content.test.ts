import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { fetchExternalContent } from "./fetch-external-content";

describe("external content fetch", () => {
  afterEach(() => mock.restoreAll());

  it("fetches through the feed-requests service", async () => {
    const request = mock.method(globalThis, "fetch", async (input) =>
      new Response(JSON.stringify(String(input).endsWith("network-policy") ? { enforced: true, cacheKey: "guarded" } : { body: "article", statusCode: 200 }), { status: 200 }),
    );
    const legacy = mock.fn(async () => ({ body: "legacy" }));
    assert.deepEqual(await fetchExternalContent("http://example.test/article", "http://service/v1/feed-requests", legacy), { body: "article", statusCode: 200 });
    assert.equal(request.mock.calls[1]?.arguments[0], "http://service/v1/feed-requests/external-content");
    assert.equal(legacy.mock.callCount(), 0);
  });

  it("preserves the previous fetch path when the policy is disabled", async () => {
    mock.method(globalThis, "fetch", async () => new Response('{"enforced":false,"cacheKey":"legacy"}', { status: 200 }));
    const legacy = mock.fn(async () => ({ body: "legacy" }));
    assert.deepEqual(await fetchExternalContent("http://example.test/article", "http://service/v1/feed-requests", legacy), { body: "legacy" });
    assert.equal(legacy.mock.callCount(), 1);
  });

  it("does not fall back to a direct request when the service lacks the endpoint", async () => {
    const request = mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }));
    const legacy = mock.fn(async () => ({ body: "legacy" }));
    assert.deepEqual(await fetchExternalContent("http://example.test/article", "http://service/v1/feed-requests", legacy), { body: null });
    assert.equal(request.mock.callCount(), 1);
    assert.equal(legacy.mock.callCount(), 0);
  });
});
