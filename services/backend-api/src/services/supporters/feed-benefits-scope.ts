export type FeedBenefitsScope =
  | { scope: "personal"; discordUserId: string }
  | { scope: "workspace"; workspaceId: string };

export function getFeedBenefitsScope(
  workspaceId: string | undefined,
  discordUserId: string,
): FeedBenefitsScope {
  return workspaceId
    ? { scope: "workspace", workspaceId }
    : { scope: "personal", discordUserId };
}
