import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  within,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ChakraProvider } from "@chakra-ui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { system } from "@/utils/theme";
import { PRICE_IDS, pages, ProductKey } from "@/constants";
import { PricingDialog } from "./index";
import { usePricingData, useSubscriptionChangePreview } from "../../hooks";
import { usePaddleContext } from "../../contexts/PaddleContext";
import { useUserMe } from "../../../discordUser";
import { useWorkspaces } from "../../../workspaces";
import { http, HttpResponse } from "msw";
import { testServer } from "@/mocks/testServer";

vi.mock("../../hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks")>()),
  usePricingData: vi.fn(),
  useSubscriptionChangePreview: vi.fn(() => ({
    data: undefined,
    error: undefined,
    status: "pending",
    fetchStatus: "idle",
  })),
}));

vi.mock("../../contexts/PaddleContext", () => ({
  usePaddleContext: vi.fn(),
}));

vi.mock("../../../discordUser", () => ({
  useUserMe: vi.fn(),
}));

vi.mock("../../../workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../workspaces")>()),
  useWorkspaces: vi.fn(() => ({ workspaces: [] })),
  CreateWorkspaceDialog: () => null,
}));

const price = (
  id: string,
  interval: "month" | "year",
  formattedPrice: string,
) => ({
  id,
  interval,
  formattedPrice,
  // Minor-unit integer matching the formatted string (e.g. "$10.00" -> 1000),
  // the figure the capacity slider derives detent totals from.
  unitAmount: Math.round(Number(formattedPrice.replace(/[^0-9.]/g, "")) * 100),
  currencyCode: "USD",
  quantity: 1,
});

// Product names mirror what the real API returns (the raw Paddle "Tier N"), so
// any "no Tier N" assertion exercises the display-name mapping rather than
// passing spuriously on a pre-mapped fixture.
const PRODUCTS = [
  {
    id: ProductKey.Tier1,
    name: "Tier 1",
    prices: [
      price(PRICE_IDS[ProductKey.Tier1].month, "month", "$5.00"),
      price(PRICE_IDS[ProductKey.Tier1].year, "year", "$50.00"),
    ],
  },
  {
    id: ProductKey.Tier2,
    name: "Tier 2",
    prices: [
      price(PRICE_IDS[ProductKey.Tier2].month, "month", "$10.00"),
      price(PRICE_IDS[ProductKey.Tier2].year, "year", "$100.00"),
    ],
  },
  {
    id: ProductKey.Tier3,
    name: "Tier 3",
    prices: [
      price(PRICE_IDS[ProductKey.Tier3].month, "month", "$20.00"),
      price(PRICE_IDS[ProductKey.Tier3].year, "year", "$200.00"),
    ],
  },
  {
    id: ProductKey.Tier3Feed,
    name: "Tier 3 Feed",
    prices: [
      price(PRICE_IDS[ProductKey.Tier3Feed].month, "month", "$0.50"),
      price(PRICE_IDS[ProductKey.Tier3Feed].year, "year", "$5.00"),
    ],
  },
];

// The interval toggle in PricingDialog routes through changeInterval, so the
// hook mock keeps the interval in mutable state and re-renders the tree when it
// changes (mirroring the real hook's state driving a re-render).
const pricingHookState = { interval: "month" as "month" | "year" };
let onIntervalChange: (() => void) | undefined;

const mockPricingData = (
  overrides: Record<string, unknown> = {},
  initialInterval: "month" | "year" = "month",
) => {
  pricingHookState.interval = initialInterval;
  vi.mocked(usePricingData).mockImplementation(
    () =>
      ({
        products: PRODUCTS,
        interval: pricingHookState.interval,
        changeInterval: (next: "month" | "year") => {
          pricingHookState.interval = next;
          onIntervalChange?.();
        },
        isLoading: false,
        isLoadingAdditionalFeedsChange: false,
        hasError: false,
        userSubscription: {
          product: { key: ProductKey.Free },
          billingInterval: "month",
        },
        billingPeriodEndsAt: undefined,
        additionalFeedsInput: 0,
        changeAdditionalFeedsInput: vi.fn(),
        additionalFeedPricePreview: null,
        userSubscriptionAdditionalFeeds: undefined,
        chargePreview: null,
        baseAdditionalFeedsPrice: "$0.50",
        priceIdOfAdditionalFeeds: PRICE_IDS[ProductKey.Tier3Feed].month,
        getProductPrice: (productId: ProductKey) =>
          PRODUCTS.find((p) => p.id === productId)?.prices.find(
            (p) => p.interval === pricingHookState.interval,
          ),
        getProduct: (productId: ProductKey) =>
          PRODUCTS.find((p) => p.id === productId),
        getWorkspaceFeedPricing: (forInterval: "month" | "year") => {
          const base = PRODUCTS.find(
            (p) => p.id === ProductKey.Tier2,
          )?.prices.find((p) => p.interval === forInterval);
          const feed = PRODUCTS.find(
            (p) => p.id === ProductKey.Tier3Feed,
          )?.prices.find((p) => p.interval === forInterval);

          return base && feed
            ? {
                baseUnitAmount: base.unitAmount,
                perFeedUnitAmount: feed.unitAmount,
                currencyCode: base.currencyCode,
                tier3BaseUnitAmount: PRODUCTS.find(
                  (p) => p.id === ProductKey.Tier3,
                )?.prices.find((p) => p.interval === forInterval)?.unitAmount,
              }
            : undefined;
        },
        ...overrides,
      }) as never,
  );
};

// Surfaces the router's current path so navigation can be asserted as observable
// behavior (where the user lands), not by mocking useNavigate.
const LocationDisplay = () => {
  const location = useLocation();

  return (
    <div data-testid="location-display">{`${location.pathname}${location.search}`}</div>
  );
};

const renderDialog = (props: { target?: "workspace" } = {}) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  // Re-renders the dialog when the mocked hook's interval changes, so toggling
  // the yearly switch updates the rendered CTA like the real hook state would.
  // Children are a render prop so each pass creates a fresh element — a
  // referentially identical element would let React bail out of re-rendering
  // the dialog subtree entirely.
  const ForceUpdate = ({ children }: { children: () => React.ReactNode }) => {
    const [, setState] = useState(0);
    onIntervalChange = () => setState((n) => n + 1);

    return <>{children()}</>;
  };

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ChakraProvider value={system}>
          <ForceUpdate>
            {() => (
              <PricingDialog
                isOpen
                onClose={vi.fn()}
                onOpen={vi.fn()}
                target={props.target}
              />
            )}
          </ForceUpdate>
        </ChakraProvider>
        <LocationDisplay />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

const openSizer = async (_forTeam: HTMLElement) => {
  await userEvent.click(
    screen.getByRole("button", { name: /change team feed capacity/i }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: /adjust team capacity/i,
  });
  await userEvent.click(within(dialog).getByRole("radio", { name: "Custom" }));
  return within(dialog).findByRole("spinbutton", {
    name: /or enter an exact/i,
  });
};

describe("PricingDialog plan comparison", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPricingData();
    vi.mocked(usePaddleContext).mockReturnValue({
      resetCheckoutData: vi.fn(),
      initCancellationFlow: vi.fn(),
    } as never);
    vi.mocked(useUserMe).mockReturnValue({
      data: {
        result: {
          subscription: {
            subscriptionId: undefined,
            product: { key: ProductKey.Free },
          },
        },
      },
    } as never);
  });

  it("renders Free and Personal plans", async () => {
    renderDialog();

    const forYou = await screen.findByRole("region", { name: /^for you$/i });
    expect(
      within(forYou).getByRole("heading", { name: /^Free$/ }),
    ).toBeInTheDocument();
    expect(
      within(forYou).getByRole("heading", { name: /^Personal$/ }),
    ).toBeInTheDocument();
  });

  it("renders the Free card's zero price in the viewer's currency, not a hard-coded $", async () => {
    const eurProducts = PRODUCTS.map((p) => ({
      ...p,
      prices: p.prices.map((pr) => ({ ...pr, currencyCode: "EUR" })),
    }));
    mockPricingData({
      products: eurProducts,
      getProductPrice: (productId: ProductKey) =>
        eurProducts
          .find((p) => p.id === productId)
          ?.prices.find((p) => p.interval === "month"),
    });

    renderDialog();

    const forYou = await screen.findByRole("region", { name: /^for you$/i });
    expect(within(forYou).getByText("€0")).toBeInTheDocument();
    expect(within(forYou).queryByText("$0")).not.toBeInTheDocument();
  });

  it("falls back to $0 on the Free card when the viewer's currency has no formatter", async () => {
    // INR has no entry in formatCurrency's map, so formatCurrency("0", "INR")
    // returns a bare "0" (no symbol). The Free card must show "$0", not "0".
    const inrProducts = PRODUCTS.map((p) => ({
      ...p,
      prices: p.prices.map((pr) => ({ ...pr, currencyCode: "INR" })),
    }));
    mockPricingData({
      products: inrProducts,
      getProductPrice: (productId: ProductKey) =>
        inrProducts
          .find((p) => p.id === productId)
          ?.prices.find((p) => p.interval === "month"),
    });

    renderDialog();

    const forYou = await screen.findByRole("region", { name: /^for you$/i });
    expect(within(forYou).getByText("$0")).toBeInTheDocument();
    expect(within(forYou).queryByText(/^0$/)).not.toBeInTheDocument();
  });

  it("renders the Team plan", async () => {
    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    expect(
      within(forTeam).getByRole("heading", { name: /^Team$/ }),
    ).toBeInTheDocument();
  });

  it("compares limits, refresh rates and delivery benefits in an accessible table", async () => {
    renderDialog();
    const table = await screen.findByRole("table", {
      name: /plan features and limits/i,
    });
    expect(
      within(table).getByRole("columnheader", { name: "Free" }),
    ).toBeInTheDocument();
    expect(
      within(table).getByRole("columnheader", { name: "Personal" }),
    ).toBeInTheDocument();
    expect(
      within(table).getByRole("columnheader", { name: "Team" }),
    ).toBeInTheDocument();
    expect(
      within(table).getByText(/track twitter\/x, instagram, and tiktok/i),
    ).toBeVisible();
    expect(
      within(table).getByText(
        /send feed messages to discord using your own name and avatar/i,
      ),
    ).toBeVisible();
    expect(within(table).getByText(/fewer than 51 articles/i)).toBeVisible();
    expect(await within(table).findByText("Every 24 hours")).toBeVisible();
    expect(await within(table).findByText("Every hour")).toBeVisible();
    expect(await within(table).findByText("Every 3 hours")).toBeVisible();
    const articleRow = within(table).getByRole("row", {
      name: /articles per day, per feed/i,
    });
    expect(within(articleRow).getByText("50")).toBeVisible();
    expect(within(articleRow).getAllByText("1,000")).toHaveLength(2);
  });

  it("uses the configured provider floor for all plans", async () => {
    testServer.use(
      http.get("/api/v1/subscription-products/premium-feed-policy", () =>
        HttpResponse.json({
          data: {
            freeMinimumIntervalSeconds: 172800,
            personalMinimumIntervalSeconds: 172800,
            workspaceMinimumIntervalSeconds: 172800,
          },
        }),
      ),
    );
    renderDialog();
    expect(await screen.findAllByText("Every 2 days")).toHaveLength(3);
  });

  it("does not render Tier 2 or Tier 3 as separate buyable personal cards", async () => {
    renderDialog();

    await screen.findByRole("region", { name: /^for you$/i });
    expect(screen.queryByText(/tier 2/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/tier 3/i)).not.toBeInTheDocument();
  });

  it("focuses the workspace region when opened with the workspace target", async () => {
    renderDialog({ target: "workspace" });

    expect(
      await screen.findByRole("dialog", { name: /adjust team capacity/i }),
    ).toBeVisible();
  });

  it("does not focus the workspace region on a default open", async () => {
    renderDialog();

    await screen.findByRole("region", { name: /for your team/i });
    expect(
      screen.queryByRole("dialog", { name: /adjust team capacity/i }),
    ).not.toBeInTheDocument();
  });
});

describe("PricingDialog FAQ", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPricingData();
    vi.mocked(usePaddleContext).mockReturnValue({
      resetCheckoutData: vi.fn(),
      initCancellationFlow: vi.fn(),
    } as never);
    vi.mocked(useUserMe).mockReturnValue({
      data: {
        result: {
          subscription: {
            subscriptionId: undefined,
            product: { key: ProductKey.Free },
          },
        },
      },
    } as never);
  });

  it("drops the obsolete sharing/benefits FAQ entries the layout now answers", async () => {
    renderDialog();

    await screen.findByRole("region", { name: /^for you$/i });
    expect(
      screen.queryByText(/can my team share one subscription/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/can i apply my benefits to someone else/i),
    ).not.toBeInTheDocument();
  });

  it("adds the 'is a workspace overkill if it's just me' FAQ entry", async () => {
    renderDialog();

    expect(
      await screen.findByText(/is a workspace overkill if it's just me/i),
    ).toBeInTheDocument();
  });
});

describe("PricingDialog workspace capacity picker + live price + dynamic CTA", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPricingData();
    vi.mocked(usePaddleContext).mockReturnValue({
      resetCheckoutData: vi.fn(),
      initCancellationFlow: vi.fn(),
    } as never);
    vi.mocked(useUserMe).mockReturnValue({
      data: {
        result: {
          subscription: {
            subscriptionId: undefined,
            product: { key: ProductKey.Free },
          },
        },
      },
    } as never);
  });

  it("renders an accessible, keyboard-operable capacity picker in the workspace panel", async () => {
    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    const picker = await openSizer(forTeam);
    expect(picker).toBeInTheDocument();
    // The picker announces the selected feed count (not raw digits) so a
    // screen-reader user hears "70 feeds" at the base capacity.
    expect(picker).toHaveAttribute("aria-valuetext", "70 feeds");

    // Keyboard operability: typing an exact count and committing with Enter
    // selects it, and the announced value follows.
    await userEvent.clear(picker);
    await userEvent.type(picker, "1100");
    await userEvent.keyboard("{Enter}");

    await waitFor(() =>
      expect(picker).toHaveAttribute("aria-valuetext", "1,100 feeds"),
    );
  });

  it("keeps the CTA number-free while the capacity is raised", async () => {
    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    // The CTA names the action, not a count: the number must not appear on the
    // most decisive control (it re-anchors the purchase on capacity).
    const cta = within(forTeam).getByRole("button", {
      name: /^create your workspace$/i,
    });
    expect(cta).toBeInTheDocument();
    expect(cta).not.toHaveTextContent(/\d+\s*feeds/i);

    const picker = await openSizer(forTeam);
    fireEvent.change(picker, { target: { value: "300" } });
    fireEvent.blur(picker);
    await waitFor(() =>
      expect(picker).toHaveAttribute("aria-valuetext", "300 feeds"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(
      within(forTeam).getByRole("button", { name: /^create your workspace$/i }),
    ).not.toHaveTextContent(/\d+\s*feeds/i);
  });

  it("accepts exact entry in both directions, including non-quick-pick counts", async () => {
    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    const picker = await openSizer(forTeam);

    // Raise from the 70 base to a count no quick pick or detent offers...
    fireEvent.change(picker, { target: { value: "250" } });
    fireEvent.blur(picker);
    await waitFor(() =>
      expect(picker).toHaveAttribute("aria-valuetext", "250 feeds"),
    );

    // ...and back down to the base, so entry is not one-way (the keyboard-trap
    // regression the detent slider had).
    fireEvent.change(picker, { target: { value: "70" } });
    fireEvent.blur(picker);
    await waitFor(() =>
      expect(picker).toHaveAttribute("aria-valuetext", "70 feeds"),
    );
  });

  it("derives the hero price from the Tier 3 base when feeds exceed Tier 2", async () => {
    // The Team hero is priced entirely from the page-level price preview (Tier2
    // base + Tier3Feed per-feed unit), not a Paddle call of its own: changing the
    // capacity just re-derives the total locally.
    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    // At the base count the hero shows the base workspace price ($10.00, rendered
    // "$10" as formatCurrency drops the ".00").
    expect(await within(forTeam).findByText("$10")).toBeInTheDocument();

    const picker = await openSizer(forTeam);
    fireEvent.change(picker, { target: { value: "100" } });
    fireEvent.blur(picker);

    // 100 feeds normalizes to the 140-feed Tier 3 base, priced at $20.00.
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await within(forTeam).findByText("$20")).toBeInTheDocument();
  });
});

describe("PricingDialog workspace CTA when the user already owns a workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPricingData();
    vi.mocked(usePaddleContext).mockReturnValue({
      resetCheckoutData: vi.fn(),
      initCancellationFlow: vi.fn(),
    } as never);
    vi.mocked(useUserMe).mockReturnValue({
      data: {
        result: {
          subscription: {
            subscriptionId: undefined,
            product: { key: ProductKey.Free },
          },
        },
      },
    } as never);
  });

  it("reroutes to an owned workspace that NEEDS BILLING, carrying the chosen feed count", async () => {
    vi.mocked(useWorkspaces).mockReturnValue({
      workspaces: [
        {
          id: "w1",
          name: "Acme",
          slug: "acme",
          role: "owner",
          needsBilling: true,
        },
      ],
    } as never);

    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    // An owner of a workspace needing billing sees a reroute CTA, never the
    // create-a-second-workspace CTA.
    const cta = within(forTeam).getByRole("button", {
      name: /go to your workspace/i,
    });
    expect(
      within(forTeam).queryByRole("button", { name: /create workspace/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(cta);

    // The chosen capacity (base detent 70) is carried into the workspace's
    // billing page so the plan selection starts where the user left the slider.
    await waitFor(() =>
      expect(screen.getByTestId("location-display")).toHaveTextContent(
        `${pages.workspaceBilling("acme")}?feeds=70`,
      ),
    );
  });

  it("reroutes a LAPSED (cancelled) owned workspace to billing, not the create CTA", async () => {
    // A cancelled workspace has its subscription nullified, so it surfaces as
    // needsBilling exactly like a never-activated one: the returning owner wants
    // to re-bill the workspace they have, not create a second one.
    vi.mocked(useWorkspaces).mockReturnValue({
      workspaces: [
        {
          id: "w1",
          name: "Acme",
          slug: "acme",
          role: "owner",
          needsBilling: true,
        },
      ],
    } as never);

    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    expect(
      within(forTeam).queryByRole("button", { name: /create workspace/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(forTeam).getByRole("button", { name: /go to your workspace/i }),
    );

    await waitFor(() =>
      expect(screen.getByTestId("location-display")).toHaveTextContent(
        `${pages.workspaceBilling("acme")}?feeds=70`,
      ),
    );
  });

  it("still offers the create CTA to an owner of only already-paid workspaces", async () => {
    // A paid (active) workspace does not need billing, so its owner is allowed
    // to create another; the reroute must not fire and suppress it.
    vi.mocked(useWorkspaces).mockReturnValue({
      workspaces: [
        {
          id: "w1",
          name: "Acme",
          slug: "acme",
          role: "owner",
          needsBilling: false,
        },
      ],
    } as never);

    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    expect(
      within(forTeam).getByRole("button", { name: /^create your workspace$/i }),
    ).toBeInTheDocument();
    expect(
      within(forTeam).queryByRole("button", { name: /go to your workspace/i }),
    ).not.toBeInTheDocument();
  });

  it("still offers the create CTA to an admin who only belongs to someone else's workspace", async () => {
    // Being a member (admin) of a workspace is not owning one: the user can
    // still create their own, so the reroute must not fire on a non-owner role.
    vi.mocked(useWorkspaces).mockReturnValue({
      workspaces: [
        {
          id: "w1",
          name: "Acme",
          slug: "acme",
          role: "admin",
          needsBilling: false,
        },
      ],
    } as never);

    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    expect(
      within(forTeam).getByRole("button", { name: /^create your workspace$/i }),
    ).toBeInTheDocument();
    expect(
      within(forTeam).queryByRole("button", { name: /go to your workspace/i }),
    ).not.toBeInTheDocument();
  });

  it("reroutes to the owned workspace that needs billing, not a paid one the user also owns", async () => {
    // Mixed ownership: the reroute targets the workspace that needs billing, not
    // an already-paid one.
    vi.mocked(useWorkspaces).mockReturnValue({
      workspaces: [
        {
          id: "w1",
          name: "Paid",
          slug: "paid",
          role: "owner",
          needsBilling: false,
        },
        {
          id: "w2",
          name: "Mine",
          slug: "mine",
          role: "owner",
          needsBilling: true,
        },
      ],
    } as never);

    renderDialog();

    const forTeam = await screen.findByRole("region", {
      name: /for your team/i,
    });
    fireEvent.click(
      within(forTeam).getByRole("button", { name: /go to your workspace/i }),
    );

    await waitFor(() =>
      expect(screen.getByTestId("location-display")).toHaveTextContent(
        `${pages.workspaceBilling("mine")}?feeds=70`,
      ),
    );
  });
});

describe("PricingDialog billing-interval switch for a current Personal subscriber", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The dialog reads the subscription from usePricingData, not useUserMe, so
    // both mocks carry the paid Personal state.
    mockPricingData({
      userSubscription: {
        product: { key: ProductKey.Tier1 },
        billingInterval: "month",
      },
    });
    vi.mocked(usePaddleContext).mockReturnValue({
      resetCheckoutData: vi.fn(),
      initCancellationFlow: vi.fn(),
    } as never);
    vi.mocked(useUserMe).mockReturnValue({
      data: {
        result: {
          subscription: {
            subscriptionId: "sub_123",
            product: { key: ProductKey.Tier1 },
            billingInterval: "month",
          },
        },
      },
    } as never);
  });

  const getForYou = async () =>
    screen.findByRole("region", { name: /^for you$/i });

  it("keeps the current-plan lockout while the selected interval matches the subscription", async () => {
    renderDialog();

    const forYou = await getForYou();
    expect(
      within(forYou).getByRole("button", { name: /current plan/i }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      within(forYou).queryByRole("button", {
        name: /switch to (yearly|monthly) billing/i,
      }),
    ).not.toBeInTheDocument();
  });

  it("offers an enabled switch CTA when the yearly interval is toggled", async () => {
    renderDialog();

    await userEvent.click(
      screen.getByRole("checkbox", { name: /switch to yearly pricing/i }),
    );

    // Re-query from the root: the re-render replaces the region node, so a
    // reference captured before the toggle can point at detached DOM.
    const switchCta = await screen.findByRole("button", {
      name: /switch to yearly billing/i,
    });
    expect(switchCta).not.toHaveAttribute("aria-disabled", "true");
    expect(
      screen.queryByRole("button", { name: /current plan/i }),
    ).not.toBeInTheDocument();
    // The card reprices to the yearly price for the interval being switched to.
    expect(await screen.findByText("$50")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: /^for you$/i })).getByText(
        "per year",
      ),
    ).toBeInTheDocument();
  });

  it("opens the confirm-changes dialog carrying the yearly price when the switch CTA is clicked", async () => {
    vi.mocked(useSubscriptionChangePreview).mockReturnValue({
      data: {
        data: {
          immediateTransaction: {
            billingPeriod: {
              startsAt: new Date(2026, 8, 28).toISOString(),
              endsAt: new Date(2027, 8, 28).toISOString(),
            },
            subtotalFormatted: "$50.00",
            taxFormatted: "$0.00",
            credit: "0",
            creditFormatted: "$0.00",
            totalFormatted: "$50.00",
            grandTotalFormatted: "$50.00",
          },
        },
      },
    } as never);
    renderDialog();

    await userEvent.click(
      screen.getByRole("checkbox", { name: /switch to yearly pricing/i }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /switch to yearly billing/i }),
    );

    expect(
      await screen.findByRole("heading", {
        name: /confirm subscription changes/i,
      }),
    ).toBeInTheDocument();
    // The change request must target the yearly price of the same product.
    expect(await screen.findByText("$50.00/year")).toBeInTheDocument();
  });

  it("restores the current-plan lockout when toggled back to the subscription's interval", async () => {
    renderDialog();

    await userEvent.click(
      screen.getByRole("checkbox", { name: /switch to yearly pricing/i }),
    );
    await screen.findByRole("button", { name: /switch to yearly billing/i });

    // Re-query: the re-render may replace the switch's DOM node.
    await userEvent.click(
      screen.getByRole("checkbox", { name: /switch to yearly pricing/i }),
    );

    expect(
      await screen.findByRole("button", { name: /current plan/i }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.queryByRole("button", { name: /switch to yearly billing/i }),
    ).not.toBeInTheDocument();
  });

  it("offers the reverse switch to a yearly Personal subscriber toggling monthly", async () => {
    // The dialog reads the subscription from usePricingData, not useUserMe, so
    // both mocks carry the paid Personal state. The hook syncs its interval to
    // the subscription's billing interval on load, so the mock starts at year.
    mockPricingData(
      {
        userSubscription: {
          product: { key: ProductKey.Tier1 },
          billingInterval: "year",
        },
      },
      "year",
    );
    renderDialog();

    const forYou = await getForYou();
    expect(
      within(forYou).getByRole("button", { name: /current plan/i }),
    ).toHaveAttribute("aria-disabled", "true");

    await userEvent.click(
      screen.getByRole("checkbox", { name: /switch to yearly pricing/i }),
    );

    const switchCta = await screen.findByRole("button", {
      name: /switch to monthly billing/i,
    });
    expect(switchCta).not.toHaveAttribute("aria-disabled", "true");
    expect(
      screen.queryByRole("button", { name: /current plan/i }),
    ).not.toBeInTheDocument();
  });
});
