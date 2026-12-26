import {
  Schema,
  Types,
  type Connection,
  type Model,
  type InferSchemaType,
  type PipelineStage,
  type ClientSession,
} from "mongoose";
import type {
  IUserFeed,
  IUserFeedRepository,
  LookupKeyOperation,
  UserFeedForNotification,
  AddConnectionToInviteOperation,
  RemoveConnectionsFromInvitesInput,
  UserFeedListingInput,
  UserFeedListItem,
  UserFeedLimitEnforcementResult,
  UserFeedLimitEnforcementQuery,
  WorkspaceFeedLimitEnforcementResult,
  WorkspaceFeedLimitEnforcementQuery,
  WebhookEnforcementTarget,
  WorkspaceWebhookEnforcementTarget,
  RefreshRateEnforcementTarget,
  WorkspaceRefreshRateEnforcementTarget,
  CloneConnectionToFeedsInput,
  CloneConnectionToFeedsResult,
  CreateUserFeedInput,
  CloneUserFeedInput,
  UserFeedWithConnections,
  CopySettingsToFeedsInput,
  CopySettingsTarget,
  UserFeedForBulkOperation,
  AddInviteToFeedInput,
  UpdateInviteRepoInput,
  UserFeedForPendingInvites,
  ScheduledFeedUrl,
  ScheduledFeedWithLookupKey,
  ScheduledFeedForClockScheduling,
  FeedForSlotOffsetRecalculation,
  RefreshRateSyncInput,
  BulkRetryableFeed,
  MaxDailyArticlesSyncInput,
  WorkspaceRefreshRateSyncInput,
  WorkspaceMaxDailyArticlesSyncInput,
  UserFeedForDelivery,
  FeedLimitScope,
  MovePersonalFeedsToWorkspaceInput,
  PersonalFeedMoveReceipt,
} from "../interfaces/user-feed.types";
import {
  FeedLimitExceededError,
  PersonalFeedMoveCapacityExceededError,
  PersonalFeedMoveFeedMissingError,
  PersonalFeedMoveOwnershipChangedError,
  PersonalFeedMoveInvalidSelectionError,
  PersonalFeedMoveWorkspaceNotFoundError,
} from "../interfaces/user-feed.types";
import type { SlotWindow } from "../../shared/types/slot-window.types";
import { getCommonFeedAggregateStages } from "../../shared/utils/get-common-feed-aggregate-stages";
import { calculateSlotOffsetMs } from "../../shared/utils/fnv1a-hash";
import { FREE_PERSONAL_PREMIUM_FEED_REFRESH_RATE_SECONDS } from "../../shared/utils/billing";
import { resolvePremiumFeedIntervalSeconds } from "../../shared/utils/premium-feed-rates";
import { UserFeedComputedStatus } from "../interfaces/user-feed.types";
import type {
  IDiscordChannelConnection,
  IConnectionDetails,
} from "../interfaces/feed-connection.types";
import {
  FeedConnectionDisabledCode,
  FeedConnectionTypeEntityKey,
  UserFeedDisabledCode,
  UserFeedHealthStatus,
  UserFeedManagerInviteType,
  UserFeedManagerStatus,
  UserFeedScheduleMode,
} from "../shared/enums";
import {
  FeedConnectionsSchema,
  type DiscordChannelConnectionDoc,
} from "./feed-connection.schemas";
import { BaseMongooseRepository } from "./base.mongoose.repository";

interface ShareInviteConnectionDoc {
  connectionId: Types.ObjectId;
}

interface ShareManageUserDoc {
  id: Types.ObjectId;
  type: string;
  discordUserId: string;
  status: string;
  connections?: ShareInviteConnectionDoc[];
  connectionRestricted?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const UserFeedUserSchema = new Schema(
  {
    id: { type: Schema.Types.ObjectId },
    discordUserId: { type: String, required: true },
  },
  { _id: false, timestamps: false },
);

const UserFeedFormatOptionsSchema = new Schema(
  {
    dateFormat: { type: String },
    dateTimezone: { type: String },
    dateLocale: { type: String },
  },
  { _id: false, timestamps: false },
);

const UserFeedDateCheckOptionsSchema = new Schema(
  {
    oldArticleDateDiffMsThreshold: { type: Number },
  },
  { _id: false, timestamps: false },
);

const ExternalFeedPropertySchema = new Schema(
  {
    id: {
      type: String,
      required: true,
      default: () => new Types.ObjectId().toHexString(),
    },
    sourceField: { type: String, required: true },
    cssSelector: { type: String, required: true },
    label: { type: String, required: true },
  },
  { _id: false, timestamps: false, versionKey: false },
);

const UserFeedShareInviteConnectionSchema = new Schema(
  {
    connectionId: { type: Schema.Types.ObjectId, required: true },
  },
  { _id: false, timestamps: false },
);

const UserFeedUserShareManageUserSchema = new Schema(
  {
    id: { type: Schema.Types.ObjectId, auto: true },
    type: {
      type: String,
      enum: Object.values(UserFeedManagerInviteType),
      default: UserFeedManagerInviteType.CoManage,
    },
    discordUserId: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: Object.values(UserFeedManagerStatus),
      default: UserFeedManagerStatus.Pending,
    },
    connections: { type: [UserFeedShareInviteConnectionSchema] },
    connectionRestricted: { type: Boolean },
  },
  { _id: false, timestamps: true },
);

const UserFeedShareManageOptionsSchema = new Schema(
  {
    invites: { type: [UserFeedUserShareManageUserSchema], required: true },
  },
  { _id: false, timestamps: false },
);

const UserFeedSchema = new Schema(
  {
    title: { type: String, required: true },
    inputUrl: { type: String },
    url: { type: String, required: true },
    disabledCode: { type: String, enum: Object.values(UserFeedDisabledCode) },
    passingComparisons: { type: [String] },
    blockingComparisons: { type: [String] },
    externalProperties: { type: [ExternalFeedPropertySchema] },
    healthStatus: {
      type: String,
      required: true,
      enum: Object.values(UserFeedHealthStatus),
      default: UserFeedHealthStatus.Ok,
    },
    connections: { type: FeedConnectionsSchema, default: {} },
    user: { type: UserFeedUserSchema, required: true },
    // When set, the feed belongs to a workspace (all members share access). When
    // absent, the feed is personal (owned by `user`). A feed is personal XOR
    // one workspace's.
    workspaceId: { type: Schema.Types.ObjectId },
    formatOptions: { type: UserFeedFormatOptionsSchema },
    dateCheckOptions: { type: UserFeedDateCheckOptionsSchema },
    shareManageOptions: { type: UserFeedShareManageOptionsSchema },
    legacyFeedId: { type: Schema.Types.ObjectId },
    refreshRateSeconds: { type: Number },
    isMeteredPlatformFeed: { type: Boolean },
    maxDailyArticles: { type: Number },
    userRefreshRateSeconds: { type: Number },
    slotOffsetMs: { type: Number },
    debug: { type: Boolean },
    feedRequestLookupKey: { type: String },
    lastManualRequestAt: { type: Date },
    // Set when the feed enters the bulk-recovery state (disabledCode
    // FAILED_REQUESTS + healthStatus FAILING). It epochs the active recovery
    // cycle so the request worker can ignore failure history that predates it.
    recoveryStartedAt: { type: Date },
    // Clock-time scheduling (ADR-009). scheduleMode is absent on documents
    // written before the feature: absence means interval. schedule is present
    // if and only if the mode is scheduled.
    scheduleMode: { type: String, enum: Object.values(UserFeedScheduleMode) },
    schedule: {
      type: {
        times: { type: [String], required: true },
        timezone: { type: String, required: true },
        // Weekdays 0-6 (Sunday = 0); absent means every day. The explicit
        // undefined default stops mongoose's array default writing [].
        days: { type: [Number], default: undefined },
      },
      required: false,
      default: undefined,
    },
    // Epoch (stored as Date) of the last delivered scheduled occurrence.
    // Written by the delivery fan-out's once-per-occurrence guard.
    lastScheduledFiredAt: { type: Date },
  },
  { timestamps: true, autoIndex: true },
);

// Indexes
UserFeedSchema.index(
  { feedRequestLookupKey: 1 },
  { unique: true, sparse: true },
);
UserFeedSchema.index({ feedRequestLookupKey: 1, healthStatus: 1 });
UserFeedSchema.index({ url: 1, healthStatus: 1 });
UserFeedSchema.index({
  feedRequestLookupKey: 1,
  disabledCode: 1,
  "connections.discordChannels.disabledCode": 1,
  url: 1,
});
UserFeedSchema.index({ userRefreshRateSeconds: 1, refreshRateSeconds: 1 });
UserFeedSchema.index({ workspaceId: 1 });
UserFeedSchema.index({ workspaceId: 1, disabledCode: 1, healthStatus: 1 });
UserFeedSchema.index({
  refreshRateSeconds: 1,
  slotOffsetMs: 1,
  disabledCode: 1,
});
UserFeedSchema.index({
  userRefreshRateSeconds: 1,
  slotOffsetMs: 1,
  disabledCode: 1,
});
UserFeedSchema.index(
  { debug: 1 },
  { partialFilterExpression: { debug: true } },
);
UserFeedSchema.index({ "user.discordUserId": 1, createdAt: -1 });
UserFeedSchema.index({
  "shareManageOptions.invites.discordUserId": 1,
  "shareManageOptions.invites.status": 1,
  createdAt: -1,
});
// The schedule emitter queries scheduled feeds every tick; without this index
// each tick would scan the whole collection.
UserFeedSchema.index(
  { scheduleMode: 1 },
  { partialFilterExpression: { scheduleMode: UserFeedScheduleMode.Scheduled } },
);

type UserFeedDoc = InferSchemaType<typeof UserFeedSchema>;

export { UserFeedSchema };
export type UserFeedModel = Model<UserFeedDoc>;

export class UserFeedMongooseRepository
  extends BaseMongooseRepository<IUserFeed, UserFeedDoc>
  implements IUserFeedRepository
{
  private model: Model<UserFeedDoc>;

  constructor(connection: Connection) {
    super();
    this.model = connection.model<UserFeedDoc>("UserFeed", UserFeedSchema);
  }

  private mapDiscordChannelConnection(
    conn: DiscordChannelConnectionDoc,
  ): IDiscordChannelConnection {
    return {
      id: conn.id.toString(),
      name: conn.name,
      disabledCode: conn.disabledCode,
      disabledDetail: conn.disabledDetail,
      filters: conn.filters,
      rateLimits: conn.rateLimits,
      mentions: conn.mentions,
      details: conn.details as unknown as IConnectionDetails,
      splitOptions: conn.splitOptions,
      customPlaceholders: conn.customPlaceholders,
      createdAt: conn.createdAt,
      updatedAt: conn.updatedAt,
    } as IDiscordChannelConnection;
  }

  protected toEntity(doc: UserFeedDoc & { _id: Types.ObjectId }): IUserFeed {
    const discordChannels = doc.connections
      .discordChannels as unknown as DiscordChannelConnectionDoc[];

    return {
      id: this.objectIdToString(doc._id),
      title: doc.title,
      inputUrl: doc.inputUrl ?? undefined,
      url: doc.url,
      disabledCode: doc.disabledCode ?? undefined,
      passingComparisons: doc.passingComparisons,
      blockingComparisons: doc.blockingComparisons,
      externalProperties: doc.externalProperties,
      healthStatus: doc.healthStatus,
      recoveryStartedAt: doc.recoveryStartedAt ?? undefined,
      connections: {
        discordChannels:
          discordChannels?.map((conn) =>
            this.mapDiscordChannelConnection(conn),
          ) || [],
      },
      user: {
        id: this.objectIdToString(doc.user.id ?? undefined),
        discordUserId: doc.user.discordUserId,
      },
      workspaceId: this.objectIdToString(doc.workspaceId ?? undefined),
      formatOptions: doc.formatOptions
        ? {
            dateFormat: doc.formatOptions.dateFormat ?? undefined,
            dateTimezone: doc.formatOptions.dateTimezone ?? undefined,
            dateLocale: doc.formatOptions.dateLocale ?? undefined,
          }
        : undefined,
      dateCheckOptions: doc.dateCheckOptions
        ? {
            oldArticleDateDiffMsThreshold:
              doc.dateCheckOptions.oldArticleDateDiffMsThreshold ?? undefined,
          }
        : undefined,
      shareManageOptions: doc.shareManageOptions
        ? {
            invites: (
              doc.shareManageOptions.invites as unknown as ShareManageUserDoc[]
            ).map((invite) => ({
              id: invite.id.toString(),
              type: invite.type as UserFeedManagerInviteType,
              discordUserId: invite.discordUserId,
              status: invite.status as UserFeedManagerStatus,
              connectionRestricted: invite.connectionRestricted,
              connections: invite.connections?.map((c) => ({
                connectionId: c.connectionId.toString(),
              })),
              createdAt: invite.createdAt,
              updatedAt: invite.updatedAt,
            })),
          }
        : undefined,
      legacyFeedId: this.objectIdToString(doc.legacyFeedId ?? undefined),
      refreshRateSeconds: doc.refreshRateSeconds ?? undefined,
      isMeteredPlatformFeed: doc.isMeteredPlatformFeed ?? undefined,
      maxDailyArticles: doc.maxDailyArticles ?? undefined,
      userRefreshRateSeconds: doc.userRefreshRateSeconds ?? undefined,
      slotOffsetMs: doc.slotOffsetMs ?? undefined,
      scheduleMode: (doc.scheduleMode ?? undefined) as
        UserFeedScheduleMode | undefined,
      schedule: doc.schedule
        ? {
            times: doc.schedule.times as string[],
            timezone: doc.schedule.timezone as string,
            days: (doc.schedule.days as number[] | undefined) || undefined,
          }
        : undefined,
      lastScheduledFiredAt: doc.lastScheduledFiredAt ?? undefined,
      debug: doc.debug ?? undefined,
      feedRequestLookupKey: doc.feedRequestLookupKey ?? undefined,
      lastManualRequestAt: doc.lastManualRequestAt ?? undefined,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  async bulkUpdateLookupKeys(operations: LookupKeyOperation[]): Promise<void> {
    if (operations.length === 0) {
      return;
    }

    const bulkOps = operations.map((op) => {
      if (op.action === "set") {
        return {
          updateOne: {
            filter: { _id: this.stringToObjectId(op.feedId) },
            update: { $set: { feedRequestLookupKey: op.lookupKey } } as Record<
              string,
              unknown
            >,
          },
        };
      } else {
        return {
          updateOne: {
            filter: { _id: this.stringToObjectId(op.feedId) },
            update: { $unset: { feedRequestLookupKey: 1 } } as Record<
              string,
              unknown
            >,
          },
        };
      }
    });

    await this.model.bulkWrite(
      bulkOps as Parameters<typeof this.model.bulkWrite>[0],
    );
  }

  async findByIdsForNotification(
    ids: string[],
  ): Promise<UserFeedForNotification[]> {
    const objectIds = ids.map((id) => this.stringToObjectId(id));
    const docs = await this.model
      .find({ _id: { $in: objectIds } })
      .select("_id title url user workspaceId shareManageOptions")
      .lean();

    return docs.map((doc) => {
      const docWithId = doc as UserFeedDoc & { _id: Types.ObjectId };

      return {
        id: this.objectIdToString(docWithId._id),
        title: docWithId.title,
        url: docWithId.url,
        user: {
          id: this.objectIdToString(docWithId.user.id ?? undefined),
          discordUserId: docWithId.user.discordUserId,
        },
        workspaceId: this.objectIdToString(docWithId.workspaceId ?? undefined),
        shareManageOptions: docWithId.shareManageOptions
          ? {
              invites: (
                docWithId.shareManageOptions
                  .invites as unknown as ShareManageUserDoc[]
              ).map((invite) => ({
                id: invite.id.toString(),
                type: invite.type as UserFeedManagerInviteType,
                discordUserId: invite.discordUserId,
                status: invite.status as UserFeedManagerStatus,
                connectionRestricted: invite.connectionRestricted,
                connections: invite.connections?.map((c) => ({
                  connectionId: c.connectionId.toString(),
                })),
                createdAt: invite.createdAt,
                updatedAt: invite.updatedAt,
              })),
            }
          : undefined,
      };
    });
  }

  async bulkAddConnectionsToInvites(
    operations: AddConnectionToInviteOperation[],
  ): Promise<void> {
    if (operations.length === 0) {
      return;
    }

    const bulkOps = operations.map((op) => ({
      updateOne: {
        filter: {
          _id: this.stringToObjectId(op.feedId),
          "shareManageOptions.invites": {
            $elemMatch: {
              discordUserId: op.discordUserId,
              $or: [
                { connectionRestricted: true },
                { "connections.0": { $exists: true } },
              ],
            },
          },
        },
        update: {
          $push: {
            "shareManageOptions.invites.$.connections": {
              connectionId: this.stringToObjectId(op.connectionId),
            },
          },
        } as Record<string, unknown>,
      },
    }));

    await this.model.bulkWrite(
      bulkOps as Parameters<typeof this.model.bulkWrite>[0],
    );
  }

  async removeConnectionsFromInvites(
    input: RemoveConnectionsFromInvitesInput,
  ): Promise<void> {
    const { feedId, connectionIds } = input;

    if (connectionIds.length === 0) {
      return;
    }

    const connectionObjectIds = connectionIds.map((id) =>
      this.stringToObjectId(id),
    );

    await this.model.updateOne({ _id: this.stringToObjectId(feedId) }, [
      {
        $set: {
          "shareManageOptions.invites": {
            $map: {
              input: { $ifNull: ["$shareManageOptions.invites", []] },
              as: "invite",
              in: {
                $cond: [
                  {
                    $gt: [
                      {
                        $size: {
                          $setIntersection: [
                            {
                              $map: {
                                input: {
                                  $ifNull: ["$$invite.connections", []],
                                },
                                as: "connection",
                                in: "$$connection.connectionId",
                              },
                            },
                            connectionObjectIds,
                          ],
                        },
                      },
                      0,
                    ],
                  },
                  {
                    $mergeObjects: [
                      "$$invite",
                      {
                        connectionRestricted: true,
                        connections: {
                          $filter: {
                            input: "$$invite.connections",
                            as: "connection",
                            cond: {
                              $not: [
                                {
                                  $in: [
                                    "$$connection.connectionId",
                                    connectionObjectIds,
                                  ],
                                },
                              ],
                            },
                          },
                        },
                      },
                    ],
                  },
                  "$$invite",
                ],
              },
            },
          },
        },
      },
    ], { updatePipeline: true });
  }

  private buildCreateDoc(input: CreateUserFeedInput) {
    return {
      title: input.title,
      url: input.url,
      inputUrl: input.inputUrl,
      connections: input.connections,
      createdAt: input.createdAt,
      feedRequestLookupKey: input.feedRequestLookupKey,
      slotOffsetMs: input.slotOffsetMs,
      user: {
        id: new Types.ObjectId(input.user.id),
        discordUserId: input.user.discordUserId,
      },
      workspaceId: input.workspaceId
        ? new Types.ObjectId(input.workspaceId)
        : undefined,
      refreshRateSeconds: input.refreshRateSeconds,
      isMeteredPlatformFeed: input.isMeteredPlatformFeed,
      maxDailyArticles: input.maxDailyArticles,
      dateCheckOptions: input.dateCheckOptions,
      shareManageOptions: input.shareManageOptions
        ? {
            invites: input.shareManageOptions.invites.map((invite) => ({
              discordUserId: invite.discordUserId,
              type: invite.type,
              status: invite.status,
              connections: invite.connections?.map((c) => ({
                connectionId: this.stringToObjectId(c.connectionId),
              })),
            })),
          }
        : undefined,
      passingComparisons: input.passingComparisons,
      blockingComparisons: input.blockingComparisons,
      externalProperties: input.externalProperties,
      formatOptions: input.formatOptions,
      userRefreshRateSeconds: input.userRefreshRateSeconds,
    };
  }

  async create(input: CreateUserFeedInput): Promise<IUserFeed> {
    const doc = await this.model.create(this.buildCreateDoc(input));

    return this.toEntity(
      doc as unknown as UserFeedDoc & { _id: Types.ObjectId },
    );
  }

  async createWithLimitEnforcement(
    input: CreateUserFeedInput,
    limit: FeedLimitScope,
  ): Promise<IUserFeed> {
    return this.createDocWithLimitEnforcement(
      () => this.buildCreateDoc(input),
      limit,
    );
  }

  private async createDocWithLimitEnforcement(
    buildDoc: () => Record<string, unknown>,
    limit: FeedLimitScope,
  ): Promise<IUserFeed> {
    if (limit.scope === "workspace") {
      return this.withWorkspaceCapacityLock(
        limit.workspaceId,
        async (session) => {
          const count = await this.model
            .countDocuments({
              workspaceId: this.stringToObjectId(limit.workspaceId),
            })
            .session(session);

          if (count >= limit.maxFeeds) {
            throw new FeedLimitExceededError();
          }

          const [doc] = await this.model.create([buildDoc()], { session });

          return this.toEntity(
            doc!.toObject() as UserFeedDoc & { _id: Types.ObjectId },
          );
        },
      );
    }

    const countFilter = {
      $and: [
        this.getOwnershipFilter(limit.discordUserId),
        { workspaceId: null },
      ],
    };

    const count = await this.model.countDocuments(countFilter);

    if (count >= limit.maxFeeds) {
      throw new FeedLimitExceededError();
    }

    const doc = await this.model.create(buildDoc());

    return this.toEntity(
      doc.toObject() as UserFeedDoc & { _id: Types.ObjectId },
    );
  }

  private buildCloneDoc(input: CloneUserFeedInput) {
    const { sourceFeed, overrides } = input;

    const {
      id,
      connections,
      createdAt,
      updatedAt,
      feedRequestLookupKey,
      slotOffsetMs,
      workspaceId: _sourceWorkspaceId,
      ...cloneableFields
    } = sourceFeed;

    const url = overrides.url;
    const refreshRateSeconds =
      overrides.refreshRateSeconds ?? cloneableFields.refreshRateSeconds;
    const userRefreshRateSeconds =
      overrides.userRefreshRateSeconds !== undefined
        ? overrides.userRefreshRateSeconds
        : cloneableFields.userRefreshRateSeconds;
    const effectiveRefreshRate = userRefreshRateSeconds ?? refreshRateSeconds;
    const {
      isMeteredPlatformFeed: _sourceIsMeteredPlatformFeed,
      refreshRateSeconds: _sourceRefreshRateSeconds,
      userRefreshRateSeconds: _sourceUserRefreshRateSeconds,
      title: _sourceTitle,
      url: _sourceUrl,
      inputUrl: _sourceInputUrl,
      ...remainingCloneableFields
    } = cloneableFields;

    return {
      ...remainingCloneableFields,
      refreshRateSeconds,
      userRefreshRateSeconds,
      title: overrides.title || sourceFeed.title,
      url,
      inputUrl: overrides.inputUrl,
      workspaceId: overrides.workspaceId,
      connections: { discordChannels: [] },
      isMeteredPlatformFeed: overrides.isMeteredPlatformFeed,
      ...(overrides.feedRequestLookupKey
        ? { feedRequestLookupKey: overrides.feedRequestLookupKey }
        : {}),
      slotOffsetMs: effectiveRefreshRate
        ? calculateSlotOffsetMs(url, effectiveRefreshRate)
        : undefined,
    };
  }

  async clone(input: CloneUserFeedInput): Promise<IUserFeed> {
    const doc = await this.model.create(this.buildCloneDoc(input));

    return this.toEntity(
      doc as unknown as UserFeedDoc & { _id: Types.ObjectId },
    );
  }

  // See createWithLimitEnforcement — same count-then-insert check, for clones.
  async cloneWithLimitEnforcement(
    input: CloneUserFeedInput,
    limit: FeedLimitScope,
  ): Promise<IUserFeed> {
    return this.createDocWithLimitEnforcement(
      () => this.buildCloneDoc(input) as Record<string, unknown>,
      limit,
    );
  }

  async findById(id: string): Promise<IUserFeed | null> {
    const doc = await this.model.findById(this.stringToObjectId(id)).lean();
    if (!doc) {
      return null;
    }
    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  private getOwnershipFilter(
    discordUserId: string,
    myWorkspaceIds: string[] = [],
  ) {
    const $or: Record<string, unknown>[] = [
      { "user.discordUserId": discordUserId },
      {
        "shareManageOptions.invites": {
          $elemMatch: {
            discordUserId,
            status: UserFeedManagerStatus.Accepted,
          },
        },
      },
    ];

    if (myWorkspaceIds.length) {
      // Any member of a workspace may access that workspace's feeds; roles do not
      // restrict feed actions.
      $or.push({
        workspaceId: {
          $in: myWorkspaceIds.map((id) => this.stringToObjectId(id)),
        },
      });
    }

    return { $or };
  }

  private getFeedManagementFilter(discordUserId: string) {
    return {
      $or: [
        { "user.discordUserId": discordUserId },
        {
          "shareManageOptions.invites": {
            $elemMatch: {
              discordUserId,
              status: UserFeedManagerStatus.Accepted,
              connectionRestricted: { $ne: true },
              $or: [
                { connections: { $exists: false } },
                { connections: { $size: 0 } },
              ],
            },
          },
        },
      ],
    };
  }

  private escapeRegExp(string: string): string {
    return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  private getSearchFilter(search: string) {
    return {
      $or: [
        { title: new RegExp(this.escapeRegExp(search), "i") },
        { url: new RegExp(this.escapeRegExp(search), "i") },
      ],
    };
  }

  private buildListingPipeline(input: UserFeedListingInput): PipelineStage[] {
    const { discordUserId, workspaceId, search, filters } = input;

    // Manual and ExceededFeedLimit are deliberate/limit-driven disable states, not
    // feed health problems, so they get their own computed statuses instead of
    // counting as "requires attention".
    const badUserFeedCodes = Object.values(UserFeedDisabledCode).filter(
      (c) =>
        c !== UserFeedDisabledCode.Manual &&
        c !== UserFeedDisabledCode.ExceededFeedLimit,
    );
    const badConnectionCodes = Object.values(FeedConnectionDisabledCode).filter(
      (c) => c !== FeedConnectionDisabledCode.Manual,
    );
    const feedConnectionTypeKeys = Object.values(FeedConnectionTypeEntityKey);

    // Strict scope separation: a workspace-scoped listing returns only that workspace's
    // feeds (membership is verified by the caller); a personal listing returns
    // only personal feeds (no workspaceId). Workspace feeds never leak into personal
    // scope and vice versa.
    const scopeMatch: PipelineStage.Match["$match"] = workspaceId
      ? { workspaceId: this.stringToObjectId(workspaceId) }
      : {
          $and: [this.getOwnershipFilter(discordUserId), { workspaceId: null }],
        };

    const pipeline: PipelineStage[] = [
      { $match: scopeMatch },
      {
        $addFields: {
          ownedByUser: { $eq: ["$user.discordUserId", discordUserId] },
          connectionCount: {
            $sum: Object.values(FeedConnectionTypeEntityKey).map((key) => ({
              $size: { $ifNull: [`$connections.${key}`, []] },
            })),
          },
          // Feed-level disabled states take precedence over connection problems:
          // a disabled feed delivers nothing, so connection issues are moot until
          // it is re-enabled. Exception: a FAILED_REQUESTS feed whose health is
          // FAILING is in the bulk-recovery state — it keeps its disable code but
          // is being re-verified in the background, so it surfaces as "Pending
          // Retry" rather than requiring attention.
          computedStatus: {
            $cond: {
              if: { $eq: ["$disabledCode", UserFeedDisabledCode.Manual] },
              then: UserFeedComputedStatus.ManuallyDisabled,
              else: {
                $cond: {
                  if: {
                    $eq: [
                      "$disabledCode",
                      UserFeedDisabledCode.ExceededFeedLimit,
                    ],
                  },
                  then: UserFeedComputedStatus.FeedLimitExceeded,
                  else: {
                    $cond: {
                      if: {
                        $and: [
                          {
                            $eq: [
                              "$disabledCode",
                              UserFeedDisabledCode.FailedRequests,
                            ],
                          },
                          {
                            $eq: [
                              "$healthStatus",
                              UserFeedHealthStatus.Failing,
                            ],
                          },
                        ],
                      },
                      then: UserFeedComputedStatus.Retrying,
                      else: {
                        $cond: {
                          if: {
                            $or: [
                              ...feedConnectionTypeKeys.map((key) => ({
                                $anyElementTrue: {
                                  $map: {
                                    input: {
                                      $ifNull: [`$connections.${key}`, []],
                                    },
                                    as: "c",
                                    in: {
                                      $in: [
                                        `$$c.disabledCode`,
                                        badConnectionCodes,
                                      ],
                                    },
                                  },
                                },
                              })),
                              { $in: ["$disabledCode", badUserFeedCodes] },
                            ],
                          },
                          then: UserFeedComputedStatus.RequiresAttention,
                          else: {
                            $cond: {
                              if: {
                                $eq: [
                                  "$healthStatus",
                                  UserFeedHealthStatus.Failing,
                                ],
                              },
                              then: UserFeedComputedStatus.Retrying,
                              else: UserFeedComputedStatus.Ok,
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    ];

    const $match: Record<string, unknown> = {};

    if (filters?.ownedByUser) {
      $match.ownedByUser = filters.ownedByUser;
    }

    if (filters?.computedStatuses?.length) {
      $match.computedStatus = { $in: filters.computedStatuses };
    }

    if (filters?.eligibleForBulkRetry) {
      $match.disabledCode = UserFeedDisabledCode.FailedRequests;
    }

    if (search) {
      $match.$or = this.getSearchFilter(search).$or;
    }

    if (filters?.disabledCodes) {
      $match.disabledCode = {
        $in: filters.disabledCodes.map((c) => c || null),
      };
    }

    if (Object.keys($match).length) {
      pipeline.push({ $match });
    }

    if (filters?.connectionDisabledCodes) {
      const codesToSearchFor = filters.connectionDisabledCodes.map((c) =>
        c === "" ? null : c,
      );

      const $or: Record<string, unknown>[] = Object.values(
        FeedConnectionTypeEntityKey,
      ).map((key) => ({
        [`connections.${key}.disabledCode`]: { $in: codesToSearchFor },
      }));

      if (codesToSearchFor.includes(null)) {
        $or.push({ [`connections.0`]: { $exists: false } });
      }

      pipeline.push({ $match: { $or } } as PipelineStage);
    }

    if (filters?.hasConnections !== undefined) {
      const connectionKeys = Object.values(FeedConnectionTypeEntityKey);

      if (filters.hasConnections) {
        pipeline.push({
          $match: {
            $or: connectionKeys.map((key) => ({
              [`connections.${key}.0`]: { $exists: true },
            })),
          },
        } as PipelineStage);
      } else {
        pipeline.push({
          $match: {
            $and: connectionKeys.map((key) => ({
              [`connections.${key}.0`]: { $exists: false },
            })),
          },
        } as PipelineStage);
      }
    }

    return pipeline;
  }

  async getUserFeedsListing(
    input: UserFeedListingInput,
  ): Promise<UserFeedListItem[]> {
    const { limit = 10, offset = 0, sort } = input;
    const useSort = sort || "-createdAt";

    const sortSplit = useSort.split("-");
    const sortDirection = useSort.startsWith("-") ? -1 : 1;
    const sortKey = sortSplit[sortSplit.length - 1] as string;

    const pipeline = this.buildListingPipeline(input);

    pipeline.push(
      {
        $addFields: {
          refreshRateSeconds: {
            $ifNull: ["$userRefreshRateSeconds", "$refreshRateSeconds"],
          },
          // Accepted co-managers only: pending invites grant no access, so they
          // are not "lost" on a conversion and must not trigger a warning. Read
          // after buildListingPipeline so connectionCount (added there) exists.
          sharedManagers: {
            $map: {
              input: {
                $filter: {
                  input: { $ifNull: ["$shareManageOptions.invites", []] },
                  as: "inv",
                  cond: {
                    $eq: ["$$inv.status", UserFeedManagerStatus.Accepted],
                  },
                },
              },
              as: "inv",
              in: {
                discordUserId: "$$inv.discordUserId",
                // Channel-scoped only when the invite covers a STRICT subset of
                // the feed's connections. An invite listing all of them is
                // functionally feed-scoped, so it is not flagged.
                connectionScoped: {
                  $and: [
                    {
                      $gt: [
                        { $size: { $ifNull: ["$$inv.connections", []] } },
                        0,
                      ],
                    },
                    {
                      $lt: [
                        { $size: { $ifNull: ["$$inv.connections", []] } },
                        "$connectionCount",
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
      },
      // _id is a stable tiebreaker: without it, feeds sharing a sort-key value
      // (e.g. a batch import with identical createdAt) reorder between $skip
      // windows, so offset pagination can repeat or drop rows across pages.
      { $sort: { [sortKey]: sortDirection, _id: 1 } },
      { $skip: offset },
      { $limit: limit },
      {
        $project: {
          _id: 1,
          title: 1,
          url: 1,
          inputUrl: 1,
          healthStatus: 1,
          disabledCode: 1,
          createdAt: 1,
          computedStatus: 1,
          legacyFeedId: 1,
          ownedByUser: 1,
          refreshRateSeconds: 1,
          connectionCount: 1,
          sharedManagers: 1,
        },
      },
    );

    const results = await this.model.aggregate<{
      _id: Types.ObjectId;
      title: string;
      url: string;
      inputUrl?: string;
      healthStatus: string;
      disabledCode?: UserFeedDisabledCode;
      createdAt: Date;
      computedStatus: UserFeedComputedStatus;
      legacyFeedId?: Types.ObjectId;
      ownedByUser: boolean;
      refreshRateSeconds?: number;
      connectionCount: number;
      sharedManagers?: Array<{
        discordUserId: string;
        connectionScoped: boolean;
      }>;
    }>(pipeline);

    return results.map((r) => ({
      id: r._id.toString(),
      title: r.title,
      url: r.url,
      inputUrl: r.inputUrl,
      healthStatus: r.healthStatus,
      disabledCode: r.disabledCode,
      createdAt: r.createdAt,
      computedStatus: r.computedStatus,
      legacyFeedId: r.legacyFeedId?.toString(),
      ownedByUser: r.ownedByUser,
      refreshRateSeconds: r.refreshRateSeconds,
      connectionCount: r.connectionCount,
      sharedManagers: r.sharedManagers,
    }));
  }

  async getUserFeedsCount(
    input: Omit<UserFeedListingInput, "limit" | "offset" | "sort">,
  ): Promise<number> {
    const pipeline = this.buildListingPipeline(input as UserFeedListingInput);
    pipeline.push({ $count: "count" });

    const results = await this.model.aggregate<{ count: number }>(pipeline);
    return results[0]?.count || 0;
  }

  async getPremiumFeedCount(
    input: Pick<UserFeedListingInput, "discordUserId" | "workspaceId">,
  ): Promise<number> {
    const scopeMatch = input.workspaceId
      ? { workspaceId: this.stringToObjectId(input.workspaceId) }
      : {
          $and: [
            this.getOwnershipFilter(input.discordUserId),
            { workspaceId: null },
          ],
        };

    return this.model.countDocuments({
      $and: [scopeMatch, { isMeteredPlatformFeed: true }],
    });
  }

  async findFeedIdsByFilters(input: UserFeedListingInput): Promise<string[]> {
    const pipeline = this.buildListingPipeline(input);
    pipeline.push({ $project: { _id: 1 } });

    const results = await this.model.aggregate<{ _id: Types.ObjectId }>(
      pipeline,
    );

    return results.map((r) => r._id.toString());
  }

  async countByOwnership(discordUserId: string): Promise<number> {
    // Personal feed count only — workspace feeds (workspaceId set) count against the
    // workspace's limit, not the user's.
    return this.model.countDocuments({
      $and: [this.getOwnershipFilter(discordUserId), { workspaceId: null }],
    });
  }

  async countByWorkspace(workspaceId: string): Promise<number> {
    return this.model.countDocuments({
      workspaceId: this.stringToObjectId(workspaceId),
    });
  }

  async findIdsByWorkspace(workspaceId: string): Promise<string[]> {
    const docs = await this.model
      .find({ workspaceId: this.stringToObjectId(workspaceId) })
      .select("_id")
      .lean();

    return docs.map((d) => String(d._id));
  }

  async findPersonalFeedIdsByOwner(discordUserId: string): Promise<string[]> {
    const docs = await this.model
      .find({ "user.discordUserId": discordUserId, workspaceId: null })
      .select("_id")
      .lean();

    return docs.map((d) => String(d._id));
  }

  async removeInvitesForUser(discordUserId: string): Promise<void> {
    await this.model.updateMany(
      { "shareManageOptions.invites.discordUserId": discordUserId },
      { $pull: { "shareManageOptions.invites": { discordUserId } } },
    );
  }

  async countByOwnershipExcludingDisabled(
    discordUserId: string,
    excludeDisabledCodes: UserFeedDisabledCode[],
  ): Promise<number> {
    return this.model.countDocuments({
      "user.discordUserId": discordUserId,
      // Personal count only — workspace feeds count against their workspace's
      // limit, not the creator's.
      workspaceId: null,
      $or: [
        { disabledCode: { $exists: false } },
        { disabledCode: null },
        { disabledCode: { $nin: excludeDisabledCodes } },
      ],
    });
  }

  async countByWorkspaceExcludingDisabled(
    workspaceId: string,
    excludeDisabledCodes: UserFeedDisabledCode[],
  ): Promise<number> {
    return this.model.countDocuments({
      workspaceId: this.stringToObjectId(workspaceId),
      $or: [
        { disabledCode: { $exists: false } },
        { disabledCode: null },
        { disabledCode: { $nin: excludeDisabledCodes } },
      ],
    });
  }

  async findOldestWorkspaceFeeds(
    workspaceId: string,
    limit: number,
    excludeDisabledCodes: UserFeedDisabledCode[],
  ): Promise<
    Array<{ id: string; title: string; url: string; createdAt: Date }>
  > {
    const docs = await this.model
      .find({
        workspaceId: this.stringToObjectId(workspaceId),
        $or: [
          { disabledCode: { $exists: false } },
          { disabledCode: null },
          { disabledCode: { $nin: excludeDisabledCodes } },
        ],
      })
      .sort({ createdAt: 1 })
      .limit(limit)
      .select("title url createdAt")
      .lean();

    return docs.map((d) => ({
      id: this.objectIdToString(d._id as Types.ObjectId),
      title: (d as unknown as { title: string }).title,
      url: (d as unknown as { url: string }).url,
      createdAt: (d as unknown as { createdAt: Date }).createdAt,
    }));
  }

  async findByIdAndOwnership(
    id: string,
    discordUserId: string,
    myWorkspaceIds: string[] = [],
  ): Promise<IUserFeed | null> {
    const doc = await this.model
      .findOne({
        _id: this.stringToObjectId(id),
        ...this.getOwnershipFilter(discordUserId, myWorkspaceIds),
      })
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async findByIdAndCreator(
    id: string,
    discordUserId: string,
  ): Promise<IUserFeed | null> {
    const doc = await this.model
      .findOne({
        _id: this.stringToObjectId(id),
        "user.discordUserId": discordUserId,
      })
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async filterFeedIdsByOwnership(
    feedIds: string[],
    discordUserId: string,
    myWorkspaceIds: string[] = [],
  ): Promise<string[]> {
    const objectIds = feedIds
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    if (objectIds.length === 0) return [];

    const docs = await this.model
      .find({
        _id: { $in: objectIds },
        ...this.getOwnershipFilter(discordUserId, myWorkspaceIds),
      })
      .select("_id")
      .lean();

    return docs.map((doc) => (doc._id as Types.ObjectId).toString());
  }

  async findByUrls(
    discordUserId: string,
    urls: string[],
  ): Promise<{ url: string }[]> {
    const docs = await this.model
      .find({
        "user.discordUserId": discordUserId,
        url: { $in: urls },
      })
      .select("url")
      .lean();

    return docs.map((doc) => ({ url: doc.url }));
  }

  async findPersonalFeedUrlsByOwner(
    discordUserId: string,
  ): Promise<Array<{ url: string }>> {
    const docs = await this.model
      .find({
        $and: [this.getOwnershipFilter(discordUserId), { workspaceId: null }],
      })
      .select("url")
      .lean();

    return docs.map((doc) => ({ url: doc.url }));
  }

  async findWorkspaceFeedUrls(
    workspaceId: string,
  ): Promise<Array<{ url: string }>> {
    const docs = await this.model
      .find({ workspaceId: this.stringToObjectId(workspaceId) })
      .select("url")
      .lean();

    return docs.map((doc) => ({ url: doc.url }));
  }

  async findFeedUrlsForCopyTarget(target: CopySettingsTarget): Promise<
    Array<{
      id: string;
      url: string;
      discordUserId?: string;
      workspaceId?: string;
    }>
  > {
    const docs = await this.model
      .find(this.buildCopySettingsFilter(target))
      .select("url user.discordUserId workspaceId")
      .lean();

    return docs.map((doc) => ({
      id: (doc._id as Types.ObjectId).toString(),
      url: doc.url as string,
      discordUserId: doc.user.discordUserId as string | undefined,
      workspaceId: doc.workspaceId?.toString(),
    }));
  }

  async updateById(
    id: string,
    update: Record<string, unknown>,
  ): Promise<IUserFeed | null> {
    const doc = await this.model
      .findByIdAndUpdate(this.stringToObjectId(id), update, { new: true })
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: { new?: boolean },
  ): Promise<IUserFeed | null> {
    const doc = await this.model
      .findOneAndUpdate(filter, update, { new: options?.new ?? false })
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async updateWithConnectionFilter(
    feedId: string,
    connectionId: string,
    update: Record<string, unknown>,
  ): Promise<IUserFeed | null> {
    const doc = await this.model
      .findOneAndUpdate(
        {
          _id: this.stringToObjectId(feedId),
          "connections.discordChannels.id": this.stringToObjectId(connectionId),
        },
        update,
        { new: true },
      )
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async countByWebhookId(webhookId: string): Promise<number> {
    return this.model.countDocuments({
      "connections.discordChannels.details.webhook.id": webhookId,
    });
  }

  async findOneByWebhookId(webhookId: string): Promise<IUserFeed | null> {
    const doc = await this.model
      .findOne({
        "connections.discordChannels.details.webhook.id": webhookId,
      })
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async deleteById(id: string): Promise<IUserFeed | null> {
    const doc = await this.model
      .findByIdAndDelete(this.stringToObjectId(id))
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async deleteByIds(ids: string[]): Promise<number> {
    const objectIds = ids.map((id) => this.stringToObjectId(id));
    const result = await this.model.deleteMany({ _id: { $in: objectIds } });
    return result.deletedCount;
  }

  async updateManyByFilter(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ): Promise<number> {
    const result = await this.model.updateMany(filter, update);
    return result.modifiedCount;
  }

  async movePersonalFeedsToWorkspace(
    input: MovePersonalFeedsToWorkspaceInput,
  ): Promise<PersonalFeedMoveReceipt> {
    const uniqueFeedIds = new Set(input.feedIds);

    if (
      input.feedIds.length === 0 ||
      uniqueFeedIds.size !== input.feedIds.length ||
      !this.areAllValidIds(input.feedIds) ||
      !Types.ObjectId.isValid(input.workspaceId)
    ) {
      throw new PersonalFeedMoveInvalidSelectionError();
    }

    const objectIds = input.feedIds.map((id) => this.stringToObjectId(id));

    return this.withWorkspaceCapacityLock(
      input.workspaceId,
      async (session) => {
        const workspaceFeedCount = await this.model
          .countDocuments({
            workspaceId: this.stringToObjectId(input.workspaceId),
          })
          .session(session);
        const docs = await this.model
          .find({ _id: { $in: objectIds } })
          .session(session)
          .lean();

        if (docs.length !== input.feedIds.length) {
          throw new PersonalFeedMoveFeedMissingError();
        }

        if (
          docs.some(
            (doc) =>
              doc.user.discordUserId !== input.discordUserId ||
              doc.workspaceId != null,
          )
        ) {
          throw new PersonalFeedMoveOwnershipChangedError();
        }

        if (
          workspaceFeedCount + input.feedIds.length >
          input.maxWorkspaceFeeds
        ) {
          throw new PersonalFeedMoveCapacityExceededError();
        }

        const result = await this.model.updateMany(
          {
            _id: { $in: objectIds },
            "user.discordUserId": input.discordUserId,
            workspaceId: null,
          },
          {
            $set: { workspaceId: this.stringToObjectId(input.workspaceId) },
            $unset: { shareManageOptions: "" },
          },
          { session },
        );

        if (result.modifiedCount !== input.feedIds.length) {
          throw new PersonalFeedMoveInvalidSelectionError();
        }

        await this.model.updateMany(
          {
            _id: { $in: objectIds },
            disabledCode: UserFeedDisabledCode.ExceededFeedLimit,
          },
          { $unset: { disabledCode: "" } },
          { session },
        );

        return {
          discordUserId: input.discordUserId,
          workspaceId: input.workspaceId,
          feeds: docs.map((doc) => {
            const feed = this.toEntity(
              doc as UserFeedDoc & { _id: Types.ObjectId },
            );
            return {
              id: feed.id,
              shareManageOptions: feed.shareManageOptions,
              disabledCode: feed.disabledCode,
            };
          }),
        };
      },
    );
  }

  async restorePersonalFeedsFromWorkspace(
    receipt: PersonalFeedMoveReceipt,
  ): Promise<void> {
    await this.withWorkspaceCapacityLock(
      receipt.workspaceId,
      async (session) => {
        for (const feed of receipt.feeds) {
          const update: Record<string, Record<string, unknown>> = {
            $unset: { workspaceId: "" },
            $currentDate: { updatedAt: true },
          };

          if (feed.shareManageOptions) {
            update.$set = {
              shareManageOptions: {
                invites: feed.shareManageOptions.invites.map((invite) => ({
                  id: this.stringToObjectId(invite.id),
                  type: invite.type,
                  discordUserId: invite.discordUserId,
                  status: invite.status,
                  connections: invite.connections?.map((connection) => ({
                    connectionId: this.stringToObjectId(
                      connection.connectionId,
                    ),
                  })),
                  createdAt: invite.createdAt,
                  updatedAt: invite.updatedAt,
                })),
              },
            };
          } else {
            update.$unset!.shareManageOptions = "";
          }

          if (feed.disabledCode) {
            update.$set = {
              ...update.$set,
              disabledCode: feed.disabledCode,
            };
          } else {
            update.$unset!.disabledCode = "";
          }

          const result = await this.model.collection.updateOne(
            {
              _id: this.stringToObjectId(feed.id),
              "user.discordUserId": receipt.discordUserId,
              workspaceId: this.stringToObjectId(receipt.workspaceId),
            },
            update,
            { session },
          );

          if (result.matchedCount !== 1) {
            throw new PersonalFeedMoveInvalidSelectionError();
          }
        }
      },
    );
  }

  private async withWorkspaceCapacityLock<T>(
    workspaceId: string,
    operation: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.model.db.startSession();
    let operationResult: T | undefined;
    let operationCompleted = false;

    try {
      await session.withTransaction(async () => {
        // MongoDB has no application-level document-lock operation. This
        // otherwise meaningless write acquires the workspace document's
        // transactional write lock. A competing capacity transaction is
        // aborted and retried before counting feeds, so its retry sees the
        // winner's committed feed count.
        const lock = await this.model.db
          .collection("workspaces")
          .updateOne(
            { _id: this.stringToObjectId(workspaceId) },
            { $inc: { feedCapacityVersion: 1 } },
            { session },
          );

        if (lock.matchedCount !== 1) {
          throw new PersonalFeedMoveWorkspaceNotFoundError();
        }

        operationResult = await operation(session);
        operationCompleted = true;
      });

      if (!operationCompleted) {
        throw new Error("Workspace capacity transaction returned no result");
      }

      return operationResult as T;
    } finally {
      await session.endSession();
    }
  }

  areAllValidIds(ids: string[]): boolean {
    return ids.every((id) => Types.ObjectId.isValid(id));
  }

  async countByIds(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const objectIds = ids.map((id) => this.stringToObjectId(id));
    return this.model.countDocuments({ _id: { $in: objectIds } });
  }

  async findByIds(ids: string[]): Promise<IUserFeed[]> {
    const objectIds = ids.map((id) => this.stringToObjectId(id));
    const docs = await this.model.find({ _id: { $in: objectIds } }).lean();
    return docs.map((doc) =>
      this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId }),
    );
  }

  async findEligibleFeedsForDisable(
    feedIds: string[],
    eligibleDisabledCodes: UserFeedDisabledCode[],
  ): Promise<UserFeedForBulkOperation[]> {
    if (feedIds.length === 0) return [];

    const objectIds = feedIds.map((id) => this.stringToObjectId(id));
    const docs = await this.model
      .find({
        $and: [
          { _id: { $in: objectIds } },
          {
            $or: [
              { disabledCode: { $exists: false } },
              { disabledCode: { $in: eligibleDisabledCodes } },
            ],
          },
        ],
      })
      .select("_id user.discordUserId")
      .lean();

    return docs.map((doc) => ({
      id: (doc._id as Types.ObjectId).toString(),
      discordUserId: (doc as { user: { discordUserId: string } }).user
        .discordUserId,
    }));
  }

  async findEligibleFeedsForEnable(
    feedIds: string[],
  ): Promise<UserFeedForBulkOperation[]> {
    if (feedIds.length === 0) return [];

    const objectIds = feedIds.map((id) => this.stringToObjectId(id));
    const docs = await this.model
      .find({
        _id: { $in: objectIds },
        disabledCode: UserFeedDisabledCode.Manual,
      })
      .select("_id user.discordUserId")
      .lean();

    return docs.map((doc) => ({
      id: (doc._id as Types.ObjectId).toString(),
      discordUserId: (doc as { user: { discordUserId: string } }).user
        .discordUserId,
    }));
  }

  async findDiscordUserIdsByFeedIds(feedIds: string[]): Promise<string[]> {
    if (feedIds.length === 0) return [];

    const objectIds = feedIds.map((id) => this.stringToObjectId(id));
    const docs = await this.model
      .find({ _id: { $in: objectIds } })
      .select("user.discordUserId")
      .lean();

    const userIds = docs.map(
      (doc) => (doc as { user: { discordUserId: string } }).user.discordUserId,
    );
    return [...new Set(userIds)];
  }

  async findWorkspaceIdsByFeedIds(feedIds: string[]): Promise<string[]> {
    if (feedIds.length === 0) return [];

    const objectIds = feedIds.map((id) => this.stringToObjectId(id));
    const workspaceIds = await this.model.distinct("workspaceId", {
      _id: { $in: objectIds },
      workspaceId: { $ne: null },
    });

    return workspaceIds.map((id) => (id as Types.ObjectId).toString());
  }

  async findManyWithConnectionsByFilter(
    filter: Record<string, unknown>,
  ): Promise<UserFeedWithConnections[]> {
    const docs = await this.model.find(filter).select("_id connections").lean();
    return docs.map((doc) => {
      const docWithId = doc as UserFeedDoc & { _id: Types.ObjectId };
      const discordChannels = docWithId.connections
        .discordChannels as unknown as DiscordChannelConnectionDoc[];
      return {
        id: this.objectIdToString(docWithId._id),
        connections: {
          discordChannels: discordChannels.map((conn) =>
            this.mapDiscordChannelConnection(conn),
          ),
        },
      };
    });
  }

  async *getFeedsGroupedByUserForLimitEnforcement(
    query: UserFeedLimitEnforcementQuery,
  ): AsyncIterable<UserFeedLimitEnforcementResult> {
    // Workspace feeds (workspaceId set) are excluded: the personal feed-limit
    // enforcement is keyed on the creator's discordUserId and must not disable
    // a workspace feed under the creator's personal limit.
    const matchFilter =
      query.type === "include"
        ? {
            "user.discordUserId": { $in: query.discordUserIds },
            workspaceId: null,
          }
        : query.discordUserIds.length > 0
          ? {
              "user.discordUserId": { $nin: query.discordUserIds },
              workspaceId: null,
            }
          : { workspaceId: null };

    if (query.type === "include" && query.discordUserIds.length === 0) {
      return;
    }

    const cursor = this.model
      .aggregate([
        {
          $match: matchFilter,
        },
        {
          $sort: { createdAt: 1 },
        },
        {
          $group: {
            _id: "$user.discordUserId",
            disabledFeedIds: {
              $push: {
                $cond: [
                  {
                    $eq: [
                      "$disabledCode",
                      UserFeedDisabledCode.ExceededFeedLimit,
                    ],
                  },
                  "$_id",
                  "$$REMOVE",
                ],
              },
            },
            enabledFeedIds: {
              $push: {
                $cond: [
                  {
                    $not: [
                      {
                        $in: [
                          "$disabledCode",
                          [
                            UserFeedDisabledCode.ExceededFeedLimit,
                            UserFeedDisabledCode.Manual,
                          ],
                        ],
                      },
                    ],
                  },
                  "$_id",
                  "$$REMOVE",
                ],
              },
            },
          },
        },
      ])
      .cursor();

    for await (const doc of cursor) {
      const result = doc as {
        _id: string;
        disabledFeedIds: Types.ObjectId[];
        enabledFeedIds: Types.ObjectId[];
      };

      yield {
        discordUserId: result._id,
        disabledFeedIds: result.disabledFeedIds.map((id) => id.toString()),
        enabledFeedIds: result.enabledFeedIds.map((id) => id.toString()),
      };
    }
  }

  // Workspace analog of getFeedsGroupedByUserForLimitEnforcement: groups by
  // workspaceId so a workspace's feed count is enforced against the workspace's
  // own limit, never the creator's personal one.
  async *getFeedsGroupedByWorkspaceForLimitEnforcement(
    query: WorkspaceFeedLimitEnforcementQuery,
  ): AsyncIterable<WorkspaceFeedLimitEnforcementResult> {
    if (query.type === "include" && query.workspaceIds.length === 0) {
      return;
    }

    const matchFilter =
      query.type === "include"
        ? {
            workspaceId: {
              $in: query.workspaceIds.map((id) => this.stringToObjectId(id)),
            },
          }
        : { workspaceId: { $ne: null } };

    const cursor = this.model
      .aggregate([
        {
          $match: matchFilter,
        },
        {
          $sort: { createdAt: 1 },
        },
        {
          $group: {
            _id: "$workspaceId",
            disabledFeedIds: {
              $push: {
                $cond: [
                  {
                    $eq: [
                      "$disabledCode",
                      UserFeedDisabledCode.ExceededFeedLimit,
                    ],
                  },
                  "$_id",
                  "$$REMOVE",
                ],
              },
            },
            enabledFeedIds: {
              $push: {
                $cond: [
                  {
                    $not: [
                      {
                        $in: [
                          "$disabledCode",
                          [
                            UserFeedDisabledCode.ExceededFeedLimit,
                            UserFeedDisabledCode.Manual,
                          ],
                        ],
                      },
                    ],
                  },
                  "$_id",
                  "$$REMOVE",
                ],
              },
            },
          },
        },
      ])
      .cursor();

    for await (const doc of cursor) {
      const result = doc as {
        _id: Types.ObjectId;
        disabledFeedIds: Types.ObjectId[];
        enabledFeedIds: Types.ObjectId[];
      };

      yield {
        workspaceId: result._id.toString(),
        disabledFeedIds: result.disabledFeedIds.map((id) => id.toString()),
        enabledFeedIds: result.enabledFeedIds.map((id) => id.toString()),
      };
    }
  }

  async getDistinctWorkspaceIdsWithFeeds(): Promise<string[]> {
    const workspaceIds = await this.model.distinct("workspaceId", {
      workspaceId: { $ne: null },
    });

    return workspaceIds.map((id) => (id as Types.ObjectId).toString());
  }

  async disableFeedsByIds(
    feedIds: string[],
    disabledCode: UserFeedDisabledCode,
  ): Promise<void> {
    if (feedIds.length === 0) {
      return;
    }

    const objectIds = feedIds.map((id) => this.stringToObjectId(id));
    await this.model.updateMany(
      { _id: { $in: objectIds } },
      { $set: { disabledCode } },
    );
  }

  async enableFeedsByIds(feedIds: string[]): Promise<void> {
    if (feedIds.length === 0) {
      return;
    }

    const objectIds = feedIds.map((id) => this.stringToObjectId(id));
    await this.model.updateMany(
      { _id: { $in: objectIds } },
      { $unset: { disabledCode: "" } },
    );
  }

  async enforceWebhookConnections(
    target: WebhookEnforcementTarget,
  ): Promise<void> {
    if (target.type === "all-users" || !target.allowWebhooks) {
      const userFilter =
        target.type === "all-users"
          ? { $nin: target.supporterDiscordUserIds }
          : target.discordUserId;

      await this.model.updateMany(
        {
          "user.discordUserId": userFilter,
          // Workspace feeds derive webhook entitlement from workspace benefits, not the
          // creator's personal subscription.
          workspaceId: null,
          "connections.discordChannels": {
            $elemMatch: {
              "details.webhook.id": { $exists: true },
              disabledCode: {
                $nin: [
                  FeedConnectionDisabledCode.NotPaidSubscriber,
                  FeedConnectionDisabledCode.Manual,
                ],
              },
            },
          },
        },
        {
          $set: {
            "connections.discordChannels.$[].disabledCode":
              FeedConnectionDisabledCode.NotPaidSubscriber,
          },
        },
      );
    }

    if (target.type === "all-users" || target.allowWebhooks) {
      const userFilter =
        target.type === "all-users"
          ? { $in: target.supporterDiscordUserIds }
          : target.discordUserId;

      await this.model.updateMany(
        {
          "user.discordUserId": userFilter,
          workspaceId: null,
          "connections.discordChannels": {
            $elemMatch: {
              "details.webhook.id": { $exists: true },
              disabledCode: {
                $eq: FeedConnectionDisabledCode.NotPaidSubscriber,
              },
            },
          },
        },
        {
          $unset: { "connections.discordChannels.$[].disabledCode": "" },
        },
      );
    }
  }

  // Workspace analog of enforceWebhookConnections: webhook entitlement comes
  // from workspace benefits, not the creator's personal subscription.
  async enforceWorkspaceWebhookConnections(
    target: WorkspaceWebhookEnforcementTarget,
  ): Promise<void> {
    if (target.type === "all-workspaces" || !target.allowWebhooks) {
      const workspaceFilter =
        target.type === "all-workspaces"
          ? {
              $ne: null,
              $nin: target.webhookAllowedWorkspaceIds.map((id) =>
                this.stringToObjectId(id),
              ),
            }
          : this.stringToObjectId(target.workspaceId);

      await this.model.updateMany(
        {
          workspaceId: workspaceFilter,
          "connections.discordChannels": {
            $elemMatch: {
              "details.webhook.id": { $exists: true },
              disabledCode: {
                $nin: [
                  FeedConnectionDisabledCode.NotPaidSubscriber,
                  FeedConnectionDisabledCode.Manual,
                ],
              },
            },
          },
        },
        {
          $set: {
            "connections.discordChannels.$[].disabledCode":
              FeedConnectionDisabledCode.NotPaidSubscriber,
          },
        },
      );
    }

    if (
      (target.type === "all-workspaces" &&
        target.webhookAllowedWorkspaceIds.length > 0) ||
      (target.type === "single-workspace" && target.allowWebhooks)
    ) {
      const workspaceFilter =
        target.type === "all-workspaces"
          ? {
              $in: target.webhookAllowedWorkspaceIds.map((id) =>
                this.stringToObjectId(id),
              ),
            }
          : this.stringToObjectId(target.workspaceId);

      await this.model.updateMany(
        {
          workspaceId: workspaceFilter,
          "connections.discordChannels": {
            $elemMatch: {
              "details.webhook.id": { $exists: true },
              disabledCode: {
                $eq: FeedConnectionDisabledCode.NotPaidSubscriber,
              },
            },
          },
        },
        {
          $unset: { "connections.discordChannels.$[].disabledCode": "" },
        },
      );
    }
  }

  async enforceRefreshRates(
    target: RefreshRateEnforcementTarget,
    supporterRefreshRateSeconds: number,
  ): Promise<void> {
    if (target.type === "all-users") {
      const supporterDiscordUserIds = target.supporterLimits
        .filter(
          ({ refreshRateSeconds }) =>
            refreshRateSeconds === supporterRefreshRateSeconds,
        )
        .map(({ discordUserId }) => discordUserId);

      await this.model.updateMany(
        {
          userRefreshRateSeconds: supporterRefreshRateSeconds,
          "user.discordUserId": { $nin: supporterDiscordUserIds },
          // Workspace feeds keep their workspace-derived rate.
          workspaceId: null,
        },
        { $unset: { userRefreshRateSeconds: "" } },
      );
    } else {
      if (target.refreshRateSeconds === supporterRefreshRateSeconds) {
        return;
      }

      await this.model.updateMany(
        {
          userRefreshRateSeconds: supporterRefreshRateSeconds,
          "user.discordUserId": target.discordUserId,
          workspaceId: null,
        },
        { $unset: { userRefreshRateSeconds: "" } },
      );
    }
  }

  // Workspace analog of enforceRefreshRates: removes the fast-rate override on
  // workspace feeds whose workspace benefits no longer grant it.
  async enforceWorkspaceRefreshRates(
    target: WorkspaceRefreshRateEnforcementTarget,
    supporterRefreshRateSeconds: number,
  ): Promise<void> {
    if (target.type === "all-workspaces") {
      await this.model.updateMany(
        {
          userRefreshRateSeconds: supporterRefreshRateSeconds,
          workspaceId: {
            $ne: null,
            $nin: target.fastRateWorkspaceIds.map((id) =>
              this.stringToObjectId(id),
            ),
          },
        },
        { $unset: { userRefreshRateSeconds: "" } },
      );
    } else {
      if (target.refreshRateSeconds === supporterRefreshRateSeconds) {
        return;
      }

      await this.model.updateMany(
        {
          userRefreshRateSeconds: supporterRefreshRateSeconds,
          workspaceId: this.stringToObjectId(target.workspaceId),
        },
        { $unset: { userRefreshRateSeconds: "" } },
      );
    }
  }

  async deleteAll(): Promise<void> {
    await this.model.deleteMany({});
  }

  // Migration methods
  async countAllFeeds(): Promise<number> {
    return this.model.countDocuments().exec();
  }

  async *iterateAllFeedsForSlotRecalculation(): AsyncIterable<FeedForSlotOffsetRecalculation> {
    const cursor = this.model
      .find({})
      .select("_id url refreshRateSeconds userRefreshRateSeconds")
      .lean()
      .cursor();

    for await (const doc of cursor) {
      yield {
        id: this.objectIdToString((doc as { _id: Types.ObjectId })._id),
        url: doc.url,
        refreshRateSeconds: doc.refreshRateSeconds ?? undefined,
        userRefreshRateSeconds: doc.userRefreshRateSeconds ?? undefined,
      };
    }
  }

  async *iterateFeedsMissingSlotOffset(): AsyncIterable<{
    id: string;
    url: string;
    effectiveRefreshRateSeconds: number;
  }> {
    const cursor = this.model
      .find({ slotOffsetMs: { $exists: false } })
      .select("_id url refreshRateSeconds userRefreshRateSeconds")
      .lean()
      .cursor();

    for await (const doc of cursor) {
      const feedDoc = doc as {
        _id: Types.ObjectId;
        url?: string;
        refreshRateSeconds?: number;
        userRefreshRateSeconds?: number;
      };
      const effectiveRefreshRate =
        feedDoc.userRefreshRateSeconds ?? feedDoc.refreshRateSeconds;

      if (!effectiveRefreshRate || !feedDoc.url) {
        continue;
      }

      yield {
        id: feedDoc._id.toString(),
        url: feedDoc.url,
        effectiveRefreshRateSeconds: effectiveRefreshRate,
      };
    }
  }

  async bulkUpdateSlotOffsets(
    operations: Array<{ feedId: string; slotOffsetMs: number }>,
  ): Promise<void> {
    if (operations.length === 0) {
      return;
    }

    const bulkOps = operations.map(({ feedId, slotOffsetMs }) => ({
      updateOne: {
        filter: { _id: this.stringToObjectId(feedId) },
        update: { $set: { slotOffsetMs } },
      },
    }));

    await this.model.bulkWrite(bulkOps);
  }

  async *iterateFeedsMissingUserId(): AsyncIterable<{
    id: string;
    userDiscordUserId: string;
  }> {
    const cursor = this.model
      .find({ "user.id": { $exists: false } })
      .select("_id user.discordUserId")
      .lean()
      .cursor();

    for await (const doc of cursor) {
      const feedDoc = doc as {
        _id: Types.ObjectId;
        user?: { discordUserId: string };
      };

      if (!feedDoc.user?.discordUserId) {
        continue;
      }

      yield {
        id: feedDoc._id.toString(),
        userDiscordUserId: feedDoc.user.discordUserId,
      };
    }
  }

  async bulkUpdateUserIds(
    operations: Array<{ feedId: string; userId: string }>,
  ): Promise<void> {
    if (operations.length === 0) {
      return;
    }

    const bulkOps = operations.map(({ feedId, userId }) => ({
      updateOne: {
        filter: { _id: this.stringToObjectId(feedId) },
        update: { $set: { "user.id": this.stringToObjectId(userId) } },
      },
    }));

    await this.model.bulkWrite(bulkOps);
  }

  async migrateCustomPlaceholderSteps(
    addIdAndType: (step: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<number> {
    const cursor = this.model
      .find({
        "connections.discordChannels": {
          $elemMatch: {
            customPlaceholders: {
              $elemMatch: {
                id: { $exists: true },
              },
            },
          },
        },
      })
      .cursor();

    let count = 0;
    for await (const doc of cursor) {
      const mongooseDoc = doc as unknown as {
        _id: Types.ObjectId;
        connections: {
          discordChannels: Array<{
            customPlaceholders?: Array<{
              steps: Array<Record<string, unknown>>;
            }>;
          }>;
        };
        get: (path: string) => {
          discordChannels: Array<{
            customPlaceholders?: Array<{
              steps: Array<Record<string, unknown>>;
            }>;
          }>;
        };
        save: () => Promise<unknown>;
      };

      const channels = mongooseDoc.get("connections").discordChannels;
      const updatedChannels = channels.map((channel) => {
        if (!channel.customPlaceholders) {
          return channel;
        }
        return {
          ...channel,
          customPlaceholders: channel.customPlaceholders.map((placeholder) => ({
            ...placeholder,
            steps: placeholder.steps.map(addIdAndType),
          })),
        };
      });

      mongooseDoc.connections.discordChannels = updatedChannels;
      await mongooseDoc.save();
      count++;
    }

    return count;
  }

  async convertStringUserIdsToObjectIds(): Promise<number> {
    const collection = this.model.collection;
    const cursor = collection.find({
      "user.id": { $type: "string" },
    });

    let converted = 0;
    for await (const doc of cursor) {
      const rawDoc = doc as {
        _id: Types.ObjectId;
        user?: { id?: string };
      };

      if (!rawDoc.user?.id || typeof rawDoc.user.id !== "string") {
        continue;
      }

      await collection.updateOne(
        { _id: rawDoc._id },
        { $set: { "user.id": new Types.ObjectId(rawDoc.user.id) } },
      );
      converted++;
    }

    return converted;
  }

  async cloneConnectionToFeeds(
    input: CloneConnectionToFeedsInput,
  ): Promise<CloneConnectionToFeedsResult> {
    const { ownerDiscordUserId, target, connectionData } = input;
    if (!ownerDiscordUserId) {
      throw new TypeError("An owner is required to clone connections to feeds");
    }

    const ownershipFilter = this.getFeedManagementFilter(ownerDiscordUserId);
    const selectionFilter =
      target.type === "selected"
        ? {
            _id: { $in: target.feedIds.map((id) => this.stringToObjectId(id)) },
          }
        : {
            ...(target.excludeFeedIds?.length
              ? {
                  _id: {
                    $nin: target.excludeFeedIds.map((id) =>
                      this.stringToObjectId(id),
                    ),
                  },
                }
              : {}),
            ...(target.search ? this.getSearchFilter(target.search) : {}),
          };

    const feedsToUpdate = this.model
      .find({ $and: [ownershipFilter, selectionFilter] })
      .cursor();
    const bulkWriteDocs: Parameters<typeof this.model.bulkWrite>[0] = [];
    const feedIdToConnectionId: Array<{
      feedId: string;
      connectionId: string;
    }> = [];

    for await (const feed of feedsToUpdate) {
      const feedDoc = feed as { _id: Types.ObjectId };
      const newConnectionId = this.generateId();

      feedIdToConnectionId.push({
        feedId: feedDoc._id.toString(),
        connectionId: newConnectionId,
      });

      bulkWriteDocs.push({
        updateOne: {
          filter: { _id: feedDoc._id, ...ownershipFilter },
          update: {
            $push: {
              "connections.discordChannels": {
                ...connectionData,
                id: this.stringToObjectId(newConnectionId),
              },
            },
          } as Record<string, unknown>,
        },
      });
    }

    if (bulkWriteDocs.length === 0) {
      return { feedIdToConnectionId };
    }

    const result = await this.model.bulkWrite(bulkWriteDocs);
    if (result.modifiedCount === bulkWriteDocs.length) {
      return { feedIdToConnectionId };
    }

    // A feed can disappear or change ownership after the cursor selects it.
    const updatedFeeds = await this.model
      .find(
        {
          _id: {
            $in: feedIdToConnectionId.map(({ feedId }) =>
              this.stringToObjectId(feedId),
            ),
          },
        },
        { "connections.discordChannels.id": 1 },
      )
      .lean();
    const updatedConnectionIds = new Set(
      updatedFeeds.flatMap(
        (feed) =>
          feed.connections?.discordChannels?.map(({ id }) => id.toString()) ??
          [],
      ),
    );

    return {
      feedIdToConnectionId: feedIdToConnectionId.filter(({ connectionId }) =>
        updatedConnectionIds.has(connectionId),
      ),
    };
  }

  private buildCopySettingsFilter(target: CopySettingsTarget) {
    const ownershipFilter = this.getFeedManagementFilter(
      target.ownerDiscordUserId,
    );

    if (target.type === "selected" && target.feedIds) {
      return {
        _id: {
          $in: target.feedIds.map((id) => this.stringToObjectId(id)),
        },
        ...ownershipFilter,
      };
    }

    const andConditions: Record<string, unknown>[] = [ownershipFilter];

    if (target.search) {
      andConditions.push(this.getSearchFilter(target.search));
    }

    const excludedIds = [
      target.excludeFeedId,
      ...(target.excludeFeedIds ?? []),
    ];

    return {
      _id: {
        $nin: excludedIds.map((id) => this.stringToObjectId(id)),
      },
      $and: andConditions,
    };
  }

  async copySettingsToFeeds(input: CopySettingsToFeedsInput): Promise<number> {
    const { target, settings } = input;

    const filter = this.buildCopySettingsFilter(target);

    const setQuery: Record<string, unknown> = {};
    const unsetQuery: Record<string, unknown> = {};

    if (settings.passingComparisons !== undefined) {
      setQuery.passingComparisons = settings.passingComparisons;
    }

    if (settings.blockingComparisons !== undefined) {
      setQuery.blockingComparisons = settings.blockingComparisons;
    }

    if (settings.externalProperties !== undefined) {
      setQuery.externalProperties = settings.externalProperties?.map((p) => ({
        ...p,
        id: new Types.ObjectId().toHexString(),
      }));
    }

    if (settings.dateCheckOptions !== undefined) {
      setQuery.dateCheckOptions = settings.dateCheckOptions;
    }

    if (settings.formatOptions !== undefined) {
      setQuery.formatOptions = settings.formatOptions;
    }

    if (settings.userRefreshRateSeconds !== undefined) {
      if (settings.userRefreshRateSeconds === null) {
        unsetQuery.userRefreshRateSeconds = "";
      } else {
        setQuery.userRefreshRateSeconds = settings.userRefreshRateSeconds;
      }
    }

    if (settings.connections !== undefined) {
      setQuery.connections = {
        discordChannels: settings.connections.discordChannels.map((c) => ({
          ...c,
          id: new Types.ObjectId().toHexString(),
        })),
      };
    }

    const updateDoc: Record<string, unknown> = {};

    if (Object.keys(setQuery).length > 0) {
      updateDoc.$set = setQuery;
    }

    if (Object.keys(unsetQuery).length > 0) {
      updateDoc.$unset = unsetQuery;
    }

    if (Object.keys(updateDoc).length === 0) {
      return 0;
    }

    const result = await this.model.updateMany(filter, updateDoc);

    return result.modifiedCount;
  }

  async findFeedsWithApplicationOwnedWebhooks(
    target: CopySettingsTarget,
  ): Promise<UserFeedWithConnections[]> {
    const baseFilter = this.buildCopySettingsFilter(target);

    const filter = {
      ...baseFilter,
      "connections.discordChannels.details.webhook.isApplicationOwned": true,
    };

    const docs = await this.model.find(filter).select("_id connections").lean();

    return docs.map((doc) => {
      const docWithId = doc as UserFeedDoc & { _id: Types.ObjectId };
      const discordChannels = docWithId.connections
        .discordChannels as unknown as DiscordChannelConnectionDoc[];
      return {
        id: this.objectIdToString(docWithId._id),
        connections: {
          discordChannels: discordChannels.map((conn) =>
            this.mapDiscordChannelConnection(conn),
          ),
        },
      };
    });
  }

  async findByInviteIdAndOwner(
    inviteId: string,
    ownerDiscordUserId: string,
  ): Promise<IUserFeed | null> {
    const doc = await this.model
      .findOne({
        "user.discordUserId": ownerDiscordUserId,
        "shareManageOptions.invites.id": this.stringToObjectId(inviteId),
      })
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async findByInviteIdAndInvitee(
    inviteId: string,
    inviteeDiscordUserId: string,
  ): Promise<IUserFeed | null> {
    const doc = await this.model
      .findOne({
        "shareManageOptions.invites": {
          $elemMatch: {
            id: this.stringToObjectId(inviteId),
            discordUserId: inviteeDiscordUserId,
          },
        },
      })
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async deleteInviteFromFeed(feedId: string, inviteId: string): Promise<void> {
    await this.model.updateOne(
      { _id: this.stringToObjectId(feedId) },
      {
        $pull: {
          "shareManageOptions.invites": {
            id: this.stringToObjectId(inviteId),
          },
        },
      },
    );
  }

  async updateInviteStatus(
    feedId: string,
    inviteId: string,
    status: UserFeedManagerStatus,
  ): Promise<IUserFeed | null> {
    const doc = await this.model
      .findOneAndUpdate(
        {
          _id: this.stringToObjectId(feedId),
          "shareManageOptions.invites.id": this.stringToObjectId(inviteId),
        },
        {
          $set: {
            "shareManageOptions.invites.$.status": status,
          },
        },
        { new: true },
      )
      .lean();

    if (!doc) {
      return null;
    }

    return this.toEntity(doc as UserFeedDoc & { _id: Types.ObjectId });
  }

  async addInviteToFeed(
    feedId: string,
    invite: AddInviteToFeedInput,
  ): Promise<void> {
    const inviteDoc = {
      id: new Types.ObjectId(),
      discordUserId: invite.discordUserId,
      type: invite.type,
      status: invite.status,
      connections: invite.connections?.map((c) => ({
        connectionId: this.stringToObjectId(c.connectionId),
      })),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const feed = await this.model
      .findById(this.stringToObjectId(feedId))
      .lean();

    if (!feed) {
      throw new Error(`Feed ${feedId} not found`);
    }

    if (!feed.shareManageOptions) {
      await this.model.updateOne(
        { _id: this.stringToObjectId(feedId) },
        {
          $set: {
            shareManageOptions: { invites: [inviteDoc] },
          },
        },
      );
    } else {
      await this.model.updateOne(
        { _id: this.stringToObjectId(feedId) },
        {
          $push: {
            "shareManageOptions.invites": inviteDoc,
          },
        },
      );
    }
  }

  async updateInvite(
    feedId: string,
    inviteIndex: number,
    updates: UpdateInviteRepoInput,
  ): Promise<void> {
    const setUpdates: Record<string, unknown> = {};
    const unsetUpdates: Record<string, unknown> = {};

    if (updates.status !== undefined) {
      setUpdates[`shareManageOptions.invites.${inviteIndex}.status`] =
        updates.status;
    }

    if (updates.connections !== undefined) {
      if (updates.connections === null) {
        unsetUpdates[
          `shareManageOptions.invites.${inviteIndex}.connectionRestricted`
        ] = "";
        unsetUpdates[`shareManageOptions.invites.${inviteIndex}.connections`] =
          "";
      } else {
        setUpdates[
          `shareManageOptions.invites.${inviteIndex}.connectionRestricted`
        ] = true;
        setUpdates[`shareManageOptions.invites.${inviteIndex}.connections`] =
          updates.connections.map((c) => ({
            connectionId: this.stringToObjectId(c.connectionId),
          }));
      }
    }

    const updateDoc: Record<string, unknown> = {};

    if (Object.keys(setUpdates).length > 0) {
      updateDoc.$set = setUpdates;
    }

    if (Object.keys(unsetUpdates).length > 0) {
      updateDoc.$unset = unsetUpdates;
    }

    if (Object.keys(updateDoc).length > 0) {
      await this.model.updateOne(
        { _id: this.stringToObjectId(feedId) },
        updateDoc,
      );
    }
  }

  async transferFeedOwnership(
    feedId: string,
    newOwnerDiscordUserId: string,
  ): Promise<void> {
    await this.model.updateOne(
      { _id: this.stringToObjectId(feedId) },
      {
        $set: {
          "user.discordUserId": newOwnerDiscordUserId,
          "shareManageOptions.invites": [],
        },
      },
    );
  }

  async findFeedsWithPendingInvitesForUser(
    discordUserId: string,
  ): Promise<UserFeedForPendingInvites[]> {
    const docs = await this.model
      .find({
        "shareManageOptions.invites": {
          $elemMatch: {
            discordUserId,
            status: UserFeedManagerStatus.Pending,
          },
        },
      })
      .select("_id title url user shareManageOptions")
      .lean();

    return docs.map((doc) => ({
      id: (doc._id as Types.ObjectId).toString(),
      title: doc.title,
      url: doc.url,
      user: { discordUserId: doc.user.discordUserId },
      shareManageOptions: {
        invites: (
          doc.shareManageOptions!.invites as unknown as ShareManageUserDoc[]
        ).map((invite) => ({
          id: invite.id.toString(),
          type: invite.type as UserFeedManagerInviteType,
          discordUserId: invite.discordUserId,
          status: invite.status as UserFeedManagerStatus,
          connections: invite.connections?.map((c) => ({
            connectionId: c.connectionId.toString(),
          })),
          createdAt: invite.createdAt,
          updatedAt: invite.updatedAt,
        })),
      },
    }));
  }

  async countPendingInvitesForUser(discordUserId: string): Promise<number> {
    return this.model.countDocuments({
      "shareManageOptions.invites": {
        $elemMatch: {
          discordUserId,
          status: UserFeedManagerStatus.Pending,
        },
      },
    });
  }

  async findDebugFeedUrls(): Promise<Set<string>> {
    const docs = await this.model.find({ debug: true }).select("url").lean();

    return new Set(docs.map((d) => d.url));
  }

  async getDistinctRefreshRates(): Promise<{
    refreshRateSeconds: number[];
    userRefreshRateSeconds: number[];
  }> {
    const [refreshRateSeconds, userRefreshRateSeconds] = await Promise.all([
      this.model.distinct("refreshRateSeconds").exec(),
      this.model.distinct("userRefreshRateSeconds").exec(),
    ]);

    return {
      refreshRateSeconds: refreshRateSeconds.filter(
        (r): r is number => typeof r === "number",
      ),
      userRefreshRateSeconds: userRefreshRateSeconds.filter(
        (r): r is number => typeof r === "number",
      ),
    };
  }

  async syncRefreshRates(input: RefreshRateSyncInput): Promise<void> {
    const {
      supporterLimits,
      defaultRefreshRateSeconds,
      premiumFloorSeconds,
      defaultPremiumFloorSeconds = 0,
      supporterPremiumFloorSeconds = 0,
    } = input;

    const allSupporterUserIds = supporterLimits.flatMap(
      (s) => s.discordUserIds,
    );

    // Metered platform feeds never sync below the provider floor; all other
    // feeds follow their tier rate.
    const rateOpsForGroup = (
      filter: Record<string, unknown>,
      refreshRateSeconds: number,
      additionalPremiumFloorSeconds = 0,
    ): Array<Parameters<typeof this.model.bulkWrite>[0][number]> => {
      const premiumRateSeconds = Math.max(
        refreshRateSeconds,
        premiumFloorSeconds,
        additionalPremiumFloorSeconds,
      );

      return [
        {
          updateMany: {
            filter: {
              ...filter,
              isMeteredPlatformFeed: true,
              refreshRateSeconds: { $ne: premiumRateSeconds },
            },
            update: { $set: { refreshRateSeconds: premiumRateSeconds } },
          },
        },
        ...(premiumFloorSeconds > 0
          ? [
              {
                updateMany: {
                  filter: {
                    ...filter,
                    isMeteredPlatformFeed: true,
                    userRefreshRateSeconds: {
                      $lt: premiumFloorSeconds,
                    },
                  },
                  update: {
                    $set: { userRefreshRateSeconds: premiumFloorSeconds },
                  },
                },
              },
            ]
          : []),
        ...(additionalPremiumFloorSeconds > 0
          ? [
              {
                updateMany: {
                  filter: {
                    ...filter,
                    isMeteredPlatformFeed: true,
                    userRefreshRateSeconds: {
                      $lt: additionalPremiumFloorSeconds,
                    },
                  },
                  update: { $unset: { userRefreshRateSeconds: "" } },
                },
              },
            ]
          : []),
        {
          updateMany: {
            filter: {
              ...filter,
              isMeteredPlatformFeed: { $ne: true },
              refreshRateSeconds: { $ne: refreshRateSeconds },
            },
            update: { $set: { refreshRateSeconds } },
          },
        },
      ];
    };

    const bulkOps: Parameters<typeof this.model.bulkWrite>[0] = [
      // workspaceId: null excludes workspace feeds — their refresh rate comes
      // from workspace benefits at creation, not the creator's personal
      // benefits.
      ...supporterLimits.flatMap(({ discordUserIds, refreshRateSeconds }) =>
        rateOpsForGroup(
          { "user.discordUserId": { $in: discordUserIds }, workspaceId: null },
          refreshRateSeconds,
          supporterPremiumFloorSeconds,
        ),
      ),
      ...rateOpsForGroup(
        {
          "user.discordUserId": { $nin: allSupporterUserIds },
          workspaceId: null,
        },
        defaultRefreshRateSeconds,
        defaultPremiumFloorSeconds,
      ),
    ];

    if (bulkOps.length > 0) {
      await this.model.bulkWrite(bulkOps);
    }
  }

  async syncMaxDailyArticles(input: MaxDailyArticlesSyncInput): Promise<void> {
    const { supporterLimits, defaultMaxDailyArticles } = input;

    const allSupporterUserIds = supporterLimits.flatMap(
      (s) => s.discordUserIds,
    );

    const bulkOps: Parameters<typeof this.model.bulkWrite>[0] = [
      // workspaceId: null excludes workspace feeds — their daily article limit comes from
      // workspace benefits at creation, not the creator's benefits.
      ...supporterLimits.map(({ discordUserIds, maxDailyArticles }) => ({
        updateMany: {
          filter: {
            "user.discordUserId": { $in: discordUserIds },
            workspaceId: null,
            maxDailyArticles: { $ne: maxDailyArticles },
          },
          update: { $set: { maxDailyArticles } },
        },
      })),
      {
        updateMany: {
          filter: {
            "user.discordUserId": { $nin: allSupporterUserIds },
            workspaceId: null,
            maxDailyArticles: { $ne: defaultMaxDailyArticles },
          },
          update: { $set: { maxDailyArticles: defaultMaxDailyArticles } },
        },
      },
    ];

    if (bulkOps.length > 0) {
      await this.model.bulkWrite(bulkOps);
    }
  }

  // Workspace analogs of syncRefreshRates/syncMaxDailyArticles: workspace feeds
  // are stamped from workspace benefits at creation, so a benefits change must
  // re-stamp them here or it never takes effect.
  async syncWorkspaceRefreshRates(
    input: WorkspaceRefreshRateSyncInput,
  ): Promise<void> {
    // Same metered-provider floor as the personal-feed sync: a workspace tier
    // rate must not push metered feeds below their per-fetch cost floor.
    const bulkOps: Parameters<typeof this.model.bulkWrite>[0] =
      input.workspaceLimits.flatMap(({ workspaceIds, refreshRateSeconds }) => {
        const workspaceFilter = {
          workspaceId: {
            $in: workspaceIds.map((id) => this.stringToObjectId(id)),
          },
        };
        const premiumRateSeconds = resolvePremiumFeedIntervalSeconds(
          refreshRateSeconds,
          input.premiumFloorSeconds,
        );

        return [
          ...(premiumRateSeconds !== refreshRateSeconds
            ? [
                {
                  updateMany: {
                    filter: {
                      ...workspaceFilter,
                      isMeteredPlatformFeed: true,
                      refreshRateSeconds: { $ne: premiumRateSeconds },
                    },
                    update: {
                      $set: { refreshRateSeconds: premiumRateSeconds },
                    },
                  },
                },
              ]
            : []),
          {
            updateMany: {
              filter: {
                ...workspaceFilter,
                isMeteredPlatformFeed: { $ne: true },
                refreshRateSeconds: { $ne: refreshRateSeconds },
              },
              update: { $set: { refreshRateSeconds } },
            },
          },
        ];
      });

    if (bulkOps.length > 0) {
      await this.model.bulkWrite(bulkOps);
    }
  }

  async syncWorkspaceMaxDailyArticles(
    input: WorkspaceMaxDailyArticlesSyncInput,
  ): Promise<void> {
    const bulkOps: Parameters<typeof this.model.bulkWrite>[0] =
      input.workspaceLimits.map(({ workspaceIds, maxDailyArticles }) => ({
        updateMany: {
          filter: {
            workspaceId: {
              $in: workspaceIds.map((id) => this.stringToObjectId(id)),
            },
            maxDailyArticles: { $ne: maxDailyArticles },
          },
          update: { $set: { maxDailyArticles } },
        },
      }));

    if (bulkOps.length > 0) {
      await this.model.bulkWrite(bulkOps);
    }
  }

  async *iterateFeedsForRefreshRateSync(
    input: RefreshRateSyncInput,
  ): AsyncIterable<
    FeedForSlotOffsetRecalculation & { newRefreshRateSeconds: number }
  > {
    const {
      supporterLimits,
      defaultRefreshRateSeconds,
      premiumFloorSeconds,
      defaultPremiumFloorSeconds = 0,
      supporterPremiumFloorSeconds = 0,
    } = input;
    const allSupporterUserIds = supporterLimits.flatMap(
      (s) => s.discordUserIds,
    );

    for (const { discordUserIds, refreshRateSeconds } of supporterLimits) {
      const premiumRateSeconds = resolvePremiumFeedIntervalSeconds(
        refreshRateSeconds,
        premiumFloorSeconds,
        supporterPremiumFloorSeconds,
      );
      const cursor = this.model
        .find({
          "user.discordUserId": { $in: discordUserIds },
          workspaceId: null,
          $or: [
            {
              isMeteredPlatformFeed: { $ne: true },
              refreshRateSeconds: { $ne: refreshRateSeconds },
            },
            {
              isMeteredPlatformFeed: true,
              refreshRateSeconds: { $ne: premiumRateSeconds },
            },
            {
              isMeteredPlatformFeed: true,
              userRefreshRateSeconds: {
                $lt: Math.max(
                  premiumFloorSeconds,
                  supporterPremiumFloorSeconds,
                ),
              },
            },
          ],
        })
        .select("_id url userRefreshRateSeconds isMeteredPlatformFeed")
        .lean()
        .cursor();

      for await (const feed of cursor) {
        yield {
          id: (feed._id as Types.ObjectId).toString(),
          url: feed.url as string,
          userRefreshRateSeconds:
            feed.isMeteredPlatformFeed &&
            typeof feed.userRefreshRateSeconds === "number"
              ? Math.max(
                  feed.userRefreshRateSeconds,
                  premiumFloorSeconds,
                  supporterPremiumFloorSeconds,
                )
              : (feed.userRefreshRateSeconds as number | undefined),
          isMeteredPlatformFeed: feed.isMeteredPlatformFeed as
            boolean | undefined,
          newRefreshRateSeconds: feed.isMeteredPlatformFeed
            ? premiumRateSeconds
            : refreshRateSeconds,
        };
      }
    }

    const defaultPlatformFloorSeconds = resolvePremiumFeedIntervalSeconds(
      premiumFloorSeconds,
      defaultPremiumFloorSeconds,
    );
    const defaultPlatformRateSeconds = resolvePremiumFeedIntervalSeconds(
      defaultRefreshRateSeconds,
      defaultPlatformFloorSeconds,
    );
    const cursor = this.model
      .find({
        "user.discordUserId": { $nin: allSupporterUserIds },
        workspaceId: null,
        $or: [
          {
            isMeteredPlatformFeed: { $ne: true },
            refreshRateSeconds: { $ne: defaultRefreshRateSeconds },
          },
          {
            isMeteredPlatformFeed: true,
            refreshRateSeconds: { $ne: defaultPlatformRateSeconds },
          },
          {
            isMeteredPlatformFeed: true,
            userRefreshRateSeconds: { $lt: defaultPlatformFloorSeconds },
          },
        ],
      })
      .select("_id url userRefreshRateSeconds isMeteredPlatformFeed")
      .lean()
      .cursor();

    for await (const feed of cursor) {
      const storedUserRefreshRateSeconds =
        typeof feed.userRefreshRateSeconds === "number"
          ? feed.userRefreshRateSeconds
          : undefined;
      const clampedUserRefreshRateSeconds =
        feed.isMeteredPlatformFeed && storedUserRefreshRateSeconds !== undefined
          ? Math.max(storedUserRefreshRateSeconds, premiumFloorSeconds)
          : storedUserRefreshRateSeconds;
      const userRefreshRateSeconds =
        feed.isMeteredPlatformFeed &&
        clampedUserRefreshRateSeconds !== undefined &&
        clampedUserRefreshRateSeconds < defaultPremiumFloorSeconds
          ? undefined
          : clampedUserRefreshRateSeconds;

      yield {
        id: (feed._id as Types.ObjectId).toString(),
        url: feed.url as string,
        userRefreshRateSeconds,
        isMeteredPlatformFeed: feed.isMeteredPlatformFeed as
          boolean | undefined,
        newRefreshRateSeconds: feed.isMeteredPlatformFeed
          ? defaultPlatformRateSeconds
          : defaultRefreshRateSeconds,
      };
    }
  }

  async *iterateWorkspaceFeedsForRefreshRateSync(
    input: WorkspaceRefreshRateSyncInput,
  ): AsyncIterable<
    FeedForSlotOffsetRecalculation & { newRefreshRateSeconds: number }
  > {
    for (const { workspaceIds, refreshRateSeconds } of input.workspaceLimits) {
      const cursor = this.model
        .find({
          workspaceId: {
            $in: workspaceIds.map((id) => this.stringToObjectId(id)),
          },
          refreshRateSeconds: { $ne: refreshRateSeconds },
        })
        .select("_id url userRefreshRateSeconds isMeteredPlatformFeed")
        .lean()
        .cursor();

      for await (const feed of cursor) {
        yield {
          id: (feed._id as Types.ObjectId).toString(),
          url: feed.url as string,
          userRefreshRateSeconds: feed.userRefreshRateSeconds as
            number | undefined,
          isMeteredPlatformFeed: feed.isMeteredPlatformFeed as
            boolean | undefined,
          newRefreshRateSeconds: feed.isMeteredPlatformFeed
            ? Math.max(refreshRateSeconds, input.premiumFloorSeconds)
            : refreshRateSeconds,
        };
      }
    }
  }

  async *iterateUrlsForRefreshRate(
    refreshRateSeconds: number,
    slotWindow: SlotWindow,
  ): AsyncIterable<ScheduledFeedUrl> {
    const pipeline = getCommonFeedAggregateStages({
      refreshRateSeconds,
      slotWindow,
      includeRecoveryFeeds: true,
    });
    pipeline.push({
      $group: {
        _id: "$url",
        isMeteredPlatformFeed: { $max: "$isMeteredPlatformFeed" },
      },
    });

    const cursor = this.model
      .aggregate(pipeline, {
        readPreference: "secondaryPreferred",
      })
      .cursor();

    for await (const doc of cursor) {
      if (doc._id) {
        yield {
          url: doc._id,
          isMeteredPlatformFeed: doc.isMeteredPlatformFeed === true,
        };
      }
    }
  }

  async *iterateFeedsWithLookupKeysForRefreshRate(
    refreshRateSeconds: number,
    slotWindow: SlotWindow,
  ): AsyncIterable<ScheduledFeedWithLookupKey> {
    const pipeline = getCommonFeedAggregateStages({
      refreshRateSeconds,
      slotWindow,
      withLookupKeys: true,
      includeRecoveryFeeds: true,
    });
    pipeline.push({
      $project: {
        url: 1,
        isMeteredPlatformFeed: 1,
        feedRequestLookupKey: 1,
        workspaceId: 1,
        users: 1,
        workspaces: 1,
      },
    });

    const cursor = this.model
      .aggregate(pipeline, {
        readPreference: "secondaryPreferred",
      })
      .cursor();

    for await (const doc of cursor) {
      yield {
        url: doc.url,
        isMeteredPlatformFeed: doc.isMeteredPlatformFeed === true,
        feedRequestLookupKey: doc.feedRequestLookupKey,
        workspaceId: doc.workspaceId?.toString(),
        users: doc.users || [],
        workspaces: doc.workspaces || [],
      };
    }
  }

  async updateHealthStatusByFilter(
    filter: { url?: string; lookupKey?: string },
    healthStatus: UserFeedHealthStatus,
    excludeStatus?: UserFeedHealthStatus,
    excludeDisabledCode?: boolean,
  ): Promise<number> {
    const queryFilter: Record<string, unknown> = filter.lookupKey
      ? { feedRequestLookupKey: filter.lookupKey }
      : { url: filter.url };

    if (excludeStatus) {
      queryFilter.healthStatus = { $ne: excludeStatus };
    }

    if (excludeDisabledCode) {
      queryFilter.disabledCode = { $exists: false };
    }

    const result = await this.model.updateMany(queryFilter, {
      $set: { healthStatus },
    });

    return result.modifiedCount;
  }

  async countWithHealthStatusFilter(
    filter: { url?: string; lookupKey?: string },
    excludeHealthStatus: UserFeedHealthStatus,
  ): Promise<number> {
    const queryFilter: Record<string, unknown> = filter.lookupKey
      ? { feedRequestLookupKey: filter.lookupKey }
      : { url: filter.url };

    queryFilter.healthStatus = { $ne: excludeHealthStatus };

    return this.model.countDocuments(queryFilter);
  }

  async findBulkRetryableFeeds(
    workspaceId: string,
  ): Promise<BulkRetryableFeed[]> {
    const pipeline: PipelineStage[] = [
      {
        $match: {
          workspaceId: this.stringToObjectId(workspaceId),
          disabledCode: UserFeedDisabledCode.FailedRequests,
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "user.discordUserId",
          foreignField: "discordUserId",
          as: "users",
        },
      },
      {
        $lookup: {
          from: "workspaces",
          localField: "workspaceId",
          foreignField: "_id",
          as: "workspaces",
        },
      },
      {
        $project: {
          url: 1,
          feedRequestLookupKey: 1,
          refreshRateSeconds: 1,
          users: 1,
          workspaces: 1,
        },
      },
    ];

    const docs = await this.model.aggregate(pipeline);

    return docs.map((doc) => ({
      url: doc.url as string,
      feedRequestLookupKey: (doc.feedRequestLookupKey as string) ?? null,
      refreshRateSeconds: doc.refreshRateSeconds as number,
      users: doc.users ?? [],
      workspaces: doc.workspaces ?? [],
    }));
  }

  async clearDisabledCodeForRecoveredFeeds(filter: {
    url?: string;
    lookupKey?: string;
  }): Promise<number> {
    const queryFilter: Record<string, unknown> = {
      disabledCode: UserFeedDisabledCode.FailedRequests,
      ...(filter.lookupKey
        ? { feedRequestLookupKey: filter.lookupKey }
        : { url: filter.url }),
    };

    const result = await this.model.updateMany(queryFilter, {
      $set: { healthStatus: UserFeedHealthStatus.Ok },
      $unset: { disabledCode: 1, recoveryStartedAt: 1 },
    });

    return result.modifiedCount;
  }

  async *iterateFeedsForDelivery(params: {
    url: string;
    refreshRateSeconds: number;
    debug?: boolean;
  }): AsyncIterable<UserFeedForDelivery> {
    const pipeline = getCommonFeedAggregateStages({
      url: params.url,
      refreshRateSeconds: params.refreshRateSeconds,
    });

    const cursor = this.model.aggregate(pipeline).cursor();

    for await (const doc of cursor) {
      yield this.mapToUserFeedForDelivery(doc);
    }
  }

  async *iterateFeedsWithLookupKeysForDelivery(params: {
    lookupKey: string;
    refreshRateSeconds: number;
    debug?: boolean;
  }): AsyncIterable<UserFeedForDelivery> {
    const pipeline = getCommonFeedAggregateStages({
      feedRequestLookupKey: params.lookupKey,
      refreshRateSeconds: params.refreshRateSeconds,
    });

    const cursor = this.model.aggregate(pipeline).cursor();

    for await (const doc of cursor) {
      yield this.mapToUserFeedForDelivery(doc);
    }
  }

  async *iterateScheduledFeedsForClockScheduling(): AsyncIterable<ScheduledFeedForClockScheduling> {
    const pipeline = getCommonFeedAggregateStages({
      includeAnyLookupKey: true,
      includeRecoveryFeeds: true,
      scheduledOnly: true,
    });
    pipeline.push({
      $project: {
        url: 1,
        isMeteredPlatformFeed: 1,
        refreshRateSeconds: 1,
        schedule: 1,
        lastScheduledFiredAt: 1,
        feedRequestLookupKey: 1,
        workspaceId: 1,
        users: 1,
        workspaces: 1,
      },
    });

    const cursor = this.model
      .aggregate(pipeline, {
        readPreference: "secondaryPreferred",
      })
      .cursor();

    for await (const doc of cursor) {
      yield {
        id: (doc._id as Types.ObjectId).toString(),
        url: doc.url,
        isMeteredPlatformFeed: doc.isMeteredPlatformFeed === true,
        minimumIntervalSeconds:
          doc.isMeteredPlatformFeed === true &&
          typeof doc.refreshRateSeconds === "number" &&
          doc.refreshRateSeconds >=
            FREE_PERSONAL_PREMIUM_FEED_REFRESH_RATE_SECONDS
            ? doc.refreshRateSeconds
            : undefined,
        schedule: doc.schedule,
        lastScheduledFiredAt: doc.lastScheduledFiredAt
          ? new Date(doc.lastScheduledFiredAt).getTime()
          : undefined,
        feedRequestLookupKey: doc.feedRequestLookupKey,
        workspaceId: doc.workspaceId?.toString(),
        users: doc.users || [],
        workspaces: doc.workspaces || [],
      };
    }
  }

  async *iterateScheduledFeedsForDelivery(params: {
    url: string;
  }): AsyncIterable<UserFeedForDelivery> {
    const pipeline = getCommonFeedAggregateStages({
      url: params.url,
      scheduledOnly: true,
    });

    const cursor = this.model.aggregate(pipeline).cursor();

    for await (const doc of cursor) {
      yield this.mapToUserFeedForDelivery(doc);
    }
  }

  async *iterateScheduledFeedsWithLookupKeysForDelivery(params: {
    lookupKey: string;
  }): AsyncIterable<UserFeedForDelivery> {
    const pipeline = getCommonFeedAggregateStages({
      feedRequestLookupKey: params.lookupKey,
      scheduledOnly: true,
    });

    const cursor = this.model.aggregate(pipeline).cursor();

    for await (const doc of cursor) {
      yield this.mapToUserFeedForDelivery(doc);
    }
  }

  async claimScheduledDeliveryOccurrence(
    feedId: string,
    occurredAt: number,
  ): Promise<boolean> {
    const result = await this.model.updateOne(
      {
        _id: this.stringToObjectId(feedId),
        $or: [
          { lastScheduledFiredAt: { $exists: false } },
          { lastScheduledFiredAt: { $lt: new Date(occurredAt) } },
        ],
      },
      {
        $set: { lastScheduledFiredAt: new Date(occurredAt) },
      },
    );

    return result.modifiedCount === 1;
  }

  private mapToUserFeedForDelivery(
    doc: Record<string, unknown>,
  ): UserFeedForDelivery {
    const typedDoc = doc as {
      _id: Types.ObjectId;
      url: string;
      debug?: boolean;
      maxDailyArticles?: number;
      connections: { discordChannels: DiscordChannelConnectionDoc[] };
      passingComparisons?: string[];
      blockingComparisons?: string[];
      formatOptions?: Record<string, unknown>;
      externalProperties?: Array<Record<string, unknown>>;
      dateCheckOptions?: Record<string, unknown>;
      feedRequestLookupKey?: string;
      schedule?: { times: string[]; timezone: string };
      workspaceId?: Types.ObjectId;
      user: { discordUserId: string };
      users?: Array<{
        externalCredentials?: Array<{
          type: string;
          data: Record<string, string>;
        }>;
        preferences?: Record<string, unknown>;
      }>;
      workspaces?: Array<{
        externalCredentials?: Array<{
          type: string;
          data: Record<string, string>;
        }>;
      }>;
    };

    return {
      id: typedDoc._id.toString(),
      url: typedDoc.url,
      debug: typedDoc.debug,
      maxDailyArticles: typedDoc.maxDailyArticles,
      connections: {
        discordChannels: typedDoc.connections.discordChannels.map((conn) =>
          this.mapDiscordChannelConnection(conn),
        ),
      },
      passingComparisons: typedDoc.passingComparisons,
      blockingComparisons: typedDoc.blockingComparisons,
      formatOptions:
        typedDoc.formatOptions as UserFeedForDelivery["formatOptions"],
      externalProperties:
        typedDoc.externalProperties as UserFeedForDelivery["externalProperties"],
      dateCheckOptions:
        typedDoc.dateCheckOptions as UserFeedForDelivery["dateCheckOptions"],
      feedRequestLookupKey: typedDoc.feedRequestLookupKey,
      schedule: typedDoc.schedule,
      workspaceId: typedDoc.workspaceId?.toString(),
      user: { discordUserId: typedDoc.user.discordUserId },
      users: typedDoc.users || [],
      workspaces: typedDoc.workspaces || [],
    };
  }

  async findIdsWithoutDisabledCode(filter: {
    url?: string;
    lookupKey?: string;
  }): Promise<string[]> {
    const queryFilter: Record<string, unknown> = filter.lookupKey
      ? { feedRequestLookupKey: filter.lookupKey }
      : { url: filter.url };

    queryFilter.disabledCode = { $exists: false };

    const docs = await this.model.find(queryFilter).select("_id").lean();

    return docs.map((doc) => (doc._id as Types.ObjectId).toString());
  }

  async setConnectionDisabledCode(
    feedId: string,
    connectionKey: string,
    connectionIndex: number,
    disabledCode: FeedConnectionDisabledCode,
    disabledDetail?: string,
  ): Promise<void> {
    const updateDoc: Record<string, unknown> = {
      [`connections.${connectionKey}.${connectionIndex}.disabledCode`]:
        disabledCode,
    };

    if (disabledDetail !== undefined) {
      updateDoc[
        `connections.${connectionKey}.${connectionIndex}.disabledDetail`
      ] = disabledDetail;
    }

    await this.model.updateOne(
      {
        _id: this.stringToObjectId(feedId),
        [`connections.${connectionKey}.${connectionIndex}.disabledCode`]: {
          $exists: false,
        },
      },
      { $set: updateDoc },
    );
  }

  async disableFeedsAndSetHealthStatus(
    feedIds: string[],
    disabledCode: UserFeedDisabledCode,
    healthStatus: UserFeedHealthStatus,
  ): Promise<void> {
    if (feedIds.length === 0) {
      return;
    }

    const objectIds = feedIds.map((id) => this.stringToObjectId(id));
    await this.model.updateMany(
      { _id: { $in: objectIds } },
      {
        $set: {
          disabledCode,
          healthStatus,
        },
      },
    );
  }

  async disableFeedByIdIfNotDisabled(
    feedId: string,
    disabledCode: UserFeedDisabledCode,
  ): Promise<boolean> {
    const result = await this.model.updateOne(
      {
        _id: this.stringToObjectId(feedId),
        disabledCode: { $exists: false },
      },
      { $set: { disabledCode } },
    );

    return result.modifiedCount > 0;
  }

  async disableFeedsByFilterIfNotDisabled(
    filter: { url?: string; lookupKey?: string },
    disabledCode: UserFeedDisabledCode,
  ): Promise<number> {
    const queryFilter: Record<string, unknown> = filter.lookupKey
      ? { feedRequestLookupKey: filter.lookupKey }
      : { url: filter.url };

    queryFilter.disabledCode = { $exists: false };

    const result = await this.model.updateMany(queryFilter, {
      $set: { disabledCode },
    });

    return result.modifiedCount;
  }
}
