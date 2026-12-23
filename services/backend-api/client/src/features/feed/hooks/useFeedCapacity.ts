import { useFeedScope } from "../contexts/FeedScopeContext";

export const useFeedCapacity = ({
  feedCount,
  personalMaxFeeds,
}: {
  feedCount: number | undefined;
  personalMaxFeeds: number | undefined;
}) => {
  const { workspaceId, maxFeeds: workspaceMaxFeeds } = useFeedScope();
  const maxFeeds = workspaceId ? workspaceMaxFeeds : personalMaxFeeds;
  const remainingFeeds =
    maxFeeds === undefined || feedCount === undefined
      ? undefined
      : Math.max(0, maxFeeds - feedCount);

  return { maxFeeds, remainingFeeds, isAtLimit: remainingFeeds === 0 };
};
