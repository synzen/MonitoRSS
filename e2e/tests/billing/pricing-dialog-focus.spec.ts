import { test, expect } from "../../fixtures/test-fixtures";
import { findLowContrastContent } from "../../helpers/contrast";
import { getDiscordUserIdFromPage } from "../../helpers/paddle-db";
import {
  enableWorkspacesFeatureInDb,
  getUserMongoIdFromDiscordId,
  seedPersonalFeedsInDb,
} from "../../helpers/workspaces-db";
import { MOCK_RSS_FEED_URL } from "../../helpers/constants";

test.describe("Pricing dialog focus management", () => {
  test("opens Team capacity only after Change when increasing the feed limit", async ({ page }) => {
    await page.goto("/feeds");
    const discordUserId = await getDiscordUserIdFromPage(page);
    const userId = await getUserMongoIdFromDiscordId(discordUserId);
    await seedPersonalFeedsInDb({
      userId,
      discordUserId,
      feeds: Array.from({ length: 5 }, (_, index) => ({
        title: `Feed ${index + 1}`,
        url: MOCK_RSS_FEED_URL,
      })),
    });
    await page.reload();

    await page.getByRole("button", { name: "Add Feed", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /feed limit reached/i })).toBeVisible();
    await page.getByRole("button", { name: "Increase Limits" }).click();

    const pricing = page.getByRole("dialog", { name: "Pricing", exact: true });
    const slots = pricing.getByRole("row", { name: /feed slots/i });
    const change = slots.getByRole("button", { name: "Change Team feed capacity" });
    const capacity = page.getByRole("dialog", { name: "Adjust Team capacity" });
    await expect(change).toBeVisible();
    await expect(capacity).toBeHidden();

    await change.click();
    await expect(capacity).toBeVisible();
    await capacity.getByRole("button", { name: "Done" }).click();
    await expect(change).toBeFocused();
  });

  test("stays open when tabbing after being opened via the keyboard", async ({
    page,
  }) => {
    await page.goto("/feeds");
    await page.getByRole("button", { name: /account settings/i }).click();
    await page.getByRole("menuitem", { name: "Account Settings" }).click();
    await expect(
      page.getByRole("heading", { name: "Account Settings" }),
    ).toBeVisible({ timeout: 10000 });

    await page
      .getByRole("button", { name: "Manage Subscription" })
      .press("Enter");

    const dialog = page.getByRole("dialog");
    const pricingHeading = dialog.getByRole("heading", {
      name: "Pricing",
      level: 1,
    });
    await expect(pricingHeading).toBeVisible({ timeout: 15000 });

    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      await expect(dialog.locator(":focus")).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await expect(pricingHeading).toBeHidden();
    await expect(page.getByRole("button", { name: "Manage Subscription" })).toBeFocused();
  });

  for (const viewport of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "mobile", width: 390, height: 844 },
    { name: "narrow", width: 320, height: 720 },
  ]) {
    test(`compares plans and updates Team capacity on ${viewport.name}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.goto("/feeds");
      const discordUserId = await getDiscordUserIdFromPage(page);
      await enableWorkspacesFeatureInDb(discordUserId);
      await page.reload();
      await page.getByRole("button", { name: /account settings/i }).click();
      await page.getByRole("menuitem", { name: "Account Settings" }).click();
      await page.getByRole("button", { name: "Manage Subscription" }).click();

      const pricing = page.getByRole("dialog").filter({
        has: page.getByRole("heading", { name: "Pricing", level: 1 }),
      });
      await expect(pricing).toBeVisible({ timeout: 15000 });
      await expect(page.getByRole("dialog", { name: "Pricing", exact: true })).toBeVisible();
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const audit = async (dialog: typeof pricing) =>
        dialog.evaluate(async (root) => {
          const axe = (window as typeof window & { axe: typeof import("axe-core") }).axe;
          const results = await axe.run(root, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
          });
          return results.violations.map(({ id, nodes }) => ({
            id,
            targets: nodes.map(({ target }) => target),
          }));
        });
      await expect.poll(() => audit(pricing)).toEqual([]);
      const table = pricing.getByRole("table", {
        name: "Plan features and limits",
      });
      await expect(table).toBeVisible();
      await expect.poll(() => findLowContrastContent(pricing)).toEqual([]);
      for (const plan of ["Free", "Personal", "Team"]) {
        await expect(
          table.getByRole("columnheader", { name: plan, exact: true }),
        ).toBeAttached();
      }
      await expect(table.getByText("Every 24 hours")).toBeVisible();
      await expect(
        table.getByText("Every 2 minutes", { exact: true }),
      ).toHaveCount(3);
      await expect(table.getByText("Every 3 hours")).toBeVisible();
      await expect(
        table.getByText(
          /send feed messages to Discord using your own name and avatar/i,
        ),
      ).toBeVisible();
      await expect(table.getByText(/fewer than 51 articles/i)).toBeVisible();
      await expect(pricing.getByText("Popular", { exact: true })).toBeVisible();

      const slots = table.getByRole("row", { name: /feed slots/i }).first();
      const change = slots.getByRole("button", {
        name: "Change Team feed capacity",
      });
      await change.scrollIntoViewIfNeeded();
      const countBox = await slots.getByText("70", { exact: true }).boundingBox();
      const changeBox = await change.boundingBox();
      expect(countBox).not.toBeNull();
      expect(changeBox).not.toBeNull();
      if (viewport.name !== "desktop") {
        expect(changeBox!.y).toBeGreaterThanOrEqual(countBox!.y + countBox!.height);
      } else {
        expect(changeBox!.x).toBeGreaterThan(countBox!.x + countBox!.width);
      }
      const slotsScreenshot = testInfo.outputPath(`feed-slots-${viewport.name}.png`);
      await slots.screenshot({ path: slotsScreenshot, animations: "disabled" });
      await change.focus();
      await change.press("Enter");
      const capacity = page.getByRole("dialog", {
        name: "Adjust Team capacity",
      });
      await expect(capacity).toBeVisible();
      await expect.poll(() => audit(capacity)).toEqual([]);
      await expect(
        capacity.locator('[data-scope="radio-group"][data-part="item"] > div[data-state]'),
      ).toHaveCount(7);
      await expect.poll(() => findLowContrastContent(capacity)).toEqual([]);
      const picker = capacity.getByRole("radiogroup", {
        name: "Feed capacity",
      });
      const base = picker.getByRole("radio", { name: "70 feeds" });
      await expect(base).toBeChecked();
      await base.focus();
      await base.press("ArrowDown");
      await expect(
        picker.getByRole("radio", { name: "140 feeds" }),
      ).toBeChecked();
      await expect(
        capacity.getByText(/includes 10 premium feeds/i),
      ).toBeVisible();
      await expect.poll(() => findLowContrastContent(capacity)).toEqual([]);
      await testInfo.attach(`pricing-capacity-${viewport.name}`, {
        body: await capacity.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      });
      await capacity.getByRole("button", { name: "Done" }).click();
      await expect(capacity).toBeHidden();
      await expect(change).toBeFocused();
      await expect(
        slots.getByRole("cell", { name: /140 change/i }),
      ).toBeVisible();
      const premium = table.getByRole("row", { name: /premium feeds track/i });
      await expect(premium.getByRole("cell", { name: "3", exact: true })).toBeVisible();
      await expect(
        premium.getByRole("cell", { name: "10", exact: true }),
      ).toBeVisible();
      if (viewport.name !== "desktop") {
        await table
          .getByRole("row", { name: /branded message delivery/i })
          .scrollIntoViewIfNeeded();
        await expect(
          table.getByRole("columnheader", { name: "Team", exact: true }),
        ).toBeVisible();
      }
      const screenshot = testInfo.outputPath(
        `pricing-comparison-${viewport.name}.png`,
      );
      await pricing.screenshot({ path: screenshot, animations: "disabled" });
      await testInfo.attach(`pricing-comparison-${viewport.name}`, {
        path: screenshot,
        contentType: "image/png",
      });
      const box = await pricing.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    });
  }
});
