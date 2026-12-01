import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

test("exports successful and failed feed processing metrics and spans", async () => {
  const requests: Array<{ path: string | undefined; body: string }> = [];
  const server = createServer((request, response) => {
    const body: Buffer[] = [];
    request.on("data", (chunk: Buffer) => body.push(chunk));
    request.on("end", () => {
      requests.push({ path: request.url, body: Buffer.concat(body).toString() });
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  let shutdownTelemetry = async () => {};
  let telemetryShutdown = false;

  try {
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${address.port}`;
    process.env.OTEL_TRACES_SAMPLER = "always_on";
    process.env.OTEL_SERVICE_NAME = "telemetry-test";
    ({ shutdownTelemetry } = await import("./index"));
    const { observeFeedEvent, observeFetch, recordDeliveryResult } = await import(
      "./observe-feed-event"
    );
    const { default: setupLogger } = await import("@monitorss/logger");
    const logger = setupLogger({
      env: "production",
      otlp: {
        endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
        headers: "Authorization=Basic dGVzdA==",
        service: "telemetry-test",
      },
    });

    assert.equal(
      await observeFeedEvent(async () => {
        assert.equal(
          (await observeFetch(async () => ({ status: "success" }))).status,
          "success"
        );
        return "ok";
      }),
      "ok"
    );
    await assert.rejects(
      observeFeedEvent(async () => {
        throw new Error("failed");
      }),
      /failed/
    );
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

    const metricData = JSON.parse(metrics.body).resourceMetrics.flatMap(
      (resource: any) =>
        resource.scopeMetrics.flatMap((scope: any) => scope.metrics)
    );
    const metric = (name: string) => metricData.find((item: any) => item.name === name);
    const outcomes = (item: any): string[] => {
      const points = item.sum?.dataPoints ?? item.histogram?.dataPoints ?? [];
      return points.flatMap((point: any) =>
        point.attributes
          .filter((attribute: any) => attribute.key === "outcome")
          .map((attribute: any) => attribute.value.stringValue)
      );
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

    const spans = JSON.parse(traces.body).resourceSpans.flatMap(
      (resource: any) =>
        resource.scopeSpans.flatMap((scope: any) => scope.spans)
    );
    const attribute = (span: any, key: string) =>
      span.attributes.find((item: any) => item.key === key)?.value.stringValue;
    const processSpan = spans.find((span: any) => span.name === "feed.process");
    const fetchSpan = spans.find(
      (span: any) => span.name === "feed.fetch_and_parse" && span.parentSpanId
    );
    const failedProcessSpan = spans.find(
      (span: any) =>
        span.name === "feed.process" &&
        attribute(span, "monitorss.outcome") === "error"
    );
    assert.ok(processSpan);
    assert.ok(fetchSpan);
    assert.equal(fetchSpan.parentSpanId, processSpan.spanId);
    assert.equal(fetchSpan.traceId, processSpan.traceId);
    assert.ok(failedProcessSpan);
    assert.equal(failedProcessSpan.status.code, 2);
  } finally {
    try {
      if (!telemetryShutdown) await shutdownTelemetry();
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  }
});
