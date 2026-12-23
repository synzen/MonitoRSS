import { ChakraProvider } from "@chakra-ui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductKey } from "../constants";
import { useDiscordUserMe, useUserMe } from "../features/discordUser";
import { FeedScopeProvider, useUserFeeds } from "../features/feed";
import type { FeedScope } from "../features/feed/contexts/FeedScopeContext";
import { PricingDialogContext } from "../features/subscriptionProducts";
import { system } from "../utils/theme";
import AddUserFeeds from "./AddUserFeeds";

vi.mock("../features/discordUser", () => ({
  useDiscordUserMe: vi.fn(),
  useUserMe: vi.fn(),
}));

vi.mock("../features/feed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../features/feed")>()),
  useUserFeeds: vi.fn(),
}));

const renderPage = (scope: FeedScope = {}) => {
  const onOpenPricing = vi.fn();

  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChakraProvider value={system}>
        <MemoryRouter>
          <FeedScopeProvider value={scope}>
            <PricingDialogContext.Provider value={{ onOpen: onOpenPricing }}>
              <AddUserFeeds />
            </PricingDialogContext.Provider>
          </FeedScopeProvider>
        </MemoryRouter>
      </ChakraProvider>
    </QueryClientProvider>,
  );

  return onOpenPricing;
};

beforeEach(() => {
  vi.mocked(useDiscordUserMe).mockReturnValue({
    data: { maxUserFeeds: 3 },
  } as never);
  vi.mocked(useUserMe).mockReturnValue({
    data: { result: { subscription: { product: { key: ProductKey.Free } } } },
  } as never);
});

it("shows the workspace allowances when the owner has a free personal plan", () => {
  vi.mocked(useUserFeeds).mockReturnValue({ data: { total: 16 } } as never);

  renderPage({
    workspaceId: "workspace-id",
    workspaceSlug: "my-workspace",
    maxFeeds: 70,
    maxDailyArticles: 1000,
  });

  expect(screen.getByText("16/70")).toBeVisible();
  expect(screen.getByText("1000", { exact: true })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Increase Limits" })).toBeNull();
});

it("shows the personal allowances and opens pricing in personal scope", () => {
  vi.mocked(useUserFeeds).mockReturnValue({ data: { total: 1 } } as never);

  const onOpenPricing = renderPage();

  expect(screen.getByText("1/3")).toBeVisible();
  expect(screen.getByText("50", { exact: true })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Increase Limits" }));
  expect(onOpenPricing).toHaveBeenCalledOnce();
});
