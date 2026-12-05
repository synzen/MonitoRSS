import { test, expect } from "../../fixtures/test-fixtures";
import {
  createConnection,
  deleteFeed,
  getTestChannelId,
  updateConnection,
} from "../../helpers/api";
import {
  clearSupporterStatusInDb,
  getDiscordUserIdFromPage,
  setSupporterStatusInDb,
} from "../../helpers/paddle-db";

test("renders a live TikTok post and its cover in the message preview", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.E2E_TIKTOK_LIVE !== "1",
    "Requires the live TikTok provider",
  );
  test.setTimeout(180_000);
  const channelId = getTestChannelId();
  if (!channelId) throw new Error("Missing test channel");
  const userId = await getDiscordUserIdFromPage(page);
  await setSupporterStatusInDb(userId);
  let feedId: string | undefined;
  try {
    await page.goto("/feeds");
    await page
      .getByRole("textbox", { name: "Search popular feeds or paste a URL" })
      .fill("https://www.tiktok.com/@nasa");
    await page.getByRole("button", { name: "Go", exact: true }).click();
    const add = page.getByRole("button", {
      name: "Add TikTok @nasa posts feed",
    });
    await expect(add).toBeVisible({ timeout: 60000 });
    await add.click();
    await expect(
      page.getByRole("heading", { name: /1 feed added!/ }),
    ).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: /View your feeds/ }).click();
    await page
      .getByRole("link", { name: "TikTok @nasa posts", exact: true })
      .click();
    feedId = page.url().match(/\/feeds\/([^/?]+)/)?.[1];
    expect(feedId).toBeTruthy();
    const connection = await createConnection(page, feedId!, channelId);
    await updateConnection(page, feedId!, connection.id, {
      content: "{{title}}\n{{link}}",
      embeds: [
        {
          title: "{{title}}",
          url: "{{link}}",
          image: { url: "{{enclosures__0__url}}" },
        },
      ],
    });
    await page.goto(
      `/feeds/${feedId}/discord-channel-connections/${connection.id}/message-builder`,
    );
    const dialog = page.getByRole("dialog", {
      name: "Welcome to your Message Builder!",
    });
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await dialog
      .getByRole("button", {
        name: "Skip the message builder tour and start using the feature",
      })
      .click();
    const image = page.locator(
      '[data-tour-target="discord-preview"] img[src*="tiktokcdn"]',
    );
    await expect(image.first()).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() =>
        image.first().evaluate((el: HTMLImageElement) => el.naturalWidth),
      )
      .toBeGreaterThan(0);
    await image.first().scrollIntoViewIfNeeded();
    await image
      .first()
      .screenshot({ path: testInfo.outputPath("tiktok-image.png") });
    await page.screenshot({
      path: testInfo.outputPath("tiktok-preview.png"),
      fullPage: true,
    });
  } finally {
    if (feedId) await deleteFeed(page, feedId);
    await clearSupporterStatusInDb(userId);
  }
});
