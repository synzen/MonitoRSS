import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolvePremiumLookupBudget } from "./premium-lookup-policy";

describe("premium lookup policy", () => {
  it("resolves the account's allowance for each plan", () => {
    for (const [tier, daily, burst] of [
      ["free", 10, 3],
      ["personal", 30, 5],
      ["team", 100, 10],
    ] as const) {
      assert.deepEqual(resolvePremiumLookupBudget(tier, "account:1"), {
        mode: "limited",
        key: "account:1",
        limits: [
          { count: daily, windowSeconds: 86400 },
          { count: burst, windowSeconds: 60 },
        ],
      });
    }
  });
});
