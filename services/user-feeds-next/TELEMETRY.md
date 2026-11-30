# Feed pipeline metrics and traces

The user-feeds service emits OTLP/HTTP metrics and sampled traces when
`OTEL_EXPORTER_OTLP_ENDPOINT` is set. The endpoint and `OTEL_EXPORTER_OTLP_HEADERS`
use the OpenTelemetry exporter configuration; the existing log exporter remains
independent. Set `OTEL_SDK_DISABLED=true` to disable this instrumentation.
`OTEL_SERVICE_NAME` overrides the default `monitorss-user-feeds-next-service`.

Tracing defaults to parent-based 5% sampling. Operators can override this with
`OTEL_TRACES_SAMPLER` and `OTEL_TRACES_SAMPLER_ARG`. Feed IDs are attached to
sampled `feed.process` spans, not metrics. Spans do not currently propagate
across RabbitMQ; `feed.fetch_and_parse` is a child of `feed.process` when invoked
inside a feed processing operation. Exported telemetry is flushed on normal
service shutdown.

All durations are seconds and use explicit histogram buckets. These signals are
measured in user-feeds, rather than in the feed-requests or Discord listener
services:

- `monitorss.feed.events`: feed handler completions by `outcome`. Success means
  the handler returned without throwing; feed fetch and parse errors may be
  handled normally and are counted separately below.
- `monitorss.feed.event.duration`: total feed handler time by the same outcome.
- `monitorss.feed.fetches` and `monitorss.feed.fetch.duration`: fetch **and parse**
  attempts by bounded result status. These include calls from the diagnostic API.
- `monitorss.delivery.results`: delivery result messages processed by outcome.
  This counts messages, not unique deliveries; retries may be counted again, and
  only messages reaching the user-feeds result handler are included.

The MonitoRSS Pipeline dashboard has an OpenTelemetry section. It remains empty
until the instrumented service runs with the OTLP endpoint configured and enough
metric samples have been ingested for a rate calculation. The Tempo panel contains
only sampled traces. Keep the existing log-based panels until the new signals are
validated in the target environment.
