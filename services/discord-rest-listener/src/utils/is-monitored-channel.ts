export function isMonitoredChannel(route: string, channelIds: string[]): boolean {
  const match = /(?:^|\/)channels\/(\d+)(?:\/|\?|$)/.exec(route)
  return Boolean(match && channelIds.includes(match[1]))
}
