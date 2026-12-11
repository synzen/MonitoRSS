import setupLogger from "@monitorss/logger";

const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
const otlpHeaders = process.env.OTEL_EXPORTER_OTLP_HEADERS;

const logger = setupLogger({
  env: process.env.NODE_ENV as string,
  enableDebugLogs: process.env.LOG_LEVEL === "debug",
  otlp:
    otlpEndpoint
      ? {
          endpoint: otlpEndpoint,
          headers: otlpHeaders,
          service:
            process.env.OTEL_SERVICE_NAME ||
            process.env.SERVICE_NAME ||
            "bot-presence",
        }
      : undefined,
});

export default logger;
