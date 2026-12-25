import { test, expect } from "../../fixtures/test-fixtures";

test("blocks a private feed in discovery when its range is not allowed", async ({
  page,
}) => {
  test.skip(process.env.E2E_DENY_PRIVATE_FEEDS !== "true");
  test.setTimeout(60000);
  await page.goto("/feeds");
  await expect(
    page.getByRole("heading", { name: "Get news delivered to your Discord" }),
  ).toBeVisible({ timeout: 15000 });
  await page
    .getByRole("textbox", { name: "Search popular feeds or paste a URL" })
    .fill("http://private-content-fixture:3000/feed.xml?case=public");
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await expect(page.getByText("Failed to validate feed")).toBeVisible({
    timeout: 30000,
  });
});
