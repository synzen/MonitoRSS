import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FeedScopeProvider } from "@/shared/feedScope";
import { BlockableFeature } from "../constants";
import { useIsFeatureAllowed } from "./useIsFeatureAllowed";

const personal = vi.hoisted(() => ({ supporter: false }));

vi.mock("@/features/discordUser", () => ({
  useDiscordUserMe: () => ({
    data: { supporter: personal.supporter },
    status: "success",
  }),
  useUserMe: () => ({ data: { result: {} }, status: "success" }),
}));

describe("useIsFeatureAllowed", () => {
  it.each([true, false])("uses the workspace's branding permission (%s)", (allowWebhooks) => {
    personal.supporter = !allowWebhooks;
    const scope = {
      workspaceId: "workspace",
      feedFeatures: {
        allowWebhooks,
        allowCustomPlaceholders: true,
        allowExternalProperties: false,
      },
    };

    const { result } = renderHook(
      () => ({
        branding: useIsFeatureAllowed({
          feature: BlockableFeature.DiscordWebhooks,
        }),
        placeholders: useIsFeatureAllowed({
          feature: BlockableFeature.CustomPlaceholders,
        }),
        injections: useIsFeatureAllowed({
          feature: BlockableFeature.ArticleInjections,
        }),
      }),
      {
        wrapper: ({ children }) => <FeedScopeProvider value={scope}>{children}</FeedScopeProvider>,
      },
    );

    expect(result.current).toEqual({
      branding: { loaded: true, allowed: allowWebhooks },
      placeholders: { loaded: true, allowed: true },
      injections: { loaded: true, allowed: false },
    });
  });

  it.each([true, false])("uses personal supporter status (%s) for personal feeds", (supporter) => {
    personal.supporter = supporter;
    const { result } = renderHook(() =>
      useIsFeatureAllowed({ feature: BlockableFeature.DiscordWebhooks }),
    );

    expect(result.current).toEqual({ loaded: true, allowed: supporter });
  });
});
