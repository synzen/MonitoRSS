import { metrics, trace, SpanStatusCode } from "@opentelemetry/api";

export async function observeFeedEvent<T>(operation: () => Promise<T>, feedId?: string): Promise<T> {
  const meter = metrics.getMeter("monitorss.user-feeds");
  const count = meter.createCounter("monitorss.feed.events", { description: "Feed events processed" });
  const duration = meter.createHistogram("monitorss.feed.event.duration", {
    description: "Time spent processing a feed event",
    unit: "s",
  });
  const tracer = trace.getTracer("monitorss.user-feeds");
  return tracer.startActiveSpan("feed.process", async (span) => {
    if (feedId) span.setAttribute("monitorss.feed.id", feedId);
    const start = performance.now();
    let outcome = "success";
    try {
      return await operation();
    } catch (error) {
      outcome = "error";
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      count.add(1, { outcome });
      duration.record((performance.now() - start) / 1000, { outcome });
      span.setAttribute("monitorss.outcome", outcome);
      span.end();
    }
  });
}

export async function observeFetch<T extends { status: "success" | "matched-hash" | "fetch-error" | "parse-error" }>(
  operation: () => Promise<T>
): Promise<T> {
  const meter = metrics.getMeter("monitorss.user-feeds");
  const count = meter.createCounter("monitorss.feed.fetches", { description: "Feed fetch and parse results" });
  const duration = meter.createHistogram("monitorss.feed.fetch.duration", { unit: "s" });
  return trace.getTracer("monitorss.user-feeds").startActiveSpan("feed.fetch_and_parse", async (span) => {
    const start = performance.now();
    let outcome: string = "error";
    try {
      const result = await operation();
      outcome = result.status;
      if (outcome === "fetch-error" || outcome === "parse-error") {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      return result;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      count.add(1, { outcome });
      duration.record((performance.now() - start) / 1000, { outcome });
      span.setAttribute("monitorss.outcome", outcome);
      span.end();
    }
  });
}

export function recordDeliveryResult(status: string): void {
  metrics.getMeter("monitorss.user-feeds")
    .createCounter("monitorss.delivery.results", { description: "Delivery results processed" })
    .add(1, { outcome: status });
}
