import { describe, expect, it } from "vitest";
import { getPremiumProfileSearchHint, getPremiumProfileUrl } from "./PlatformHint";

const hint = {
  name: "Example", keywords: ["example", "sample"], hosts: ["example.test"],
  postPathPrefixes: ["/post/"], postPathContains: ["/item/"],
  description: "Paste a profile link:", example: "https://example.test/profile",
};

describe("discovery metadata", () => {
  it("matches configured search aliases without hardcoded platforms", () => {
    expect(getPremiumProfileSearchHint(" SAMPLE ", [hint])).toEqual(hint);
    expect(getPremiumProfileSearchHint("other", [hint])).toBeNull();
    expect(getPremiumProfileSearchHint("sample", [])).toBeNull();
  });

  it("distinguishes profiles from posts using the supplied rules", () => {
    expect(getPremiumProfileUrl("https://www.example.test/user", [hint])?.isPost).toBe(false);
    expect(getPremiumProfileUrl("https://example.test/post/123", [hint])?.isPost).toBe(true);
    expect(getPremiumProfileUrl("https://example.test/user/item/123", [hint])?.isPost).toBe(true);
    expect(getPremiumProfileUrl("https://elsewhere.test/user", [hint])).toBeNull();
  });
});
