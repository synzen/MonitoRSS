import policy from "./premium-feed-policy.json";
import { useQuery } from "@tanstack/react-query";

export const formatPremiumRefreshLabel = (seconds: number): string => {
  if (seconds === 86400) return "Checked daily";
  if (seconds === 3600) return "Checked about hourly";
  if (seconds > 0 && seconds % 86400 === 0) return `Checked every ${seconds / 86400} days`;
  if (seconds > 0 && seconds % 3600 === 0) return `Checked about every ${seconds / 3600} hours`;
  if (seconds > 0 && seconds % 60 === 0) return `Checked about every ${seconds / 60} minutes`;
  return `Checked about every ${seconds} seconds`;
};

export const PAID_PREMIUM_REFRESH_LABEL = formatPremiumRefreshLabel(
  Math.max(
    policy.paidPlanMinimumIntervalSeconds,
    policy.defaultProviderMinimumIntervalSeconds,
  ),
);

export const usePremiumFeedRefreshLabels = () => {
  const { data: intervals } = useQuery({
    queryKey: ["premium-feed-provider-minimum"],
    queryFn: async () => {
      const response = await fetch("/api/v1/subscription-products/premium-feed-policy");
      if (!response.ok) throw new Error("Could not load premium feed policy");
      const result = await response.json();
      const free: unknown = result?.data?.freeMinimumIntervalSeconds;
      const paid: unknown = result?.data?.personalMinimumIntervalSeconds;
      if (
        typeof free !== "number" || !Number.isFinite(free) || free < 0 ||
        typeof paid !== "number" || !Number.isFinite(paid) || paid < 0
      ) {
        throw new Error("Invalid premium feed policy");
      }
      return { free, paid };
    },
    retry: false,
    staleTime: 300000,
  });

  return {
    free: intervals === undefined ? undefined : formatPremiumRefreshLabel(intervals.free),
    paid: intervals === undefined ? undefined : formatPremiumRefreshLabel(intervals.paid),
  };
};
