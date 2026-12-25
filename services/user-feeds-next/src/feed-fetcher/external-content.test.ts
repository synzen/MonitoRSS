import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fetchFeed, fetchFeedForDeliveryPreview } from "./feed-fetcher";

describe("external content requests", () => {
  it("uses the guarded endpoint for regular and delivery preview fetches", async () => {
    const paths: string[] = [];
    const server = createServer((request, response) => {
      paths.push(request.url || "");
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          requestStatus: "SUCCESS",
          response: { statusCode: 200, body: "page" },
        }),
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const options = {
        serviceHost: `http://127.0.0.1:${address.port}/v1/feed-requests`,
        requirePublicAddress: true,
      };
      await fetchFeed("https://example.com/", options);
      await fetchFeedForDeliveryPreview("https://example.com/", options);
      assert.deepEqual(paths, [
        "/v1/feed-requests/external-content",
        "/v1/feed-requests/external-content",
      ]);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
