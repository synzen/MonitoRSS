export function resolvePremiumFeedIntervalSeconds(
  planIntervalSeconds: number,
  providerMinimumSeconds = 0,
  planPremiumMinimumSeconds = 0,
): number {
  return Math.max(planIntervalSeconds, providerMinimumSeconds, planPremiumMinimumSeconds);
}
