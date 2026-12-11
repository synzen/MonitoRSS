import { randomUUID } from 'node:crypto'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { isMonitoredChannel } from './is-monitored-channel'

export function createMonitoredDeliveryMetrics(serviceName: string) {
  if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.OTEL_SDK_DISABLED === 'true') {
    return { recordSuccess: (_route: string, _channelIds: string[]) => {}, shutdown: async () => {} }
  }

  const provider = new MeterProvider({
    resource: resourceFromAttributes({
      'service.name': serviceName,
      'service.instance.id': randomUUID(),
    }),
    readers: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter() })],
  })
  const counter = provider.getMeter('monitorss.discord-rest').createCounter('monitorss.monitored.delivery.successes')
  counter.add(0)

  return {
    recordSuccess: (route: string, channelIds: string[]) => {
      const monitored = isMonitoredChannel(route, channelIds)
      if (monitored) counter.add(1)
    },
    shutdown: () => provider.shutdown(),
  }
}
