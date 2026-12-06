import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  Box,
  Text,
  Button,
  Spinner,
  HStack,
  Alert,
  Stack,
  VisuallyHidden,
} from "@chakra-ui/react";
import { Link } from "react-router-dom";
import { Panel } from "@/components/Panel";
import { PrimaryActionButton } from "@/components/PrimaryActionButton";
import ApiAdapterError from "@/utils/ApiAdapterError";
import { CreateUserFeedUrlValidationOutput } from "../../api/createUserFeedUrlValidation";
import { InlineErrorAlert } from "@/components/InlineErrorAlert";
import { FixFeedRequestsCTA } from "../FixFeedRequestsCTA";
import { ApiErrorCode } from "@/utils/getStandardErrorCodeMessage";
import { pages } from "@/constants";
import { useCreateUserFeed } from "../../hooks";
import { useUserFeeds } from "../../hooks/useUserFeeds";
import { useDeleteUserFeed } from "../../hooks/useDeleteUserFeed";
import { useUserMe } from "@/features/discordUser";
import { useFeedScope } from "../../contexts/FeedScopeContext";
import { getAddFeedRestorePath } from "../../utils/getAddFeedRestorePath";
import { FeedCard } from "../FeedCard";
import { getPremiumProfileUrl, isExpectedResolutionUrl } from "./PlatformHint";
import { PricingDialogContext } from "@/features/subscriptionProducts";
import { usePremiumFeedRefreshLabels } from "@/shared/premiumFeedPolicy";
import {
  FREE_PERSONAL_PREMIUM_FEED_COUNT,
  PERSONAL_PREMIUM_FEED_COUNT,
  WORKSPACE_PREMIUM_FEED_COUNT_MAX,
} from "@/shared/workspaceCapacity";

const NO_FEED_FOUND_CODES: string[] = [
  ApiErrorCode.FEED_INVALID,
  ApiErrorCode.FEED_PARSE_FAILED,
  ApiErrorCode.ADD_FEED_PARSE_FAILED,
  ApiErrorCode.NO_FEED_IN_HTML_PAGE,
];

const PAID_PERSONAL_PREMIUM_LIMIT_MESSAGE = `${PERSONAL_PREMIUM_FEED_COUNT === 2 ? "Both personal premium feed slots are" : `All ${PERSONAL_PREMIUM_FEED_COUNT} personal premium feed slots are`} in use. Get more premium feed slots with a workspace plan, or remove a premium feed to add this one.`;
const PERSONAL_PREMIUM_LIMIT_FALLBACK_MESSAGE =
  "Your personal account has reached its premium feed limit. Remove a premium feed or view plans for more slots.";

interface UrlValidationResultProps {
  url: string;
  validationStatus: "idle" | "loading" | "success" | "error";
  validationData: CreateUserFeedUrlValidationOutput | undefined;
  validationError: ApiAdapterError | null;
  isAtLimit: boolean;
  onTrySearchByName: () => void;
  onRetryValidation: () => void;
  onFeedAdded?: (feedId: string, feedUrl: string) => void;
  onFeedRemoved?: (feedUrl: string) => void;
  onManageFeeds?: () => void;
  /**
   * When set to the currently validated URL, the add is attempted automatically once
   * validation succeeds. Used to resume an add that was gated on the Reddit connection —
   * the user had already clicked Add before being redirected away. Scoped to the URL so
   * later manual searches in the same session never auto-add.
   */
  autoAddUrl?: string;
  /** True when the validation was started by the OAuth-restore path, so loading copy
   * orients the user ("Reddit connected...") instead of assuming a search they just typed. */
  isRestoredSearch?: boolean;
}

export const UrlValidationResult = ({
  url,
  validationStatus,
  validationData,
  validationError,
  isAtLimit,
  onTrySearchByName,
  onRetryValidation,
  onFeedAdded,
  onFeedRemoved,
  onManageFeeds,
  autoAddUrl,
  isRestoredSearch,
}: UrlValidationResultProps) => {
  const premiumRefreshLabels = usePremiumFeedRefreshLabels();
  const { mutateAsync: createFeed } = useCreateUserFeed();
  const { mutateAsync: deleteFeed } = useDeleteUserFeed();
  const [addedFeedId, setAddedFeedId] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [addError, setAddError] = useState<ApiAdapterError | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const feedUrl = validationData?.result.resolvedToUrl || url;

  useEffect(() => {
    setAddedFeedId(null);
    setIsAdding(false);
    setIsRemoving(false);
    setAddError(null);
    setRemoveError(null);
  }, [url]);

  const handleAdd = async (title?: string) => {
    if (isAdding || addedFeedId) return;

    setAddError(null);
    setIsAdding(true);

    try {
      const { result } = await createFeed({
        details: { url: feedUrl, title },
      });
      setAddedFeedId(result.id);
      onFeedAdded?.(result.id, feedUrl);
    } catch (err) {
      setAddError(err as ApiAdapterError);
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemove = useCallback(async () => {
    if (!addedFeedId || isRemoving) return;

    setRemoveError(null);
    setIsRemoving(true);

    try {
      await deleteFeed({ feedId: addedFeedId });
      setAddedFeedId(null);
      setIsRemoving(false);
      onFeedRemoved?.(feedUrl);
    } catch (err) {
      setIsRemoving(false);
      setRemoveError((err as Error).message || "Failed to remove feed");
    }
  }, [addedFeedId, isRemoving, deleteFeed, onFeedRemoved, feedUrl]);

  const isLimitReachedError =
    addError?.errorCode === ApiErrorCode.FEED_LIMIT_REACHED;
  const isRedditConnectionRequiredAddError =
    addError?.errorCode === ApiErrorCode.REDDIT_CONNECTION_REQUIRED;

  const { data: userMeData } = useUserMe();
  const feedScope = useFeedScope();
  const { onOpen: openPricing } = useContext(PricingDialogContext);
  const profile = getPremiumProfileUrl(url);
  const premiumError = addError ?? validationError;
  const premiumUnavailable =
    premiumError?.errorCode === ApiErrorCode.PREMIUM_FEEDS_PLAN_REQUIRED;
  const premiumLimitReached =
    premiumError?.errorCode === ApiErrorCode.PREMIUM_FEEDS_LIMIT_REACHED;
  const premiumUsage = validationData?.result.premiumFeedUsage;
  const { data: counts, isPreviousData } = useUserFeeds(
    { limit: 1, offset: 0 },
    { enabled: premiumLimitReached },
  );
  const feedCounts = isPreviousData ? undefined : counts;
  const workspaceName = feedScope.workspaceName ?? feedScope.workspaceSlug;
  const premiumLimit = feedCounts?.premiumFeedLimit;
  // In workspace scope the gate clears when the WORKSPACE's connection becomes active.
  const hasRedditConnected = feedScope.workspaceId
    ? feedScope.redditConnection?.status === "ACTIVE"
    : userMeData?.result.externalAccounts?.find((e) => e.type === "reddit")
        ?.status === "ACTIVE";

  // Re-run the blocked action once Reddit connects. The connect button lives inside
  // FixFeedRequestsCTA, which unmounts the instant the account becomes active - so the retry can't
  // be driven from there (its callback would race its own unmount). This component survives the
  // transition, so it owns the retry: on the not-connected -> connected edge, re-validate (URL gate)
  // or re-add (add-time gate), whichever Reddit gate is currently showing.
  const isRedditValidationGate =
    validationStatus === "error" &&
    validationError?.errorCode === ApiErrorCode.REDDIT_CONNECTION_REQUIRED;
  const prevHasRedditConnectedRef = useRef(hasRedditConnected);

  useEffect(() => {
    const justConnected =
      hasRedditConnected && !prevHasRedditConnectedRef.current;
    prevHasRedditConnectedRef.current = hasRedditConnected;

    if (!justConnected) return;

    if (isRedditValidationGate) {
      onRetryValidation();
    } else if (isRedditConnectionRequiredAddError) {
      setAddError(null);
      handleAdd(validationData?.result.feedTitle);
    }
  }, [hasRedditConnected]);

  // Resume an add that was gated on the Reddit connection: the OAuth round trip navigated
  // the same tab, so this component remounts with restored state (the modal re-opens from
  // the `?addFeed=` deep link and re-validates). Once validation of the gated URL succeeds,
  // fire the add the user had already attempted. Consumed once so failures surface
  // normally instead of retrying in a loop.
  const autoAddConsumedRef = useRef(false);

  useEffect(() => {
    if (!autoAddUrl || autoAddConsumedRef.current) return;
    if (autoAddUrl !== url) return;
    if (validationStatus !== "success" || !validationData) return;
    if (addedFeedId || isAdding) return;

    autoAddConsumedRef.current = true;
    handleAdd(validationData.result.feedTitle);
  }, [
    autoAddUrl,
    url,
    validationStatus,
    validationData,
    addedFeedId,
    isAdding,
  ]);

  const getButtonState = ():
    "default" | "limit" | "adding" | "added" | "limit-error" | "removing" => {
    if (isRemoving) return "removing";
    if (addedFeedId) return "added";
    if (isAdding) return "adding";
    if (isLimitReachedError) return "limit-error";
    if (isAtLimit) return "limit";

    return "default";
  };

  const buttonState = getButtonState();

  if (premiumUnavailable && profile && !feedScope.workspaceId) {
    return (
      <Alert.Root mt={3} status="info" variant="subtle">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Description>
            <Stack gap={3} align="start">
              <Text>
                Premium feeds are unavailable for this account right now.
              </Text>
              <PrimaryActionButton size="sm" onClick={() => openPricing()}>
                Explore plans
              </PrimaryActionButton>
            </Stack>
          </Alert.Description>
        </Alert.Content>
      </Alert.Root>
    );
  }

  if (premiumLimitReached) {
    const canUpgradeWorkspace =
      !!feedScope.workspaceSlug &&
      premiumLimit !== undefined &&
      premiumLimit < WORKSPACE_PREMIUM_FEED_COUNT_MAX;
    let limitMessage =
      premiumLimit === FREE_PERSONAL_PREMIUM_FEED_COUNT
        ? `Your free plan includes ${FREE_PERSONAL_PREMIUM_FEED_COUNT} premium feed${FREE_PERSONAL_PREMIUM_FEED_COUNT === 1 ? "" : "s"}${premiumRefreshLabels.free ? `, ${premiumRefreshLabels.free.toLowerCase()}` : ""}. Remove premium feeds until a slot is free, or view plans for more slots.`
        : premiumLimit === PERSONAL_PREMIUM_FEED_COUNT
          ? PAID_PERSONAL_PREMIUM_LIMIT_MESSAGE
          : PERSONAL_PREMIUM_LIMIT_FALLBACK_MESSAGE;

    if (workspaceName) {
      limitMessage = premiumLimit
        ? canUpgradeWorkspace
          ? `All ${premiumLimit} premium feed slots in ${workspaceName} are in use. Upgrade your workspace to add more premium feeds, or remove a premium feed to add this one.`
          : `All ${premiumLimit} premium feed slots in ${workspaceName} are in use. Remove a premium feed to add this one.`
        : premiumError.message;
    }

    return (
      <Alert.Root mt={3} status="warning" variant="subtle">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Description>
            <Stack gap={3} align="start">
              <Text>{limitMessage}</Text>
              <HStack gap={2} flexWrap="wrap">
                {!feedScope.workspaceId && (
                  <PrimaryActionButton
                    size="sm"
                    onClick={() =>
                      openPricing(
                        premiumLimit === PERSONAL_PREMIUM_FEED_COUNT
                          ? "workspace"
                          : undefined,
                      )
                    }
                  >
                    {premiumLimit === PERSONAL_PREMIUM_FEED_COUNT
                      ? "Explore workspace plans"
                      : "Explore plans"}
                  </PrimaryActionButton>
                )}
                {canUpgradeWorkspace && feedScope.workspaceSlug && (
                  <PrimaryActionButton size="sm" asChild>
                    <Link
                      to={pages.workspaceBilling(feedScope.workspaceSlug)}
                      onClick={onManageFeeds}
                    >
                      Upgrade workspace
                    </Link>
                  </PrimaryActionButton>
                )}
                <Button variant="outline" size="sm" asChild>
                  <Link to={pages.userFeeds(feedScope)} onClick={onManageFeeds}>
                    Manage feeds
                  </Link>
                </Button>
              </HStack>
            </Stack>
          </Alert.Description>
        </Alert.Content>
      </Alert.Root>
    );
  }

  if (validationStatus === "loading") {
    return (
      <Box aria-live="polite" mt={3}>
        <HStack gap={2}>
          <Spinner size="sm" />
          <Text>
            {isRestoredSearch
              ? "Reddit connected. Checking the feed at this address..."
              : "Checking URL..."}
          </Text>
        </HStack>
        <Text fontSize="sm" color="fg.muted">
          {isRestoredSearch
            ? "Continuing where you left off"
            : "Verifying the feed at this address"}
        </Text>
      </Box>
    );
  }

  if (validationStatus === "success" && validationData) {
    const hasResolvedUrl = !!validationData.result.resolvedToUrl;

    let hostname: string;

    try {
      hostname = new URL(feedUrl).hostname;
    } catch {
      hostname = feedUrl;
    }

    const displayTitle = validationData.result.feedTitle || hostname;

    const showRedirectNote = hasResolvedUrl && !isExpectedResolutionUrl(url);
    const redirectedFrom = showRedirectNote ? url : undefined;
    let supportingText: string | undefined;

    if (premiumUsage && !addedFeedId) {
      const { used, limit } = premiumUsage;
      supportingText = workspaceName
        ? `This feed uses 1 premium slot. ${workspaceName} is using ${used} of ${limit}.`
        : `This feed uses 1 premium slot. You’re using ${used} of ${limit} in your personal feeds.`;
    }

    const feedCardState =
      buttonState === "limit" || buttonState === "limit-error"
        ? "limit-reached"
        : (buttonState as "default" | "adding" | "added" | "removing");

    return (
      <Box mt={3}>
        <VisuallyHidden>Feed found.</VisuallyHidden>
        <FeedCard
          key={feedUrl}
          feed={{
            title: displayTitle,
            domain: hostname,
            description: feedUrl,
            url: feedUrl,
          }}
          state={feedCardState}
          onAdd={() => handleAdd(displayTitle)}
          onRemove={onFeedRemoved ? handleRemove : undefined}
          feedSettingsUrl={
            addedFeedId ? pages.userFeed(addedFeedId) : undefined
          }
          fullWidthAction
          redirectedFrom={redirectedFrom}
          supportingText={supportingText}
          previewEnabled
          previewOpen
        />
        {addError &&
          !isLimitReachedError &&
          !isRedditConnectionRequiredAddError && (
            <Box mt={2}>
              <InlineErrorAlert
                title="Failed to add feed"
                description={addError.message}
              />
            </Box>
          )}
        {isRedditConnectionRequiredAddError && (
          <Box mt={2}>
            <FixFeedRequestsCTA
              url={feedUrl}
              variant="required"
              returnTo={getAddFeedRestorePath(
                feedUrl,
                feedScope.workspaceSlug,
                {
                  autoAdd: true,
                },
              )}
              onCorrected={() => {
                setAddError(null);
                handleAdd(displayTitle);
              }}
            />
          </Box>
        )}
        {removeError && (
          <Box mt={2}>
            <InlineErrorAlert
              title="Failed to remove feed"
              description={removeError}
            />
          </Box>
        )}
      </Box>
    );
  }

  if (validationStatus === "error" && validationError) {
    if (
      validationError.errorCode === ApiErrorCode.PREMIUM_LOOKUP_LIMIT_REACHED
    ) {
      return (
        <Box mt={3}>
          <InlineErrorAlert
            title="Unable to check profile"
            description={validationError.message}
          />
        </Box>
      );
    }
    if (validationError.errorCode === ApiErrorCode.REDDIT_CONNECTION_REQUIRED) {
      return (
        <Box mt={3}>
          <FixFeedRequestsCTA
            url={url}
            variant="required"
            returnTo={getAddFeedRestorePath(url, feedScope.workspaceSlug)}
            onCorrected={onRetryValidation}
          />
        </Box>
      );
    }

    const isNoFeedFound =
      validationError.errorCode &&
      NO_FEED_FOUND_CODES.includes(validationError.errorCode);

    if (isNoFeedFound) {
      return (
        <Box mt={3}>
          <Alert.Root status="warning" variant="subtle">
            <Alert.Indicator />
            <Box>
              <Alert.Title>Couldn&apos;t find a feed</Alert.Title>
              <Alert.Description>
                <Text fontSize="sm" mb={2} color="fg">
                  We couldn&apos;t detect a news feed at this URL. The site may
                  not publish one.
                </Text>
                <Button
                  size="sm"
                  variant="outline"
                  borderColor="colorPalette.solid"
                  onClick={onTrySearchByName}
                >
                  Try searching by name instead
                </Button>
              </Alert.Description>
            </Box>
          </Alert.Root>
          <Panel mt={3} px={4} py={3}>
            <Text as="h3" fontWeight="semibold" fontSize="sm" mb={2}>
              Tips for finding feeds
            </Text>
            <Box
              as="ul"
              pl={5}
              fontSize="sm"
              color="fg.muted"
              listStyleType="disc"
              listStylePosition="outside"
            >
              <Box as="li" mb={1}>
                Double-check the URL for typos or missing parts
              </Box>
              <Box as="li" mb={1}>
                Look for an RSS icon or &quot;Subscribe&quot; link on the
                website
              </Box>
              <Box as="li">
                Search Google for the site name + &quot;RSS feed&quot;
              </Box>
            </Box>
          </Panel>
        </Box>
      );
    }

    return (
      <Box mt={3}>
        <InlineErrorAlert
          title="Failed to validate feed"
          description={validationError.message}
        />
        <FixFeedRequestsCTA url={url} onCorrected={onRetryValidation} />
      </Box>
    );
  }

  return null;
};
