import { FeedConnectionType } from "../types";
import { UserFeedConnectionTabSearchParam } from "./userFeedConnectionTabSearchParam";
import { UserFeedTabSearchParam } from "./userFeedTabSearchParam";

const getConnectionPathByType = (type: FeedConnectionType) => {
  switch (type) {
    case FeedConnectionType.DiscordChannel:
      return "/discord-channel-connections";
    default:
      return "";
  }
};

/**
 * Workspace scope uses a human-readable slug.
 * Personal-scope routes (no `workspaceSlug`) stay unprefixed so existing bookmarks survive.
 */
export type RouteScope = { workspaceSlug?: string };

const scopePrefix = (scope?: RouteScope) =>
  scope?.workspaceSlug ? `/workspaces/${scope.workspaceSlug}` : "";

export const pages = {
  checkout: (priceId: string, feeds?: { quantity: number; priceId: string }) =>
    `/paddle-checkout/${priceId}?${feeds ? `feeds=${feeds.quantity},${feeds.priceId}` : ""}`,
  messageBuilder: (data: {
    feedId: string;
    connectionType: FeedConnectionType;
    connectionId: string;
    scope: RouteScope | undefined;
  }) => `${pages.userFeedConnection(data)}/message-builder`,
  addFeeds: (scope: RouteScope | undefined) => `${scopePrefix(scope)}/add-feeds`,
  userSettings: () => "/settings",
  workspaceSettings: (workspaceSlug: string) => `/workspaces/${workspaceSlug}/settings`,
  workspaceBilling: (workspaceSlug: string, opts?: { feeds?: number }) => {
    const path = `/workspaces/${workspaceSlug}/settings/billing`;

    return opts?.feeds ? `${path}?feeds=${opts.feeds}` : path;
  },
  workspaceInvite: (inviteId: string) => `/invites/${inviteId}`,
  // Landing for the "this wasn't me, revert" link in the verified-email-changed
  // email. The signed revert token is carried in the `token` query parameter.
  revertVerifiedEmail: () => "/email-verification/revert",
  personalFeeds: () => pages.userFeeds(undefined),
  userFeeds: (scope: RouteScope | undefined) => `${scopePrefix(scope)}/feeds`,
  notFound: () => "/not-found",
  testPaddle: () => "/test-paddle",
  userFeed: (
    feedId: string,
    opts: { tab?: UserFeedTabSearchParam; new?: boolean; scope: RouteScope | undefined },
  ) => {
    let str = `${pages.userFeeds(opts.scope)}/${feedId}${opts.tab ?? ""}`;

    if (opts.tab && opts.new) {
      str += "&new=true";
    } else if (opts.new) {
      str += "?new=true";
    }

    return str;
  },
  userFeedConnection: (
    data: {
      feedId: string;
      connectionType: FeedConnectionType;
      connectionId: string;
      scope: RouteScope | undefined;
    },
    opts?: { tab?: UserFeedConnectionTabSearchParam },
  ) =>
    `${pages.userFeed(data.feedId, data)}${getConnectionPathByType(
      data.connectionType,
    )}/${data.connectionId}${opts?.tab ? opts.tab : ""}`,
  loginReddit: () => "/api/v1/reddit/login",
};
