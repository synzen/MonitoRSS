import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { useConvertWorkspaceBilling } from "./useWorkspaceBilling";
import { convertWorkspaceBilling } from "../api/workspaceBilling";

vi.mock("../api/workspaceBilling", () => ({
  convertWorkspaceBilling: vi.fn(),
}));

const mockConvert = convertWorkspaceBilling as ReturnType<typeof vi.fn>;

describe("useConvertWorkspaceBilling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes feed lists and discards the personal details of converted feeds", async () => {
    mockConvert.mockResolvedValue(undefined);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const moved = ["user-feed", { feedId: "feed-1" }];
    const other = ["user-feed", { feedId: "feed-2" }];
    const personal = { result: { workspaceId: null } };

    queryClient.setQueryData(moved, personal);
    queryClient.setQueryData(other, personal);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useConvertWorkspaceBilling(), { wrapper });

    await result.current.mutateAsync({ workspaceSlug: "my-team", feedIds: ["feed-1"] });

    expect(queryClient.getQueryData(moved)).toBeUndefined();
    expect(queryClient.getQueryData(other)).toEqual(personal);

    await waitFor(() => {
      const invalidatedKeys = invalidateSpy.mock.calls.map(
        (call) => (call[0] as { queryKey?: unknown })?.queryKey,
      );

      expect(invalidatedKeys).toContainEqual(["user-feeds"]);
    });
  });

  it("invalidates the workspace detail so billing state refreshes", async () => {
    mockConvert.mockResolvedValue(undefined);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useConvertWorkspaceBilling(), { wrapper });

    await result.current.mutateAsync({ workspaceSlug: "my-team", feedIds: ["feed-1"] });

    await waitFor(() => {
      const invalidatedKeys = invalidateSpy.mock.calls.map(
        (call) => (call[0] as { queryKey?: unknown })?.queryKey,
      );

      expect(invalidatedKeys).toContainEqual(["workspace"]);
    });
  });
});
