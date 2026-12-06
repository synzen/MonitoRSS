import { test, expect } from "../../fixtures/test-fixtures";
import { deleteFeed } from "../../helpers/api";

const searchDiscoveryFor = async (
  page: import("@playwright/test").Page,
  url: string,
) => {
  await page.goto("/feeds");
  const searchInput = page.getByRole("textbox", {
    name: "Search popular feeds or paste a URL",
  });
  const addFeedButton = page.getByRole("button", {
    name: "Add Feed",
    exact: true,
  });
  await expect(searchInput.or(addFeedButton)).toBeVisible({ timeout: 15000 });
  if (!(await searchInput.isVisible())) {
    await addFeedButton.click();
  }
  await expect(searchInput).toBeVisible({ timeout: 15000 });

  await searchInput.fill(url);
  await page.getByRole("button", { name: "Go", exact: true }).click();
};

test.describe("Free personal premium feed", () => {
  test.skip(
    process.env.E2E_HOSTED_BILLING !== "1",
    "Requires the hosted billing-enabled local dev stack",
  );

  test("allows one premium profile and limits it to a daily check", async (
    { page },
    testInfo,
  ) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 1100 });

    const title = "Instagram @instagram posts";
    let feedId: string | undefined;

    const capture = async (name: string) => {
      const path = testInfo.outputPath(name);
      await page.screenshot({ path, fullPage: true });
      await testInfo.attach(name, { path, contentType: "image/png" });
    };

    try {
      await page.goto("/feeds");
      await page.getByRole("button", { name: /account settings/i }).click();
      await page.getByRole("menuitem", { name: "Account Settings" }).click();
      await expect(
        page.getByRole("heading", { name: "Account Settings" }),
      ).toBeVisible({ timeout: 10000 });
      await page.getByRole("button", { name: "Manage Subscription" }).click();

      const pricingDialog = page.getByRole("dialog");
      await expect(
        pricingDialog.getByRole("heading", { name: "Pricing", level: 1 }),
      ).toBeVisible({ timeout: 15000 });

      const freePlan = pricingDialog.getByRole("region", { name: /^for you$/i });
      await expect(freePlan.getByRole("heading", { name: /^Free$/ })).toBeVisible();
      await expect(
        freePlan.getByRole("button", { name: "Current plan" }),
      ).toBeVisible();
      await expect(
        freePlan.getByText("Includes 1 premium feed", { exact: true }),
      ).toBeVisible();
      const premiumInfoButton = freePlan
        .getByRole("list")
        .filter({ hasText: "Includes 1 premium feed" })
        .getByRole("button", { name: "About premium feeds" });
      const premiumPopoverId = await premiumInfoButton.getAttribute("aria-controls");
      expect(premiumPopoverId).toBeTruthy();
      await premiumInfoButton.click();
      const premiumInfoPopover = page.locator(`[id="${premiumPopoverId}"]`);
      await expect(premiumInfoPopover).toBeVisible();
      await expect(premiumInfoPopover).toContainText(
        "Track Twitter/X, Instagram, and TikTok profiles without an RSS link.",
      );
      await capture("free-plan-premium-feed-pricing.png");

      await searchDiscoveryFor(page, "https://www.instagram.com/instagram/");
      const addButton = page.getByRole("button", { name: /^Add .+ feed$/i });
      await expect(addButton).toBeVisible({ timeout: 30000 });
      await addButton.click();
      await expect(page.getByRole("heading", { name: /1 feed added!/ })).toBeVisible({
        timeout: 30000,
      });

      await page.getByRole("button", { name: /View your feeds/ }).click();
      await expect(page.getByRole("table")).toBeVisible({ timeout: 15000 });
      const feedLink = page.getByRole("link", { name: title, exact: true });
      const feedHref = await feedLink.getAttribute("href");
      feedId = feedHref?.match(/\/feeds\/([^/?]+)/)?.[1];
      expect(feedId, `feed id from ${page.url()}`).toBeTruthy();
      await feedLink.click();
      await expect(
        page.getByRole("heading", { name: "Feed Overview" }),
      ).toBeVisible({ timeout: 15000 });

      const scheduleButton = page.getByRole("button", {
        name: /Delivery Schedule|Refresh Rate/,
      });
      await scheduleButton.click();
      const scheduleDialog = page.getByRole("dialog");
      await expect(
        scheduleDialog.getByRole("heading", { name: "Edit delivery schedule" }),
      ).toBeVisible();

      const refreshRateInput = scheduleDialog.locator(
        'input[name="userRefreshRateMinutes"]',
      );
      await expect(refreshRateInput).toHaveValue("1440");
      await expect(
        scheduleDialog.getByText(
          "Your plan allows checking as often as every 1 day.",
          { exact: false },
        ),
      ).toBeVisible();

      await refreshRateInput.fill("60");
      await scheduleDialog.getByRole("button", { name: "Save" }).click();
      const rateError = scheduleDialog.getByRole("alert");
      await expect(
        rateError.getByText(
          "Your current plan only allows checking this feed once every 1 day or more.",
          { exact: false },
        ),
      ).toBeVisible();
      await capture("free-plan-premium-feed-rate-limit.png");

      await page.getByText("At scheduled times", { exact: true }).click();
      await expect(
        scheduleDialog.getByText(
          "Checked at your chosen time, at most once per day.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(
        scheduleDialog.getByRole("button", { name: "Add time" }),
      ).toBeDisabled();
      await capture("free-plan-premium-feed-schedule.png");

      await scheduleDialog.getByRole("button", { name: "Save" }).click();
      await expect(scheduleDialog).toBeHidden();
      await scheduleButton.click();
      await expect(
        page.getByRole("textbox", { name: "Scheduled time 1" }),
      ).toHaveValue("09:00");

      await searchDiscoveryFor(
        page,
        "https://www.instagram.com/natgeo/",
      );
      await expect(
        page.getByText(
          "Your free plan includes 1 premium feed, checked daily. Remove premium feeds until a slot is free, or view plans for more slots.",
          { exact: true },
        ),
      ).toBeVisible({ timeout: 30000 });
      await expect(
        page.getByRole("button", { name: "Explore plans" }),
      ).toBeVisible();
      await capture("free-plan-premium-feed-second-slot-limit.png");
    } finally {
      if (feedId) await deleteFeed(page, feedId).catch(() => {});
    }
  });
});
