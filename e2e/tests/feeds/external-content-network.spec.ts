import { test, expect } from "../../fixtures/test-fixtures";
import {
  createConnection,
  createFeed,
  deleteFeed,
  getTestChannelId,
  updateConnection,
  updateFeed,
} from "../../helpers/api";
import { MOCK_RSS_SERVER_PORT } from "../../helpers/constants";

test("applies the network policy to linked article content in the message preview", async ({
  page,
}) => {
  test.setTimeout(90000);
  const feed = await createFeed(page, {
    url: `http://host.docker.internal:${MOCK_RSS_SERVER_PORT}/network-policy-feed.xml?test=${Date.now()}`,
  });
  try {
    await updateFeed(page, feed.id, {
      externalProperties: [
        {
          id: "article-content",
          sourceField: "link",
          label: "articletext",
          cssSelector: ".article-content",
        },
      ],
    });
    const connection = await createConnection(
      page,
      feed.id,
      getTestChannelId(),
    );
    await updateConnection(page, feed.id, connection.id, {
      content: "Before {{external::link::articletext0}} After",
    });
    await page.goto(
      `/feeds/${feed.id}/discord-channel-connections/${connection.id}`,
    );
    const preview = page.getByRole("complementary", {
      name: "Preview Message Format",
    });
    await expect(preview).toBeVisible({ timeout: 30000 });
    if (process.env.E2E_EXPECT_PRIVATE_EXTERNAL === "blocked") {
      await expect(preview).toContainText(/Before\s+After/, { timeout: 30000 });
      await expect(
        preview.getByText("Private article content marker"),
      ).toHaveCount(0);
    } else {
      await expect(preview).toContainText("Private article content marker", {
        timeout: 30000,
      });
    }
  } finally {
    await deleteFeed(page, feed.id);
  }
});
