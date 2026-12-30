import { after, before, describe, it } from "node:test";
import assert from "node:assert";
import {
  createAppTestContext,
  type AppTestContext,
} from "../../helpers/test-context";
import { generateSnowflake, generateTestId } from "../../helpers/test-id";
import {
  SubscriptionProductKey,
  SubscriptionStatus,
} from "../../../src/repositories/shared/enums";

describe("workspace connection branding", () => {
  let ctx: AppTestContext;

  before(async () => {
    ctx = await createAppTestContext({
      configOverrides: {
        BACKEND_API_ENABLE_SUPPORTERS: true,
        BACKEND_API_PADDLE_KEY: "test-key",
        BACKEND_API_PADDLE_URL: "https://paddle.example.com",
      },
    });
  });

  after(async () => {
    await ctx.teardown();
  });

  for (const paid of [true, false]) {
    it(
      paid
        ? "allows a paid workspace with a free feed owner"
        : "denies a dormant workspace even with a paid feed owner",
      async () => {
        const discordUserId = generateSnowflake();
        const requester = await ctx.asUser(discordUserId);
        const user =
          await ctx.container.usersService.getOrCreateUserByDiscordId(
            discordUserId,
          );
        const workspace =
          await ctx.container.workspaceRepository.createWorkspaceWithOwner({
            name: "Branding workspace",
            slug: `branding-${generateTestId()}`,
            ownerUserId: user.id,
          });
        const now = new Date();
        if (paid) {
          await ctx.container.workspaceRepository.upsertPaddleCustomer(
            workspace.id,
            {
              customerId: generateTestId(),
              email: "billing@example.com",
              lastCurrencyCodeUsed: "USD",
              createdAt: now,
              updatedAt: now,
              subscription: {
                id: generateTestId(),
                productKey: SubscriptionProductKey.Tier2,
                status: SubscriptionStatus.Active,
                currencyCode: "USD",
                billingPeriodStart: now,
                billingPeriodEnd: now,
                billingInterval: "year",
                benefits: {
                  maxUserFeeds: 70,
                  allowWebhooks: true,
                  dailyArticleLimit: 1000,
                  refreshRateSeconds: 120,
                },
                addons: [],
                createdAt: now,
                updatedAt: now,
              },
            },
          );
        } else {
          await ctx.createSupporter({
            id: discordUserId,
            expireAt: new Date("2099-01-01"),
          });
        }
        const personalBenefits =
          await ctx.container.supportersService.getBenefitsOfDiscordUser(
            discordUserId,
          );
        assert.strictEqual(personalBenefits.isSupporter, !paid);

        const guildId = generateSnowflake();
        const channelId = generateSnowflake();
        const webhookId = generateSnowflake();
        ctx.discordMockServer.registerRoute("GET", `/channels/${channelId}`, {
          status: 200,
          body: { id: channelId, guild_id: guildId, type: 0 },
        });
        ctx.discordMockServer.registerRouteForToken(
          "GET",
          "/users/@me/guilds",
          requester.accessToken.access_token,
          {
            status: 200,
            body: [
              {
                id: guildId,
                name: "Test Server",
                owner: false,
                permissions: "16",
              },
            ],
          },
        );
        ctx.discordMockServer.registerRoute(
          "GET",
          `/channels/${channelId}/webhooks`,
          {
            status: 200,
            body: [
              {
                id: webhookId,
                token: "token",
                type: 1,
                application_id: "test-client-id",
                channel_id: channelId,
              },
            ],
          },
        );
        const feed = await ctx.container.userFeedRepository.create({
          title: "Workspace feed",
          url: `https://example.com/${generateTestId()}.xml`,
          user: { id: user.id, discordUserId },
          workspaceId: workspace.id,
          connections: {
            discordChannels: [
              {
                id: generateTestId(),
                name: "Connection",
                createdAt: new Date(),
                updatedAt: new Date(),
                details: {
                  webhook: {
                    id: webhookId,
                    token: "token",
                    guildId,
                    isApplicationOwned: true,
                  },
                  embeds: [],
                  formatter: {},
                },
              },
            ],
          },
        });
        const connectionId = feed.connections.discordChannels[0]!.id;
        const response = await requester.fetch(
          `/api/v1/user-feeds/${feed.id}/connections/discord-channels/${connectionId}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              applicationWebhook: {
                channelId,
                name: "Custom name",
                iconUrl: "https://example.com/avatar.png",
              },
            }),
          },
        );
        const responseBody = (await response.json()) as { code?: string };
        assert.strictEqual(
          response.status,
          paid ? 200 : 400,
          JSON.stringify(responseBody),
        );
        if (!paid) {
          assert.strictEqual(responseBody.code, "INSUFFICIENT_SUPPORTER_LEVEL");
        }
        if (paid) {
          const updated = await ctx.container.userFeedRepository.findById(
            feed.id,
          );
          const webhook =
            updated?.connections.discordChannels[0]?.details.webhook;
          assert.strictEqual(webhook?.name, "Custom name");
          assert.strictEqual(
            webhook?.iconUrl,
            "https://example.com/avatar.png",
          );
        }
      },
    );
  }
});
