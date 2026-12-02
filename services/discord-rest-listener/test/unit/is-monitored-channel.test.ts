import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { isMonitoredChannel } from "../../src/utils/is-monitored-channel"

describe("monitored Discord channels", () => {
  it("matches only configured channel IDs in Discord routes", () => {
    const monitored = ["123", "456"]
    assert.equal(isMonitoredChannel("/channels/123/messages", monitored), true)
    assert.equal(isMonitoredChannel("/channels/456/messages?wait=true", monitored), true)
    assert.equal(isMonitoredChannel("/channels/1234/messages", monitored), false)
    assert.equal(isMonitoredChannel("/channels/789/messages", monitored), false)
    assert.equal(isMonitoredChannel("/webhooks/123/messages", monitored), false)
    assert.equal(isMonitoredChannel("/channels/123/messages", []), false)
  })
})
