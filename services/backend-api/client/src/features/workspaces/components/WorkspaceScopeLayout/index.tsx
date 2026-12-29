import { ReactNode, Suspense } from "react";
import { Button, Center, Spinner, VisuallyHidden } from "@chakra-ui/react";
import { Navigate, Outlet, useParams } from "react-router-dom";
import { pages } from "@/constants";
import { FeedScopeProvider } from "@/shared/feedScope";
import RouteParams from "@/types/RouteParams";
import { usePaddleContext } from "@/features/subscriptionProducts";
import ApiAdapterError from "@/utils/ApiAdapterError";
import { ErrorAlert } from "@/components/ErrorAlert";
import { CurrentWorkspaceProvider, JustConvertedWorkspaceProvider } from "../../contexts";
import { useRefetchFeedsOnWorkspaceActivation, useWorkspace } from "../../hooks";

/**
 * The `/workspaces/:workspaceSlug` layout route. Validates `:workspaceSlug` via the
 * authoritative per-workspace endpoint (`GET /workspaces/:workspaceSlug` returns 404
 * for a non-member or unknown slug), provides `CurrentWorkspaceContext`, and renders
 * the scoped page via `<Outlet/>`. Error or missing workspace resolves to the
 * not-found page.
 *
 * Validation uses the per-workspace query rather than the `useWorkspaces()` list because
 * the list is cached with `keepPreviousData` and would briefly hold a stale
 * (pre-creation) value right after creating a workspace — the fresh per-slug query has
 * no such race.
 */
export const WorkspaceScopeLayout = ({ header }: { header?: ReactNode }) => {
  const { workspaceSlug } = useParams<RouteParams>();
  const { isConfigured: isPaddleConfigured } = usePaddleContext();
  const { workspace, status: workspaceStatus, error, refetch } = useWorkspace({ workspaceSlug });

  // Hosted here (not in the dormant activation empty state) because that empty
  // state unmounts in the same transition the subscription lands, racing its
  // own refetch. This layout stays mounted across dormant -> active.
  useRefetchFeedsOnWorkspaceActivation({
    subscription: workspace?.subscription,
  });

  let redditConnection;

  if (workspace) {
    redditConnection = workspace.redditConnection
      ? {
          status: workspace.redditConnection.status as "ACTIVE" | "REVOKED",
          connectedByUserId: workspace.redditConnection.connectedBy.userId,
          connectedByDiscordUserId: workspace.redditConnection.connectedBy.discordUserId,
        }
      : null;
  }

  return (
    <CurrentWorkspaceProvider workspace={workspace}>
      {/* All feed queries, mutations, and links under a workspace route are
          workspace-scoped via this provider, so the personal feeds UI is reused
          verbatim. */}
      <FeedScopeProvider
        value={{
          workspaceId: workspace?.id,
          workspaceSlug: workspace?.slug ?? workspaceSlug,
          workspaceName: workspace?.name,
          maxFeeds: workspace?.maxFeeds,
          maxDailyArticles: workspace?.maxDailyArticles,
          feedFeatures: workspace?.feedFeatures,
          // Dormant = billing exists on this instance but the workspace has no
          // active subscription; feed UI swaps to activation prompts.
          workspaceDormant: workspace ? isPaddleConfigured && !workspace.subscription : undefined,
          redditConnection,
          refreshRedditConnection: refetch,
        }}
      >
        {header}
        {workspaceStatus === "pending" && (
          <Center as="main" width="100%" mt={24} role="status" aria-live="polite" aria-busy="true">
            <VisuallyHidden>Loading workspace</VisuallyHidden>
            <Spinner aria-hidden="true" />
          </Center>
        )}
        {/* A 404 means the slug is unknown or the viewer is not a member (the
            API intentionally does not distinguish the two), so the not-found
            page is accurate. Any other failure is a transient/server error —
            the workspace may well exist, so show a retryable error instead. */}
        {error &&
          (error instanceof ApiAdapterError && error.statusCode === 404 ? (
            <Navigate to={pages.notFound()} replace />
          ) : (
            <Center height="100%" flexGrow={1}>
              <ErrorAlert description={error.message}>
                <Button onClick={() => refetch()}>Try again</Button>
              </ErrorAlert>
            </Center>
          ))}
        {workspaceStatus !== "pending" && !error && !workspace && (
          <Navigate to={pages.notFound()} replace />
        )}
        {workspace && (
          <JustConvertedWorkspaceProvider>
            <Suspense
              fallback={
                <Center
                  as="main"
                  width="100%"
                  mt={24}
                  role="status"
                  aria-live="polite"
                  aria-busy="true"
                >
                  <VisuallyHidden>Loading workspace content</VisuallyHidden>
                  <Spinner aria-hidden="true" />
                </Center>
              }
            >
              <Outlet />
            </Suspense>
          </JustConvertedWorkspaceProvider>
        )}
      </FeedScopeProvider>
    </CurrentWorkspaceProvider>
  );
};
