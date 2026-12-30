import { useEffect, useMemo } from "react";
import { matchPath, Navigate, useLocation } from "react-router-dom";
import { LoadingFallback } from "../components/LoadingFallback";
import { pages } from "../constants/pages";
import { ScopeLabelProvider } from "../contexts/ScopeLabelContext";
import { useDiscordAuthStatus, useUpdateUserMe, useUserMe } from "@/features/discordUser";
import { useUserFeed } from "@/features/feed";
import { useWorkspaces } from "@/features/workspaces";

const getWorkspaceSlugFromPath = (pathname: string) =>
  matchPath("/workspaces/:workspaceSlug/*", pathname)?.params.workspaceSlug ??
  matchPath("/workspaces/:workspaceSlug", pathname)?.params.workspaceSlug;

const isPersonalFeedAreaPath = (pathname: string) =>
  pathname === "/feeds" || pathname.startsWith("/feeds/") || pathname === "/add-feeds";

export const ScopeNavigationContainer = ({ children }: { children: React.ReactNode }) => {
  const { pathname, search, hash, state } = useLocation();
  const { data: authStatusData } = useDiscordAuthStatus();
  const authenticated = !!authStatusData?.authenticated;
  const { data: userMe } = useUserMe({ enabled: authenticated });
  // Workspaces are available to every signed-in user. Gated on auth so this
  // globally-mounted container never fires user queries for logged-out visitors.
  const isSignedIn = !!userMe?.result;
  const { workspaces } = useWorkspaces({ enabled: isSignedIn });
  const hasWorkspaces = (workspaces?.length ?? 0) > 0;
  const { mutateAsync: updateUserMe } = useUpdateUserMe();

  const pathWorkspaceSlug = getWorkspaceSlugFromPath(pathname);
  const activeWorkspace = pathWorkspaceSlug
    ? workspaces?.find((w) => w.slug === pathWorkspaceSlug)
    : undefined;
  const feedRoute =
    matchPath("/feeds/:feedId/*", pathname) ??
    matchPath("/workspaces/:workspaceSlug/feeds/:feedId/*", pathname);
  const feedId = authenticated ? feedRoute?.params.feedId : undefined;
  const { feed, isFetched } = useUserFeed({ feedId });
  const ownerKnown = feed?.workspaceSlug !== undefined;
  const ownerSlug = feed?.workspaceSlug ?? undefined;
  const needsRedirect = ownerKnown && ownerSlug !== pathWorkspaceSlug;

  const scopeLabel = useMemo(() => {
    if (!isSignedIn || !hasWorkspaces) {
      return undefined;
    }

    if (pathWorkspaceSlug) {
      return activeWorkspace?.name;
    }

    return "Personal";
  }, [isSignedIn, hasWorkspaces, pathWorkspaceSlug, activeWorkspace?.name]);

  const storedSlug = userMe?.result.preferences?.lastActiveWorkspaceSlug ?? null;
  // null records personal scope; undefined means the route is scope-neutral
  // (or an unknown workspace slug) and nothing should be recorded.
  let scopeToRecord: string | null | undefined;

  if (!feedRoute || (ownerKnown && !needsRedirect)) {
    if (activeWorkspace) {
      scopeToRecord = activeWorkspace.slug;
    } else if (!pathWorkspaceSlug && isPersonalFeedAreaPath(pathname)) {
      scopeToRecord = null;
    }
  }

  useEffect(() => {
    if (!isSignedIn || !hasWorkspaces || !userMe) {
      return;
    }

    if (scopeToRecord === undefined || scopeToRecord === storedSlug) {
      return;
    }

    updateUserMe({
      details: { preferences: { lastActiveWorkspaceSlug: scopeToRecord } },
    }).catch(() => {});
  }, [isSignedIn, hasWorkspaces, !!userMe, scopeToRecord, storedSlug]);

  if (feedId && !isFetched) {
    return <LoadingFallback />;
  }

  if (feedId && feedRoute && needsRedirect) {
    const suffix = pathname.slice(feedRoute.pathnameBase.length);
    const base = pages.userFeed(feedId, { scope: { workspaceSlug: ownerSlug } });

    return <Navigate replace to={{ pathname: base + suffix, search, hash }} state={state} />;
  }

  return <ScopeLabelProvider value={scopeLabel}>{children}</ScopeLabelProvider>;
};
