import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { enrichExternalContent } from "./enrich-external-content";
import { MAX_ARTICLE_INJECTION_ARTICLE_COUNT } from "../../shared/constants";
import type { Article } from "../../articles/parser";

describe("enrichExternalContent", () => {
  const property = { sourceField: "link", label: "content", cssSelector: "p" };

  it("returns enriched articles without mutating the source", async () => {
    const articles: Article[] = [{ flattened: { id: "one", idHash: "hash", link: "https://example.com" }, raw: {} }];
    const result = await enrichExternalContent(articles, [property], async () => ({ body: "<p>content</p>" }), { mode: "preview" });
    assert.equal(result.articles[0]?.flattened["external::link::content0"], "<p>content</p>");
    assert.equal(articles[0]?.flattened["external::link::content0"], undefined);
    assert.deepEqual(result.errors, []);
  });

  it("returns fetch errors and leaves the source unchanged", async () => {
    const articles: Article[] = [{ flattened: { id: "one", idHash: "hash", link: "https://example.com", "external::link::content0": "old content" }, raw: {} }];
    const result = await enrichExternalContent(articles, [property], async () => ({ body: null }), { mode: "preview" });
    assert.equal(result.errors[0]?.errorType, "FETCH_FAILED");
    assert.equal(result.articles[0]?.flattened["external::link::content0"], undefined);
    assert.equal(articles[0]?.flattened["external::link::content0"], "old content");
  });

  it("preserves the delivery limit", async () => {
    const articles = Array.from({ length: MAX_ARTICLE_INJECTION_ARTICLE_COUNT + 1 }, (_, index) => ({ flattened: { id: String(index), idHash: String(index), link: "https://example.com" }, raw: {} }));
    const result = await enrichExternalContent(articles, [property], async () => { assert.fail("fetch should be skipped"); }, { mode: "delivery" });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.articles, articles);
  });
});
