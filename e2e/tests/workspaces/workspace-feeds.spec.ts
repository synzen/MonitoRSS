import { test, expect, type Page } from "../../fixtures/test-fixtures";
import { getDiscordUserIdFromPage, setPersonalFeedLimitInDb } from "../../helpers/paddle-db";
import { enableWorkspacesFeatureInDb, setVerifiedEmailInDb } from "../../helpers/workspaces-db";
import { addFeedViaDiscovery } from "../../helpers/discovery";

// Workspace-scoped feeds reuse the personal feeds dashboard verbatim (discovery UI
// + bulk add). A feed added while in workspace scope belongs to the workspace,
// navigation stays under /workspaces/:slug, and workspace feeds never appear in
// personal scope.

async function waitForAuthenticatedApp(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Account settings" })).toBeVisible({
    timeout: 15000,
  });
}

async function enableWorkspacesForCurrentUser(page: Page): Promise<void> {
  const discordUserId = await getDiscordUserIdFromPage(page);
  await enableWorkspacesFeatureInDb(discordUserId);
  await setVerifiedEmailInDb(discordUserId, `verified-${discordUserId}@example.com`);
  await page.reload();
  await waitForAuthenticatedApp(page);
}

async function createWorkspace(page: Page, workspaceName: string): Promise<void> {
  await page.getByRole("button", { name: /switch workspace/i }).click();
  await page.getByRole("menuitem", { name: /create a workspace/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Workspace name").fill(workspaceName);
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(/\/workspaces\/[^/]+\/feeds$/, { timeout: 15000 });
}

test.describe("Workspace feeds", () => {
  test("adds a feed via the discovery UI and keeps navigation workspace-scoped", async ({
    page,
  }) => {
    await page.goto("/feeds");
    await waitForAuthenticatedApp(page);
    const discordUserId = await getDiscordUserIdFromPage(page);
    await setPersonalFeedLimitInDb(discordUserId, 3);
    await enableWorkspacesForCurrentUser(page);

    await createWorkspace(page, `E2E Feeds Workspace ${Date.now()}`);
    const slug = page.url().match(/\/workspaces\/([^/]+)\/feeds/)?.[1];
    expect(slug).toBeTruthy();

    await addFeedViaDiscovery(page);

    // Back on the workspace feeds table (still workspace-scoped) with the feed listed.
    await expect(page).toHaveURL(new RegExp(`/workspaces/${slug}/feeds$`));
    await expect(page.getByRole("link", { name: /^Configure/ })).toBeVisible();

    // Bulk add ("Add multiple feeds") is available and stays workspace-scoped.
    await page.getByRole("button", { name: "More ways to add feeds" }).click();
    await page.getByRole("menuitem", { name: /add multiple feeds/i }).click();
    await expect(page).toHaveURL(new RegExp(`/workspaces/${slug}/add-feeds$`));
    await expect(page.getByText("1/5", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Increase Limits" })).toHaveCount(0);
  });

  test('omits the "Shared with Me" column in workspace scope', async ({ page }) => {
    await page.goto("/feeds");
    await waitForAuthenticatedApp(page);
    await enableWorkspacesForCurrentUser(page);

    await createWorkspace(page, `E2E Shared Col Workspace ${Date.now()}`);
    await addFeedViaDiscovery(page);
    await expect(page.getByRole("link", { name: /^Configure/ })).toBeVisible();

    // Every workspace feed is shared with members by definition, so the column
    // (and its toggle) carry no meaning and are dropped in workspace scope.
    await expect(
      page.locator("table th").filter({ hasText: "Shared with Me" }),
    ).toHaveCount(0);

    await page.locator('button[aria-label^="Display table columns"]').first().click();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "Status" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitemcheckbox", { name: "Shared with Me" }),
    ).toHaveCount(0);
  });

  test("workspace feeds do not appear in the personal feeds dashboard", async ({ page }) => {
    await page.goto("/feeds");
    await waitForAuthenticatedApp(page);
    await enableWorkspacesForCurrentUser(page);

    await createWorkspace(page, `E2E Sep Workspace ${Date.now()}`);
    await addFeedViaDiscovery(page);
    await expect(page.getByRole("link", { name: /^Configure/ })).toBeVisible();

    // Switch back to the personal workspace; the workspace feed must not be listed.
    await page.getByRole("button", { name: /Switch workspace/ }).click();
    await page.getByRole("menuitemradio", { name: /personal/i }).click();
    await expect(page).toHaveURL(/\/feeds$/);
    await expect(page.getByRole("link", { name: /^Configure/ })).toHaveCount(0);
  });
});
