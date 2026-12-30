import { Route, Routes, Navigate, Outlet } from "react-router-dom";
import * as Sentry from "@sentry/react";
import { Heading, Stack } from "@chakra-ui/react";
import { Suspense } from "react";
import { RequireAuth } from "@/features/auth";
import { PageContentV2 } from "../components/PageContentV2";
import { AppHeader } from "./AppHeader";
import { pages } from "../constants";
import { FeedConnectionType } from "../types";
import { Loading, LoadingFallback } from "../components";
import { UserFeedStatusFilterProvider, MultiSelectUserFeedProvider } from "@/features/feed";
import { WorkspaceScopeLayout, InvitePage } from "@/features/workspaces";
import { NotFound } from "./NotFound";
import { RevertVerifiedEmail } from "./RevertVerifiedEmail";
import { ScopeAwareLanding } from "./ScopeAwareLanding";
import { SuspenseErrorBoundary } from "../components/SuspenseErrorBoundary";

import { lazyWithRetries } from "../utils/lazyImportWithRetry";

const MessageBuilder = lazyWithRetries(() =>
  import("./MessageBuilder").then(({ MessageBuilder: c }) => ({ default: c })),
);

const UserFeeds = lazyWithRetries(() =>
  import("./UserFeeds").then(({ UserFeeds: c }) => ({ default: c })),
);

const UserFeed = lazyWithRetries(() =>
  import("./UserFeed").then(({ UserFeed: c }) => ({ default: c })),
);

const ConnectionSettings = lazyWithRetries(() =>
  import("./ConnectionSettings").then(({ ConnectionSettings: c }) => ({
    default: c,
  })),
);

const AddUserFeeds = lazyWithRetries(() => import("./AddUserFeeds"));

const UserSettings = lazyWithRetries(() =>
  import("./UserSettings").then(({ UserSettings: c }) => ({ default: c })),
);

const Checkout = lazyWithRetries(() =>
  import("./Checkout").then(({ Checkout: c }) => ({ default: c })),
);

const WorkspaceSettingsPage = lazyWithRetries(() =>
  import("./WorkspaceSettings").then(({ WorkspaceSettingsPage: c }) => ({ default: c })),
);

const WorkspaceBillingPage = lazyWithRetries(() =>
  import("./WorkspaceBilling").then(({ WorkspaceBillingPage: c }) => ({ default: c })),
);

const SentryRoutes = Sentry.withSentryReactRouterV6Routing(Routes);

const Pages: React.FC = () => (
  <SentryRoutes>
    <Route path={pages.notFound()} element={<NotFound />} />
    <Route
      path="/"
      element={
        <RequireAuth waitForUserFetch>
          <ScopeAwareLanding />
        </RequireAuth>
      }
    />
    <Route
      path={pages.checkout(":priceId")}
      element={
        <RequireAuth>
          <PageContentV2 header={<AppHeader invertBackground />}>
            <SuspenseErrorBoundary>
              <Suspense fallback={<LoadingFallback />}>
                <Checkout cancelUrl={pages.personalFeeds()} />
              </Suspense>
            </SuspenseErrorBoundary>
          </PageContentV2>
        </RequireAuth>
      }
    />
    <Route
      path={pages.userSettings()}
      element={
        <RequireAuth>
          <PageContentV2 header={<AppHeader />}>
            <SuspenseErrorBoundary>
              <Suspense fallback={<LoadingFallback />}>
                <UserSettings />
              </Suspense>
            </SuspenseErrorBoundary>
          </PageContentV2>
        </RequireAuth>
      }
    />
    <Route
      path={pages.addFeeds(undefined)}
      element={
        <RequireAuth waitForUserFetch>
          <AppHeader invertBackground />
          <Suspense fallback={<LoadingFallback />}>
            <AddUserFeeds />
          </Suspense>
        </RequireAuth>
      }
    />
    <Route
      path={pages.personalFeeds()}
      element={
        <RequireAuth waitForUserFetch>
          <AppHeader />
          <Suspense fallback={<LoadingFallback />}>
            <MultiSelectUserFeedProvider>
              <UserFeedStatusFilterProvider>
                <UserFeeds />
              </UserFeedStatusFilterProvider>
            </MultiSelectUserFeedProvider>
          </Suspense>
        </RequireAuth>
      }
    />
    <Route
      path={pages.userFeed(":feedId", { scope: undefined })}
      element={
        <RequireAuth>
          <PageContentV2 header={<AppHeader />}>
            <Suspense fallback={<LoadingFallback />}>
              <UserFeed />
            </Suspense>
          </PageContentV2>
        </RequireAuth>
      }
    />
    <Route
      path={pages.userFeedConnection({
        scope: undefined,
        feedId: ":feedId",
        connectionType: FeedConnectionType.DiscordChannel,
        connectionId: ":connectionId",
      })}
      element={
        <RequireAuth>
          <PageContentV2 header={<AppHeader />}>
            <Suspense fallback={<LoadingFallback />}>
              <ConnectionSettings connectionType={FeedConnectionType.DiscordChannel} />
            </Suspense>
          </PageContentV2>
        </RequireAuth>
      }
    />
    <Route
      path={pages.messageBuilder({
        scope: undefined,
        feedId: ":feedId",
        connectionId: ":connectionId",
        connectionType: FeedConnectionType.DiscordChannel,
      })}
      element={
        <RequireAuth>
          <SuspenseErrorBoundary>
            <Suspense
              fallback={
                <Stack
                  alignItems="center"
                  justifyContent="center"
                  height="100%"
                  flexGrow={1}
                  gap="2rem"
                >
                  <Loading size="xl" />
                  <Heading>Loading Message Builder...</Heading>
                </Stack>
              }
            >
              <MessageBuilder />
            </Suspense>
          </SuspenseErrorBoundary>
        </RequireAuth>
      }
    />
    {/* Workspace-scoped routes reuse the same page components as personal scope.
        The pathless layouts keep the header outside the async content boundary while
        preserving the full-screen message-builder route. */}
    <Route
      path="/workspaces/:workspaceSlug"
      element={
        <RequireAuth waitForUserFetch>
          <Outlet />
        </RequireAuth>
      }
    >
      <Route element={<WorkspaceScopeLayout header={<AppHeader />} />}>
        <Route index element={<Navigate to="feeds" replace />} />
        <Route
          path="feeds"
          element={
            <Suspense fallback={<LoadingFallback />}>
              <MultiSelectUserFeedProvider>
                <UserFeedStatusFilterProvider>
                  <UserFeeds />
                </UserFeedStatusFilterProvider>
              </MultiSelectUserFeedProvider>
            </Suspense>
          }
        />
        <Route
          path="feeds/:feedId"
          element={
            <PageContentV2>
              <Suspense fallback={<LoadingFallback />}>
                <UserFeed />
              </Suspense>
            </PageContentV2>
          }
        />
        <Route
          path="feeds/:feedId/discord-channel-connections/:connectionId"
          element={
            <PageContentV2>
              <Suspense fallback={<LoadingFallback />}>
                <ConnectionSettings connectionType={FeedConnectionType.DiscordChannel} />
              </Suspense>
            </PageContentV2>
          }
        />
        <Route path="settings" element={<WorkspaceSettingsPage />} />
        <Route path="settings/billing" element={<WorkspaceBillingPage />} />
      </Route>
      <Route element={<WorkspaceScopeLayout header={<AppHeader invertBackground />} />}>
        <Route
          path="add-feeds"
          element={
            <Suspense fallback={<LoadingFallback />}>
              <AddUserFeeds />
            </Suspense>
          }
        />
      </Route>
      <Route element={<WorkspaceScopeLayout />}>
        <Route
          path="feeds/:feedId/discord-channel-connections/:connectionId/message-builder"
          element={
            <SuspenseErrorBoundary>
              <Suspense
                fallback={
                  <Stack
                    alignItems="center"
                    justifyContent="center"
                    height="100%"
                    flexGrow={1}
                    gap="2rem"
                  >
                    <Loading size="xl" />
                    <Heading>Loading Message Builder...</Heading>
                  </Stack>
                }
              >
                <MessageBuilder />
              </Suspense>
            </SuspenseErrorBoundary>
          }
        />
      </Route>
    </Route>
    {/* Invitation landing page. RequireAuth bootstraps a logged-out invitee
        through Discord OAuth and returns them here (the path is preserved via
        the OAuth state), so the link works whether or not they're signed in. */}
    <Route
      path={pages.workspaceInvite(":inviteId")}
      element={
        <RequireAuth waitForUserFetch>
          <PageContentV2 header={<AppHeader />}>
            <InvitePage />
          </PageContentV2>
        </RequireAuth>
      }
    />
    {/* Public: the revert link is clicked from an email by someone who may not
        be signed in, and is authorized solely by the signed token it carries. */}
    <Route path={pages.revertVerifiedEmail()} element={<RevertVerifiedEmail />} />
    <Route path="*" element={<Navigate to="/not-found" />} />
  </SentryRoutes>
);

export default Pages;
