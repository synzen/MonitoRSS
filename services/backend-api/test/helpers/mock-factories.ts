import { mock, type Mock } from "node:test";
import type { UserFeedsServiceDeps } from "../../src/services/user-feeds/types";
import type { SupportersServiceDeps } from "../../src/services/supporters/supporters.service";
import type { PatronBenefits } from "../../src/services/patrons/types";
import { GetArticlesResponseRequestStatus } from "../../src/services/feed-handler/types";
import type { IDiscordChannelConnection } from "../../src/repositories/interfaces/feed-connection.types";
import type { FeedConnectionDisabledCode } from "../../src/repositories/shared/enums";
import type { SessionAccessToken } from "../../src/services/discord-auth/types";
import type { IUserFeed } from "../../src/repositories/interfaces/user-feed.types";
import {
  PREMIUM_FEED_ALLOWANCES,
  FREE_PERSONAL_PREMIUM_FEED_REFRESH_RATE_SECONDS,
  resolveWorkspacePremiumAllowance,
} from "../../src/shared/utils/billing";
import { generateTestId } from "./test-id";

export function createMockAccessToken(userId: string): SessionAccessToken {
  return {
    access_token: `token-${userId}`,
    token_type: "Bearer",
    expires_in: 604800,
    refresh_token: "mock-refresh-token",
    scope: "identify guilds",
    expiresAt: Math.floor(Date.now() / 1000) + 604800,
    discord: { id: userId },
  };
}

export interface MockFeedHandlerOptions {
  url?: string;
  articles?: Array<Record<string, unknown>>;
  feedTitle?: string;
  requestStatus?: GetArticlesResponseRequestStatus;
  getArticlesError?: Error;
  onGetArticles?: (
    input: Parameters<
      UserFeedsServiceDeps["feedHandlerService"]["getArticles"]
    >[0],
  ) => void;
  onGetDeliveryPreview?: (
    input: Parameters<
      UserFeedsServiceDeps["feedHandlerService"]["getDeliveryPreview"]
    >[0],
  ) => void;
}

export function createMockFeedHandlerService(
  options: MockFeedHandlerOptions = {},
): UserFeedsServiceDeps["feedHandlerService"] {
  return {
    getArticles: async (
      input: Parameters<
        UserFeedsServiceDeps["feedHandlerService"]["getArticles"]
      >[0],
    ) => {
      options.onGetArticles?.(input);

      if (options.getArticlesError) {
        throw options.getArticlesError;
      }
      return {
        requestStatus:
          options.requestStatus ?? GetArticlesResponseRequestStatus.Success,
        url: options.url ?? "https://example.com/feed.xml",
        articles: options.articles ?? [],
        feedTitle: options.feedTitle ?? "Test Feed",
      };
    },
    getDeliveryPreview: async (
      input: Parameters<
        UserFeedsServiceDeps["feedHandlerService"]["getDeliveryPreview"]
      >[0],
    ) => {
      options.onGetDeliveryPreview?.(input);

      return { result: {} };
    },
  } as unknown as UserFeedsServiceDeps["feedHandlerService"];
}

export function createMockFeedsService(
  bannedFeedDetails: unknown = null,
): UserFeedsServiceDeps["feedsService"] {
  return {
    getBannedFeedDetails: async () => bannedFeedDetails,
  } as unknown as UserFeedsServiceDeps["feedsService"];
}

export interface MockSupportersOptions {
  maxUserFeeds?: number;
  maxDailyArticles?: number;
  refreshRateSeconds?: number;
  isSupporter?: boolean;
  billingEnabled?: boolean;
  defaultMaxUserFeeds?: number;
  defaultRefreshRateSeconds?: number;
  defaultSupporterRefreshRateSeconds?: number;
  workspaceMaxFeeds?: number;
  workspaceMaxDailyArticles?: number;
  workspaceRefreshRateSeconds?: number;
  workspaceAllowWebhooks?: boolean;
}

export function createMockSupportersService(
  options: MockSupportersOptions = {},
): UserFeedsServiceDeps["supportersService"] {
  const personalBenefits = {
    maxUserFeeds: options.maxUserFeeds ?? 5,
    maxDailyArticles: options.maxDailyArticles ?? 100,
    refreshRateSeconds: options.refreshRateSeconds ?? 600,
    isSupporter: options.isSupporter ?? false,
  };
  const workspaceBenefits = {
    maxFeeds: options.workspaceMaxFeeds ?? 5,
    maxDailyArticles: options.workspaceMaxDailyArticles ?? 100,
    refreshRateSeconds: options.workspaceRefreshRateSeconds ?? 600,
    premiumFeedAllowance: resolveWorkspacePremiumAllowance(
      options.workspaceMaxFeeds ?? 5,
    ),
    isSupporter: true,
    allowWebhooks: options.workspaceAllowWebhooks ?? false,
    dormant: false,
  };

  return {
    defaultMaxUserFeeds: options.defaultMaxUserFeeds ?? 5,
    defaultRefreshRateSeconds: options.defaultRefreshRateSeconds ?? 600,
    defaultSupporterRefreshRateSeconds:
      options.defaultSupporterRefreshRateSeconds ?? 120,
    getBenefitsOfDiscordUser: async () => personalBenefits,
    getWorkspaceBenefits: async () => workspaceBenefits,
    resolveFeedBenefits: async (
      feed: Pick<IUserFeed, "workspaceId" | "user">,
    ) =>
      feed.workspaceId
        ? {
            ...workspaceBenefits,
            allowCustomPlaceholders: true,
            allowExternalProperties: true,
            articleRateLimits: [
              {
                max: workspaceBenefits.maxDailyArticles,
                timeWindowSeconds: 86400,
              },
            ],
          }
        : {
            isSupporter: personalBenefits.isSupporter,
            maxFeeds: personalBenefits.maxUserFeeds,
            maxDailyArticles: personalBenefits.maxDailyArticles,
            refreshRateSeconds: personalBenefits.refreshRateSeconds,
            premiumFeedAllowance: personalBenefits.isSupporter
              ? PREMIUM_FEED_ALLOWANCES.personal
              : options.billingEnabled ? PREMIUM_FEED_ALLOWANCES.freePersonal : 0,
            premiumFeedRefreshRateFloorSeconds:
              !personalBenefits.isSupporter && options.billingEnabled
                ? FREE_PERSONAL_PREMIUM_FEED_REFRESH_RATE_SECONDS
                : 0,
            allowWebhooks: personalBenefits.isSupporter,
            allowCustomPlaceholders: personalBenefits.isSupporter,
            allowExternalProperties: personalBenefits.isSupporter,
            articleRateLimits: [
              {
                max: personalBenefits.maxDailyArticles,
                timeWindowSeconds: 86400,
              },
            ],
            dormant: false,
          },
  } as unknown as UserFeedsServiceDeps["supportersService"];
}

export function createMockUsersService(
  userId?: string,
  discordUserId?: string,
  externalCredentials?: Array<{
    type: string;
    status: string;
    data: Record<string, string>;
  }>,
): UserFeedsServiceDeps["usersService"] {
  return {
    getOrCreateUserByDiscordId: async (inputDiscordUserId: string) => ({
      id: userId ?? generateTestId(),
      discordUserId: discordUserId ?? inputDiscordUserId ?? "test-user",
      externalCredentials,
    }),
    syncLookupKeys: async () => {},
  } as unknown as UserFeedsServiceDeps["usersService"];
}

export const DEFAULT_PATRON_BENEFITS: PatronBenefits = {
  existsAndIsValid: true,
  maxFeeds: 10,
  maxUserFeeds: 10,
  allowWebhooks: true,
  maxGuilds: 15,
  refreshRateSeconds: 2,
  allowCustomPlaceholders: true,
  maxPatreonPledge: 500,
};

export interface MockPatronsServiceOptions {
  isValidPatron?: boolean | (() => boolean);
  maxBenefits?: Partial<PatronBenefits>;
}

export interface MockPatronsService {
  isValidPatron: Mock<() => boolean>;
  getMaxBenefitsFromPatrons: Mock<() => PatronBenefits>;
}

export function createMockPatronsService(
  options: MockPatronsServiceOptions = {},
): MockPatronsService {
  const isValidFn = () =>
    typeof options.isValidPatron === "function"
      ? options.isValidPatron()
      : (options.isValidPatron ?? true);

  return {
    isValidPatron: mock.fn(isValidFn),
    getMaxBenefitsFromPatrons: mock.fn(() => ({
      ...DEFAULT_PATRON_BENEFITS,
      ...options.maxBenefits,
    })),
  };
}

export interface MockGuildSubscriptionsServiceOptions {
  subscriptions?: unknown[];
}

export interface MockGuildSubscriptionsService {
  getAllSubscriptions: Mock<() => Promise<unknown[]>>;
}

export function createMockGuildSubscriptionsService(
  options: MockGuildSubscriptionsServiceOptions = {},
): MockGuildSubscriptionsService {
  return {
    getAllSubscriptions: mock.fn(async () => options.subscriptions ?? []),
  };
}

export interface MockDiscordApiServiceOptions {
  guildMember?: { roles: string[] } | null;
  addRoleError?: Error;
  removeRoleError?: Error;
}

export interface MockDiscordApiServiceForSupporters {
  getGuildMember: Mock<() => Promise<{ roles: string[] } | null>>;
  addGuildMemberRole: Mock<() => Promise<void>>;
  removeGuildMemberRole: Mock<() => Promise<void>>;
}

export function createMockDiscordApiServiceForSupporters(
  options: MockDiscordApiServiceOptions = {},
): MockDiscordApiServiceForSupporters {
  return {
    getGuildMember: mock.fn(async () => options.guildMember ?? { roles: [] }),
    addGuildMemberRole: mock.fn(async () => {
      if (options.addRoleError) throw options.addRoleError;
    }),
    removeGuildMemberRole: mock.fn(async () => {
      if (options.removeRoleError) throw options.removeRoleError;
    }),
  };
}

export interface MockSupporterRepositoryOptions {
  findByIdResult?: unknown;
  aggregateWithPatronsResult?: unknown[];
  aggregateSupportersForGuildsResult?: unknown[];
  aggregateAllSupportersWithPatronsResult?: unknown[];
  aggregateAllSupportersWithGuildsResult?: unknown[];
}

export interface MockSupporterRepository {
  findById: Mock<() => Promise<unknown>>;
  findByPaddleEmail: Mock<() => Promise<unknown>>;
  create: Mock<(supporter: unknown) => Promise<unknown>>;
  updateGuilds: Mock<() => Promise<unknown>>;
  deleteAll: Mock<() => Promise<void>>;
  aggregateWithPatronsAndOverrides: Mock<() => Promise<unknown[]>>;
  aggregateSupportersForGuilds: Mock<() => Promise<unknown[]>>;
  aggregateAllSupportersWithPatrons: Mock<() => Promise<unknown[]>>;
  aggregateAllSupportersWithGuilds: Mock<() => Promise<unknown[]>>;
}

export function createMockSupporterRepository(
  options: MockSupporterRepositoryOptions = {},
): MockSupporterRepository {
  return {
    findById: mock.fn(async () => options.findByIdResult ?? null),
    findByPaddleEmail: mock.fn(async () => null),
    create: mock.fn(async (supporter: unknown) => supporter),
    updateGuilds: mock.fn(async () => null),
    deleteAll: mock.fn(async () => {}),
    aggregateWithPatronsAndOverrides: mock.fn(
      async () => options.aggregateWithPatronsResult ?? [],
    ),
    aggregateSupportersForGuilds: mock.fn(
      async () => options.aggregateSupportersForGuildsResult ?? [],
    ),
    aggregateAllSupportersWithPatrons: mock.fn(
      async () => options.aggregateAllSupportersWithPatronsResult ?? [],
    ),
    aggregateAllSupportersWithGuilds: mock.fn(
      async () => options.aggregateAllSupportersWithGuildsResult ?? [],
    ),
  };
}

export interface MockUserFeedLimitOverrideRepositoryOptions {
  findByIdResult?: unknown;
  findByIdsNotInResult?: unknown[];
}

export interface MockUserFeedLimitOverrideRepository {
  findById: Mock<() => Promise<unknown>>;
  findByIdsNotIn: Mock<() => Promise<unknown[]>>;
  deleteAll: Mock<() => Promise<void>>;
}

export function createMockUserFeedLimitOverrideRepository(
  options: MockUserFeedLimitOverrideRepositoryOptions = {},
): MockUserFeedLimitOverrideRepository {
  return {
    findById: mock.fn(async () => options.findByIdResult ?? null),
    findByIdsNotIn: mock.fn(async () => options.findByIdsNotInResult ?? []),
    deleteAll: mock.fn(async () => {}),
  };
}

export interface MockFeedFetcherServiceOptions {
  handleStatusCodeError?: Error;
}

export function createMockFeedFetcherService(
  options: MockFeedFetcherServiceOptions = {},
): UserFeedsServiceDeps["feedFetcherService"] {
  return {
    handleStatusCode: mock.fn(() => {
      if (options.handleStatusCodeError) throw options.handleStatusCodeError;
    }),
  } as unknown as UserFeedsServiceDeps["feedFetcherService"];
}

export interface MockFeedFetcherApiServiceOptions {
  requestStatus?: string;
  statusCode?: number;
  // Host suffixes the mock classifier treats as premium. The real
  // classification comes from feed-requests' matcher over HTTP; tests
  // enumerate the hosts they exercise.
  premiumHostSuffixes?: string[];
  // Thrown by the mock classifier to exercise the fail-closed gate.
  classifyUrlsError?: Error;
  // Optional canonicalizer for platform urls (mirrors the real resolve
  // response); default keeps every URL raw.
  resolvePlatformUrl?: (url: string) => string | null;
}

// The platform hosts the premium-gate tests exercise.
const DEFAULT_PREMIUM_HOST_SUFFIXES = [
  "reddit.com",
  "x.com",
  "twitter.com",
  "instagram.com",
];

export function createMockFeedFetcherApiService(
  options: MockFeedFetcherApiServiceOptions = {},
): UserFeedsServiceDeps["feedFetcherApiService"] {
  const suffixes = options.premiumHostSuffixes ?? DEFAULT_PREMIUM_HOST_SUFFIXES;
  const isPremiumUrl = (url: string) => {
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");

      return suffixes.some((s) => host === s || host.endsWith(`.${s}`));
    } catch {
      return false;
    }
  };

  return {
    fetchAndSave: mock.fn(async () => ({
      requestStatus: options.requestStatus ?? "SUCCESS",
      response: options.statusCode
        ? { statusCode: options.statusCode }
        : undefined,
    })),
    classifyUrls: mock.fn(async (urls: string[]) => {
      if (options.classifyUrlsError) {
        throw options.classifyUrlsError;
      }

      return urls.map(isPremiumUrl);
    }),
    resolvePlatformUrls: mock.fn(async (urls: string[]) =>
      options.resolvePlatformUrl
        ? urls.map((url) => options.resolvePlatformUrl!(url))
        : urls.map(() => null),
    ),
  } as unknown as UserFeedsServiceDeps["feedFetcherApiService"];
}

export interface MockDiscordChannelConnectionOptions {
  disabledCode?: FeedConnectionDisabledCode;
  details?: {
    webhook?: {
      id: string;
      guildId: string;
      token: string;
      isApplicationOwned?: boolean;
    };
  };
}

export function createMockDiscordChannelConnection(
  options: MockDiscordChannelConnectionOptions = {},
): Partial<IDiscordChannelConnection> {
  const id = generateTestId();
  return {
    id,
    name: `Connection ${id}`,
    disabledCode: options.disabledCode,
    details: {
      embeds: [],
      formatter: {},
      ...options.details,
    },
    createdAt: new Date(),
    updatedAt: new Date(),
  } as Partial<IDiscordChannelConnection>;
}

export interface MockFeedConnectionsDiscordChannelsServiceOptions {
  cloneConnectionIds?: string[];
}

export interface MockFeedConnectionsDiscordChannelsService {
  deleteConnection: Mock<() => Promise<void>>;
  createDiscordChannelConnection: Mock<
    () => Promise<IDiscordChannelConnection>
  >;
  updateDiscordChannelConnection: Mock<
    () => Promise<IDiscordChannelConnection>
  >;
  cloneConnection: Mock<() => Promise<{ ids: string[] }>>;
  copySettings: Mock<() => Promise<void>>;
}

export function createMockFeedConnectionsDiscordChannelsService(
  options: MockFeedConnectionsDiscordChannelsServiceOptions = {},
): MockFeedConnectionsDiscordChannelsService {
  return {
    deleteConnection: mock.fn(async () => {}),
    createDiscordChannelConnection: mock.fn(
      async () => ({}) as IDiscordChannelConnection,
    ),
    updateDiscordChannelConnection: mock.fn(
      async () => ({}) as IDiscordChannelConnection,
    ),
    cloneConnection: mock.fn(async () => ({
      ids: options.cloneConnectionIds ?? [generateTestId()],
    })),
    copySettings: mock.fn(async () => {}),
  };
}
