/* eslint-disable max-lines -- UserFeeds orchestrates feed list, filters, and bulk actions; refactor is out of scope for this change */
import {
  Flex,
  Heading,
  Box,
  HStack,
  Text,
  Stack,
  Button,
  Alert,
  Link as ChakraLink,
  IconButton,
  Skeleton,
  SimpleGrid,
  Icon,
  VisuallyHidden,
} from "@chakra-ui/react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FaPlus, FaCircleCheck, FaChevronDown, FaGear, FaTrash, FaCopy } from "react-icons/fa6";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { FaPause, FaPlay } from "react-icons/fa";
import { IoDuplicate } from "react-icons/io5";
import { useUserMe, useDiscordUserMe } from "../features/discordUser";
import {
  BrowseFeedsModal,
  CategoryGrid,
  CloneUserFeedDialog,
  FeedDiscoverySearch,
  FeedLimitBar,
  FeedManagementInvitesDialog,
  useCreateUserFeed,
  useCuratedFeeds,
  useDeleteUserFeeds,
  useDisableUserFeeds,
  useEnableUserFeeds,
  UserFeedComputedStatus,
  UserFeedDisabledCode,
  UserFeedsTable,
  useUserFeedManagementInvitesCount,
  useUserFeeds,
  useFeedScope,
  useRetryFailedFeeds,
} from "../features/feed";
import type { FeedActionState } from "../features/feed";
import type { CuratedFeed } from "../features/feed/types";
import { useDeleteUserFeed } from "../features/feed/hooks/useDeleteUserFeed";
import { ApiErrorCode } from "../utils/getStandardErrorCodeMessage";
import ApiAdapterError from "../utils/ApiAdapterError";
import { pages } from "../constants";
import { BoxConstrained, ConfirmModal, Panel } from "../components";
import { DismissableAlert } from "../components/DismissableAlert";
import { PrimaryActionButton } from "@/components/PrimaryActionButton";
import { UserFeedStatusFilterContext, useMultiSelectUserFeedContext } from "@/features/feed";

import {
  PageAlertContextOutlet,
  PageAlertProvider,
  usePageAlertContext,
} from "../contexts/PageAlertContext";
import { CopyUserFeedSettingsDialog } from "../features/feed/components/CopyUserFeedSettingsDialog";
import { SetupChecklist } from "../features/feed/components/SetupChecklist";
import { useUnconfiguredFeeds } from "../features/feed/hooks/useUnconfiguredFeeds";
import { ReducedLimitAlert } from "@/features/subscriptionProducts";
import {
  useCurrentWorkspace,
  useJustConvertedWorkspace,
  MovePersonalFeedsAction,
  WorkspaceActivationEmptyState,
} from "@/features/workspaces";
import { MenuRoot, MenuTrigger, MenuContent, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { WorkspaceFeedDiscoveryEmptyState } from "./WorkspaceFeedDiscoveryEmptyState";

export const UserFeeds = () => {
  return (
    <BoxConstrained.Wrapper justifyContent="flex-start" overflow="visible">
      <BoxConstrained.Container gap={6} height="100%">
        <PageAlertProvider>
          <UserFeedsInner />
        </PageAlertProvider>
      </BoxConstrained.Container>
    </BoxConstrained.Wrapper>
  );
};

type BulkAction = "enable" | "disable" | "delete";

const formatFeedCount = (count: number) => `${count} feed${count === 1 ? "" : "s"}`;

const DISCOVERY_BROWSE_HINT =
  "Browse popular feeds to get started, or paste a URL to check any website.";

const UserFeedsInner: React.FC = () => {
  const { t } = useTranslation();
  const { state } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    workspaceId,
    workspaceSlug,
    workspaceDormant,
    maxFeeds: workspaceMaxFeeds,
    redditConnection,
  } = useFeedScope();
  const scope = useMemo(() => (workspaceSlug ? { workspaceSlug } : undefined), [workspaceSlug]);
  const currentWorkspace = useCurrentWorkspace();
  const { data: userMeData } = useUserMe();
  const { data: userFeedsRequireAttentionResults } = useUserFeeds({
    limit: 1,
    offset: 0,
    filters: {
      computedStatuses: [UserFeedComputedStatus.RequiresAttention],
    },
  });
  const { data: managementInvitesCount } = useUserFeedManagementInvitesCount();
  const {
    data: userFeedsResults,
    refetch: refetchUserFeedsSummary,
    isPreviousData: userFeedsResultsAreStale,
  } = useUserFeeds({
    limit: 1,
    offset: 0,
  });
  const { statusFilters, setStatusFilters } = useContext(UserFeedStatusFilterContext);
  const {
    selectedFeeds,
    selectedFeedIds,
    clearSelection,
    selectAllMatching,
    matchingTotal,
    matchingFilters,
  } = useMultiSelectUserFeedContext();
  const { mutateAsync: enableUserFeeds } = useEnableUserFeeds();
  const { mutateAsync: disableUserFeeds } = useDisableUserFeeds();
  const { mutateAsync: deleteUserFeeds } = useDeleteUserFeeds();
  const { createSuccessAlert, createErrorAlert, createInfoAlert } = usePageAlertContext();
  const { data: discordUserMe } = useDiscordUserMe();
  const { mutateAsync: createUserFeed } = useCreateUserFeed();
  const { mutateAsync: deleteUserFeed } = useDeleteUserFeed();
  const { data: retryFailedFeedsResults } = useUserFeeds(
    {
      limit: 1,
      offset: 0,
      filters: {
        eligibleForBulkRetry: true,
      },
    },
    {
      enabled: !!workspaceId && !workspaceDormant,
    },
  );
  const { mutateAsync: retryFailedFeeds } = useRetryFailedFeeds();
  const {
    data: curatedData,
    getCategoryPreviewText,
    isLoading: curatedLoading,
    error: curatedError,
    refetch: curatedRefetch,
  } = useCuratedFeeds();

  // Holds the scope (workspace slug, or "personal") of an open add-first-feeds session:
  // the scope was seen empty, so discovery stays up (for the "feeds added" panel) even
  // once feeds appear, until the user leaves via "View your feeds". A returning user with
  // feeds never enters a session, so adding via the modal does not pull them into discovery.
  //
  // The session is stored against its scope, not as a bare boolean, so that on the single
  // render after a scope switch — before the scope-change effect below resets it — a
  // session opened in the previous (empty) scope cannot be read as active under the new
  // scope and flash discovery over a populated feeds table.
  const scopeKey = workspaceSlug ?? "personal";
  const [addingSessionScope, setAddingSessionScope] = useState<string | null>(null);
  const isAddingSession = addingSessionScope === scopeKey;
  const [feedActionStates, setFeedActionStates] = useState<Record<string, FeedActionState>>({});
  const [isBrowseModalOpen, setIsBrowseModalOpen] = useState(false);
  const [browseModalInitialCategory, setBrowseModalInitialCategory] = useState<
    string | undefined
  >();
  const [browseModalInitialSearchQuery, setBrowseModalInitialSearchQuery] = useState<
    string | undefined
  >();
  // Set together with browseModalInitialSearchQuery when the OAuth round trip returns to
  // `?addFeed=<url>&addFeedAuto=1`: the restored search auto-attempts the add the user had
  // already tried before being gated on the Reddit connection.
  const [browseModalAutoAdd, setBrowseModalAutoAdd] = useState(false);
  // The `?addFeed=` returnTo restores into the INLINE discovery when the page is (or will
  // be) in discovery mode — that is where the gated search rendered — and into the browse
  // modal otherwise (populated scope, where the gate is only reachable via "Add Feed").
  const [inlineDiscoveryRestore, setInlineDiscoveryRestore] = useState<
    | {
        query: string;
        autoAdd: boolean;
      }
    | undefined
  >();
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [pendingBulkAction, setPendingBulkAction] = useState<BulkAction | null>(null);
  const [isRetryFailedFeedsDialogOpen, setIsRetryFailedFeedsDialogOpen] = useState(false);
  const [cloneDialogOpen, setCloneDialogOpen] = useState(false);
  const [copySettingsOpen, setCopySettingsOpen] = useState(false);
  const [modalSessionAddCount, setModalSessionAddCount] = useState(0);
  const [failedFeedsAnnouncement, setFailedFeedsAnnouncement] = useState("");
  const limitAlertShownRef = useRef(false);
  const addFeedParamConsumed = useRef(false);
  const previousFailedFeedsAnnouncementRef = useRef<string | undefined>(undefined);

  const totalFeedCount = userFeedsResults?.total;
  const remainingWorkspaceFeedCapacity =
    workspaceMaxFeeds === undefined || totalFeedCount === undefined
      ? 0
      : Math.max(0, workspaceMaxFeeds - totalFeedCount);
  const feedsWithoutConnections = userFeedsResults?.feedsWithoutConnections ?? 0;
  const [setupDismissed, setSetupDismissed] = useState(false);
  const hadUnconfiguredFeeds = useRef(false);

  if (feedsWithoutConnections > 0) {
    hadUnconfiguredFeeds.current = true;
  }

  const { data: unconfiguredFeedsData, refetch: refetchUnconfiguredFeeds } = useUnconfiguredFeeds({
    enabled: feedsWithoutConnections > 0 || (hadUnconfiguredFeeds.current && !setupDismissed),
  });

  const hasCompletedSetup =
    !setupDismissed &&
    hadUnconfiguredFeeds.current &&
    unconfiguredFeedsData !== undefined &&
    unconfiguredFeedsData.results.length === 0;
  const unconfiguredFeedsLoaded = unconfiguredFeedsData !== undefined;
  const showSetupChecklist =
    (feedsWithoutConnections > 0 && unconfiguredFeedsLoaded) || hasCompletedSetup;
  const navigatedAlertTitle = state?.alertTitle;
  const navigatedAlertDescription = state?.alertDescription;

  useEffect(() => {
    const failedFeedCount = retryFailedFeedsResults?.total ?? 0;
    const announcementKey = `${workspaceId ?? "personal"}:${failedFeedCount}`;

    if (previousFailedFeedsAnnouncementRef.current === announcementKey) {
      return;
    }

    previousFailedFeedsAnnouncementRef.current = announcementKey;
    setFailedFeedsAnnouncement(
      failedFeedCount
        ? `${failedFeedCount} failed feed${failedFeedCount === 1 ? "" : "s"} require your attention. You can retry all ${failedFeedCount} failed feed${failedFeedCount === 1 ? "" : "s"}.`
        : "",
    );
  }, [retryFailedFeedsResults?.total, workspaceId]);

  useEffect(() => {
    if (navigatedAlertTitle) {
      createSuccessAlert({
        title: navigatedAlertTitle,
        description: navigatedAlertDescription,
      });
    }
  }, [navigatedAlertTitle, navigatedAlertDescription]);

  // Per-scope session state. Switching to an already-visited workspace does NOT remount
  // this component (its workspace query is cached, so the scope layout shows no loading
  // gate), so the session must be cleared explicitly on scope change. Without it, an
  // add-session opened on an empty scope would leak into a populated scope switched to
  // afterward and wrongly keep discovery up there.
  const prevWorkspaceSlugRef = useRef(workspaceSlug);
  const prevTotalRef = useRef<number | undefined>(undefined);

  const resetSessionState = useCallback(() => {
    setFeedActionStates({});
    setIsSearchActive(false);
    limitAlertShownRef.current = false;
  }, []);

  useEffect(() => {
    if (prevWorkspaceSlugRef.current !== workspaceSlug) {
      prevWorkspaceSlugRef.current = workspaceSlug;
      prevTotalRef.current = undefined;
      setAddingSessionScope(null);
      resetSessionState();
    }
  }, [workspaceSlug, resetSessionState]);

  // Seeing the current scope empty (re)starts an add-first-feeds session, keeping discovery
  // up past the moment feeds appear so the "feeds added" panel survives the post-add
  // refetch. The empty scope already renders discovery via the `total === 0` term below, so
  // there is no frame where the wrong view shows.
  //
  // Session state is cleared on a genuine return-to-empty (all feeds deleted): a real
  // positive count gave way to 0 and no add-session is in progress. It is NOT cleared
  // when a transient/lagging refetch re-delivers total === 0 mid add-session, which would
  // otherwise wipe the "N feeds added" badges for feeds whose own refetch hasn't landed.
  //
  // A dormant workspace is excluded: its empty feed list shows the activation pitch, not
  // discovery, so there is no add-first-feeds session to keep open. Starting one here would
  // outlive the dormant->active transition and suppress the table once a personal-plan
  // conversion re-homes feeds into the workspace (the feeds would not appear until reload).
  useEffect(() => {
    if (userFeedsResultsAreStale || userFeedsResults?.total === undefined) {
      return;
    }

    const { total } = userFeedsResults;
    const wentPositiveToEmpty = total === 0 && (prevTotalRef.current ?? 0) > 0;
    prevTotalRef.current = total;

    if (total === 0 && !workspaceDormant) {
      setAddingSessionScope(scopeKey);
    }

    if (wentPositiveToEmpty && !isAddingSession) {
      resetSessionState();
    }
  }, [
    userFeedsResults,
    userFeedsResultsAreStale,
    isAddingSession,
    resetSessionState,
    scopeKey,
    workspaceDormant,
  ]);

  // When a workspace activates (its subscription first appears, e.g. a personal-plan
  // conversion), end any add-first-feeds session for this scope. The feeds that arrive
  // came from the conversion, not from the user adding them in discovery, so discovery
  // must give way to the table. This also defends against the brief settling window
  // where dormancy has cleared but the empty feed count has not yet refetched: a session
  // started in that window would otherwise latch discovery open over the re-homed feeds.
  const wasWorkspaceSubscribedRef = useRef(!!currentWorkspace?.subscription);
  useEffect(() => {
    const isSubscribed = !!currentWorkspace?.subscription;

    if (isSubscribed && !wasWorkspaceSubscribedRef.current) {
      setAddingSessionScope((current) => (current === scopeKey ? null : current));
    }

    wasWorkspaceSubscribedRef.current = isSubscribed;
  }, [currentWorkspace?.subscription, scopeKey]);

  // One-time confirmation that a personal-plan conversion just landed: without it
  // the activation pitch silently gives way to the feed table, leaving the owner
  // unsure the move worked or which scope they are now viewing. Set when the owner
  // confirms the move; read here once the workspace has activated and the table
  // (this active return) renders.
  const { justConverted: showConvertedBanner, clearConverted: dismissConvertedBanner } =
    useJustConvertedWorkspace();

  // The feed limit is scope-specific: in workspace scope the cap is the
  // workspace's (subscription-derived), in personal scope it's the user's. Using
  // the personal maxUserFeeds in workspace scope wrongly gated feed discovery on
  // the owner's personal limit, showing "Limit reached" despite workspace headroom.
  const scopedMaxFeeds = workspaceId ? workspaceMaxFeeds : discordUserMe?.maxUserFeeds;
  const isAtLimit = !!(
    userFeedsResults &&
    scopedMaxFeeds !== undefined &&
    userFeedsResults.total >= scopedMaxFeeds
  );

  const addedFeedKeys = useMemo(
    () =>
      Object.entries(feedActionStates)
        .filter(([, s]) => s.status === "added" || s.status === "remove-error")
        .map(([key]) => key),
    [feedActionStates],
  );

  // Derived, not stored. `null` means feed data for the current scope hasn't loaded yet
  // (or is the previous scope's, kept by keepPreviousData during a switch) — render
  // neither the table nor discovery rather than flashing the wrong one. Otherwise
  // discovery shows when the scope is empty, or while an add-first-feeds session is still
  // open (until "View your feeds"). A populated scope with no session shows the table.
  const isInDiscoveryMode: boolean | null =
    !userFeedsResults || userFeedsResultsAreStale
      ? null
      : userFeedsResults.total === 0 || isAddingSession;

  useEffect(() => {
    const addFeedQuery = searchParams.get("addFeed");

    // Discovery mode needs the feed count, which resolves after mount — wait for it before
    // deciding which surface (inline discovery vs browse modal) the search restores into.
    if (!addFeedQuery || addFeedParamConsumed.current || isInDiscoveryMode === null) {
      if (!addFeedQuery) {
        addFeedParamConsumed.current = false;
      }

      return;
    }

    addFeedParamConsumed.current = true;
    const autoAdd = searchParams.get("addFeedAuto") === "1";
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("addFeed");
        next.delete("addFeedAuto");

        return next;
      },
      { replace: true },
    );

    if (isInDiscoveryMode) {
      setInlineDiscoveryRestore({ query: addFeedQuery, autoAdd });
    } else {
      setBrowseModalInitialSearchQuery(addFeedQuery);
      setBrowseModalAutoAdd(autoAdd);
      setModalSessionAddCount(0);
      setIsBrowseModalOpen(true);
    }
  }, [searchParams, isInDiscoveryMode]);

  const discoveryIntro = currentWorkspace
    ? {
        heading: "Add feeds for your workspace",
        body: `Feeds added here belong to the workspace and are shared with its members. ${DISCOVERY_BROWSE_HINT}`,
      }
    : {
        heading: "Get news delivered to your Discord",
        body: DISCOVERY_BROWSE_HINT,
      };

  const workspaceEmptyStateSkeletons = Array.from({ length: 8 }, (_, i) => (
    <Skeleton key={i} height="80px" borderRadius="l3" />
  ));

  const handleCuratedFeedAdd = useCallback(
    async (feed: CuratedFeed) => {
      setFeedActionStates((prev) => ({
        ...prev,
        [feed.id]: { status: "adding" },
      }));

      try {
        const { result } = await createUserFeed({
          details: { curatedFeedId: feed.id, title: feed.title },
        });
        setFeedActionStates((prev) => ({
          ...prev,
          [feed.id]: {
            status: "added",
            settingsUrl: pages.userFeed(result.id, { scope }),
            feedId: result.id,
          },
        }));
        setModalSessionAddCount((prev) => prev + 1);
      } catch (err) {
        const apiError = err as ApiAdapterError;

        if (apiError.errorCode === ApiErrorCode.FEED_LIMIT_REACHED) {
          setFeedActionStates((prev) => ({
            ...prev,
            [feed.id]: { status: "limit-reached" },
          }));

          if (!limitAlertShownRef.current) {
            limitAlertShownRef.current = true;
            createInfoAlert({
              title: "Feed limit reached",
              description: `You've used all ${
                discordUserMe?.maxUserFeeds ?? ""
              } of your available feeds.`,
            });
          }
        } else {
          setFeedActionStates((prev) => ({
            ...prev,
            [feed.id]: {
              status: "error",
              message: apiError.message,
              errorCode: apiError.errorCode,
            },
          }));
        }
      }
    },
    [createUserFeed, createInfoAlert, discordUserMe?.maxUserFeeds, scope],
  );

  const handleCuratedFeedRemove = useCallback(
    async (feedKey: string) => {
      const currentState = feedActionStates[feedKey];

      if (
        !currentState ||
        (currentState.status !== "added" && currentState.status !== "remove-error")
      ) {
        return;
      }

      const { feedId, settingsUrl } = currentState;

      setFeedActionStates((prev) => ({
        ...prev,
        [feedKey]: { status: "removing" },
      }));

      try {
        await deleteUserFeed({ feedId });
        setFeedActionStates((prev) => {
          const next = { ...prev };
          delete next[feedKey];

          return next;
        });
        setModalSessionAddCount((prev) => Math.max(prev - 1, 0));
      } catch (err) {
        setFeedActionStates((prev) => ({
          ...prev,
          [feedKey]: {
            status: "remove-error",
            message: (err as Error).message,
            settingsUrl,
            feedId,
          },
        }));
      }
    },
    [feedActionStates, deleteUserFeed],
  );

  const handleUrlFeedAdded = useCallback(
    (_feedId: string, feedUrl: string) => {
      setFeedActionStates((prev) => ({
        ...prev,
        [feedUrl]: {
          status: "added",
          settingsUrl: pages.userFeed(_feedId, { scope }),
          feedId: _feedId,
        },
      }));
      setModalSessionAddCount((prev) => prev + 1);
    },
    [scope],
  );

  const handleUrlFeedRemoved = useCallback((feedUrl: string) => {
    setFeedActionStates((prev) => {
      const next = { ...prev };
      delete next[feedUrl];

      return next;
    });
    setModalSessionAddCount((prev) => Math.max(prev - 1, 0));
  }, []);

  const handleExitDiscovery = useCallback(() => {
    setAddingSessionScope(null);
  }, []);

  const handlePersonalFeedsMoved = useCallback(
    (movedCount: number) => {
      setAddingSessionScope(null);
      refetchUserFeedsSummary();
      createSuccessAlert({
        title: `${movedCount} personal feed${movedCount === 1 ? "" : "s"} moved`,
        description: `They now belong to ${currentWorkspace?.name ?? "this team"} and can be managed by its members.`,
      });
    },
    [createSuccessAlert, currentWorkspace?.name, refetchUserFeedsSummary],
  );

  const handleSetupConnectionCreated = useCallback(() => {
    refetchUnconfiguredFeeds();
    refetchUserFeedsSummary();
  }, [refetchUnconfiguredFeeds, refetchUserFeedsSummary]);

  const handleSetupDismiss = useCallback(() => {
    setSetupDismissed(true);
  }, []);

  const handleSearchChange = useCallback((query: string) => {
    setIsSearchActive(query.length > 0);
  }, []);

  const handleBrowseModalClose = useCallback(() => {
    setIsBrowseModalOpen(false);

    if (!isInDiscoveryMode && modalSessionAddCount > 0) {
      createSuccessAlert({
        title: `${modalSessionAddCount} feed${modalSessionAddCount !== 1 ? "s" : ""} added`,
        description: "Open a feed to set up where articles are delivered.",
      });
    }
  }, [modalSessionAddCount, createSuccessAlert, isInDiscoveryMode]);

  const handleOpenBrowseModal = useCallback((categoryId?: string) => {
    setBrowseModalInitialCategory(categoryId);
    setBrowseModalInitialSearchQuery(undefined);
    setBrowseModalAutoAdd(false);
    setModalSessionAddCount(0);
    setIsBrowseModalOpen(true);
  }, []);

  const onApplyRequiresAttentionFilters = useCallback(() => {
    if (
      statusFilters.length === 1 &&
      statusFilters.includes(UserFeedComputedStatus.RequiresAttention)
    ) {
      createInfoAlert({
        title: "You are already viewing feeds that require your attention.",
      });
    } else {
      createSuccessAlert({
        title: `Successfully applied filters. You are now viewing feeds that require your attention.`,
      });
      setStatusFilters([UserFeedComputedStatus.RequiresAttention]);
    }
  }, [statusFilters, setStatusFilters]);

  const hasFailedFeedAlertsDisabled =
    userMeData && !userMeData.result?.preferences?.alertOnDisabledFeeds;

  const allMatchingSelectionData = selectAllMatching && matchingFilters ? matchingFilters : null;

  const onEnableSelectedFeeds = async () => {
    try {
      const requestData = allMatchingSelectionData ?? {
        feeds: selectedFeedIds.map((id) => ({ id })),
      };
      const result = await enableUserFeeds({ data: requestData });
      const affected = result.results.filter((r) => r.enabled).length;
      const skipped = result.results.length - affected;

      clearSelection();

      createSuccessAlert({
        title:
          skipped > 0
            ? `Enabled ${affected} of ${affected + skipped} feeds (${skipped} skipped).`
            : `Successfully enabled ${formatFeedCount(affected)}.`,
      });
    } catch (err) {
      createErrorAlert({
        title: "Failed to enable feeds.",
        description: (err as Error).message,
      });
    }
  };

  const onDisableSelectedFeeds = async () => {
    try {
      const requestData = allMatchingSelectionData ?? {
        feeds: selectedFeedIds.map((id) => ({ id })),
      };
      const result = await disableUserFeeds({ data: requestData });
      const affected = result.results.filter((r) => r.disabled).length;
      const skipped = result.results.length - affected;

      clearSelection();

      createSuccessAlert({
        title:
          skipped > 0
            ? `Disabled ${affected} of ${affected + skipped} feeds (${skipped} skipped).`
            : `Successfully disabled ${formatFeedCount(affected)}.`,
      });
    } catch (err) {
      createErrorAlert({
        title: "Failed to disable feeds.",
        description: (err as Error).message,
      });
    }
  };

  const onDeleteSelectedFeeds = async () => {
    try {
      const requestData = allMatchingSelectionData ?? {
        feeds: selectedFeedIds.map((id) => ({ id })),
      };
      const result = await deleteUserFeeds({ data: requestData });
      const affected = result.results.filter((r) => r.deleted).length;

      clearSelection();
      createSuccessAlert({
        title: `Successfully deleted ${formatFeedCount(affected)}.`,
      });
    } catch (err) {
      createErrorAlert({
        title: "Failed to delete feeds.",
        description: (err as Error).message,
      });
    }
  };

  const onRetryFailedFeeds = async () => {
    if (!workspaceId) {
      return;
    }

    try {
      await retryFailedFeeds(workspaceId);
      createSuccessAlert({
        title: "Failed feeds queued for retry.",
        description: (
          <>
            Requests run in the background. Each feed remains disabled until its request succeeds. Feeds whose
            source has recovered will resume delivery automatically.{" "}
            <ChakraLink
              as="button"
              color="text.link"
              onClick={() => setStatusFilters([UserFeedComputedStatus.RequiresAttention])}
            >
              View failed feeds
            </ChakraLink>
          </>
        ),
        focusOnMount: true,
      });
    } catch (err) {
      createErrorAlert({
        title: "Failed to queue failed feeds for retry.",
        description: (err as Error).message,
      });
      throw err;
    }
  };

  const totalFeedsRequiringAttention = userFeedsRequireAttentionResults?.total || 0;
  const totalManagementInvites = managementInvitesCount?.total || 0;

  // In-scope settings affordance: once inside a workspace, its name, a one-line
  // description, and its settings are shown on-page rather than buried in the header
  // switcher menu. Shared between the dormant and active returns so the two stay in sync.
  const workspaceHeader = currentWorkspace && (
    <Flex alignItems="center" justifyContent="space-between" gap={4} flexWrap="wrap" mt={4}>
      <Stack gap={0}>
        <Heading as="h1" size="lg" tabIndex={-1}>
          {currentWorkspace.name}
        </Heading>
        <Text color="fg.muted" fontSize="sm">
          Workspace. Feeds here are shared with members.
        </Text>
      </Stack>
      <Button asChild variant="outline" size="sm">
        <Link to={pages.workspaceSettings(currentWorkspace.slug)}>
          <FaGear aria-hidden="true" />
          Workspace settings
        </Link>
      </Button>
    </Flex>
  );

  // Pay-at-blocked-intent: a dormant workspace with no feeds shows the
  // activation empty state instead of the add-feed experience (which the
  // server would reject anyway). With existing (disabled) feeds, the list
  // stays visible so nothing looks deleted; the banner carries the message.
  if (workspaceDormant && userFeedsResults && userFeedsResults.total === 0) {
    return (
      <Stack gap={4}>
        {workspaceHeader}
        <WorkspaceActivationEmptyState />
      </Stack>
    );
  }

  return (
    <>
      <Stack gap={4}>
        <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
          {failedFeedsAnnouncement}
        </VisuallyHidden>
        {workspaceHeader}
        {showConvertedBanner && (
          <DismissableAlert
            status="success"
            title="Your plan moved to this workspace."
            description="Your feeds are now here and shared with the workspace's members."
            onClosed={dismissConvertedBanner}
          />
        )}
        <Stack gap={2}>
          <PageAlertContextOutlet
            containerProps={{
              mt: 4,
            }}
          />
          <ReducedLimitAlert />
          {totalFeedsRequiringAttention !== undefined && totalFeedsRequiringAttention > 0 && (
            <Alert.Root
              status="warning"
              mt={2}
              justifyContent="space-between"
              alignItems="center"
              flexWrap="wrap"
              gap={4}
            >
              <HStack alignItems="flex-start" flex={1} minW={{ base: "100%", md: 0 }}>
                <Alert.Indicator />
                <Box flex={1}>
                  <Alert.Title>
                    {totalFeedsRequiringAttention} feed
                    {totalFeedsRequiringAttention > 1 ? "s" : ""} require
                    {totalFeedsRequiringAttention > 1 ? "" : "s"} your attention!
                  </Alert.Title>
                  <Alert.Description>
                    Article delivery may be fully or partially paused.{" "}
                    <ChakraLink
                      textAlign="left"
                      as="button"
                      color="text.link"
                      onClick={onApplyRequiresAttentionFilters}
                    >
                      Click here to apply filters and see which ones they are.
                    </ChakraLink>
                    {hasFailedFeedAlertsDisabled && (
                      <>
                        {" "}
                        You can also{" "}
                        <ChakraLink asChild color="text.link">
                          <Link to={pages.userSettings()}>get notified when failures occur</Link>
                        </ChakraLink>
                        .
                      </>
                    )}
                  </Alert.Description>
                </Box>
              </HStack>
              {workspaceId && retryFailedFeedsResults?.total ? (
                <PrimaryActionButton
                  width={{ base: "100%", md: "auto" }}
                  onClick={() => setIsRetryFailedFeedsDialogOpen(true)}
                >
                  Retry all {retryFailedFeedsResults.total} failed feed
                  {retryFailedFeedsResults.total === 1 ? "" : "s"}
                </PrimaryActionButton>
              ) : null}
            </Alert.Root>
          )}
          {workspaceId && retryFailedFeedsResults?.total ? (
            <ConfirmModal
              open={isRetryFailedFeedsDialogOpen}
              onOpenChange={setIsRetryFailedFeedsDialogOpen}
              title={`Retry ${retryFailedFeedsResults.total} failed feed${
                retryFailedFeedsResults.total === 1 ? "" : "s"
              }?`}
              description={`Requests will run in the background. Each of the ${retryFailedFeedsResults.total} feed${
                retryFailedFeedsResults.total === 1 ? " remains" : "s remain"
              } disabled until its request succeeds.`}
              onConfirm={onRetryFailedFeeds}
              okText="Retry all failed feeds"
              allowEscape
              colorScheme="blue"
            />
          ) : null}
          <Alert.Root
            hidden={!totalManagementInvites}
            mt={2}
            justifyContent="space-between"
            alignItems="center"
            flexWrap="wrap"
            gap={4}
          >
            <HStack alignItems="flex-start" flex={1} minW={{ base: "100%", md: 0 }}>
              <Alert.Indicator />
              <Alert.Title flex={1}>
                You have {totalManagementInvites} pending feed management invites
              </Alert.Title>
            </HStack>
            <FeedManagementInvitesDialog
              trigger={
                <Button width={{ base: "100%", md: "auto" }} variant="outline">
                  <span>View pending management invites</span>
                </Button>
              }
            />
          </Alert.Root>
          {isInDiscoveryMode === false && showSetupChecklist && (
            <SetupChecklist
              feeds={(unconfiguredFeedsData?.results ?? []).map((f) => ({
                id: f.id,
                title: f.title,
                url: f.url,
                connectionCount: f.connectionCount,
              }))}
              onConnectionCreated={handleSetupConnectionCreated}
              onDismiss={handleSetupDismiss}
            />
          )}
        </Stack>
        {isInDiscoveryMode === false && (
          <>
            <Flex alignItems="center" justifyContent="space-between" gap="4" flexWrap="wrap">
              <Flex alignItems="center" gap={4}>
                <Heading as={currentWorkspace ? "h2" : "h1"} size="lg" tabIndex={-1}>
                  {t("pages.userFeeds.title")}{" "}
                  <span>
                    {totalFeedCount !== undefined &&
                      (selectAllMatching
                        ? `(${matchingTotal.toLocaleString()}/${totalFeedCount.toLocaleString()})`
                        : selectedFeedIds.length > 0 &&
                          `(${selectedFeedIds.length}/${totalFeedCount})`)}
                  </span>
                  <span>
                    {totalFeedCount !== undefined &&
                      !selectedFeedIds.length &&
                      !selectAllMatching &&
                      `(${totalFeedCount})`}
                  </span>
                  <VisuallyHidden aria-live="polite">
                    {selectAllMatching &&
                      `All ${matchingTotal.toLocaleString()} matching feeds selected`}
                    {!selectAllMatching &&
                      selectedFeedIds.length > 0 &&
                      `${selectedFeedIds.length} feeds selected`}
                  </VisuallyHidden>
                </Heading>
              </Flex>
              <HStack flexWrap="wrap">
                <MenuRoot>
                  <MenuTrigger asChild>
                    <Button
                      variant="outline"
                      aria-disabled={!selectAllMatching && selectedFeedIds.length === 0}
                      data-disabled={
                        !selectAllMatching && selectedFeedIds.length === 0 ? "" : undefined
                      }
                    >
                      Feed Actions
                      <FaChevronDown />
                    </Button>
                  </MenuTrigger>
                  <MenuContent zIndex={2}>
                    <MenuItem
                      disabled={
                        selectAllMatching
                          ? matchingTotal === 0
                          : !selectedFeedIds.length ||
                            !selectedFeeds.some(
                              (f) => f.disabledCode === UserFeedDisabledCode.Manual,
                            )
                      }
                      value="enable"
                      onClick={() => setPendingBulkAction("enable")}
                    >
                      <FaPlay />
                      Enable
                    </MenuItem>
                    <MenuItem
                      disabled={
                        selectAllMatching
                          ? matchingTotal === 0
                          : !selectedFeedIds.length ||
                            selectedFeeds.every(
                              (r) =>
                                !!r.disabledCode &&
                                r.disabledCode !== UserFeedDisabledCode.ExceededFeedLimit,
                            )
                      }
                      value="disable"
                      onClick={() => setPendingBulkAction("disable")}
                    >
                      <FaPause />
                      Disable
                    </MenuItem>
                    <MenuItem
                      disabled={selectedFeedIds.length !== 1 || selectedFeeds.length !== 1}
                      value="clone"
                      onClick={() => setCloneDialogOpen(true)}
                    >
                      <IoDuplicate />
                      Clone
                    </MenuItem>
                    <MenuItem
                      disabled={selectedFeedIds.length !== 1 || selectedFeeds.length !== 1}
                      value="copy-settings"
                      onClick={() => setCopySettingsOpen(true)}
                    >
                      <FaCopy />
                      Copy settings to...
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      value="delete"
                      disabled={selectAllMatching ? matchingTotal === 0 : !selectedFeedIds.length}
                      onClick={() => setPendingBulkAction("delete")}
                    >
                      <FaTrash color="text.error" />
                      <Text color="text.error">Delete</Text>
                    </MenuItem>
                  </MenuContent>
                </MenuRoot>
                <CloneUserFeedDialog
                  feedId={selectedFeeds[0]?.id}
                  open={cloneDialogOpen}
                  onOpenChange={setCloneDialogOpen}
                  defaultValues={{
                    title: `${selectedFeeds[0]?.title} (Clone)`,
                    url: selectedFeeds[0]?.url,
                  }}
                />
                <CopyUserFeedSettingsDialog
                  feedId={selectedFeeds.length === 1 ? selectedFeeds[0]?.id : undefined}
                  isOpen={copySettingsOpen}
                  onClose={() => setCopySettingsOpen(false)}
                  onSuccess={clearSelection}
                />
                {/* Gate modals: each reports its outcome via a page alert, so it
                    closes on confirm rather than holding a backdrop over the page
                    for the whole request + feed-list refetch. */}
                <ConfirmModal
                  open={pendingBulkAction === "enable"}
                  onOpenChange={(open) => !open && setPendingBulkAction(null)}
                  title={
                    selectAllMatching
                      ? `Are you sure you want to enable ${matchingTotal.toLocaleString()} matching feeds?`
                      : `Are you sure you want to enable ${selectedFeedIds.length} feed(s)?`
                  }
                  description="Only feeds that were manually disabled will be enabled."
                  onConfirm={onEnableSelectedFeeds}
                  closeOnConfirm
                  allowEscape
                  colorScheme="blue"
                />
                <ConfirmModal
                  open={pendingBulkAction === "disable"}
                  onOpenChange={(open) => !open && setPendingBulkAction(null)}
                  title={
                    selectAllMatching
                      ? `Are you sure you want to disable ${matchingTotal.toLocaleString()} matching feeds?`
                      : `Are you sure you want to disable ${selectedFeedIds.length} feed(s)?`
                  }
                  description="Only feeds that are not currently disabled will be affected."
                  onConfirm={onDisableSelectedFeeds}
                  closeOnConfirm
                  allowEscape
                  colorScheme="blue"
                />
                <ConfirmModal
                  open={pendingBulkAction === "delete"}
                  onOpenChange={(open) => !open && setPendingBulkAction(null)}
                  title={
                    selectAllMatching
                      ? `Are you sure you want to delete ${matchingTotal.toLocaleString()} matching feeds?`
                      : `Are you sure you want to delete ${selectedFeedIds.length} feed(s)?`
                  }
                  description="This action cannot be undone."
                  onConfirm={onDeleteSelectedFeeds}
                  closeOnConfirm
                  colorScheme="red"
                  okText={t("common.buttons.delete")}
                />
                <HStack gap={1}>
                  <PrimaryActionButton
                    borderRightRadius={0}
                    onClick={() => handleOpenBrowseModal(undefined)}
                  >
                    <FaPlus />
                    Add Feed
                  </PrimaryActionButton>
                  <MenuRoot lazyMount={false} unmountOnExit={false}>
                    <MenuTrigger asChild>
                      <IconButton
                        variant="solid"
                        colorPalette="brand"
                        aria-label="More ways to add feeds"
                        borderLeftRadius={0}
                      >
                        <FaChevronDown fontSize={24} />
                      </IconButton>
                    </MenuTrigger>
                    <MenuContent>
                      <MenuItem value="add-multiple" asChild>
                        <Link to={pages.addFeeds(scope)}>
                          <FaPlus />
                          Add multiple feeds
                        </Link>
                      </MenuItem>
                      {currentWorkspace &&
                        currentWorkspace.myRole !== null &&
                        !workspaceDormant && (
                          <MovePersonalFeedsAction
                            workspaceName={currentWorkspace.name}
                            workspaceSlug={currentWorkspace.slug}
                            allowance={remainingWorkspaceFeedCapacity}
                            workspaceHasActiveRedditGrant={redditConnection?.status === "ACTIVE"}
                            workspaceRole={currentWorkspace.myRole}
                            presentation="menu"
                            onMoved={handlePersonalFeedsMoved}
                          />
                        )}
                    </MenuContent>
                  </MenuRoot>
                </HStack>
              </HStack>
            </Flex>
            <HStack gap={6}>
              <Text>
                Every feed represents a news source that you can subscribe to. After adding a feed,
                you may then specify where you want articles for that feed to be sent to.
              </Text>
            </HStack>
          </>
        )}
      </Stack>
      {isInDiscoveryMode &&
        (currentWorkspace && userFeedsResults?.total === 0 && addedFeedKeys.length === 0 ? (
          <Box>
            <WorkspaceFeedDiscoveryEmptyState
              workspaceName={currentWorkspace.name}
              moveAction={
                <MovePersonalFeedsAction
                  workspaceName={currentWorkspace.name}
                  workspaceSlug={currentWorkspace.slug}
                  allowance={remainingWorkspaceFeedCapacity}
                  workspaceHasActiveRedditGrant={redditConnection?.status === "ACTIVE"}
                  workspaceRole={currentWorkspace.myRole}
                  onMoved={handlePersonalFeedsMoved}
                />
              }
              search={
                <Stack gap={2}>
                  <FeedDiscoverySearch
                    key={workspaceSlug}
                    feedActionStates={feedActionStates}
                    isAtLimit={isAtLimit}
                    onAdd={handleCuratedFeedAdd}
                    onRemove={handleCuratedFeedRemove}
                    onSearchChange={handleSearchChange}
                    onFeedAdded={handleUrlFeedAdded}
                    onFeedRemoved={handleUrlFeedRemoved}
                    onManageFeeds={handleExitDiscovery}
                    initialQuery={inlineDiscoveryRestore?.query}
                    initialAutoAdd={inlineDiscoveryRestore?.autoAdd}
                    onInitialQueryConsumed={() => setInlineDiscoveryRestore(undefined)}
                    focusOnRestore
                  />
                  {!isSearchActive && (
                    <Text color="fg.muted" fontSize="sm" textAlign="center">
                      Try a YouTube channel, subreddit, blog, news site, or any feed URL
                    </Text>
                  )}
                  <FeedLimitBar showOnlyWhenConstrained />
                </Stack>
              }
              popularFeeds={
                <>
                  {curatedLoading && !isSearchActive && (
                    <SimpleGrid columns={{ base: 1, sm: 2, md: 3 }} gap={4}>
                      {workspaceEmptyStateSkeletons}
                    </SimpleGrid>
                  )}
                  {!!curatedError && !curatedLoading && (
                    <Alert.Root status="error">
                      <Alert.Indicator />
                      <Alert.Description>
                        Failed to load feeds.{" "}
                        <Button
                          variant="plain"
                          textDecoration="underline"
                          onClick={() => curatedRefetch()}
                          colorPalette="brand"
                        >
                          Retry
                        </Button>
                      </Alert.Description>
                    </Alert.Root>
                  )}
                  {!isSearchActive &&
                    curatedData &&
                    !curatedLoading &&
                    curatedData.feeds.length > 0 && (
                      <Stack gap={3}>
                        <Heading as="h3" size="sm">
                          Popular feeds
                        </Heading>
                        <CategoryGrid
                          categories={curatedData.categories}
                          totalFeedCount={curatedData.feeds.length ?? 0}
                          getCategoryPreviewText={getCategoryPreviewText}
                          onSelectCategory={handleOpenBrowseModal}
                        />
                      </Stack>
                    )}
                </>
              }
            />
          </Box>
        ) : (
          <Box>
            <Stack gap={5} pt={4} pb={8}>
              <Stack gap={2} role="status" aria-live="polite">
                {addedFeedKeys.length > 0 ? (
                  <Panel
                    display="flex"
                    flexDirection="column"
                    textAlign="center"
                    gap={3}
                    p={6}
                    alignItems="center"
                  >
                    <Icon as={FaCircleCheck} color="text.success" boxSize={8} aria-hidden="true" />
                    <Heading as="h2" size="lg">
                      {addedFeedKeys.length} feed
                      {addedFeedKeys.length !== 1 ? "s" : ""} added!
                    </Heading>
                    <Text color="fg.muted">
                      Add more feeds below, or view your feeds to set up delivery.
                    </Text>
                    <Box>
                      <PrimaryActionButton size="sm" onClick={handleExitDiscovery}>
                        View your feeds{" "}
                        <Box as="span" aria-hidden="true">
                          &rarr;
                        </Box>
                      </PrimaryActionButton>
                    </Box>
                  </Panel>
                ) : (
                  <Stack gap={1}>
                    <Heading as="h2" size="lg">
                      {discoveryIntro.heading}
                    </Heading>
                    <Text color="fg.muted">{discoveryIntro.body}</Text>
                  </Stack>
                )}
              </Stack>
              <Stack gap={2}>
                {/* Keyed by scope: a search submitted just before a scope switch commits is
                    validated against the OLD scope's credentials. Remounting on scope change
                    guarantees no cross-scope search state (query, result, Add button) is ever
                    shown under the new scope. */}
                <FeedDiscoverySearch
                  key={workspaceSlug ?? "personal"}
                  feedActionStates={feedActionStates}
                  isAtLimit={isAtLimit}
                  onAdd={handleCuratedFeedAdd}
                  onRemove={handleCuratedFeedRemove}
                  onSearchChange={handleSearchChange}
                  onFeedAdded={handleUrlFeedAdded}
                  onFeedRemoved={handleUrlFeedRemoved}
                  onManageFeeds={handleExitDiscovery}
                  initialQuery={inlineDiscoveryRestore?.query}
                  initialAutoAdd={inlineDiscoveryRestore?.autoAdd}
                  onInitialQueryConsumed={() => setInlineDiscoveryRestore(undefined)}
                  focusOnRestore
                />
                {!isSearchActive && (
                  <Text color="fg.muted" fontSize="sm" textAlign="center">
                    Many websites support feeds - try pasting a YouTube channel, subreddit, blog, or
                    news site URL
                  </Text>
                )}
                <FeedLimitBar showOnlyWhenConstrained />
              </Stack>
              {curatedLoading && !isSearchActive && (
                <SimpleGrid columns={{ base: 1, sm: 2, md: 3 }} gap={4}>
                  {Array.from({ length: 8 }, (_, i) => (
                    <Skeleton key={i} height="80px" borderRadius="l3" />
                  ))}
                </SimpleGrid>
              )}
              {!!curatedError && !curatedLoading && (
                <Alert.Root status="error">
                  <Alert.Indicator />
                  <Alert.Description>
                    Failed to load feeds.{" "}
                    <Button
                      variant="plain"
                      textDecoration="underline"
                      onClick={() => curatedRefetch()}
                      colorPalette="brand"
                    >
                      Retry
                    </Button>
                  </Alert.Description>
                </Alert.Root>
              )}
              {!isSearchActive &&
                curatedData &&
                !curatedLoading &&
                curatedData.feeds.length > 0 && (
                  <Stack gap={3}>
                    <Heading as="h3" size="sm">
                      Popular feeds
                    </Heading>
                    <CategoryGrid
                      categories={curatedData.categories}
                      totalFeedCount={curatedData.feeds.length ?? 0}
                      getCategoryPreviewText={getCategoryPreviewText}
                      onSelectCategory={handleOpenBrowseModal}
                    />
                  </Stack>
                )}
            </Stack>
          </Box>
        ))}
      {isInDiscoveryMode === false && <UserFeedsTable />}
      <BrowseFeedsModal
        isOpen={isBrowseModalOpen}
        onClose={handleBrowseModalClose}
        initialCategory={browseModalInitialCategory}
        initialSearchQuery={browseModalInitialSearchQuery}
        autoAddOnRestore={browseModalAutoAdd}
        feedActionStates={feedActionStates}
        isAtLimit={isAtLimit}
        onAdd={handleCuratedFeedAdd}
        onRemove={handleCuratedFeedRemove}
        onFeedAdded={handleUrlFeedAdded}
        onFeedRemoved={handleUrlFeedRemoved}
      />
    </>
  );
};
