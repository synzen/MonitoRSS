import {
  UserExternalCredentialType,
  FeedConnectionDisabledCode,
  UserFeedDisabledCode,
  UserFeedHealthStatus,
  UserFeedManagerInviteType,
  UserFeedManagerStatus,
  UserFeedScheduleMode,
} from "../shared/enums";
import type { IFeedConnections } from "./feed-connection.types";
import type { FeedSchedule } from "../../shared/utils/scheduled-feed-computation";
import type { SlotWindow } from "../../shared/types/slot-window.types";

// UserFeedUser
export interface IUserFeedUser {
  id?: string;
  discordUserId: string;
}

// UserFeedFormatOptions
export interface IUserFeedFormatOptions {
  dateFormat?: string;
  dateTimezone?: string;
  dateLocale?: string;
}

// UserFeedDateCheckOptions
export interface IUserFeedDateCheckOptions {
  oldArticleDateDiffMsThreshold?: number;
}

// ExternalFeedProperty
export interface IExternalFeedProperty {
  id: string;
  sourceField: string;
  cssSelector: string;
  label: string;
}

// UserFeedShareInviteConnection
export interface IUserFeedShareInviteConnection {
  connectionId: string;
}

// UserFeedUserShareManageUser
export interface IUserFeedUserShareManageUser {
  id: string;
  type: UserFeedManagerInviteType;
  discordUserId: string;
  status: UserFeedManagerStatus;
  connections?: IUserFeedShareInviteConnection[];
  connectionRestricted?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// UserFeedShareManageOptions
export interface IUserFeedShareManageOptions {
  invites: IUserFeedUserShareManageUser[];
}

// UserFeed
export interface IUserFeed {
  id: string;
  title: string;
  inputUrl?: string;
  url: string;
  disabledCode?: UserFeedDisabledCode;
  passingComparisons?: string[];
  blockingComparisons?: string[];
  externalProperties?: IExternalFeedProperty[];
  healthStatus: UserFeedHealthStatus;
  connections: IFeedConnections;
  user: IUserFeedUser;
  workspaceId?: string;
  formatOptions?: IUserFeedFormatOptions;
  dateCheckOptions?: IUserFeedDateCheckOptions;
  shareManageOptions?: IUserFeedShareManageOptions;
  legacyFeedId?: string;
  refreshRateSeconds?: number;
  // Set when the platform provider meters the feed fetch. Absence means the
  // feed follows the regular plan refresh rate; true applies the provider floor.
  isMeteredPlatformFeed?: boolean;
  maxDailyArticles?: number;
  userRefreshRateSeconds?: number;
  slotOffsetMs?: number;
  // Clock-time scheduling (ADR-009). scheduleMode is absent on documents
  // written before the feature; absence means interval.
  scheduleMode?: UserFeedScheduleMode;
  schedule?: FeedSchedule;
  lastScheduledFiredAt?: Date;
  debug?: boolean;
  feedRequestLookupKey?: string;
  lastManualRequestAt?: Date;
  recoveryStartedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface LookupKeyOperation {
  feedId: string;
  action: "set" | "unset";
  lookupKey?: string;
}

export interface UserFeedForNotification {
  id: string;
  title: string;
  url: string;
  user: IUserFeedUser;
  workspaceId?: string;
  shareManageOptions?: IUserFeedShareManageOptions;
}

export interface AddConnectionToInviteOperation {
  feedId: string;
  discordUserId: string;
  connectionId: string;
}

export interface RemoveConnectionsFromInvitesInput {
  feedId: string;
  connectionIds: string[];
}

export interface UserFeedForSlotOffsetMigration {
  id: string;
  url: string;
  effectiveRefreshRateSeconds: number;
}

export interface SlotOffsetUpdateOperation {
  feedId: string;
  slotOffsetMs: number;
}

export interface UserFeedForUserIdMigration {
  id: string;
  userDiscordUserId: string;
}

export interface UserIdUpdateOperation {
  feedId: string;
  userId: string;
}

export type CustomPlaceholderStepTransform = (
  step: Record<string, unknown>,
) => Record<string, unknown>;

export interface CreateUserFeedInput {
  title: string;
  url: string;
  user: { id: string; discordUserId: string };
  workspaceId?: string;
  inputUrl?: string;
  connections?: IFeedConnections;
  feedRequestLookupKey?: string;
  createdAt?: Date;
  refreshRateSeconds?: number;
  isMeteredPlatformFeed?: boolean;
  slotOffsetMs?: number;
  maxDailyArticles?: number;
  dateCheckOptions?: IUserFeedDateCheckOptions;
  shareManageOptions?: {
    invites: Array<{
      discordUserId: string;
      type?: UserFeedManagerInviteType;
      status?: UserFeedManagerStatus;
      connections?: Array<{ connectionId: string }>;
    }>;
  };
  passingComparisons?: string[];
  blockingComparisons?: string[];
  externalProperties?: IExternalFeedProperty[];
  formatOptions?: IUserFeedFormatOptions;
  userRefreshRateSeconds?: number;
}

export type WebhookEnforcementTarget =
  | { type: "all-users"; supporterDiscordUserIds: string[] }
  | { type: "single-user"; discordUserId: string; allowWebhooks: boolean };

export type RefreshRateEnforcementTarget =
  | {
      type: "all-users";
      supporterLimits: Array<{
        discordUserId: string;
        refreshRateSeconds: number;
      }>;
    }
  | {
      type: "single-user";
      discordUserId: string;
      refreshRateSeconds: number;
    };

export enum UserFeedComputedStatus {
  Ok = "OK",
  RequiresAttention = "REQUIRES_ATTENTION",
  ManuallyDisabled = "MANUALLY_DISABLED",
  FeedLimitExceeded = "FEED_LIMIT_EXCEEDED",
  Retrying = "RETRYING",
}

export interface UserFeedListingFilters {
  disabledCodes?: (UserFeedDisabledCode | null)[];
  eligibleForBulkRetry?: boolean;
  connectionDisabledCodes?: (string | null)[];
  computedStatuses?: UserFeedComputedStatus[];
  ownedByUser?: boolean;
  hasConnections?: boolean;
}

export interface UserFeedListingInput {
  discordUserId: string;
  /**
   * Workspace scope. When set, the listing returns only feeds associated with
   * this workspace (membership is verified by the caller). When absent, the
   * listing returns the user's personal feeds (those with no workspaceId).
   */
  workspaceId?: string;
  limit?: number;
  offset?: number;
  search?: string;
  sort?: string;
  filters?: UserFeedListingFilters;
}

// A minimal descriptor of an accepted co-manager on a feed, surfaced in the
// listing so the personal->workspace conversion dialog can warn that sharing
// does not carry into a workspace. Only accepted invites are included (pending
// ones grant no access yet), and the full invites array is never exposed.
export interface UserFeedListItemSharedManager {
  discordUserId: string;
  // True only when the invite is scoped to a strict subset of the feed's
  // connections (genuinely channel-limited access, which has no workspace
  // equivalent). False when the invite covers the whole feed.
  connectionScoped: boolean;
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

export interface UserFeedLimitEnforcementResult {
  discordUserId: string;
  disabledFeedIds: string[];
  enabledFeedIds: string[];
}

export type UserFeedLimitEnforcementQuery =
  | { type: "include"; discordUserIds: string[] }
  | { type: "exclude"; discordUserIds: string[] };

export interface WorkspaceFeedLimitEnforcementResult {
  workspaceId: string;
  disabledFeedIds: string[];
  enabledFeedIds: string[];
}

export type WorkspaceFeedLimitEnforcementQuery =
  | { type: "include"; workspaceIds: string[] }
  | { type: "all" };

export type WorkspaceWebhookEnforcementTarget =
  | { type: "all-workspaces"; webhookAllowedWorkspaceIds: string[] }
  | { type: "single-workspace"; workspaceId: string; allowWebhooks: boolean };

export type WorkspaceRefreshRateEnforcementTarget =
  | { type: "all-workspaces"; fastRateWorkspaceIds: string[] }
  | {
      type: "single-workspace";
      workspaceId: string;
      refreshRateSeconds: number;
    };

export interface WorkspaceRefreshRateSyncInput {
  workspaceLimits: Array<{
    workspaceIds: string[];
    refreshRateSeconds: number;
  }>;
  // Metered platform feeds never sync below this rate.
  premiumFloorSeconds: number;
}

export interface WorkspaceMaxDailyArticlesSyncInput {
  workspaceLimits: Array<{
    workspaceIds: string[];
    maxDailyArticles: number;
  }>;
}

export interface CloneConnectionToFeedsInput {
  ownerDiscordUserId: string;
  target:
    | { type: "selected"; feedIds: string[] }
    | { type: "all"; search?: string; excludeFeedIds?: string[] };
  connectionData: Record<string, unknown>;
}

export interface CloneUserFeedInput {
  sourceFeed: IUserFeed;
  overrides: {
    title?: string;
    url: string;
    inputUrl?: string;
    workspaceId?: string;
    // Metered-feed floors are applied by the service when the clone targets a
    // metered platform URL.
    refreshRateSeconds?: number;
    userRefreshRateSeconds?: number | null;
    isMeteredPlatformFeed?: boolean;
    // Reddit clones mint a fresh key: their fetches carry the owner's grant
    // through the per-feed credentialed lookup path.
    feedRequestLookupKey?: string;
  };
}

export interface CloneConnectionToFeedsResult {
  feedIdToConnectionId: Array<{ feedId: string; connectionId: string }>;
}

export interface UserFeedForBulkOperation {
  id: string;
  discordUserId: string;
}

export interface UserFeedWithConnections {
  id: string;
  connections: IFeedConnections;
}

export interface CopySettingsTarget {
  type: "selected" | "all";
  feedIds?: string[];
  search?: string;
  excludeFeedId: string;
  excludeFeedIds?: string[];
  ownerDiscordUserId: string;
}

export type CopyableSettings = Partial<
  Pick<
    IUserFeed,
    | "passingComparisons"
    | "blockingComparisons"
    | "externalProperties"
    | "dateCheckOptions"
    | "formatOptions"
    | "connections"
  >
> & {
  userRefreshRateSeconds?: number | null;
};

export interface CopySettingsToFeedsInput {
  target: CopySettingsTarget;
  settings: CopyableSettings;
}

export interface AddInviteToFeedInput {
  discordUserId: string;
  type: UserFeedManagerInviteType;
  status: UserFeedManagerStatus;
  connections?: Array<{ connectionId: string }>;
}

export interface UpdateInviteRepoInput {
  status?: UserFeedManagerStatus;
  connections?: Array<{ connectionId: string }> | null;
}

export interface UserFeedForPendingInvites {
  id: string;
  title: string;
  url: string;
  user: { discordUserId: string };
  shareManageOptions: IUserFeedShareManageOptions;
}

export interface ScheduledFeedUrl {
  url: string;
  isMeteredPlatformFeed?: boolean;
}

// Per-feed targets for the workspace bulk retry (ADR-011): one entry per
// expired feed; the emitter dedupes resolved URLs and publishes forced
// fetch batches grouped by refresh rate.
export interface BulkRetryableFeed {
  url: string;
  feedRequestLookupKey: string | null;
  refreshRateSeconds: number;
  users: ScheduledFeedWithLookupKey['users'];
  workspaces: ScheduledFeedWithLookupKey['workspaces'];
}

export interface ScheduledFeedWithLookupKey {
  url: string;
  isMeteredPlatformFeed?: boolean;
  feedRequestLookupKey?: string;
  workspaceId?: string;
  users: Array<{
    externalCredentials?: Array<{
      type: UserExternalCredentialType;
      data: Record<string, string>;
    }>;
  }>;
  workspaces: Array<{
    externalCredentials?: Array<{
      type: UserExternalCredentialType;
      data: Record<string, string>;
    }>;
  }>;
}

// A scheduled-mode feed as handed to the schedule emitter's clock branch. The
// due selection (timezone matching, catch-up, spreading) is computed from this
// shape by scheduled-feed-computation.
export interface ScheduledFeedForClockScheduling {
  id: string;
  url: string;
  isMeteredPlatformFeed?: boolean;
  // Set when the stored plan/provider floor is at least one day.
  minimumIntervalSeconds?: number;
  schedule: FeedSchedule;
  // Epoch ms of the last delivered scheduled occurrence; feeds already fired
  // for an occurrence are skipped by the emitter.
  lastScheduledFiredAt?: number;
  feedRequestLookupKey?: string;
  workspaceId?: string;
  users: Array<{
    externalCredentials?: Array<{
      type: UserExternalCredentialType;
      data: Record<string, string>;
    }>;
  }>;
  workspaces: Array<{
    externalCredentials?: Array<{
      type: UserExternalCredentialType;
      data: Record<string, string>;
    }>;
  }>;
}

export interface FeedForSlotOffsetRecalculation {
  id: string;
  url: string;
  refreshRateSeconds?: number;
  userRefreshRateSeconds?: number;
  isMeteredPlatformFeed?: boolean;
}

export interface RefreshRateSyncInput {
  supporterLimits: Array<{
    discordUserIds: string[];
    refreshRateSeconds: number;
  }>;
  defaultRefreshRateSeconds: number;
  // Metered platform feeds never sync below this rate.
  premiumFloorSeconds: number;
  // Free personal premium feeds use a separate daily floor.
  defaultPremiumFloorSeconds?: number;
  supporterPremiumFloorSeconds?: number;
}

export interface MaxDailyArticlesSyncInput {
  supporterLimits: Array<{
    discordUserIds: string[];
    maxDailyArticles: number;
  }>;
  defaultMaxDailyArticles: number;
}

export interface UserForDelivery {
  externalCredentials?: Array<{
    type: string;
    data: Record<string, string>;
  }>;
  preferences?: {
    dateFormat?: string;
    dateTimezone?: string;
    dateLocale?: string;
  };
}

export interface WorkspaceForDelivery {
  externalCredentials?: Array<{
    type: string;
    data: Record<string, string>;
  }>;
}

export interface UserFeedForDelivery {
  id: string;
  url: string;
  debug?: boolean;
  maxDailyArticles?: number;
  connections: IFeedConnections;
  passingComparisons?: string[];
  blockingComparisons?: string[];
  formatOptions?: IUserFeedFormatOptions;
  externalProperties?: IExternalFeedProperty[];
  dateCheckOptions?: IUserFeedDateCheckOptions;
  feedRequestLookupKey?: string;
  // Present on feeds resolved by the scheduled-trigger fan-out; used to check
  // the feed is due for the trigger's occurrence.
  schedule?: FeedSchedule;
  workspaceId?: string;
  user: {
    discordUserId: string;
  };
  users: Array<UserForDelivery>;
  workspaces: Array<WorkspaceForDelivery>;
}

// Thrown inside the create transaction to abort it (rolling back the insert)
// when over limit; the service rethrows it as FeedLimitReachedException.
export class FeedLimitExceededError extends Error {
  constructor() {
    super("Feed limit exceeded");
    this.name = "FeedLimitExceededError";
  }
}

export class PersonalFeedMoveInvalidSelectionError extends Error {
  constructor() {
    super("Selected feeds must all be owned personal feeds");
    this.name = "PersonalFeedMoveInvalidSelectionError";
  }
}

export class PersonalFeedMoveCapacityExceededError extends Error {
  constructor() {
    super("Moving the selected feeds would exceed workspace capacity");
    this.name = "PersonalFeedMoveCapacityExceededError";
  }
}

export class PersonalFeedMoveWorkspaceNotFoundError extends Error {
  constructor() {
    super("The destination workspace does not exist");
    this.name = "PersonalFeedMoveWorkspaceNotFoundError";
  }
}

export interface PersonalFeedMoveReceipt {
  discordUserId: string;
  workspaceId: string;
  feeds: Array<{
    id: string;
    shareManageOptions?: IUserFeedShareManageOptions;
    disabledCode?: UserFeedDisabledCode;
  }>;
}

export class PersonalFeedMoveFeedMissingError extends Error {
  constructor() {
    super("One or more selected feeds no longer exist");
    this.name = "PersonalFeedMoveFeedMissingError";
  }
}

export class PersonalFeedMoveOwnershipChangedError extends Error {
  constructor() {
    super("One or more selected feeds are no longer owned personal feeds");
    this.name = "PersonalFeedMoveOwnershipChangedError";
  }
}

export interface MovePersonalFeedsToWorkspaceInput {
  feedIds: string[];
  discordUserId: string;
  workspaceId: string;
  maxWorkspaceFeeds: number;
}

export type FeedLimitScope =
  | { scope: "workspace"; workspaceId: string; maxFeeds: number }
  | { scope: "personal"; discordUserId: string; maxFeeds: number };

export interface IUserFeedRepository {
  create(input: CreateUserFeedInput): Promise<IUserFeed>;
  createWithLimitEnforcement(
    input: CreateUserFeedInput,
    limit: FeedLimitScope,
  ): Promise<IUserFeed>;
  cloneWithLimitEnforcement(
    input: CloneUserFeedInput,
    limit: FeedLimitScope,
  ): Promise<IUserFeed>;
  findById(id: string): Promise<IUserFeed | null>;
  deleteAll(): Promise<void>;
  bulkUpdateLookupKeys(operations: LookupKeyOperation[]): Promise<void>;
  findByIdsForNotification(ids: string[]): Promise<UserFeedForNotification[]>;
  bulkAddConnectionsToInvites(
    operations: AddConnectionToInviteOperation[],
  ): Promise<void>;
  removeConnectionsFromInvites(
    input: RemoveConnectionsFromInvitesInput,
  ): Promise<void>;
  filterFeedIdsByOwnership(
    feedIds: string[],
    discordUserId: string,
    myWorkspaceIds?: string[],
  ): Promise<string[]>;

  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { new?: boolean },
  ): Promise<IUserFeed | null>;

  updateWithConnectionFilter(
    feedId: string,
    connectionId: string,
    update: Record<string, unknown>,
  ): Promise<IUserFeed | null>;

  countByWebhookId(webhookId: string): Promise<number>;

  findOneByWebhookId(webhookId: string): Promise<IUserFeed | null>;

  // Listing methods
  getUserFeedsListing(input: UserFeedListingInput): Promise<UserFeedListItem[]>;
  getUserFeedsCount(
    input: Omit<UserFeedListingInput, "limit" | "offset" | "sort">,
  ): Promise<number>;
  getPremiumFeedCount(
    input: Pick<UserFeedListingInput, "discordUserId" | "workspaceId">,
  ): Promise<number>;
  findFeedIdsByFilters(
    input: UserFeedListingInput,
  ): Promise<string[]>;

  // CRUD methods for UserFeedsService
  countByOwnership(discordUserId: string): Promise<number>;
  countByWorkspace(workspaceId: string): Promise<number>;
  findIdsByWorkspace(workspaceId: string): Promise<string[]>;
  // Ids of personal feeds (no workspaceId) the user owns directly, excluding
  // feeds they only co-manage via an invite. Used by account erasure.
  findPersonalFeedIdsByOwner(discordUserId: string): Promise<string[]>;
  // Removes the user from every feed's co-manage invites list, across all
  // feeds where they appear as an invitee. Used by account erasure.
  removeInvitesForUser(discordUserId: string): Promise<void>;
  countByOwnershipExcludingDisabled(
    discordUserId: string,
    excludeDisabledCodes: UserFeedDisabledCode[],
  ): Promise<number>;
  countByWorkspaceExcludingDisabled(
    workspaceId: string,
    excludeDisabledCodes: UserFeedDisabledCode[],
  ): Promise<number>;
  findOldestWorkspaceFeeds(
    workspaceId: string,
    limit: number,
    excludeDisabledCodes: UserFeedDisabledCode[],
  ): Promise<Array<{ id: string; title: string; url: string; createdAt: Date }>>;
  findByUrls(discordUserId: string, urls: string[]): Promise<{ url: string }[]>;
  // Urls of the user's personal feeds (no workspaceId) they own directly.
  // Used by platform-feed allowance counting.
  findPersonalFeedUrlsByOwner(
    discordUserId: string,
  ): Promise<Array<{ url: string }>>;
  findWorkspaceFeedUrls(workspaceId: string): Promise<Array<{ url: string }>>;
  // Id + url of every feed a copy-settings operation targets, resolved with
  // the same filter copySettingsToFeeds applies.
  findFeedUrlsForCopyTarget(
    target: CopySettingsTarget,
  ): Promise<
    Array<{
      id: string;
      url: string;
      discordUserId?: string;
      workspaceId?: string;
    }>
  >;
  findByIdAndOwnership(
    id: string,
    discordUserId: string,
    myWorkspaceIds?: string[],
  ): Promise<IUserFeed | null>;
  findByIdAndCreator(
    id: string,
    discordUserId: string,
  ): Promise<IUserFeed | null>;
  updateById(
    id: string,
    update: Record<string, unknown>,
  ): Promise<IUserFeed | null>;
  deleteById(id: string): Promise<IUserFeed | null>;
  deleteByIds(ids: string[]): Promise<number>;
  updateManyByFilter(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ): Promise<number>;
  areAllValidIds(ids: string[]): boolean;
  countByIds(ids: string[]): Promise<number>;
  findByIds(ids: string[]): Promise<IUserFeed[]>;
  movePersonalFeedsToWorkspace(
    input: MovePersonalFeedsToWorkspaceInput,
  ): Promise<PersonalFeedMoveReceipt>;
  restorePersonalFeedsFromWorkspace(
    receipt: PersonalFeedMoveReceipt,
  ): Promise<void>;
  findEligibleFeedsForDisable(
    feedIds: string[],
    eligibleDisabledCodes: UserFeedDisabledCode[],
  ): Promise<UserFeedForBulkOperation[]>;
  findEligibleFeedsForEnable(
    feedIds: string[],
  ): Promise<UserFeedForBulkOperation[]>;
  findDiscordUserIdsByFeedIds(feedIds: string[]): Promise<string[]>;
  findWorkspaceIdsByFeedIds(feedIds: string[]): Promise<string[]>;
  getFeedsGroupedByUserForLimitEnforcement(
    query: UserFeedLimitEnforcementQuery,
  ): AsyncIterable<UserFeedLimitEnforcementResult>;
  getFeedsGroupedByWorkspaceForLimitEnforcement(
    query: WorkspaceFeedLimitEnforcementQuery,
  ): AsyncIterable<WorkspaceFeedLimitEnforcementResult>;
  getDistinctWorkspaceIdsWithFeeds(): Promise<string[]>;
  enforceWorkspaceWebhookConnections(
    target: WorkspaceWebhookEnforcementTarget,
  ): Promise<void>;
  enforceWorkspaceRefreshRates(
    target: WorkspaceRefreshRateEnforcementTarget,
    supporterRefreshRateSeconds: number,
  ): Promise<void>;

  disableFeedsByIds(
    feedIds: string[],
    disabledCode: UserFeedDisabledCode,
  ): Promise<void>;
  enableFeedsByIds(feedIds: string[]): Promise<void>;
  enforceWebhookConnections(target: WebhookEnforcementTarget): Promise<void>;

  // Cloning
  clone(input: CloneUserFeedInput): Promise<IUserFeed>;
  cloneConnectionToFeeds(
    input: CloneConnectionToFeedsInput,
  ): Promise<CloneConnectionToFeedsResult>;
  findManyWithConnectionsByFilter(
    filter: Record<string, unknown>,
  ): Promise<UserFeedWithConnections[]>;
  enforceRefreshRates(
    target: RefreshRateEnforcementTarget,
    supporterRefreshRateSeconds: number,
  ): Promise<void>;

  // Copy settings
  copySettingsToFeeds(input: CopySettingsToFeedsInput): Promise<number>;
  findFeedsWithApplicationOwnedWebhooks(
    target: CopySettingsTarget,
  ): Promise<UserFeedWithConnections[]>;

  // Invite management methods
  findByInviteIdAndOwner(
    inviteId: string,
    ownerDiscordUserId: string,
  ): Promise<IUserFeed | null>;
  findByInviteIdAndInvitee(
    inviteId: string,
    inviteeDiscordUserId: string,
  ): Promise<IUserFeed | null>;
  deleteInviteFromFeed(feedId: string, inviteId: string): Promise<void>;
  updateInviteStatus(
    feedId: string,
    inviteId: string,
    status: UserFeedManagerStatus,
  ): Promise<IUserFeed | null>;
  addInviteToFeed(feedId: string, invite: AddInviteToFeedInput): Promise<void>;
  updateInvite(
    feedId: string,
    inviteIndex: number,
    updates: UpdateInviteRepoInput,
  ): Promise<void>;
  transferFeedOwnership(
    feedId: string,
    newOwnerDiscordUserId: string,
  ): Promise<void>;
  findFeedsWithPendingInvitesForUser(
    discordUserId: string,
  ): Promise<UserFeedForPendingInvites[]>;
  countPendingInvitesForUser(discordUserId: string): Promise<number>;

  // Migration methods
  countAllFeeds(): Promise<number>;
  iterateAllFeedsForSlotRecalculation(): AsyncIterable<FeedForSlotOffsetRecalculation>;
  iterateFeedsMissingSlotOffset(): AsyncIterable<UserFeedForSlotOffsetMigration>;
  bulkUpdateSlotOffsets(operations: SlotOffsetUpdateOperation[]): Promise<void>;
  iterateFeedsMissingUserId(): AsyncIterable<UserFeedForUserIdMigration>;
  bulkUpdateUserIds(operations: UserIdUpdateOperation[]): Promise<void>;
  migrateCustomPlaceholderSteps(
    transform: CustomPlaceholderStepTransform,
  ): Promise<number>;
  convertStringUserIdsToObjectIds(): Promise<number>;

  // Schedule handler methods
  findDebugFeedUrls(): Promise<Set<string>>;
  syncRefreshRates(input: RefreshRateSyncInput): Promise<void>;
  syncMaxDailyArticles(input: MaxDailyArticlesSyncInput): Promise<void>;
  syncWorkspaceRefreshRates(
    input: WorkspaceRefreshRateSyncInput,
  ): Promise<void>;
  syncWorkspaceMaxDailyArticles(
    input: WorkspaceMaxDailyArticlesSyncInput,
  ): Promise<void>;
  iterateFeedsForRefreshRateSync(
    input: RefreshRateSyncInput,
  ): AsyncIterable<
    FeedForSlotOffsetRecalculation & { newRefreshRateSeconds: number }
  >;
  iterateWorkspaceFeedsForRefreshRateSync(
    input: WorkspaceRefreshRateSyncInput,
  ): AsyncIterable<
    FeedForSlotOffsetRecalculation & { newRefreshRateSeconds: number }
  >;
  iterateUrlsForRefreshRate(
    refreshRateSeconds: number,
    slotWindow: SlotWindow,
  ): AsyncIterable<ScheduledFeedUrl>;
  iterateFeedsWithLookupKeysForRefreshRate(
    refreshRateSeconds: number,
    slotWindow: SlotWindow,
  ): AsyncIterable<ScheduledFeedWithLookupKey>;

  // Retry-backoff methods (ADR-011). Expired feeds (disabled with
  // FAILED_REQUESTS) are revived by forced fetch-now batches; the retry
  // backoff in feed-requests decides when a URL is actually fetched.
  findBulkRetryableFeeds(workspaceId: string): Promise<BulkRetryableFeed[]>;
  clearDisabledCodeForRecoveredFeeds(filter: {
    url?: string;
    lookupKey?: string;
  }): Promise<number>;

  // Message broker events methods
  updateHealthStatusByFilter(
    filter: { url?: string; lookupKey?: string },
    healthStatus: UserFeedHealthStatus,
    excludeStatus?: UserFeedHealthStatus,
    // Disabled feeds own their badge (the disabled alert supersedes the
    // health alert), and Failing on a FAILED_REQUESTS feed would resurrect
    // the recovery-limbo state ADR-011 removed.
    excludeDisabledCode?: boolean,
  ): Promise<number>;

  countWithHealthStatusFilter(
    filter: { url?: string; lookupKey?: string },
    excludeHealthStatus: UserFeedHealthStatus,
  ): Promise<number>;

  iterateFeedsForDelivery(params: {
    url: string;
    refreshRateSeconds: number;
    debug?: boolean;
  }): AsyncIterable<UserFeedForDelivery>;

  iterateFeedsWithLookupKeysForDelivery(params: {
    lookupKey: string;
    refreshRateSeconds: number;
    debug?: boolean;
  }): AsyncIterable<UserFeedForDelivery>;

  // Scheduled-mode (clock) scheduling methods. Feeds in scheduled mode are
  // excluded from every interval scheduling/delivery query; these are the only
  // queries that surface them (ADR-009).
  iterateScheduledFeedsForClockScheduling(): AsyncIterable<ScheduledFeedForClockScheduling>;

  iterateScheduledFeedsForDelivery(params: {
    url: string;
  }): AsyncIterable<UserFeedForDelivery>;

  iterateScheduledFeedsWithLookupKeysForDelivery(params: {
    lookupKey: string;
  }): AsyncIterable<UserFeedForDelivery>;

  // Once-per-occurrence delivery guard: atomically records the occurrence as
  // fired only if the feed has not already recorded an equal or later one.
  // Returns true when the caller won the right to deliver.
  claimScheduledDeliveryOccurrence(
    feedId: string,
    occurredAt: number,
  ): Promise<boolean>;

  findIdsWithoutDisabledCode(filter: {
    url?: string;
    lookupKey?: string;
  }): Promise<string[]>;

  setConnectionDisabledCode(
    feedId: string,
    connectionKey: string,
    connectionIndex: number,
    disabledCode: FeedConnectionDisabledCode,
    disabledDetail?: string,
  ): Promise<void>;

  // Atomic disable + health status update for handleUrlRequestFailureEvent
  disableFeedsAndSetHealthStatus(
    feedIds: string[],
    disabledCode: UserFeedDisabledCode,
    healthStatus: UserFeedHealthStatus,
  ): Promise<void>;

  // Atomic disable for feeds without existing disabledCode
  disableFeedByIdIfNotDisabled(
    feedId: string,
    disabledCode: UserFeedDisabledCode,
  ): Promise<boolean>;

  // Atomic bulk disable for feeds without existing disabledCode
  disableFeedsByFilterIfNotDisabled(
    filter: { url?: string; lookupKey?: string },
    disabledCode: UserFeedDisabledCode,
  ): Promise<number>;

  getDistinctRefreshRates(): Promise<{
    refreshRateSeconds: number[];
    userRefreshRateSeconds: number[];
  }>;
}
