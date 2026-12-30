import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ScopeNavigationContainer } from "./ScopeNavigationContainer";
import { useScopeCrumbLabel } from "../contexts/ScopeLabelContext";
import { useDiscordAuthStatus, useUpdateUserMe, useUserMe } from "@/features/discordUser";
import { useUserFeed } from "@/features/feed";
import { useWorkspaces } from "@/features/workspaces";

vi.mock("@/features/discordUser", () => ({
  useDiscordAuthStatus: vi.fn(),
  useUserMe: vi.fn(),
  useUpdateUserMe: vi.fn(),
}));

vi.mock("@/features/workspaces", () => ({
  useWorkspaces: vi.fn(),
}));

vi.mock("@/features/feed", () => ({
  useUserFeed: vi.fn(),
}));

const LabelProbe = () => (
  <>
    <span data-testid="scope-label">{useScopeCrumbLabel()}</span>
    <span>{useLocation().pathname}</span>
  </>
);

const mutateAsync = vi.fn().mockResolvedValue({});

const mockState = ({
  authenticated = true,
  workspaces = [{ id: "w1", name: "Acme", slug: "acme-marketing", role: "admin" }],
  lastActiveWorkspaceSlug = null,
}: {
  authenticated?: boolean;
  workspaces?: Array<{ id: string; name: string; slug: string; role: string }>;
  lastActiveWorkspaceSlug?: string | null;
}) => {
  vi.mocked(useDiscordAuthStatus).mockReturnValue({
    data: { authenticated },
  } as never);
  vi.mocked(useUserMe).mockReturnValue({
    data: authenticated
      ? {
          result: {
            preferences: { lastActiveWorkspaceSlug },
          },
        }
      : undefined,
  } as never);
  vi.mocked(useWorkspaces).mockReturnValue({ workspaces } as never);
  vi.mocked(useUpdateUserMe).mockReturnValue({ mutateAsync } as never);
};

const renderAt = (pathname: string) =>
  render(
    <MemoryRouter initialEntries={[pathname]}>
      <ScopeNavigationContainer>
        <LabelProbe />
      </ScopeNavigationContainer>
    </MemoryRouter>,
  );

describe("ScopeNavigationContainer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useUserFeed).mockReturnValue({} as never);
    mutateAsync.mockResolvedValue({});
  });

  it("opens a connection in its owning workspace and only records that workspace", async () => {
    mockState({
      workspaces: [
        { id: "w1", name: "Acme", slug: "acme", role: "admin" },
        { id: "w2", name: "News", slug: "news", role: "admin" },
      ],
    });
    vi.mocked(useUserFeed).mockReturnValue({
      feed: { workspaceSlug: "news" },
      isFetched: true,
    } as never);

    renderAt("/workspaces/acme/feeds/f1/discord-channel-connections/c1");

    expect(
      await screen.findByText("/workspaces/news/feeds/f1/discord-channel-connections/c1"),
    ).toBeVisible();
    expect(screen.getByTestId("scope-label")).toHaveTextContent("News");
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledWith({
      details: { preferences: { lastActiveWorkspaceSlug: "news" } },
    });
  });

  it("does not clear the last workspace while resolving an unscoped feed link", () => {
    mockState({ lastActiveWorkspaceSlug: "acme-marketing" });
    vi.mocked(useUserFeed).mockReturnValue({
      feed: { workspaceSlug: "acme-marketing" },
      isFetched: true,
    } as never);

    renderAt("/feeds/f1");

    expect(screen.getByTestId("scope-label")).toHaveTextContent("Acme");
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("uses the authorized feed even when its workspace is absent from the switcher", () => {
    mockState({ workspaces: [] });
    vi.mocked(useUserFeed).mockReturnValue({
      feed: { workspaceSlug: "news" },
      isFetched: true,
    } as never);

    renderAt("/feeds/f1");

    expect(screen.getByText("/workspaces/news/feeds/f1")).toBeVisible();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  describe("scope label", () => {
    it("leaves inaccessible feeds to the page error view without recording a scope", () => {
      mockState({ lastActiveWorkspaceSlug: "acme-marketing" });
      vi.mocked(useUserFeed).mockReturnValue({ error: new Error(), isFetched: true } as never);

      renderAt("/feeds/missing");

      expect(screen.getByText("/feeds/missing")).toBeVisible();
      expect(mutateAsync).not.toHaveBeenCalled();
    });

    it("labels workspace routes with the workspace name", () => {
      mockState({});

      renderAt("/workspaces/acme-marketing/feeds");

      expect(screen.getByTestId("scope-label")).toHaveTextContent("Acme");
    });

    it("labels personal routes with Personal once the user has a workspace", () => {
      mockState({});

      renderAt("/feeds");

      expect(screen.getByTestId("scope-label")).toHaveTextContent("Personal");
    });

    it("falls back to Feeds for users with no workspaces", () => {
      mockState({ workspaces: [] });

      renderAt("/feeds");

      expect(screen.getByTestId("scope-label")).toHaveTextContent("Feeds");
    });
  });

  describe("last-active scope recording", () => {
    it("records the workspace slug when entering a workspace route", async () => {
      mockState({ lastActiveWorkspaceSlug: null });

      renderAt("/workspaces/acme-marketing/feeds");

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith({
          details: { preferences: { lastActiveWorkspaceSlug: "acme-marketing" } },
        });
      });
    });

    it("records personal scope (null) when on the personal feed area", async () => {
      mockState({ lastActiveWorkspaceSlug: "acme-marketing" });

      renderAt("/feeds");

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith({
          details: { preferences: { lastActiveWorkspaceSlug: null } },
        });
      });
    });

    it("does not record on scope-neutral routes like account settings", () => {
      mockState({ lastActiveWorkspaceSlug: "acme-marketing" });

      renderAt("/settings");

      expect(mutateAsync).not.toHaveBeenCalled();
    });

    it("does not re-record an unchanged scope", () => {
      mockState({ lastActiveWorkspaceSlug: "acme-marketing" });

      renderAt("/workspaces/acme-marketing/feeds");

      expect(mutateAsync).not.toHaveBeenCalled();
    });

    it("does not record an unknown workspace slug", () => {
      mockState({ lastActiveWorkspaceSlug: null });

      renderAt("/workspaces/not-my-team/feeds");

      expect(mutateAsync).not.toHaveBeenCalled();
    });

    it("records nothing for users with no workspaces", () => {
      mockState({ workspaces: [], lastActiveWorkspaceSlug: null });

      renderAt("/feeds");

      expect(mutateAsync).not.toHaveBeenCalled();
    });
  });
});
