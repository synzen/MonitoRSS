import { randomInt } from "node:crypto";
import { test, expect, createContextForDiscordUser } from "../../fixtures/test-fixtures";

test("a connection-limited co-manager sees only permitted feed controls", async ({
  page,
  browser,
  testFeedWithConnection,
}, testInfo) => {
  const { feed, connection } = testFeedWithConnection;
  const managerId = String(900000000000000000n + BigInt(randomInt(1, 1_000_000_000)));
  const createInvite = await page.request.post("/api/v1/user-feed-management-invites", {
    data: {
      feedId: feed.id,
      discordUserId: managerId,
      type: "CO_MANAGE",
      connections: [{ connectionId: connection.id }],
    },
  });
  if (!createInvite.ok()) throw new Error(`Invite setup failed: ${createInvite.status()}`);

  const ownerFeed = await page.request.get(`/api/v1/user-feeds/${feed.id}`);
  if (!ownerFeed.ok()) throw new Error(`Feed setup failed: ${ownerFeed.status()}`);
  const ownerData = await ownerFeed.json();
  const invite = ownerData.result.shareManageOptions.invites.find(
    (item: { discordUserId: string }) => item.discordUserId === managerId,
  );
  if (!invite) throw new Error("Invite setup did not return the invite");

  const managerContext = await createContextForDiscordUser(browser, testInfo, managerId);
  try {
    const managerPage = await managerContext.newPage();
    const accept = await managerPage.request.patch(`/api/v1/user-feed-management-invites/${invite.id}/status`, {
      data: { status: "ACCEPTED" },
    });
    if (!accept.ok()) throw new Error(`Invite acceptance setup failed: ${accept.status()}`);

    await managerPage.goto(`/feeds/${feed.id}`);
    await expect(managerPage.getByRole("heading", { name: feed.title })).toBeVisible();
    await expect(managerPage.getByText(connection.name, { exact: true })).toBeVisible();
    await expect(managerPage.getByRole("tab", { name: "Settings" })).toBeDisabled();
    await expect(managerPage.getByRole("button", { name: /Add Discord connection/i })).toHaveCount(0);
    await managerPage.getByRole("button", { name: "Feed Actions" }).click();
    await expect(managerPage.getByRole("menuitem", { name: /configure/i })).toHaveCount(0);
    await expect(managerPage.getByRole("menuitem", { name: /delete/i })).toHaveCount(0);
  } finally {
    await managerContext.close();
  }
});
