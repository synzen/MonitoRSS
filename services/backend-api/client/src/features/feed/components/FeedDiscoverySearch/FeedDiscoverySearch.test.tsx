import "@testing-library/jest-dom/vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { system } from "@/utils/theme";
import { CuratedFeed } from "../../types";
import { FeedDiscoverySearch } from "./index";

vi.mock("../../hooks/useDiscoveryHints", () => ({
  useDiscoveryHints: () => [{
    name: "Example", keywords: ["sample-source"], hosts: ["example.test"],
    description: "Paste a profile link, such as", example: "https://example.test/profile",
  }],
}));

const mockCategories = [
  { id: "gaming", label: "Gaming", count: 3 },
  { id: "tech", label: "Tech & Security", count: 2 },
];

const mockFeeds: CuratedFeed[] = [
  {
    id: "mock-ign",
    title: "IGN",
    category: "gaming",
    domain: "ign.com",
    description: "Gaming news",
    popular: true,
  },
  {
    id: "mock-pcgamer",
    title: "PC Gamer",
    category: "gaming",
    domain: "pcgamer.com",
    description: "PC gaming news",
  },
  {
    id: "mock-steam",
    title: "Steam News",
    category: "gaming",
    domain: "store.steampowered.com",
    description: "Steam platform updates",
  },
  {
    id: "mock-hackers",
    title: "The Hacker News",
    category: "tech",
    domain: "thehackernews.com",
    description: "Cybersecurity news",
  },
  {
    id: "mock-techcrunch",
    title: "TechCrunch",
    category: "tech",
    domain: "techcrunch.com",
    description: "Startup and tech coverage",
  },
];

function generateManyFeeds(count: number): CuratedFeed[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `mock-feed-${i}`,
    title: `Test Feed ${i}`,
    category: "gaming",
    domain: "example.com",
    description: `Description for feed ${i}`,
  }));
}

vi.mock("../../hooks", () => ({
  useCuratedFeeds: (options?: { search?: string; category?: string; enabled?: boolean }) => {
    let feeds = mockFeeds;

    // Faithful to the real hook: a disabled query (URL / platform-hint input) does not run, and
    // keepPreviousData surfaces the previously fetched browse list rather than a fresh search.
    if (options?.enabled === false) {
      feeds = mockFeeds;
    } else if (options?.search) {
      const q = options.search.toLowerCase();
      feeds = mockFeeds
        .map((f) => {
          let score = 0;
          if (f.title.toLowerCase().startsWith(q)) score += 100;
          else if (f.title.toLowerCase().includes(q)) score += 75;
          if (f.domain.toLowerCase().includes(q)) score += 50;
          if (f.description.toLowerCase().includes(q)) score += 25;

          return { feed: f, score };
        })
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .map(({ feed }) => feed);
    }

    return {
      data: { feeds, categories: mockCategories },
      getHighlightFeeds: () => [],
      getCategoryPreviewText: () => "",
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    };
  },
}));

const mockValidateUrl = vi.fn();
const mockResetValidation = vi.fn();

vi.mock("../../hooks/useCreateUserFeedUrlValidation", () => ({
  useCreateUserFeedUrlValidation: () => ({
    mutateAsync: mockValidateUrl,
    status: "idle",
    error: null,
    data: undefined,
    reset: mockResetValidation,
  }),
}));

vi.mock("../../hooks/useCuratedFeedPreview", () => ({
  useCuratedFeedPreview: () => ({
    mutateAsync: vi.fn(),
    status: "idle",
    error: null,
    reset: vi.fn(),
    data: undefined,
  }),
}));

const mockCreateDiscoverySearchEvent = vi.fn().mockResolvedValue(undefined);

vi.mock("../../api/createDiscoverySearchEvent", () => ({
  createDiscoverySearchEvent: (...args: unknown[]) => mockCreateDiscoverySearchEvent(...args),
}));

vi.mock("./UrlValidationResult", () => ({
  UrlValidationResult: ({ url, validationStatus }: { url: string; validationStatus: string }) => (
    <div data-testid="url-validation-result" data-url={url} data-status={validationStatus} />
  ),
}));

const defaultProps = {
  feedActionStates: {} as Record<string, import("../../types/FeedActionState").FeedActionState>,
  isAtLimit: false,
  onAdd: vi.fn(),
};

const renderSearch = (props: Partial<React.ComponentProps<typeof FeedDiscoverySearch>> = {}) => {
  const user = userEvent.setup();

  const result = render(
    <ChakraProvider value={system}>
      <MemoryRouter>
        <FeedDiscoverySearch {...defaultProps} {...props} />
      </MemoryRouter>
    </ChakraProvider>,
  );

  return { user, ...result };
};

describe("FeedDiscoverySearch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows provider-supplied guidance for a matching search", async () => {
    const { user } = renderSearch();
    await user.type(screen.getByLabelText("Search popular feeds or paste a URL"), "sample-source{Enter}");
    const example = screen.getByText("https://example.test/profile");
    expect(example).toBeVisible();
    expect(example.closest("p")).toHaveTextContent("Paste a profile link, such as");
  });

  describe("Search submission", () => {
    it("shows filtered results when typing text and pressing Enter", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(screen.getAllByText(/1 result for/).length).toBeGreaterThan(0);
      expect(screen.getByText("IGN")).toBeInTheDocument();
    });

    it("shows filtered results when typing text and clicking Go", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN");
      await user.click(screen.getByRole("button", { name: "Go" }));

      expect(screen.getAllByText(/1 result for/).length).toBeGreaterThan(0);
      expect(screen.getByText("IGN")).toBeInTheDocument();
    });

    it("does not show results when typing without submitting", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN");

      expect(screen.queryByRole("list")).not.toBeInTheDocument();
    });

    it("does not trigger results for empty/whitespace search", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "   {Enter}");

      expect(screen.queryByRole("list")).not.toBeInTheDocument();
    });

    it("clears active search when pressing Enter with empty input", async () => {
      const onSearchChange = vi.fn();
      const { user } = renderSearch({ onSearchChange });

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(screen.getAllByText(/1 result for/).length).toBeGreaterThan(0);

      await user.clear(input);
      await user.type(input, "{Enter}");

      expect(screen.queryByRole("list")).not.toBeInTheDocument();
      expect(onSearchChange).toHaveBeenLastCalledWith("");
    });
  });

  describe("Clear behavior", () => {
    it("clears input and results when clear button is clicked, and focuses input", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(screen.getByText("IGN")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Clear search" }));

      expect(input).toHaveValue("");
      expect(screen.queryByRole("list")).not.toBeInTheDocument();
      expect(input).toHaveFocus();
    });

    it("hides clear button when input is empty", () => {
      renderSearch();

      expect(screen.queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();
    });
  });

  describe("Search-your-own-feed hint", () => {
    it("shows the paste-a-URL hint below results when there are matches", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(screen.getByText("IGN")).toBeInTheDocument();
      expect(
        screen.getByText(
          (_, element) =>
            element?.tagName === "P" &&
            /Don't see what you're looking for\?/.test(element.textContent ?? "") &&
            /try pasting a URL/.test(element.textContent ?? ""),
        ),
      ).toBeInTheDocument();
    });

    it("does not show the paste-a-URL hint when there are no matches", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "zzzznonexistent{Enter}");

      expect(
        screen.queryByText(
          (_, element) =>
            element?.tagName === "P" &&
            /Don't see what you're looking for\?/.test(element.textContent ?? ""),
        ),
      ).not.toBeInTheDocument();
    });
  });

  describe("No matches", () => {
    it("shows generic no matches message for non-platform queries", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "zzzznonexistent{Enter}");

      expect(
        screen.getByText(
          (_, element) =>
            element?.tagName === "P" &&
            /No results for/.test(element.textContent ?? "") &&
            /Many websites have feeds/.test(element.textContent ?? ""),
        ),
      ).toBeInTheDocument();
    });

    it('shows YouTube hint when searching "youtube"', async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "youtube{Enter}");

      expect(
        screen.getByText("To add a YouTube channel, paste the channel URL."),
      ).toBeInTheDocument();
      expect(screen.getByText("https://www.youtube.com/@ChannelName")).toBeInTheDocument();
    });

    it("shows YouTube hint case-insensitively", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "YOUTUBE{Enter}");

      expect(
        screen.getByText("To add a YouTube channel, paste the channel URL."),
      ).toBeInTheDocument();
    });

    it('shows YouTube hint for "yt" keyword', async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "yt{Enter}");

      expect(
        screen.getByText("To add a YouTube channel, paste the channel URL."),
      ).toBeInTheDocument();
    });

    it('shows Reddit hint when searching "reddit"', async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "reddit{Enter}");

      expect(screen.getByText("To add a subreddit, paste the subreddit URL.")).toBeInTheDocument();
      expect(screen.getByText("https://www.reddit.com/r/SubredditName")).toBeInTheDocument();
    });

    it("platform hint is inside aria-live region", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "youtube{Enter}");

      const liveRegions = document.querySelectorAll('[aria-live="polite"]');
      const hasHint = Array.from(liveRegions).some((el) =>
        el.textContent?.includes("To add a YouTube channel"),
      );

      expect(hasHint).toBe(true);
    });

    it("example URL uses code element", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "youtube{Enter}");

      const codeEl = screen.getByText("https://www.youtube.com/@ChannelName");

      expect(codeEl.tagName).toBe("CODE");
    });
  });

  describe("Accessibility", () => {
    it("has result count in aria-live polite container", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "game{Enter}");

      const liveRegions = document.querySelectorAll('[aria-live="polite"]');
      const hasResultCount = Array.from(liveRegions).some((el) =>
        el.textContent?.includes("result"),
      );

      expect(hasResultCount).toBe(true);
    });

    it("input has accessible label", () => {
      renderSearch();

      expect(screen.getByLabelText("Search popular feeds or paste a URL")).toBeInTheDocument();
    });

    it("clear button has accessible label", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "test");

      expect(screen.getByRole("button", { name: "Clear search" })).toBeInTheDocument();
    });

    it("results list has role=list with descriptive aria-label", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "game{Enter}");

      const list = screen.getByRole("list", { name: /search results/i });

      expect(list).toBeInTheDocument();
      expect(list.getAttribute("aria-label")).toMatch(/showing \d+ of \d+/);
    });
  });

  describe("Category tags", () => {
    it("shows category tags on each search result card", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "Hacker{Enter}");

      expect(screen.getByText("Tech & Security")).toBeInTheDocument();
    });
  });

  describe("URL detection", () => {
    it("detects URL input and renders UrlValidationResult", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "https://example.com/feed.xml{Enter}");

      expect(screen.getByTestId("url-validation-result")).toBeInTheDocument();
      expect(
        screen.queryByText(
          "No matches in our popular feeds list. Many websites have feeds - try pasting a URL (e.g., a YouTube channel or news site) and we'll check automatically.",
        ),
      ).not.toBeInTheDocument();
    });

    it("http:// prefix triggers validateUrl", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "http://example.com/feed{Enter}");

      expect(mockValidateUrl).toHaveBeenCalledWith({
        details: { url: "http://example.com/feed" },
      });
    });

    it("https:// prefix triggers validateUrl", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "https://example.com/feed{Enter}");

      expect(mockValidateUrl).toHaveBeenCalledWith({
        details: { url: "https://example.com/feed" },
      });
    });

    it("bare domain does NOT trigger validation", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "example.com{Enter}");

      expect(mockValidateUrl).not.toHaveBeenCalled();
    });

    it("scheme-less URL with a path triggers validation with https:// prepended", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "www.youtube.com/@ChannelName{Enter}");

      expect(mockValidateUrl).toHaveBeenCalledWith({
        details: { url: "https://www.youtube.com/@ChannelName" },
      });
    });

    it("renders UrlValidationResult with the normalized URL for a scheme-less URL", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "www.reddit.com/r/SubredditName{Enter}");

      const result = screen.getByTestId("url-validation-result");
      expect(result).toHaveAttribute("data-url", "https://www.reddit.com/r/SubredditName");
    });

    it("does not show the YouTube search hint when a YouTube URL is pasted", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "www.youtube.com/@ChannelName{Enter}");

      expect(
        screen.queryByText("To add a YouTube channel, paste the channel URL."),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId("url-validation-result")).toBeInTheDocument();
    });
  });

  describe("Progressive disclosure", () => {
    it("shows first 20 results and a Show more button when >20 results", async () => {
      const manyFeeds = generateManyFeeds(25);

      vi.mocked(await import("../../hooks").then((m) => m.useCuratedFeeds));

      // Override the mock for this test
      const hookModule = await import("../../hooks");
      const originalMock = hookModule.useCuratedFeeds;

      vi.spyOn(hookModule, "useCuratedFeeds").mockImplementation((options) => {
        if (options?.search) {
          return {
            data: { feeds: manyFeeds, categories: mockCategories },
            getHighlightFeeds: () => [],
            getCategoryPreviewText: () => "",
            isLoading: false as const,
            isFetching: false as const,
            error: null,
            refetch: vi.fn(),
          };
        }

        return originalMock(options);
      });

      const { user } = renderSearch();
      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "Test{Enter}");

      const list = screen.getByRole("list");
      const items = within(list).getAllByRole("listitem");

      expect(items).toHaveLength(20);
      expect(screen.getByRole("button", { name: /show more/i })).toBeInTheDocument();

      vi.mocked(hookModule.useCuratedFeeds).mockRestore();
    });

    it("shows more results when Show more is clicked", async () => {
      const manyFeeds = generateManyFeeds(25);

      const hookModule = await import("../../hooks");

      vi.spyOn(hookModule, "useCuratedFeeds").mockImplementation((options) => {
        if (options?.search) {
          return {
            data: { feeds: manyFeeds, categories: mockCategories },
            getHighlightFeeds: () => [],
            getCategoryPreviewText: () => "",
            isLoading: false as const,
            isFetching: false as const,
            error: null,
            refetch: vi.fn(),
          };
        }

        return {
          data: { feeds: [], categories: mockCategories },
          getHighlightFeeds: () => [],
          getCategoryPreviewText: () => "",
          isLoading: false as const,
          isFetching: false as const,
          error: null,
          refetch: vi.fn(),
        };
      });

      const { user } = renderSearch();
      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "Test{Enter}");

      await user.click(screen.getByRole("button", { name: /show more/i }));

      const list = screen.getByRole("list");
      const items = within(list).getAllByRole("listitem");

      expect(items).toHaveLength(25);
      expect(screen.queryByRole("button", { name: /show more/i })).not.toBeInTheDocument();

      vi.mocked(hookModule.useCuratedFeeds).mockRestore();
    });
  });

  describe("Feed states", () => {
    it("passes through feedActionStates to FeedCard", async () => {
      const { user } = renderSearch({
        feedActionStates: {
          "mock-ign": {
            status: "added",
            settingsUrl: "/feeds/1",
            feedId: "1",
          },
        },
      });

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(
        screen.getByRole("button", { name: "Go to feed settings for IGN" }),
      ).toBeInTheDocument();
    });

    it("shows limit-reached on default-state cards when isAtLimit is true", async () => {
      const { user } = renderSearch({
        isAtLimit: true,
      });

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(
        screen.getByRole("button", { name: /add ign feed, disabled, feed limit reached/i }),
      ).toBeInTheDocument();
    });

    it("does not override added state when isAtLimit is true", async () => {
      const { user } = renderSearch({
        isAtLimit: true,
        feedActionStates: {
          "mock-ign": {
            status: "added",
            settingsUrl: "/feeds/1",
            feedId: "1",
          },
        },
      });

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(
        screen.getByRole("button", { name: "Go to feed settings for IGN" }),
      ).toBeInTheDocument();
    });
  });

  describe("Callbacks", () => {
    it("calls onAdd with the feed object when Add is clicked", async () => {
      const onAdd = vi.fn();
      const { user } = renderSearch({ onAdd });

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      await user.click(screen.getByRole("button", { name: "Add IGN feed" }));

      expect(onAdd).toHaveBeenCalledTimes(1);
      expect(onAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "mock-ign",
          title: "IGN",
        }),
      );
    });

    it("calls onSearchChange on search submit", async () => {
      const onSearchChange = vi.fn();
      const { user } = renderSearch({ onSearchChange });

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(onSearchChange).toHaveBeenCalledWith("IGN");
    });

    it("calls onSearchChange with empty string on clear", async () => {
      const onSearchChange = vi.fn();
      const { user } = renderSearch({ onSearchChange });

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      await user.click(screen.getByRole("button", { name: "Clear search" }));

      expect(onSearchChange).toHaveBeenLastCalledWith("");
    });
  });

  describe("Discovery search tracking", () => {
    it("sends tracking event on text search submission", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "IGN{Enter}");

      expect(mockCreateDiscoverySearchEvent).toHaveBeenCalledWith({
        searchTerm: "IGN",
        resultCount: 1,
      });
    });

    it("does not send tracking event for URL input", async () => {
      const { user } = renderSearch();

      const input = screen.getByLabelText("Search popular feeds or paste a URL");
      await user.type(input, "https://example.com/feed{Enter}");

      expect(mockCreateDiscoverySearchEvent).not.toHaveBeenCalled();
    });
  });

  describe("focusOnRestore", () => {
    it("moves focus to the search input when the restore is applied", () => {
      renderSearch({
        initialQuery: "https://www.reddit.com/r/example/.rss",
        focusOnRestore: true,
        onInitialQueryConsumed: vi.fn(),
      });

      expect(mockValidateUrl).toHaveBeenCalled();
      expect(document.activeElement).toBe(
        screen.getByLabelText("Search popular feeds or paste a URL"),
      );
    });

    it("does not move focus when focusOnRestore is omitted", () => {
      renderSearch({
        initialQuery: "https://www.reddit.com/r/example/.rss",
        onInitialQueryConsumed: vi.fn(),
      });

      expect(mockValidateUrl).toHaveBeenCalled();
      expect(document.activeElement).toBe(document.body);
    });
  });
});
