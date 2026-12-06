import type { RequestBudget } from "../../shared/types/request-budget";

const limits = {
  free: { daily: 10, burst: 3 },
  personal: { daily: 30, burst: 5 },
  team: { daily: 100, burst: 10 },
} as const;

export function resolvePremiumLookupBudget(
  tier: keyof typeof limits,
  key: string,
): RequestBudget {
  const policy = limits[tier];
  return {
    mode: "limited",
    key,
    limits: [
      { count: policy.daily, windowSeconds: 86400 },
      { count: policy.burst, windowSeconds: 60 },
    ],
  };
}
