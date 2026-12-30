import type { QueryClient } from "@tanstack/react-query";

export const invalidateMovedFeeds = async (queryClient: QueryClient, feedIds: string[]) => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["user-feeds"] }),
    ...feedIds.map((feedId) => queryClient.resetQueries({ queryKey: ["user-feed", { feedId }] })),
  ]);
};
