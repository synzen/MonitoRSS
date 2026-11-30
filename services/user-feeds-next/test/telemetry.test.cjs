const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

test("exports successful and failed feed processing metrics and spans", async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    const body = [];
    request.on("data", (chunk) => body.push(chunk));
    request.on("end", () => {
      requests.push({ path: request.url, body: Buffer.concat(body).toString() });
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${server.address().port}`;
  process.env.OTEL_TRACES_SAMPLER = "always_on";
  process.env.OTEL_SERVICE_NAME = "telemetry-test";
  const { shutdownTelemetry } = require("../dist/src/telemetry");
  const { observeFeedEvent, observeFetch, recordDeliveryResult } = require("../dist/src/telemetry/observe-feed-event");
  const setupLogger = require("@monitorss/logger").default;
  const logger = setupLogger({ env: "production", otlp: {
    endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
    headers: "Authorization=Basic dGVzdA==",
    service: "telemetry-test",
  }});

  try {
    assert.equal(await observeFeedEvent(async () => {
      assert.equal((await observeFetch(async () => ({ status: "success" }))).status, "success");
      return "ok";
    }), "ok");
    await assert.rejects(observeFeedEvent(async () => { throw new Error("failed"); }), /failed/);
    await observeFetch(async () => ({ status: "fetch-error" }));
    recordDeliveryResult("sent");
    recordDeliveryResult("failed");
    logger.info("existing log exporter still works");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await shutdownTelemetry();
    const metrics = requests.find((request) => request.path === "/v1/metrics");
    const traces = requests.find((request) => request.path === "/v1/traces");
    const logs = requests.find((request) => request.path === "/v1/logs");
    assert.ok(metrics, "metrics were exported");
    assert.ok(traces, "traces were exported");
    assert.ok(logs, "the existing logger still exports logs");
    assert.match(metrics.body, /monitorss.feed.events/);
    assert.match(metrics.body, /monitorss.feed.event.duration/);
    assert.match(metrics.body, /monitorss.feed.fetches/);
    assert.match(metrics.body, /monitorss.feed.fetch.duration/);
    assert.match(metrics.body, /monitorss.delivery.results/);
    assert.match(metrics.body, /success/);
    assert.match(metrics.body, /error/);
    assert.match(traces.body, /feed.process/);
    assert.match(traces.body, /feed.fetch_and_parse/);
    const spans = JSON.parse(traces.body).resourceSpans.flatMap((resource) =>
      resource.scopeSpans.flatMap((scope) => scope.spans)
    );
    const processSpan = spans.find((span) => span.name === "feed.process");
    const fetchSpan = spans.find((span) => span.name === "feed.fetch_and_parse" && span.parentSpanId);
    assert.equal(fetchSpan.parentSpanId, processSpan.spanId);
    assert.equal(fetchSpan.traceId, processSpan.traceId);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
