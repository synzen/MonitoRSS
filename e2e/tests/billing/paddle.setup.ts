import { expect, test as setup } from "@playwright/test";
import { writeFileSync } from "fs";
import { join } from "path";
import { startTunnel, stopTunnel } from "../../helpers/tunnel";
import {
  updateNotificationUrl,
  setNotificationTrafficSource,
} from "../../helpers/paddle-api";
import { instanceSuffix } from "../../helpers/instance";

const REQUIRED_ENV_VARS = [
  "BACKEND_API_PADDLE_KEY",
  "BACKEND_API_PADDLE_URL",
  "E2E_PADDLE_NOTIFICATION_SETTING_ID",
] as const;

const BACKEND_PORT = parseInt(
  process.env.E2E_BACKEND_URL?.match(/:(\d+)/)?.[1] || "8000",
  10,
);
const WEBHOOK_PATH = "/api/v1/subscription-products/paddle-webhook";
const TUNNEL_READY_TIMEOUT_MS = 8 * 60_000;
const PADDLE_STATE_PATH = join(
  process.cwd(),
  `.paddle-state${instanceSuffix}.json`,
);

setup("start tunnel and configure Paddle", async () => {
  setup.setTimeout(TUNNEL_READY_TIMEOUT_MS + 60_000);

  const missing = REQUIRED_ENV_VARS.filter((v) => !process.env[v]);
  if (missing.length > 0) {
    throw new Error(
      `Missing env vars for Paddle tests: ${missing.join(", ")}. ` +
        "Add them to e2e/.env or export them in your shell.",
    );
  }

  const tunnelUrl = await startTunnel(BACKEND_PORT);
  const healthUrl = new URL("/api/v1/health", tunnelUrl);

  // Cloudflared prints the assigned URL before its public DNS and route are ready.
  await expect
    .poll(
      async () => {
        try {
          const response = await fetch(healthUrl, {
            signal: AbortSignal.timeout(5_000),
          });
          return response.ok
            ? await response.json()
            : `HTTP ${response.status}`;
        } catch (error) {
          return error instanceof Error
            ? String(error.cause ?? error)
            : String(error);
        }
      },
      {
        message: "The public Paddle webhook tunnel must reach the backend",
        timeout: TUNNEL_READY_TIMEOUT_MS,
        intervals: [5_000],
      },
    )
    .toEqual({ ok: 1 })
    .catch(async (error) => {
      await stopTunnel();
      throw error;
    });

  await updateNotificationUrl(`${tunnelUrl}${WEBHOOK_PATH}`);
  // Deliver simulation webhooks (not just live platform traffic) for the whole
  // run, so parallel tests don't each have to toggle this shared global.
  await setNotificationTrafficSource("all");

  writeFileSync(
    PADDLE_STATE_PATH,
    JSON.stringify({ tunnelUrl, cancelledIds: [] }, null, 2),
  );

  console.log("Paddle E2E setup complete");
});
