import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { system } from "@/utils/theme";
import { UrlValidationResult } from "./UrlValidationResult";
import { ApiErrorCode } from "@/utils/getStandardErrorCodeMessage";
import ApiAdapterError from "@/utils/ApiAdapterError";
import { PricingDialogContext } from "@/features/subscriptionProducts";
import { FeedScopeProvider, type FeedScope } from "../../contexts/FeedScopeContext";
import { http, HttpResponse } from "msw";
import { testServer } from "@/mocks/testServer";

const mockMutateAsync = vi.fn();
const mockOpenPricing = vi.fn();
const mockUseUserFeeds = vi.fn();

vi.mock("../../hooks/useUserFeeds", () => ({
  useUserFeeds: () => mockUseUserFeeds(),
}));

vi.mock("../../hooks", () => ({
  useCreateUserFeed: () => ({
    mutateAsync: mockMutateAsync,
    status: "idle",
    error: null,
    reset: vi.fn(),
  }),
}));

vi.mock("../../hooks/useDeleteUserFeed", () => ({
  useDeleteUserFeed: () => ({
    mutateAsync: vi.fn(),
  }),
}));

vi.mock("@/features/discordUser", () => ({
  useUserMe: () => ({ data: { result: { externalAccounts: undefined } } }),
}));

vi.mock("../FixFeedRequestsCTA", () => ({
  FixFeedRequestsCTA: ({
    url,
    variant,
    onCorrected,
    returnTo,
  }: {
    url: string;
    variant?: string;
    onCorrected?: () => void;
    returnTo?: string;
  }) => {
    const isReddit = /^http(s?):\/\/(www\.)?(\w+\.)?reddit\.com\//i.test(url);

    if (!isReddit) return null;

    return (
      <div
        data-testid="fix-feed-requests-cta"
        data-url={url}
        data-variant={variant ?? "rate-limited"}
        data-return-to={returnTo}
      >
        <button type="button" onClick={() => onCorrected?.()}>
          mock-connect-reddit
        </button>
      </div>
    );
  },
}));

const defaultProps = {
  url: "https://example.com/feed.xml",
  validationStatus: "idle" as const,
  validationData: undefined,
  validationError: null,
  isAtLimit: false,
  onTrySearchByName: vi.fn(),
  onRetryValidation: vi.fn(),
};

const CurrentPath = () => <span>{useLocation().pathname}</span>;

const renderComponent = (
  props: Partial<React.ComponentProps<typeof UrlValidationResult>> = {},
  scope: FeedScope = {},
) => {
  const user = userEvent.setup();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const result = render(
    <QueryClientProvider client={queryClient}>
      <ChakraProvider value={system}>
        <MemoryRouter>
          <CurrentPath />
          <PricingDialogContext.Provider value={{ onOpen: mockOpenPricing }}>
            <FeedScopeProvider value={scope}>
              <UrlValidationResult {...defaultProps} {...props} />
            </FeedScopeProvider>
          </PricingDialogContext.Provider>
        </MemoryRouter>
      </ChakraProvider>
    </QueryClientProvider>,
  );

  return { user, ...result };
};

describe("UrlValidationResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseUserFeeds.mockReturnValue({ data: undefined });
    testServer.use(http.post("/api/v1/user-feeds/preview-by-url", () =>
      HttpResponse.json({ result: { articles: [{ title: "Recent post" }], requestStatus: "SUCCESS" } }),
    ));
  });

  describe("premium profile feeds", () => {
    const url = "https://x.com/username";
    const workspace = {
      workspaceId: "test-id",
      workspaceSlug: "newsroom",
      workspaceName: "Newsroom",
    };

    it("opens pricing when premium feeds are unavailable", async () => {
      const { user } = renderComponent({
        url,
        validationStatus: "error",
        validationError: new ApiAdapterError("Plan required", {
          errorCode: ApiErrorCode.PREMIUM_FEEDS_PLAN_REQUIRED,
        }),
      });

      expect(screen.getByText(
        "Premium feeds are unavailable for this account right now.",
      )).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Explore plans" }));
      expect(mockOpenPricing).toHaveBeenCalledOnce();
    });

    it.each([
      [{}, 2, "This feed uses 1 premium slot. You’re using 1 of 2 in your personal feeds."],
      [workspace, 5, "This feed uses 1 premium slot. Newsroom is using 1 of 5."],
    ] as const)("shows the available allowance in the current scope", (scope, limit, copy) => {
      renderComponent({
        url,
        validationStatus: "success",
        validationData: { result: { feedTitle: "X profile", premiumFeedUsage: { used: 1, limit } } },
      }, scope);

      expect(screen.getByText(copy)).toBeVisible();
      expect(screen.getByRole("button", { name: "Add X profile feed" })).toBeEnabled();
    });

    it("shows recent articles for a validated feed", async () => {
      renderComponent({ url, validationStatus: "success", validationData: { result: { feedTitle: "X profile" } } }, workspace);
      expect(await screen.findByText("Recent post")).toBeVisible();
    });

    it.each([
      [
        {},
        "/feeds",
        "Your free plan includes 1 premium feed, every 24 hours. Remove premium feeds until a slot is free, or view plans for more slots.",
        1,
      ],
      [
        workspace,
        "/workspaces/newsroom/feeds",
        "All 5 premium feed slots in Newsroom are in use. Upgrade your workspace to add more premium feeds, or remove a premium feed to add this one.",
        5,
      ],
    ] as const)("links to the feed list when the current scope is full", async (scope, href, copy, limit) => {
      mockUseUserFeeds.mockReturnValue({ data: { premiumFeedLimit: limit } });
      const onManageFeeds = vi.fn();
      const { user } = renderComponent({
        url,
        validationStatus: "error",
        validationError: new ApiAdapterError("Limit reached", {
          errorCode: ApiErrorCode.PREMIUM_FEEDS_LIMIT_REACHED,
        }),
        onManageFeeds,
      }, scope);

      expect(await screen.findByText(copy)).toBeVisible();
      const link = screen.getByRole("link", { name: "Manage feeds" });
      expect(link).toHaveAttribute("href", href);
      await user.click(link);
      expect(onManageFeeds).toHaveBeenCalledOnce();
      expect(screen.queryByRole("button", { name: /Add .* feed/ })).not.toBeInTheDocument();
    });

    it("opens workspace pricing when personal premium slots are full", async () => {
      mockUseUserFeeds.mockReturnValue({ data: { premiumFeedLimit: 3 } });
      const { user } = renderComponent({ url, validationStatus: "error", validationError: new ApiAdapterError("Limit reached", { errorCode: ApiErrorCode.PREMIUM_FEEDS_LIMIT_REACHED }) });
      await user.click(screen.getByRole("button", { name: "Explore workspace plans" }));
      expect(mockOpenPricing).toHaveBeenCalledWith("workspace");
    });

    it("links to workspace billing when more capacity is available", () => {
      mockUseUserFeeds.mockReturnValue({ data: { premiumFeedLimit: 5 } });
      renderComponent({ url, validationStatus: "error", validationError: new ApiAdapterError("Limit reached", { errorCode: ApiErrorCode.PREMIUM_FEEDS_LIMIT_REACHED }) }, workspace);
      expect(screen.getByRole("link", { name: "Upgrade workspace" })).toHaveAttribute("href", "/workspaces/newsroom/settings/billing");
    });

    it("offers feed management when workspace capacity is at its maximum", () => {
      mockUseUserFeeds.mockReturnValue({ data: { premiumFeedLimit: 140 } });
      renderComponent({ url, validationStatus: "error", validationError: new ApiAdapterError("Limit reached", { errorCode: ApiErrorCode.PREMIUM_FEEDS_LIMIT_REACHED }) }, workspace);
      expect(screen.getByText("All 140 premium feed slots in Newsroom are in use. Remove a premium feed to add this one.")).toBeVisible();
      expect(screen.queryByRole("link", { name: "Upgrade workspace" })).not.toBeInTheDocument();
    });
  });

  describe("State 1: Loading", () => {
    it('shows "Checking URL..." with spinner when validationStatus is loading', () => {
      renderComponent({ validationStatus: "loading" });

      expect(screen.getByText("Checking URL...")).toBeInTheDocument();
    });

    it("shows Reddit-connected restore copy when isRestoredSearch is set", () => {
      renderComponent({ validationStatus: "loading", isRestoredSearch: true });

      expect(
        screen.getByText("Reddit connected. Checking the feed at this address..."),
      ).toBeInTheDocument();
      expect(screen.getByText("Continuing where you left off")).toBeInTheDocument();
      expect(screen.queryByText("Checking URL...")).not.toBeInTheDocument();
    });
  });

  describe("State 2a: Direct match", () => {
    it("shows title from feedTitle", () => {
      renderComponent({
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "My Great Feed" },
        },
      });

      expect(screen.getByText("My Great Feed")).toBeInTheDocument();
    });

    it("falls back to hostname when feedTitle is missing", () => {
      renderComponent({
        url: "https://blog.example.com/feed.xml",
        validationStatus: "success",
        validationData: {
          result: {},
        },
      });

      expect(
        screen.getByRole("button", { name: /add blog\.example\.com feed/i }),
      ).toBeInTheDocument();
    });
  });

  describe("State 2b: Resolved URL (non-platform redirect)", () => {
    it("shows 'Originally entered' note for unknown domain redirects", () => {
      renderComponent({
        url: "https://example.com",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://example.com/rss.xml",
            feedTitle: "Example",
          },
        },
      });

      expect(screen.getByText(/originally entered/i)).toBeInTheDocument();
      expect(screen.getByText(/https:\/\/example\.com$/)).toBeInTheDocument();
    });

    it("shows feed title from feedTitle", () => {
      renderComponent({
        url: "https://example.com",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://example.com/rss.xml",
            feedTitle: "Example Feed",
          },
        },
      });

      expect(screen.getByText("Example Feed")).toBeInTheDocument();
    });

    it("falls back to resolved URL hostname when feedTitle is missing", () => {
      renderComponent({
        url: "https://example.com",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://blog.example.com/rss.xml",
          },
        },
      });

      expect(screen.getAllByText("blog.example.com").length).toBeGreaterThanOrEqual(1);
    });

    it("shows add button for resolved URL", () => {
      renderComponent({
        url: "https://example.com",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://example.com/rss.xml",
            feedTitle: "Example",
          },
        },
      });

      expect(screen.getByRole("button", { name: /add example feed/i })).toBeInTheDocument();
    });

    it("shows favicon using resolved URL domain", () => {
      renderComponent({
        url: "https://example.com",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://blog.example.com/rss.xml",
            feedTitle: "Example",
          },
        },
      });

      const icon = document.querySelector("img");
      expect(icon).toHaveAttribute(
        "src",
        "https://www.google.com/s2/favicons?sz=32&domain=blog.example.com",
      );
    });

    it("shows letter avatar fallback on image error", () => {
      renderComponent({
        url: "https://example.com",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://example.com/rss.xml",
            feedTitle: "Example Feed",
          },
        },
      });

      const icon = document.querySelector("img");
      expect(icon).not.toBeNull();
      fireEvent.error(icon!);

      expect(screen.getByText("E")).toBeInTheDocument();
    });
  });

  describe("State 2b-expected: Expected platform resolution (YouTube/Reddit)", () => {
    it("does NOT show 'Originally entered' note for YouTube URL", () => {
      renderComponent({
        url: "https://www.youtube.com/@MKBHD",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://www.youtube.com/feeds/videos.xml?channel_id=abc",
            feedTitle: "MKBHD",
          },
        },
      });

      expect(screen.queryByText(/originally entered/i)).not.toBeInTheDocument();
    });

    it("does NOT show 'Originally entered' note for Reddit URL", () => {
      renderComponent({
        url: "https://www.reddit.com/r/gaming",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://www.reddit.com/r/gaming/.rss",
            feedTitle: "gaming",
          },
        },
      });

      expect(screen.queryByText(/originally entered/i)).not.toBeInTheDocument();
    });

    it("shows add button for expected resolution", () => {
      renderComponent({
        url: "https://www.youtube.com/@MKBHD",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://www.youtube.com/feeds/videos.xml?channel_id=abc",
            feedTitle: "MKBHD",
          },
        },
      });

      expect(screen.getByRole("button", { name: /add mkbhd feed/i })).toBeInTheDocument();
    });

    it("still shows 'Originally entered' for unknown domain with resolved URL", () => {
      renderComponent({
        url: "https://example.com",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://example.com/rss.xml",
            feedTitle: "Example",
          },
        },
      });

      expect(screen.getByText(/originally entered/i)).toBeInTheDocument();
    });
  });

  describe("State 2c: No feed found", () => {
    it('shows "Couldn\'t find a feed" for FEED_INVALID error', () => {
      renderComponent({
        validationStatus: "error",
        validationError: new ApiAdapterError("Invalid feed", {
          errorCode: ApiErrorCode.FEED_INVALID,
        }),
      });

      expect(screen.getByText("Couldn't find a feed")).toBeInTheDocument();
    });

    it('shows "Couldn\'t find a feed" for NO_FEED_IN_HTML_PAGE error', () => {
      renderComponent({
        validationStatus: "error",
        validationError: new ApiAdapterError("No feed in page", {
          errorCode: ApiErrorCode.NO_FEED_IN_HTML_PAGE,
        }),
      });

      expect(screen.getByText("Couldn't find a feed")).toBeInTheDocument();
    });

    it('"Try searching by name instead" calls onTrySearchByName', async () => {
      const onTrySearchByName = vi.fn();
      const { user } = renderComponent({
        validationStatus: "error",
        validationError: new ApiAdapterError("Invalid feed", {
          errorCode: ApiErrorCode.FEED_INVALID,
        }),
        onTrySearchByName,
      });

      await user.click(screen.getByRole("button", { name: /try searching by name instead/i }));

      expect(onTrySearchByName).toHaveBeenCalledTimes(1);
    });

    it('shows "Tips for finding feeds" heading', () => {
      renderComponent({
        validationStatus: "error",
        validationError: new ApiAdapterError("Invalid feed", {
          errorCode: ApiErrorCode.FEED_INVALID,
        }),
      });

      expect(screen.getByRole("heading", { name: /tips for finding feeds/i })).toBeInTheDocument();
    });

    it("tips list contains 3 items", () => {
      renderComponent({
        validationStatus: "error",
        validationError: new ApiAdapterError("Invalid feed", {
          errorCode: ApiErrorCode.FEED_INVALID,
        }),
      });

      const list = screen.getByRole("list");
      const items = screen.getAllByRole("listitem");

      expect(list).toBeInTheDocument();
      expect(items).toHaveLength(3);
    });

    it("tips section does not render for request errors", () => {
      renderComponent({
        validationStatus: "error",
        validationError: new ApiAdapterError("Request failed", {
          errorCode: ApiErrorCode.FEED_REQUEST_FAILED,
        }),
      });

      expect(screen.queryByText("Tips for finding feeds")).not.toBeInTheDocument();
    });
  });

  describe("State 2d: Request error", () => {
    it('shows InlineErrorAlert with "Failed to validate feed" for FEED_REQUEST_FAILED', () => {
      renderComponent({
        validationStatus: "error",
        validationError: new ApiAdapterError("Request failed", {
          errorCode: ApiErrorCode.FEED_REQUEST_FAILED,
        }),
      });

      expect(screen.getByText("Failed to validate feed")).toBeInTheDocument();
    });

    it("FixFeedRequestsCTA rendered for Reddit 403/429 URL", () => {
      renderComponent({
        url: "https://www.reddit.com/r/gaming/.rss",
        validationStatus: "error",
        validationError: new ApiAdapterError("Forbidden", {
          errorCode: ApiErrorCode.FEED_REQUEST_FORBIDDEN,
          statusCode: 403,
        }),
      });

      const cta = screen.getByTestId("fix-feed-requests-cta");

      expect(cta).toBeInTheDocument();
      expect(cta).toHaveAttribute("data-url", "https://www.reddit.com/r/gaming/.rss");
    });

    it("FixFeedRequestsCTA not rendered for non-Reddit errors", () => {
      renderComponent({
        url: "https://example.com/feed.xml",
        validationStatus: "error",
        validationError: new ApiAdapterError("Request failed", {
          errorCode: ApiErrorCode.FEED_REQUEST_FAILED,
        }),
      });

      expect(screen.queryByTestId("fix-feed-requests-cta")).not.toBeInTheDocument();
    });
  });

  describe("Reddit connection required (validation error)", () => {
    it("renders the connect prompt in 'required' variant, not a red error", () => {
      renderComponent({
        url: "https://www.reddit.com/r/gaming/.rss",
        validationStatus: "error",
        validationError: new ApiAdapterError("Connect reddit", {
          errorCode: ApiErrorCode.REDDIT_CONNECTION_REQUIRED,
          statusCode: 403,
        }),
      });

      const cta = screen.getByTestId("fix-feed-requests-cta");
      expect(cta).toBeInTheDocument();
      expect(cta).toHaveAttribute("data-variant", "required");
      expect(screen.queryByText("Failed to validate feed")).not.toBeInTheDocument();
    });

    it("auto-retries validation when the connect prompt reports success", async () => {
      const onRetryValidation = vi.fn();
      const { user } = renderComponent({
        url: "https://www.reddit.com/r/gaming/.rss",
        validationStatus: "error",
        validationError: new ApiAdapterError("Connect reddit", {
          errorCode: ApiErrorCode.REDDIT_CONNECTION_REQUIRED,
          statusCode: 403,
        }),
        onRetryValidation,
      });

      await user.click(screen.getByRole("button", { name: /mock-connect-reddit/i }));

      expect(onRetryValidation).toHaveBeenCalledTimes(1);
    });
  });

  describe("Reddit connection required (add error)", () => {
    it("renders the connect prompt instead of a red 'Failed to add feed' alert", async () => {
      mockMutateAsync.mockRejectedValue(
        new ApiAdapterError("Connect reddit", {
          errorCode: ApiErrorCode.REDDIT_CONNECTION_REQUIRED,
          statusCode: 403,
        }),
      );

      const { user } = renderComponent({
        url: "https://www.reddit.com/r/gaming/.rss",
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "gaming" },
        },
      });

      await user.click(screen.getByRole("button", { name: /add gaming feed/i }));

      const cta = screen.getByTestId("fix-feed-requests-cta");
      expect(cta).toBeInTheDocument();
      expect(cta).toHaveAttribute("data-variant", "required");
      expect(screen.queryByText("Failed to add feed")).not.toBeInTheDocument();
    });

    it("auto-retries the add when the connect prompt reports success", async () => {
      mockMutateAsync.mockRejectedValueOnce(
        new ApiAdapterError("Connect reddit", {
          errorCode: ApiErrorCode.REDDIT_CONNECTION_REQUIRED,
          statusCode: 403,
        }),
      );
      mockMutateAsync.mockResolvedValueOnce({ result: { id: "feed-123" } });

      const { user } = renderComponent({
        url: "https://www.reddit.com/r/gaming/.rss",
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "gaming" },
        },
      });

      await user.click(screen.getByRole("button", { name: /add gaming feed/i }));
      await user.click(screen.getByRole("button", { name: /mock-connect-reddit/i }));

      expect(mockMutateAsync).toHaveBeenCalledTimes(2);
      expect(await screen.findByText("Added")).toBeInTheDocument();
    });
  });

  describe("Add flow", () => {
    it('clicking "+ Add" calls useCreateUserFeed.mutateAsync', async () => {
      mockMutateAsync.mockResolvedValue({ result: { id: "feed-123" } });

      const { user } = renderComponent({
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "Test Feed" },
        },
      });

      await user.click(screen.getByRole("button", { name: /add test feed feed/i }));

      expect(mockMutateAsync).toHaveBeenCalledWith({
        details: { url: "https://example.com/feed.xml", title: "Test Feed" },
      });
    });

    it("sends hostname as title when feedTitle is missing (direct match)", async () => {
      mockMutateAsync.mockResolvedValue({ result: { id: "feed-123" } });

      const { user } = renderComponent({
        url: "https://blog.example.com/feed.xml",
        validationStatus: "success",
        validationData: {
          result: {},
        },
      });

      await user.click(screen.getByRole("button", { name: /add blog\.example\.com feed/i }));

      expect(mockMutateAsync).toHaveBeenCalledWith({
        details: {
          url: "https://blog.example.com/feed.xml",
          title: "blog.example.com",
        },
      });
    });

    it("sends hostname as title when feedTitle is missing (resolved URL)", async () => {
      mockMutateAsync.mockResolvedValue({ result: { id: "feed-123" } });

      const { user } = renderComponent({
        url: "https://example.com",
        validationStatus: "success",
        validationData: {
          result: {
            resolvedToUrl: "https://example.com/rss.xml",
          },
        },
      });

      await user.click(screen.getByRole("button", { name: /add example\.com feed/i }));

      expect(mockMutateAsync).toHaveBeenCalledWith({
        details: { url: "https://example.com/rss.xml", title: "example.com" },
      });
    });

    it.each([
      [{}, "/feeds/feed-123"],
      [{ workspaceId: "w1", workspaceSlug: "news" }, "/workspaces/news/feeds/feed-123"],
    ] as const)("opens the added feed settings in the same scope at %s", async (scope, path) => {
      mockMutateAsync.mockResolvedValue({ result: { id: "feed-123" } });

      const { user } = renderComponent(
        {
          validationStatus: "success",
          validationData: { result: { feedTitle: "Test Feed" } },
        },
        scope,
      );

      await user.click(screen.getByRole("button", { name: /add test feed feed/i }));
      expect(screen.getByText("Added")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /go to feed settings/i }));
      expect(screen.getByText(path)).toBeVisible();
    });

    it("add failure: InlineErrorAlert below card, button stays enabled", async () => {
      mockMutateAsync.mockRejectedValue(
        new ApiAdapterError("Server error", {
          errorCode: ApiErrorCode.INTERNAL_ERROR,
        }),
      );

      const { user } = renderComponent({
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "Test Feed" },
        },
      });

      await user.click(screen.getByRole("button", { name: /add test feed feed/i }));

      expect(screen.getByText("Failed to add feed")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /add test feed feed/i })).toBeInTheDocument();
    });

    it('FEED_LIMIT_REACHED add error: "Limit reached" button, no inline alert', async () => {
      mockMutateAsync.mockRejectedValue(
        new ApiAdapterError("Limit reached", {
          errorCode: ApiErrorCode.FEED_LIMIT_REACHED,
        }),
      );

      const { user } = renderComponent({
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "Test Feed" },
        },
      });

      await user.click(screen.getByRole("button", { name: /add test feed feed/i }));

      expect(screen.getByText("Limit reached")).toBeInTheDocument();
      expect(screen.queryByText("Failed to add feed")).not.toBeInTheDocument();
    });

    it('isAtLimit prop true: button shows "Limit reached"', () => {
      renderComponent({
        isAtLimit: true,
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "Test Feed" },
        },
      });

      expect(screen.getByText("Limit reached")).toBeInTheDocument();
    });
  });

  describe("Reddit OAuth restore", () => {
    const redditUrl = "https://www.reddit.com/r/gaming";

    it("auto-attempts the add once validation succeeds when autoAddUrl matches", async () => {
      renderComponent({
        url: redditUrl,
        autoAddUrl: redditUrl,
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "r/gaming" },
        },
      });

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledTimes(1);
      });
      expect(mockMutateAsync).toHaveBeenCalledWith({
        details: { url: redditUrl, title: "r/gaming" },
      });
    });

    it("does NOT auto-add when autoAddUrl does not match the validated url", async () => {
      renderComponent({
        url: redditUrl,
        autoAddUrl: "https://www.reddit.com/r/other",
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "r/gaming" },
        },
      });

      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("does NOT auto-add without the restore signal", async () => {
      renderComponent({
        url: redditUrl,
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "r/gaming" },
        },
      });

      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("auto-adds only once: a failed add surfaces the error instead of retrying in a loop", async () => {
      mockMutateAsync.mockRejectedValue(
        new ApiAdapterError("Add failed", {
          errorCode: ApiErrorCode.FEED_LIMIT_REACHED,
        }),
      );

      renderComponent({
        url: redditUrl,
        autoAddUrl: redditUrl,
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "r/gaming" },
        },
      });

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledTimes(1);
      });

      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(mockMutateAsync).toHaveBeenCalledTimes(1);
    });

    it("passes an addFeed deep link with autoAdd when the restored add hits the gate again", async () => {
      // The auto-add resumes, but the connection is no longer usable (e.g. revoked
      // between the redirect and the add): the gate must re-appear and point back at
      // the same restore path so the round trip can repeat.
      mockMutateAsync.mockRejectedValueOnce(
        new ApiAdapterError("Reddit connection required", {
          errorCode: ApiErrorCode.REDDIT_CONNECTION_REQUIRED,
        }),
      );

      renderComponent({
        url: redditUrl,
        autoAddUrl: redditUrl,
        validationStatus: "success",
        validationData: {
          result: { feedTitle: "r/gaming" },
        },
      });

      const cta = await screen.findByTestId("fix-feed-requests-cta");

      expect(cta.getAttribute("data-return-to")).toContain("addFeed=");
      expect(cta.getAttribute("data-return-to")).toContain("addFeedAuto=1");
      expect(mockMutateAsync).toHaveBeenCalledTimes(1);
    });
  });
});
