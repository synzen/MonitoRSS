import { createContext, useContext } from "react";

export interface FeedScope {
  workspaceId?: string;
  workspaceSlug?: string;
  workspaceName?: string;
  maxFeeds?: number;
  maxDailyArticles?: number;
  feedFeatures?: {
    allowWebhooks: boolean;
    allowCustomPlaceholders: boolean;
    allowExternalProperties: boolean;
  };
  workspaceDormant?: boolean;
  redditConnection?: {
    status: "ACTIVE" | "REVOKED";
    connectedByUserId?: string;
    connectedByDiscordUserId?: string | null;
  } | null;
  refreshRedditConnection?: () => void;
}

const FeedScopeContext = createContext<FeedScope>({});

export const FeedScopeProvider = FeedScopeContext.Provider;

export const useFeedScope = () => useContext(FeedScopeContext);
