import { test, expect } from "../../fixtures/test-fixtures";
import { getDiscordUserIdFromPage } from "../../helpers/paddle-db";
import { enableWorkspacesFeatureInDb } from "../../helpers/workspaces-db";

test.describe("Pricing dialog focus management", () => {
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
    const pricingHeading = dialog.getByRole("heading", { name: "Pricing", level: 1 });
    await expect(pricingHeading).toBeVisible({ timeout: 15000 });

    await page.keyboard.press("Tab");

    await expect(pricingHeading).toBeVisible();
  });

  test("shows the two-region layout with a workspace capacity picker", async ({ page }, testInfo) => {
    // The workspace CTA + reassurance render only when workspaces are enabled
    // for the user; enable the feature so the full region is asserted.
    await page.goto("/feeds");
    const discordUserId = await getDiscordUserIdFromPage(page);
    await enableWorkspacesFeatureInDb(discordUserId);
    await page.reload();

    await page.getByRole("button", { name: /account settings/i }).click();
    await page.getByRole("menuitem", { name: "Account Settings" }).click();
    await expect(
      page.getByRole("heading", { name: "Account Settings" }),
    ).toBeVisible({ timeout: 10000 });

    await page.getByRole("button", { name: "Manage Subscription" }).click();

    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Pricing", level: 1 }),
    ).toBeVisible({ timeout: 15000 });

    // A1: the two labelled regions render. External properties only applies at
    // delivery on the workspace tier, so it is a workspace benefit (named by its
    // benefit, not the jargon) and is no longer a crossed-out line on Personal.
    const forYou = dialog.getByRole("region", { name: /^for you$/i });
    await expect(forYou.getByRole("heading", { name: /^Free$/ })).toBeVisible();
    await expect(forYou.getByRole("heading", { name: /^Personal$/ })).toBeVisible();
    await expect(forYou.getByText("Regular feeds checked every 20 minutes")).toBeVisible();
    await expect(forYou.getByText("Includes 1 premium feed")).toBeVisible();
    await expect(forYou.getByText("Checked daily")).toBeVisible();
    await expect(forYou.getByText("Regular feeds checked every 2 minutes")).toBeVisible();
    await expect(forYou.getByText("Includes 2 premium feeds")).toBeVisible();
    await expect(forYou.getByText("Checked about every 2 minutes")).toBeVisible();
    const brandedInfo = forYou.getByRole("button", { name: "About branded message delivery" }).first();
    const brandedPopoverId = await brandedInfo.getAttribute("aria-controls");
    expect(brandedPopoverId).toBeTruthy();
    await brandedInfo.click();
    await expect(page.locator(`[id="${brandedPopoverId}"]`)).toBeVisible();
    await expect(page.locator(`[id="${brandedPopoverId}"]`)).toContainText(
      "Send feed messages to Discord using your own name and avatar.",
    );
    const brandedScreenshot = testInfo.outputPath("branded-delivery-info.png");
    await page.screenshot({ path: brandedScreenshot, animations: "disabled" });
    await testInfo.attach("branded-delivery-info", { path: brandedScreenshot, contentType: "image/png" });
    await page.keyboard.press("Escape");
    await expect(forYou.getByText(/external properties/i)).toHaveCount(0);
    await expect(forYou.getByText(/rich content from article pages/i)).toHaveCount(0);

    const forTeam = dialog.getByRole("region", { name: /for your team/i });
    await expect(forTeam.getByRole("heading", { name: /^Team$/ })).toBeVisible();
    await expect(forTeam.getByText("Includes 5 premium feeds")).toBeVisible();
    await expect(forTeam.getByText("Checked about every 2 minutes")).toBeVisible();
    const screenshot = testInfo.outputPath("pricing-dialog.png");
    await page.screenshot({ path: screenshot });
    await testInfo.attach("pricing-dialog", { path: screenshot, contentType: "image/png" });
    // Benefit-led wording, never the in-product "external properties" jargon.
    await expect(forTeam.getByText(/rich content from article pages/i)).toBeVisible();
    await expect(forTeam.getByText(/external properties/i)).toHaveCount(0);
    // The CTA names the action, not a feed count: leading the most decisive
    // control with a number re-anchors the purchase on capacity. The chosen
    // capacity still travels into the create flow, it just isn't in the label.
    await expect(
      forTeam.getByRole("button", { name: /^create your workspace$/i }),
    ).toBeVisible();
    // Capacity is framed as a floor you grow from with the full range stated,
    // not a count to size down.
    await expect(
      forTeam.getByText(/starts at \d+ feeds and scales to 2,000\. add more anytime\./i),
    ).toBeVisible();
    await expect(
      forTeam.getByText(/a workspace of one gives you all of this/i),
    ).toBeVisible();

    // The capacity sizer is collapsed by default (capacity is demoted under the
    // collaboration pitch). Opening it from Account Settings shows the trigger,
    // not the picker; expanding "Add more feeds" reveals the picker. The exact
    // number input is nested inside the Custom option, so it is hidden until
    // Custom is selected.
    const sizerTrigger = forTeam.getByRole("button", { name: /add more feeds/i });
    await expect(sizerTrigger).toBeVisible();
    await expect(forTeam.getByRole("spinbutton", { name: /feed capacity/i })).toBeHidden();
    await sizerTrigger.click();
    await expect(forTeam.getByRole("radiogroup", { name: "Feed capacity" })).toBeVisible();
    await expect(forTeam.getByRole("spinbutton", { name: /feed capacity/i })).toBeHidden();

    const capacityGroup = forTeam.getByRole("radiogroup", { name: "Feed capacity" });
    const baseCapacity = capacityGroup.getByRole("radio", { name: "70 feeds" });
    await expect(baseCapacity).toBeChecked();
    await baseCapacity.focus();
    await baseCapacity.press("ArrowDown");
    await expect(capacityGroup.getByRole("radio", { name: "140 feeds" })).toBeChecked();

    // The external-properties explainer is a keyboard-accessible disclosure: the
    // info button is reachable and named, Enter opens the popover (revealing the
    // <51 articles caveat that used to be an orphaned footnote), and Escape
    // closes it and returns focus to the trigger.
    const infoButton = forTeam.getByRole("button", {
      name: /about rich content from article pages/i,
    });
    await expect(infoButton).toBeVisible();
    await infoButton.focus();
    await expect(infoButton).toBeFocused();
    await infoButton.press("Enter");
    await expect(page.getByText(/fewer than 51 articles/i)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText(/fewer than 51 articles/i)).toBeHidden();
    await expect(infoButton).toBeFocused();

    // Chakra RadioCard renders the real <input type="radio"> as sr-only; the
    // visible hit target is the card <label> that wraps "Custom". Clicking the
    // hidden input with getByRole('radio') is intercepted by that label in
    // Playwright (label intercepts pointer events). Target the visible label
    // text instead, which is what a real user clicks.
    await forTeam.getByText("Custom", { exact: true }).click();
    const picker = forTeam.getByRole("spinbutton", { name: "Or enter an exact feed capacity" });
    await expect(picker).toBeVisible();
    await picker.fill("1100");
    await picker.blur();
    await expect(picker).toHaveAttribute("aria-valuetext", "1,100 feeds");

    // Tier 2 has a fixed 70-feed base and add-ons start with Tier 3, so the
    // gap between the two base rungs normalizes to the first add-on capacity.
    await picker.fill("100");
    await picker.blur();
    await expect(picker).toHaveAttribute("aria-valuetext", "140 feeds");
  });

  test("is mobile responsive: regions stack and content fits the viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/feeds");
    const discordUserId = await getDiscordUserIdFromPage(page);
    await enableWorkspacesFeatureInDb(discordUserId);
    await page.reload();

    await page.getByRole("button", { name: /account settings/i }).click();
    await page.getByRole("menuitem", { name: "Account Settings" }).click();
    await expect(
      page.getByRole("heading", { name: "Account Settings" }),
    ).toBeVisible({ timeout: 10000 });

    await page.getByRole("button", { name: "Manage Subscription" }).click();

    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Pricing", level: 1 }),
    ).toBeVisible({ timeout: 15000 });

    // Both regions and the workspace picker/CTA still render at a phone width.
    const forYou = dialog.getByRole("region", { name: /^for you$/i });
    const forTeam = dialog.getByRole("region", { name: /for your team/i });
    await expect(forYou.getByRole("heading", { name: /^Personal$/ })).toBeVisible();
    await expect(
      forTeam.getByRole("button", { name: /^create your workspace$/i }),
    ).toBeVisible();

    // Expand the collapsed-by-default sizer to reveal the picker. The exact
    // input is hidden until Custom is selected, so assert the radiogroup is
    // visible and then open Custom to reveal the spinbutton. See note above
    // about RadioCard label intercept — click the visible text, not the hidden
    // radio input.
    await forTeam.getByRole("button", { name: /add more feeds/i }).click();
    await expect(forTeam.getByRole("radiogroup", { name: "Feed capacity" })).toBeVisible();
    await expect(forTeam.getByRole("spinbutton", { name: /feed capacity/i })).toBeHidden();
    await forTeam.getByText("Custom", { exact: true }).click();
    await expect(forTeam.getByRole("spinbutton", { name: /feed capacity/i })).toBeVisible();

    // The narrow-left region stacks ABOVE the dominant-right region (column
    // layout) rather than sitting beside it, and neither overflows the viewport.
    const forYouBox = await forYou.boundingBox();
    const forTeamBox = await forTeam.boundingBox();
    expect(forYouBox).not.toBeNull();
    expect(forTeamBox).not.toBeNull();
    // Stacked: the team region starts below the bottom of the personal region.
    expect(forTeamBox!.y).toBeGreaterThanOrEqual(forYouBox!.y + forYouBox!.height - 1);
    // No horizontal overflow past the 390px viewport.
    expect(forYouBox!.x + forYouBox!.width).toBeLessThanOrEqual(391);
    expect(forTeamBox!.x + forTeamBox!.width).toBeLessThanOrEqual(391);
  });
});
