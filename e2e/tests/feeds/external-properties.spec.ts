import { test, expect } from "../../fixtures/test-fixtures";
import {
  createConnection,
  createFeed,
  deleteFeed,
  getTestChannelId,
  updateFeed,
} from "../../helpers/api";

const fixtureUrl = `http://11.254.${process.env.E2E_INSTANCE || 0}.2:3000`;

test.describe("External properties", () => {
  test("extracts an external page into the preview", async ({ page }) => {
    const feed = await createFeed(page, {
      url: `${fixtureUrl}/feed.xml?case=public`,
    });
    try {
      await createConnection(page, feed.id, getTestChannelId());
      await page.goto(`/feeds/${feed.id}`);
      await page.getByRole("tab", { name: "External Properties" }).click();
      await page.getByRole("button", { name: "Add new selector" }).click();
      const dialog = page.getByRole("dialog", {
        name: "Create a new external property",
      });
      await dialog
        .getByText("Recommended source property", { exact: true })
        .click();
      await dialog.getByRole("button", { name: "Create", exact: true }).click();
      await page.getByLabel("Placeholder Label").fill("articletext");
      const selector = page.getByLabel("CSS Selector");
      await selector.fill(".article-content");
      await selector.press("Enter");
      await expect(
        page
          .getByRole("row")
          .filter({ hasText: "external::link::articletext0" })
          .filter({ hasText: "External content fixture value" }),
      ).toBeVisible({ timeout: 30000 });
      await page.getByRole("button", { name: "Save all changes" }).click();
      await expect(
        page.getByText("Successfully updated external properties.").first(),
      ).toBeVisible();
      await page.reload();
      await page.getByRole("tab", { name: "External Properties" }).click();
      await expect(
        page
          .getByRole("row")
          .filter({ hasText: "external::link::articletext0" })
          .filter({ hasText: "External content fixture value" }),
      ).toBeVisible({ timeout: 30000 });
    } finally {
      await deleteFeed(page, feed.id);
    }
  });

  for (const kind of ["private", "redirect"] as const) {
    test(`blocks ${kind} external content in the preview`, async ({ page }) => {
      const feed = await createFeed(page, {
        url: `${fixtureUrl}/feed.xml?case=${kind}`,
      });
      try {
        await createConnection(page, feed.id, getTestChannelId());
        await updateFeed(page, feed.id, {
          externalProperties: [
            {
              id: `selector-${kind}`,
              sourceField: "link",
              label: "articletext",
              cssSelector: ".article-content",
            },
          ],
        });
        await page.goto(`/feeds/${feed.id}`);
        await page.getByRole("tab", { name: "External Properties" }).click();
        await expect(
          page.getByText("Some external content couldn't be loaded"),
        ).toBeVisible({ timeout: 30000 });
        await expect(page.getByText("Private fixture secret")).toHaveCount(0);
      } finally {
        await deleteFeed(page, feed.id);
      }
    });
  }

  test("allows an explicitly configured private article page", async ({
    page,
  }) => {
    test.skip(process.env.E2E_ALLOW_PRIVATE_EXTERNAL !== "true");
    const feed = await createFeed(page, {
      url: `${fixtureUrl}/feed.xml?case=private`,
    });
    try {
      await createConnection(page, feed.id, getTestChannelId());
      await updateFeed(page, feed.id, {
        externalProperties: [
          {
            id: "selector-allowed",
            sourceField: "link",
            label: "articletext",
            cssSelector: ".article-content",
          },
        ],
      });
      await page.goto(`/feeds/${feed.id}`);
      await page.getByRole("tab", { name: "External Properties" }).click();
      await expect(
        page
          .getByRole("row")
          .filter({ hasText: "external::link::articletext0" })
          .filter({ hasText: "Private fixture secret" }),
      ).toBeVisible({ timeout: 30000 });
    } finally {
      await deleteFeed(page, feed.id);
    }
  });
});
