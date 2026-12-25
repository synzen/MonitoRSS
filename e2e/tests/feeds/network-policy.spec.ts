import { test, expect } from "../../fixtures/test-fixtures";
import { MOCK_RSS_FEED_URL } from "../../helpers/constants";

test("blocks a private feed in the discovery UI when network protection is enabled", async ({
  page,
}) => {
  test.skip(process.env.E2E_ENFORCE_NETWORK_POLICY !== "true");
  test.setTimeout(60000);
  await page.goto("/feeds");
  await expect(
    page.getByRole("heading", { name: "Get news delivered to your Discord" }),
  ).toBeVisible({ timeout: 15000 });
  await page
    .getByRole("textbox", { name: "Search popular feeds or paste a URL" })
    .fill(MOCK_RSS_FEED_URL);
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await expect(page.getByText("Failed to validate feed")).toBeVisible({
    timeout: 30000,
  });
});
