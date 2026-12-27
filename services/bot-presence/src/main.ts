import { loadConfig } from "./config";
import { createDiscordClient } from "./discord-client";
import logger from "./logger";

async function main() {
  logger.info("Starting app...");

  const config = loadConfig();
  const discord = await createDiscordClient(config);

  logger.info("Running");

  let shuttingDown = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info(`Received ${signal}, shutting down...`);

    discord.destroy();

    process.exit(0);
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main();
