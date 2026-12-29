import { test, expect } from "../../fixtures/test-fixtures";
import { createConnection, createFeed, getTestChannelId } from "../../helpers/api";
import { getDiscordUserIdFromPage } from "../../helpers/paddle-db";
import {
  enableWorkspacesFeatureInDb,
  getUserMongoIdFromDiscordId,
  seedWorkspaceWithMembershipsInDb,
} from "../../helpers/workspaces-db";

test("a workspace owner without a personal subscription can save message branding", async ({
  page,
}) => {
  await page.goto("/feeds");
  await expect(page.getByRole("button", { name: "Account settings" })).toBeVisible();
  const discordUserId = await getDiscordUserIdFromPage(page);
  await enableWorkspacesFeatureInDb(discordUserId);
  const { workspaceId, slug } = await seedWorkspaceWithMembershipsInDb({
    workspaceName: "Message branding",
    selfUserId: await getUserMongoIdFromDiscordId(discordUserId),
    selfRole: "owner",
    withActiveSubscription: true,
  });
  const feed = await createFeed(page, { workspaceId });
  const connection = await createConnection(page, feed.id, getTestChannelId());

  await page.goto(
    `/workspaces/${slug}/feeds/${feed.id}/discord-channel-connections/${connection.id}/message-builder`,
  );
  await page.getByRole("button", { name: /Skip the message builder tour/ }).click();
  const branding = page.locator("summary").filter({ hasText: "Branding:" });
  await expect(branding).toBeVisible();
  await expect(page.getByText(/Upgrade to customize your branding/)).toHaveCount(0);
  await branding.click();
  await page.getByLabel("Display Name").fill("Workspace News");
  const save = page.getByRole("button", { name: "Save Changes" });
  await save.click();
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await page.reload();
  await expect(branding).toContainText("Workspace News");
});
