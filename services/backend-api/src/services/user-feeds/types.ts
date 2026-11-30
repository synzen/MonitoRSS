import type { Config } from "../../config";
import type {
  IUserFeed,
  IUserFeedRepository,
  IUserFeedFormatOptions,
  IUserFeedDateCheckOptions,
  IExternalFeedProperty,
  UserFeedListItemSharedManager,
} from "../../repositories/interfaces/user-feed.types";
import type {
  GetArticlesResponseRequestStatus,
  GetArticlesResponse,
  GetFeedArticlesFilterReturnType,
  CustomPlaceholder,
} from "../feed-handler/types";
import type { IUser } from "../../repositories/interfaces/user.types";
import type { IUserRepository } from "../../repositories/interfaces/user.types";
import type {
  UserFeedDisabledCode,
  UserFeedScheduleMode,
} from "../../repositories/shared/enums";
import type { FeedSchedule } from "../../shared/utils/scheduled-feed-computation";
import type { FeedsService } from "../feeds/feeds.service";
import type { FeedFetcherApiService } from "../feed-fetcher-api/feed-fetcher-api.service";
import type { FeedFetcherService } from "../feed-fetcher";
import type { FeedHandlerService } from "../feed-handler/feed-handler.service";
import type { SupportersService } from "../supporters/supporters.service";
import type { UsersService } from "../users/users.service";
import type { WorkspacesService } from "../../features/workspaces/workspaces.service";
import type { FeedCredentialsService } from "../feed-credentials/feed-credentials.service";

import type { IDiscordChannelConnection } from "../../repositories/interfaces/feed-connection.types";
import type {
  CreateDiscordChannelConnectionInput,
  UpdateDiscordChannelConnectionInput,
  CloneConnectionInput,
  CopySettingsInput,
  UserFeedTargetFeedSelectionType,
} from "../feed-connections-discord-channels/types";

export interface IFeedConnectionsDiscordChannelsService {
  deleteConnection(feedId: string, connectionId: string): Promise<void>;
  createDiscordChannelConnection(
    input: CreateDiscordChannelConnectionInput,
  ): Promise<IDiscordChannelConnection>;
  updateDiscordChannelConnection(
    feedId: string,
    connectionId: string,
    input: UpdateDiscordChannelConnectionInput,
  ): Promise<IDiscordChannelConnection>;
  cloneConnection(
    connection: IDiscordChannelConnection,
    input: CloneConnectionInput,
    userAccessToken: string,
    userDiscordUserId: string,
  ): Promise<{ ids: string[] }>;
  copySettings(
    userFeed: IUserFeed,
    sourceConnection: IDiscordChannelConnection,
    input: CopySettingsInput,
  ): Promise<void>;
}

// The slice of NotificationsService that workspace feed-limit enforcement
// dispatches to.
export interface IWorkspaceFeedLimitNotifier {
  sendWorkspaceFeedsDisabledDigest(input: {
    workspaceId: string;
    disabledFeeds: Array<{ id: string; title: string; url: string }>;
  }): Promise<void>;
}

export interface UserFeedsServiceDeps {
  config: Config;
  userFeedRepository: IUserFeedRepository;
  userRepository: IUserRepository;
  feedsService: FeedsService;
  supportersService: SupportersService;
  workspacesService: WorkspacesService;
  feedCredentialsService: FeedCredentialsService;
  feedFetcherApiService: FeedFetcherApiService;
  feedFetcherService: FeedFetcherService;
  feedHandlerService: FeedHandlerService;
  usersService: UsersService;
  notificationsService: IWorkspaceFeedLimitNotifier;
  publishMessage: (queue: string, message: unknown) => Promise<void>;
  feedConnectionsDiscordChannelsService: IFeedConnectionsDiscordChannelsService;
}

export interface UpdateFeedInput {
  title?: string;
  url?: string;
  disabledCode?: UserFeedDisabledCode | null;
  passingComparisons?: string[];
  blockingComparisons?: string[];
  formatOptions?: Partial<IUserFeedFormatOptions>;
  dateCheckOptions?: Partial<IUserFeedDateCheckOptions>;
  shareManageOptions?: {
    invites: Array<{ discordUserId: string }>;
  };
  userRefreshRateSeconds?: number | null;
  // Switching the scheduling mode. Scheduled requires `schedule` (validated by
  // the handler); interval unsets both schedule fields. userRefreshRateSeconds
  // is untouched by schedule changes so switching back to interval is lossless.
  scheduleMode?: UserFeedScheduleMode;
  schedule?: FeedSchedule | null;
  externalProperties?: IExternalFeedProperty[];
}

export enum GetUserFeedsInputSortKey {
  CreatedAtAscending = "createdAt",
  CreatedAtDescending = "-createdAt",
  TitleAscending = "title",
  TitleDescending = "-title",
  UrlAscending = "url",
  UrlDescending = "-url",
  ComputedStatusAscending = "computedStatus",
  ComputedStatusDescending = "-computedStatus",
  OwnedByUserAscending = "ownedByUser",
  OwnedByUserDescending = "-ownedByUser",
  RefreshRateAscending = "refreshRateSeconds",
  RefreshRateDescending = "-refreshRateSeconds",
}

export enum UserFeedComputedStatus {
  Ok = "OK",
  RequiresAttention = "REQUIRES_ATTENTION",
  ManuallyDisabled = "MANUALLY_DISABLED",
  FeedLimitExceeded = "FEED_LIMIT_EXCEEDED",
  Retrying = "RETRYING",
}

export interface GetUserFeedsInputFilters {
  disabledCodes?: (UserFeedDisabledCode | null)[];
  eligibleForBulkRetry?: boolean;
  connectionDisabledCodes?: (string | null)[];
  computedStatuses?: UserFeedComputedStatus[];
  ownedByUser?: boolean;
  hasConnections?: boolean;
}

export interface GetUserFeedsInput {
  limit?: number;
  offset?: number;
  search?: string;
  sort?: GetUserFeedsInputSortKey;
  filters?: GetUserFeedsInputFilters;
  // When set, lists this workspace's feeds instead of the user's personal feeds.
  // Caller verifies membership before passing it.
  workspaceId?: string;
}

export interface UserFeedListItem {
  id: string;
  title: string;
  url: string;
  inputUrl?: string;
  healthStatus: string;
  disabledCode?: UserFeedDisabledCode;
  createdAt: Date;
  computedStatus: UserFeedComputedStatus;
  legacyFeedId?: string;
  ownedByUser: boolean;
  refreshRateSeconds?: number;
  connectionCount: number;
  sharedManagers?: UserFeedListItemSharedManager[];
}

export interface CreateUserFeedInput {
  title?: string;
  url: string;
  sourceFeedId?: string;
  // When set, the feed is created under this workspace. Membership is verified in
  // addFeed.
  workspaceId?: string;
}

export interface ValidateFeedUrlOutput {
  resolvedToUrl: string | null;
  feedTitle?: string;
  premiumFeedUsage?: { used: number; limit: number };
}

export interface PreviewFeedByUrlArticle {
  title: string;
  date?: string;
  url?: string;
}

export interface PreviewFeedByUrlOutput {
  articles: PreviewFeedByUrlArticle[];
  requestStatus: GetArticlesResponseRequestStatus;
  responseStatusCode?: number;
}

export interface CheckUrlIsValidOutput {
  finalUrl: string;
  enableDateChecks: boolean;
  feedTitle?: string;
}

export interface GetFeedArticlePropertiesInput {
  feed: IUserFeed;
  url: string;
  customPlaceholders?: CustomPlaceholder[] | null;
  user?: IUser;
}

export interface GetFeedArticlePropertiesOutput {
  properties: string[];
  requestStatus: GetArticlesResponseRequestStatus;
}

export interface GetFeedArticlesInput {
  feed: IUserFeed;
  limit: number;
  url: string;
  random?: boolean;
  selectProperties?: string[];
  selectPropertyTypes?: string[];
  skip?: number;
  discordUserId: string;
  includeHtmlInErrors?: boolean;
  user?: IUser;
  filters?: {
    returnType: GetFeedArticlesFilterReturnType.IncludeEvaluationResults;
    expression?: Record<string, unknown>;
    search?: string;
  };
  formatter: {
    customPlaceholders?: CustomPlaceholder[] | null;
    externalProperties?: Array<{
      sourceField: string;
      label: string;
      cssSelector: string;
    }> | null;
    options: {
      stripImages: boolean;
      formatTables: boolean;
      dateFormat: string | undefined;
      dateTimezone: string | undefined;
      dateLocale: string | undefined;
      disableImageLinkPreviews: boolean;
    };
  };
}

export type GetFeedArticlesOutput = GetArticlesResponse["result"];

export enum UserFeedCopyableSetting {
  Connections = "connections",
  PassingComparisons = "passingComparisons",
  BlockingComparisons = "blockingComparisons",
  ExternalProperties = "externalProperties",
  RefreshRate = "refreshRate",
  DateChecks = "dateChecks",
  DatePlaceholderSettings = "datePlaceholderSettings",
}

export interface CopyUserFeedSettingsInput {
  targetFeedIds?: string[];
  settings: UserFeedCopyableSetting[];
  targetFeedSelectionType?: UserFeedTargetFeedSelectionType;
  targetFeedSearch?: string;
  targetFeedExcludeIds?: string[];
}
