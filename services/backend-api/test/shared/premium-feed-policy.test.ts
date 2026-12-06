import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { supporterSubscriptionsRoutes } from "../../src/features/supporter-subscriptions/supporter-subscriptions.routes";
import type { Container } from "../../src/container";

describe("premium feed policy snapshots", () => {
  it("reports effective plan intervals using the configured provider floor", async () => {
    const app = Fastify();
    app.decorateRequest("container", null);
    app.addHook("onRequest", async request => {
      request.container = {
        config: {
          BACKEND_API_PREMIUM_FEEDS_MIN_REFRESH_RATE_SECONDS: 172800,
          BACKEND_API_DEFAULT_REFRESH_RATE_MINUTES: 20,
        },
      } as unknown as Container;
    });
    await app.register(supporterSubscriptionsRoutes, { prefix: "/subscription-products" });
    try {
      const response = await app.inject({ method: "GET", url: "/subscription-products/premium-feed-policy" });
      assert.equal(response.statusCode, 200);
      const { data } = response.json();
      assert.equal(data.providerMinimumIntervalSeconds, 172800);
      assert.equal(data.freeMinimumIntervalSeconds, 172800);
      assert.equal(data.personalMinimumIntervalSeconds, 172800);
      assert.equal(data.workspaceMinimumIntervalSeconds, 172800);
    } finally {
      await app.close();
    }
  });

  it("reports distinct personal and workspace premium intervals", async () => {
    const app = Fastify();
    app.decorateRequest("container", null);
    app.addHook("onRequest", async request => {
      request.container = { config: {
        BACKEND_API_PREMIUM_FEEDS_MIN_REFRESH_RATE_SECONDS: 3600,
        BACKEND_API_DEFAULT_REFRESH_RATE_MINUTES: 20,
      } } as unknown as Container;
    });
    await app.register(supporterSubscriptionsRoutes, { prefix: "/subscription-products" });
    try {
      const response = await app.inject({ method: "GET", url: "/subscription-products/premium-feed-policy" });
      const { data } = response.json();
      assert.equal(data.personal.slots, 3);
      assert.equal(data.personalMinimumIntervalSeconds, 10800);
      assert.equal(data.workspaceMinimumIntervalSeconds, 3600);
    } finally {
      await app.close();
    }
  });

  it("generates client and landing snapshots and rejects drift", () => {
    const fixture = mkdtempSync(path.join(tmpdir(), "premium-policy-"));
    try {
      const scriptDir = path.join(fixture, "backend", "scripts");
      const sourceDir = path.join(fixture, "backend", "src", "shared");
      const landingDir = path.join(fixture, "landing");
      mkdirSync(scriptDir, { recursive: true });
      mkdirSync(sourceDir, { recursive: true });
      const script = readFileSync(path.resolve("scripts/sync-premium-feed-policy.cjs"));
      const source = readFileSync(path.resolve("src/shared/premium-feed-policy.json"));
      const scriptPath = path.join(scriptDir, "sync-premium-feed-policy.cjs");
      writeFileSync(scriptPath, script);
      writeFileSync(path.join(sourceDir, "premium-feed-policy.json"), source);

      execFileSync(process.execPath, [scriptPath, "--landing", landingDir]);
      const client = path.join(fixture, "backend", "client", "src", "shared", "premium-feed-policy.json");
      const landing = path.join(landingDir, "src", "data", "premium-feed-policy.json");
      assert.deepEqual(readFileSync(client), source);
      assert.deepEqual(readFileSync(landing), source);
      execFileSync(process.execPath, [scriptPath, "--check", "--landing", landingDir]);
      writeFileSync(landing, "{}\n");
      assert.throws(() => execFileSync(process.execPath, [scriptPath, "--check", "--landing", landingDir], { stdio: "pipe" }));
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});
