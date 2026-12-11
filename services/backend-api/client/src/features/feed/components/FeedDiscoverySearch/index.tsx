import {
  useState,
  useRef,
  useCallback,
  useEffect,
  RefObject,
  MutableRefObject,
  FormEvent,
} from "react";
import {
  Alert,
  Box,
  HStack,
  Text,
  Input,
  InputGroup,
  IconButton,
  Button,
  Skeleton,
  Stack,
  VisuallyHidden,
} from "@chakra-ui/react";
import { FaMagnifyingGlass, FaXmark } from "react-icons/fa6";
import { FeedCard } from "../FeedCard";
import { useCuratedFeeds } from "../../hooks";
import type { CuratedFeed } from "../../types";
import { useCreateUserFeedUrlValidation } from "../../hooks/useCreateUserFeedUrlValidation";
import { UrlValidationResult } from "./UrlValidationResult";
import type { FeedActionState } from "../../types/FeedActionState";
import {
  PlatformHint,
  SearchOwnFeedHint,
  getNoResultsAnnouncement,
  getPlatformHint,
  getPremiumProfileSearchHint,
  getPremiumProfileUrl,
  ProfileLinkHint,
} from "./PlatformHint";
import { getFeedCardPropsFromState } from "../../types/FeedActionState";
import { createDiscoverySearchEvent } from "../../api/createDiscoverySearchEvent";
import { parseSearchInputAsUrl } from "../../utils/normalizeUrlInput";
import { useDiscoveryHints } from "../../hooks/useDiscoveryHints";

/* eslint-disable react/no-unused-prop-types --
   These props are consumed via useFeedDiscoverySearchState(props); react/no-unused-prop-types
   cannot trace usage through the custom hook, so it false-positives on each field. */
interface FeedDiscoverySearchProps {
  feedActionStates: Record<string, FeedActionState>;
  isAtLimit: boolean;
  onAdd: (feed: CuratedFeed) => void;
  onRemove?: (feedKey: string) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onSearchChange?: (query: string) => void;
  onFeedAdded?: (feedId: string, feedUrl: string) => void;
  onFeedRemoved?: (feedUrl: string) => void;
  onManageFeeds?: () => void;
  /**
   * One-shot restore: initialize (and for URLs, validate) this query on mount. Used by the
   * OAuth returnTo round trip to put the user back into the search they were gated in.
   */
  initialQuery?: string;
  /** With initialQuery: attempt the add automatically once validation succeeds. */
  initialAutoAdd?: boolean;
  /** Fired once the initialQuery restore has been applied, so the caller can clear it. */
  onInitialQueryConsumed?: () => void;
  /**
   * With initialQuery: move focus to this search's region once the restore is applied, so
   * keyboard/screen-reader users land on the resumed search instead of the top of the page.
   * The browse-modal restore path omits this — the dialog already takes focus on open.
   */
  focusOnRestore?: boolean;
}
/* eslint-enable react/no-unused-prop-types */

const BATCH_SIZE = 20;

export function useFeedDiscoverySearchState({
  feedActionStates,
  isAtLimit,
  onAdd,
  onRemove,
  searchInputRef,
  onSearchChange,
  onFeedAdded,
  onFeedRemoved,
  onManageFeeds,
}: FeedDiscoverySearchProps) {
  const [inputValue, setInputValue] = useState("");
  const discoveryHints = useDiscoveryHints();
  const [activeQuery, setActiveQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  // Set only by initializeWithQuery (the OAuth-restore entry point) for the restored URL:
  // once validation of that URL succeeds, UrlValidationResult auto-attempts the add the
  // user had already tried before being gated. Manual searches always clear it.
  const [autoAddUrl, setAutoAddUrl] = useState<string | undefined>(undefined);
  // True while the current validation was started by the OAuth-restore path, so the loading
  // state can announce that the redirect returned to a resumed search ("Reddit connected...").
  const [isRestoredQuery, setIsRestoredQuery] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const {
    mutateAsync: validateUrl,
    status: validationStatus,
    error: validationError,
    data: validationData,
    reset: resetValidation,
  } = useCreateUserFeedUrlValidation();

  const { isUrl: isUrlInput, url: normalizedUrl } = parseSearchInputAsUrl(activeQuery);
  const hasPlatformHint = !!activeQuery && !isUrlInput && !!getPlatformHint(activeQuery);
  const shouldFetchCurated = !!activeQuery && !isUrlInput && !hasPlatformHint;

  let curatedParams: Parameters<typeof useCuratedFeeds>[0];

  if (shouldFetchCurated) {
    curatedParams = { search: activeQuery };
  } else if (hasPlatformHint) {
    curatedParams = { search: activeQuery, enabled: false };
  }

  const {
    data,
    isFetching: isCuratedFetching,
    error: curatedError,
    refetch: refetchCurated,
  } = useCuratedFeeds(curatedParams);
  const isSearching = isCuratedFetching && shouldFetchCurated;
  const hasCuratedError = !!curatedError && shouldFetchCurated;

  const hasActiveSearch = activeQuery.length > 0;
  // Only count curated feeds when we actually fetch+display them. When the input is a URL or
  // matches a platform hint, the curated query is disabled but keepPreviousData retains the prior
  // browse list — counting that stale data would suppress the UrlValidationResult / PlatformHint.
  const totalResults = shouldFetchCurated ? (data?.feeds.length ?? 0) : 0;
  const visibleResults = shouldFetchCurated ? (data?.feeds.slice(0, visibleCount) ?? []) : [];

  useEffect(() => {
    if (!activeQuery || isUrlInput) return;

    createDiscoverySearchEvent({
      searchTerm: activeQuery,
      resultCount: totalResults,
    }).catch(() => {});
    // Fire one analytics event per committed search term, not on every result-count change
  }, [activeQuery]);

  const setInputRef = useCallback(
    (node: HTMLInputElement | null) => {
      (inputRef as MutableRefObject<HTMLInputElement | null>).current = node;

      if (searchInputRef) {
        // Forwarded ref: assigning .current is the standard ref-merge pattern
        // eslint-disable-next-line no-param-reassign
        (searchInputRef as MutableRefObject<HTMLInputElement | null>).current = node;
      }
    },
    [searchInputRef],
  );

  const getCategoryLabel = (categoryId: string) =>
    data?.categories.find((c) => c.id === categoryId)?.label || categoryId;

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();

    if (!trimmed) {
      if (activeQuery) {
        handleClear();
      }

      return;
    }

    setActiveQuery(trimmed);
    setVisibleCount(BATCH_SIZE);
    onSearchChange?.(trimmed);
    setAutoAddUrl(undefined);
    setIsRestoredQuery(false);

    const { isUrl, url } = parseSearchInputAsUrl(trimmed);

    if (isUrl) {
      resetValidation();

      try {
        await validateUrl({ details: { url } });
      } catch {
        // Error state is handled by the hook's error property
      }
    }
  };

  const handleClear = () => {
    setInputValue("");
    setActiveQuery("");
    setVisibleCount(BATCH_SIZE);
    resetValidation();
    onSearchChange?.("");
    setAutoAddUrl(undefined);
    setIsRestoredQuery(false);
    inputRef.current?.focus();
  };

  const handleTrySearchByName = () => {
    setInputValue("");
    setActiveQuery("");
    resetValidation();
    onSearchChange?.("");
    setAutoAddUrl(undefined);
    setIsRestoredQuery(false);
    inputRef.current?.focus();
  };

  const handleRetryValidation = async () => {
    resetValidation();

    try {
      await validateUrl({ details: { url: normalizedUrl } });
    } catch {
      // Error state is handled by the hook's error property
    }
  };

  const handleShowMore = () => {
    const previousCount = visibleCount;
    setVisibleCount((prev) => prev + BATCH_SIZE);

    requestAnimationFrame(() => {
      const nextItem = document.querySelector(
        `[data-feed-index="${previousCount}"] button`,
      ) as HTMLElement | null;

      nextItem?.focus();
    });
  };

  const initializeWithQuery = useCallback(
    async (query: string, opts?: { autoAdd?: boolean }) => {
      const trimmed = query.trim();
      if (!trimmed) return;

      setInputValue(trimmed);
      setActiveQuery(trimmed);
      setVisibleCount(BATCH_SIZE);
      onSearchChange?.(trimmed);
      setIsRestoredQuery(true);

      const { isUrl, url } = parseSearchInputAsUrl(trimmed);

      if (isUrl) {
        setAutoAddUrl(opts?.autoAdd ? url : undefined);
        resetValidation();

        try {
          await validateUrl({ details: { url } });
        } catch {
          // Error state handled by hook
        }
      } else {
        setAutoAddUrl(undefined);
      }
    },
    [onSearchChange, resetValidation, validateUrl],
  );

  return {
    discoveryHints,
    inputValue,
    setInputValue,
    activeQuery,
    isUrlInput,
    normalizedUrl,
    hasActiveSearch,
    totalResults,
    visibleResults,
    visibleCount,
    isSearching,
    hasCuratedError,
    refetchCurated,
    setInputRef,
    getCategoryLabel,
    handleSearch,
    handleClear,
    handleTrySearchByName,
    handleRetryValidation,
    handleShowMore,
    initializeWithQuery,
    validationStatus,
    validationError,
    validationData,
    autoAddUrl,
    isRestoredQuery,
    inputRef,
    feedActionStates,
    isAtLimit,
    onAdd,
    onRemove,
    onFeedAdded,
    onFeedRemoved,
    onManageFeeds,
  };
}

type SearchStateReturn = ReturnType<typeof useFeedDiscoverySearchState>;

function getSearchAnnouncement(state: SearchStateReturn): string {
  if (!state.hasActiveSearch || state.isUrlInput) return "";
  const profileHint = getPremiumProfileSearchHint(state.activeQuery, state.discoveryHints);
  if (state.isSearching) return `Loading search results for ${state.activeQuery}`;

  if (state.hasCuratedError) {
    return `Failed to load search results for ${state.activeQuery}`;
  }

  if (profileHint) return `${profileHint.description} ${profileHint.example}.`;
  if (state.totalResults === 0) return getNoResultsAnnouncement(state.activeQuery);

  return `${state.totalResults} result${state.totalResults !== 1 ? "s" : ""} for ${
    state.activeQuery
  }`;
}

export const FeedDiscoverySearchInput = ({ state }: { state: SearchStateReturn }) => (
  <Box>
    <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
      {getSearchAnnouncement(state)}
    </VisuallyHidden>
    <form role="search" onSubmit={state.handleSearch}>
      <HStack>
        <InputGroup
          flex={1}
          startElement={<FaMagnifyingGlass color="fg.muted" />}
          endElement={
            state.inputValue ? (
              <IconButton
                aria-label="Clear search"
                size="xs"
                variant="ghost"
                onClick={state.handleClear}
              >
                <FaXmark />
              </IconButton>
            ) : undefined
          }
        >
          <Input
            ref={state.setInputRef}
            value={state.inputValue}
            onChange={(e) => state.setInputValue(e.target.value)}
            placeholder="Search popular feeds or paste a URL"
            aria-label="Search popular feeds or paste a URL"
          />
        </InputGroup>
        <Button type="submit">Go</Button>
      </HStack>
    </form>
  </Box>
);

export const FeedDiscoverySearchResults = ({ state }: { state: SearchStateReturn }) => {
  if (!state.hasActiveSearch) return null;
  const profileSearchHint = !state.isUrlInput && getPremiumProfileSearchHint(state.activeQuery, state.discoveryHints);
  const profileUrl = state.isUrlInput ? getPremiumProfileUrl(state.normalizedUrl, state.discoveryHints) : null;
  const showPostHint = profileUrl?.isPost && state.validationStatus !== "success";

  if (state.isSearching) {
    return (
      <Box mt={3} aria-busy="true" aria-hidden="true">
        <Stack gap={2}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height="64px" borderRadius="l3" />
          ))}
        </Stack>
      </Box>
    );
  }

  if (state.hasCuratedError) {
    return (
      <Stack mt={3}>
        {profileSearchHint && <ProfileLinkHint hint={profileSearchHint} />}
        <Alert.Root status="error">
          <Alert.Indicator />
          <Alert.Description>
            Failed to load search results.{" "}
            <Button variant="plain" colorPalette="brand" onClick={() => state.refetchCurated()}>
              Retry
            </Button>
          </Alert.Description>
        </Alert.Root>
      </Stack>
    );
  }

  return (
    <>
      <Box mt={3}>
        {profileSearchHint && <ProfileLinkHint hint={profileSearchHint} />}
        {state.totalResults > 0 && (
          <Text mt={profileSearchHint ? 4 : 0} fontSize="sm" color="fg.muted">
            {state.totalResults} result{state.totalResults !== 1 ? "s" : ""} for &ldquo;
            {state.activeQuery}&rdquo;
          </Text>
        )}
        {state.totalResults > 0 && (
          <Stack
            as="ul"
            role="list"
            aria-label={`Search results, showing ${Math.min(
              state.visibleCount,
              state.totalResults,
            )} of ${state.totalResults}`}
            mt={2}
            gap={2}
            listStyleType="none"
          >
            {state.visibleResults.map((feed, index) => {
              const cardProps = getFeedCardPropsFromState(
                state.feedActionStates,
                feed.id,
                state.isAtLimit,
              );

              return (
                <Box as="li" key={feed.id} data-feed-index={index}>
                  <FeedCard
                    feed={feed}
                    state={cardProps.state}
                    onAdd={() => state.onAdd(feed)}
                    onRemove={state.onRemove ? () => state.onRemove!(feed.id) : undefined}
                    errorMessage={cardProps.errorMessage}
                    errorCode={cardProps.errorCode}
                    isCurated
                    showCategoryTag={state.getCategoryLabel(feed.category)}
                    feedSettingsUrl={cardProps.feedSettingsUrl}
                    previewEnabled
                    searchQuery={state.activeQuery}
                  />
                </Box>
              );
            })}
          </Stack>
        )}
        {showPostHint && <ProfileLinkHint hint={profileUrl.hint} />}
        {state.isUrlInput && !showPostHint && (
          <UrlValidationResult
            url={state.normalizedUrl}
            validationStatus={
              state.validationStatus === "pending" ? "loading" : state.validationStatus
            }
            validationData={state.validationData}
            validationError={state.validationError}
            isAtLimit={state.isAtLimit}
            onTrySearchByName={state.handleTrySearchByName}
            onRetryValidation={state.handleRetryValidation}
            onFeedAdded={state.onFeedAdded}
            onFeedRemoved={state.onFeedRemoved}
            onManageFeeds={state.onManageFeeds}
            autoAddUrl={state.autoAddUrl}
            isRestoredSearch={state.isRestoredQuery}
          />
        )}
        {!state.isUrlInput && !profileSearchHint && state.totalResults === 0 && (
          <PlatformHint query={state.activeQuery} />
        )}
      </Box>
      {state.totalResults > state.visibleCount && (
        <Button mt={3} onClick={state.handleShowMore} variant="outline" width="full">
          Show more
        </Button>
      )}
      {state.totalResults > 0 && (
        <Box mt={4}>
          <SearchOwnFeedHint />
        </Box>
      )}
    </>
  );
};

export const FeedDiscoverySearch = (props: FeedDiscoverySearchProps) => {
  const state = useFeedDiscoverySearchState(props);
  const { initialQuery, initialAutoAdd, onInitialQueryConsumed, focusOnRestore } = props;
  const initialQueryConsumedRef = useRef(false);

  useEffect(() => {
    if (!initialQuery || initialQueryConsumedRef.current) return;

    initialQueryConsumedRef.current = true;
    state.initializeWithQuery(initialQuery, { autoAdd: initialAutoAdd });

    if (focusOnRestore) {
      // Matches the browse-modal restore path, where the dialog's initialFocusEl is the
      // search input. Programmatic focus at page load does not pop mobile keyboards.
      state.inputRef.current?.focus();
    }

    onInitialQueryConsumed?.();
    // One-shot restore: run only when a pending restore first appears.
  }, [initialQuery]);

  return (
    <Box>
      <FeedDiscoverySearchInput state={state} />
      <FeedDiscoverySearchResults state={state} />
    </Box>
  );
};
