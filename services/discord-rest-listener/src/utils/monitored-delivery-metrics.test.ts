import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createMonitoredDeliveryMetrics } from './monitored-delivery-metrics'

test('exports the monitored delivery counter with a bounded set of attributes', async () => {
  const requests: string[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      requests.push(Buffer.concat(chunks).toString())
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const previousEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${address.port}`

  try {
    const metric = createMonitoredDeliveryMetrics('discord-metrics-test')
    metric.recordSuccess('/channels/123/messages', ['123'])
    metric.recordSuccess('/channels/123/messages', ['123'])
    metric.recordSuccess('/channels/456/messages', ['123'])
    await metric.shutdown()
    const payload = JSON.parse(requests.join(''))
    const resource = payload.resourceMetrics[0]
    assert.ok(resource.resource.attributes.some((attribute: { key: string; value: { stringValue: string } }) =>
      attribute.key === 'service.name' && attribute.value.stringValue === 'discord-metrics-test'))
    const metricData = resource.scopeMetrics[0].metrics[0]
    assert.equal(metricData.name, 'monitorss.monitored.delivery.successes')
    assert.equal(Number(metricData.sum.dataPoints[0].asDouble ?? metricData.sum.dataPoints[0].asInt), 2)
    assert.deepEqual(metricData.sum.dataPoints[0].attributes ?? [], [])
  } finally {
    if (previousEndpoint === undefined) delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT
    else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = previousEndpoint
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
})
