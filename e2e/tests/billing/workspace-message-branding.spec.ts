import { test, expect, type Page } from "../../fixtures/test-fixtures";
import { createConnection, createFeed, getTestChannelId } from "../../helpers/api";
import { MOCK_RSS_FEED_URL } from "../../helpers/constants";
import { awaitUrlValidationAddButton, fillDiscoverySearchAndSubmit } from "../../helpers/discovery";
import { getDiscordUserIdFromPage } from "../../helpers/paddle-db";
import {
  enableWorkspacesFeatureInDb,
  getUserMongoIdFromDiscordId,
  seedWorkspaceWithMembershipsInDb,
} from "../../helpers/workspaces-db";

async function setupWorkspace(page: Page) {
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
  const feed = await createFeed(page, { workspaceId, title: "Weather reports" });
  return { feed, home: `/workspaces/${slug}/feeds` };
}

test("a workspace owner without a personal subscription can save branding after feed search", async ({
  page,
}) => {
  const { feed, home } = await setupWorkspace(page);
  await createConnection(page, feed.id, getTestChannelId());
  await page.goto(home);
  await page.getByRole("button", { name: "Search your feeds and go to one" }).click();
  await page.getByRole("combobox", { name: "Go to feed" }).fill("Weather reports");
  await page.getByRole("option").filter({ hasText: "Weather reports" }).click();
  await page.getByRole("link", { name: /^Manage /i }).first().click();
  await page.getByRole("link", { name: /Check it out|Open Message Builder/i }).first().click();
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
  await expect(page.getByRole("link", { name: "MonitoRSS Home" })).toHaveAttribute("href", home);
});

test("an unmatched search opens add feed in the same workspace", async ({ page }) => {
  const { home } = await setupWorkspace(page);
  await page.goto(home);
  await page.getByRole("button", { name: "Search your feeds and go to one" }).click();
  const url = `${MOCK_RSS_FEED_URL}&new=2`;
  await page.getByRole("combobox", { name: "Go to feed" }).fill(url);
  await page.getByRole("button", { name: /Add it as a new feed/ }).click();
  await awaitUrlValidationAddButton(page);
  const dialog = page.getByRole("dialog", { name: "Add a Feed" });
  await expect(dialog.getByRole("textbox")).toHaveValue(url);
  await expect(dialog.getByText(/^Feed Limit: 1\//)).toBeVisible();
});

test("the feed settings shortcut after a URL add stays in the workspace", async ({ page }) => {
  const { home } = await setupWorkspace(page);
  await page.goto(home);
  await page.getByRole("button", { name: "Add Feed", exact: true }).click();
  await fillDiscoverySearchAndSubmit(page, `${MOCK_RSS_FEED_URL}&new=1`, () =>
    awaitUrlValidationAddButton(page),
  );
  await page.getByRole("button", { name: /^Add .+ feed$/i }).first().click();
  await page.getByRole("button", { name: /Go to feed settings for/ }).click();
  await expect(page.getByRole("button", { name: "Add connection", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Switch workspace, current: Message branding" }),
  ).toBeVisible();
});

test("a saved builder link without a workspace opens under the feed owner", async ({ page }) => {
  const { feed, home } = await setupWorkspace(page);
  const connection = await createConnection(page, feed.id, getTestChannelId());
  const path = `/${feed.id}/discord-channel-connections/${connection.id}/message-builder`;
  await page.goto(`/feeds${path}?source=bookmark#branding`);
  await page.getByRole("button", { name: /Skip the message builder tour/ }).click();
  await page.locator("summary").filter({ hasText: "Branding:" }).click();
  await expect(page.getByLabel("Display Name")).toBeEditable();
  await expect(page).toHaveURL(`${home}${path}?source=bookmark#branding`);
});

test("a workspace link to a personal feed restores personal scope", async ({ page }) => {
  const { home } = await setupWorkspace(page);
  const personal = await createFeed(page, { title: "Personal updates" });
  await page.goto(`${home}/${personal.id}`);
  await expect(page.getByRole("button", { name: "Add connection", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Switch workspace, current: Personal" })).toBeVisible();
});
