import { test, expect } from "../../fixtures/test-fixtures";

test("limits uncached premium lookups while allowing a cached lookup", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.E2E_PLATFORM !== "1",
    "Requires the platform adapter and vendor mock",
  );
  test.setTimeout(120_000);
  const suffix = Date.now().toString(36).slice(-6);
  const handles = Array.from({ length: 4 }, (_, i) => `budget${suffix}${i}`);

  async function search(handle: string) {
    await page.goto("/feeds");
    const input = page.getByRole("textbox", {
      name: "Search popular feeds or paste a URL",
    });
    await expect(input).toBeVisible({ timeout: 15000 });
    await input.fill(`https://x.com/${handle}`);
    await page.getByRole("button", { name: "Go", exact: true }).click();
  }

  for (const handle of handles.slice(0, 3)) {
    await search(handle);
    await expect(
      page.getByRole("button", { name: `Add X @${handle} posts feed` }),
    ).toBeVisible({ timeout: 30000 });
  }
  await search(handles[3]!);
  await expect(
    page.getByText(
      /Premium lookup limit reached\. Try again in \d+ minutes?\./,
    ),
  ).toBeVisible({ timeout: 30000 });
  await testInfo.attach("premium-lookup-limit", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await search(handles[0]!);
  await expect(
    page.getByRole("button", { name: `Add X @${handles[0]} posts feed` }),
  ).toBeVisible({ timeout: 30000 });
});
