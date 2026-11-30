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
  let shutdownTelemetry = async () => {};
  let telemetryShutdown = false;

  try {
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${server.address().port}`;
    process.env.OTEL_TRACES_SAMPLER = "always_on";
    process.env.OTEL_SERVICE_NAME = "telemetry-test";
    ({ shutdownTelemetry } = require("../src/telemetry/index.ts"));
    const {
      observeFeedEvent,
      observeFetch,
      recordDeliveryResult,
    } = require("../src/telemetry/observe-feed-event.ts");
    const setupLogger = require("@monitorss/logger").default;
    const logger = setupLogger({ env: "production", otlp: {
      endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
      headers: "Authorization=Basic dGVzdA==",
      service: "telemetry-test",
    }});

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
    telemetryShutdown = true;

    const metrics = requests.find((request) => request.path === "/v1/metrics");
    const traces = requests.find((request) => request.path === "/v1/traces");
    const logs = requests.find((request) => request.path === "/v1/logs");
    assert.ok(metrics, "metrics were exported");
    assert.ok(traces, "traces were exported");
    assert.ok(logs, "the existing logger still exports logs");

    const metricData = JSON.parse(metrics.body).resourceMetrics.flatMap((resource) =>
      resource.scopeMetrics.flatMap((scope) => scope.metrics)
    );
    const metric = (name) => metricData.find((item) => item.name === name);
    const outcomes = (item) => {
      const points = item.sum?.dataPoints ?? item.histogram?.dataPoints ?? [];
      return points.flatMap((point) => point.attributes
        .filter((attribute) => attribute.key === "outcome")
        .map((attribute) => attribute.value.stringValue));
    };
    assert.ok(metric("monitorss.feed.events"));
    assert.ok(metric("monitorss.feed.event.duration"));
    assert.ok(metric("monitorss.feed.fetches"));
    assert.ok(metric("monitorss.feed.fetch.duration"));
    assert.ok(metric("monitorss.delivery.results"));
    assert.deepEqual(
      new Set(outcomes(metric("monitorss.feed.events"))),
      new Set(["success", "error"])
    );
    assert.deepEqual(
      new Set(outcomes(metric("monitorss.feed.fetches"))),
      new Set(["success", "fetch-error"])
    );
    assert.deepEqual(
      new Set(outcomes(metric("monitorss.delivery.results"))),
      new Set(["sent", "failed"])
    );

    const spans = JSON.parse(traces.body).resourceSpans.flatMap((resource) =>
      resource.scopeSpans.flatMap((scope) => scope.spans)
    );
    const attribute = (span, key) => span.attributes.find((item) => item.key === key)?.value.stringValue;
    const processSpan = spans.find((span) => span.name === "feed.process");
    const fetchSpan = spans.find((span) => span.name === "feed.fetch_and_parse" && span.parentSpanId);
    const failedProcessSpan = spans.find((span) =>
      span.name === "feed.process" && attribute(span, "monitorss.outcome") === "error"
    );
    assert.equal(fetchSpan.parentSpanId, processSpan.spanId);
    assert.equal(fetchSpan.traceId, processSpan.traceId);
    assert.ok(failedProcessSpan);
    assert.equal(failedProcessSpan.status.code, 2);
  } finally {
    try {
      if (!telemetryShutdown) await shutdownTelemetry();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});
