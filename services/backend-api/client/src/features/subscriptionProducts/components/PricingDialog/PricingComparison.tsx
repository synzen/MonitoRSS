/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role -- Preserve table semantics when mobile changes native display types. */
import { ProductKey } from "@/constants";
import { Fragment, useEffect, useRef, useState } from "react";
import { Badge, Box, Button, Flex, Heading, Stack, Text, VisuallyHidden } from "@chakra-ui/react";
import { FaCheck, FaMinus } from "react-icons/fa6";
import { PrimaryActionButton } from "@/components/PrimaryActionButton";
import {
  DialogRoot,
  DialogContent,
  DialogBody,
  DialogHeader,
  DialogTitle,
  DialogCloseTrigger,
} from "@/components/ui/dialog";
import { FREE_DAILY_ARTICLE_LIMIT, PAID_DAILY_ARTICLE_LIMIT } from "@/constants/dailyArticleLimits";
import { EXTERNAL_PROPERTIES_MAX_ARTICLES } from "@/constants/externalPropertiesMaxArticles";
import {
  BRANDED_DELIVERY_INFO,
  CapacityPicker,
  FREE_PERSONAL_PREMIUM_FEED_COUNT,
  PERSONAL_PREMIUM_FEED_COUNT,
  PREMIUM_FEEDS_INFO_BODY,
  WORKSPACE_BASE_FEEDS,
  WORKSPACE_MAX_FEEDS,
  formatWorkspaceFeedNumber,
  useWorkspaceSliderPrice,
} from "@/shared/workspaceCapacity";
import { resolveWorkspacePremiumFeeds } from "@/shared/workspaceCapacity/features";
import type { WorkspaceFeedPricing } from "@/shared/workspaceCapacity";

interface Props {
  interval: "month" | "year";
  freePrice: string;
  personalPrice: string;
  freeRefresh?: string;
  paidRefresh?: string;
  workspaceRefresh?: string;
  workspacePricing?: WorkspaceFeedPricing;
  isOnFreePlan: boolean;
  isOnPersonalPlan: boolean;
  isPersonalIntervalMismatch: boolean;
  ownsWorkspaceNeedingBilling: boolean;
  focusWorkspace: boolean;
  workspaceRegionRef: React.RefObject<HTMLDivElement | null>;
  onChoosePersonal: () => void;
  onChooseWorkspace: (feeds: number) => void;
  onGoToWorkspace: (feeds: number) => void;
}

const Availability = ({ included }: { included: boolean }) => (
  <Box
    as="span"
    display="inline-flex"
    alignItems="center"
    justifyContent="center"
    w="6"
    h="6"
    borderRadius="full"
    color={included ? "green.300" : "fg.muted"}
    bg={included ? "green.900" : "bg.emphasized"}
  >
    {included ? <FaCheck aria-hidden="true" /> : <FaMinus aria-hidden="true" />}
    <VisuallyHidden>{included ? "Included" : "Not included"}</VisuallyHidden>
  </Box>
);

const rows = [
  { id: "slots", title: "Feed slots" },
  { id: "regular", title: "Regular feed refresh" },
  {
    id: "premium",
    title: "Premium feeds",
    description: PREMIUM_FEEDS_INFO_BODY,
  },
  { id: "premium-refresh", title: "Premium feed refresh" },
  { id: "articles", title: "Articles per day, per feed" },
  {
    id: "brand",
    title: "Branded message delivery",
    description: BRANDED_DELIVERY_INFO.body,
  },
  { id: "placeholders", title: "Custom placeholders" },
  { id: "workspace", title: "Shared workspace" },
  {
    id: "rich",
    title: "Rich content from article pages",
    description: `Pull extra images, links, or thumbnails from each linked article's own webpage. Available on feeds with fewer than ${EXTERNAL_PROPERTIES_MAX_ARTICLES} articles.`,
  },
] as const;

export const PricingComparison = ({
  interval,
  freePrice,
  personalPrice,
  freeRefresh,
  paidRefresh,
  workspaceRefresh,
  workspacePricing,
  isOnFreePlan,
  isOnPersonalPlan,
  isPersonalIntervalMismatch,
  ownsWorkspaceNeedingBilling,
  focusWorkspace,
  workspaceRegionRef,
  onChoosePersonal,
  onChooseWorkspace,
  onGoToWorkspace,
}: Props) => {
  const [feeds, setFeeds] = useState(WORKSPACE_BASE_FEEDS);
  const [capacityOpen, setCapacityOpen] = useState(false);
  const changeButtonRef = useRef<HTMLButtonElement>(null);
  const planHeaderRef = useRef<HTMLDivElement>(null);
  const [showStickyPlans, setShowStickyPlans] = useState(false);
  const { price: teamPrice } = useWorkspaceSliderPrice({
    feeds,
    pricing: workspacePricing,
  });
  const premiumFeeds = resolveWorkspacePremiumFeeds(feeds);

  useEffect(() => {
    if (focusWorkspace) setCapacityOpen(true);
  }, [focusWorkspace]);

  useEffect(() => {
    const header = planHeaderRef.current;
    if (!header || typeof IntersectionObserver === "undefined") return undefined;
    const scrollContainer = header.closest('[data-part="body"]');
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) {
          setShowStickyPlans(
            !entry.isIntersecting &&
              entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 0),
          );
        }
      },
      { root: scrollContainer },
    );
    observer.observe(header);

    return () => observer.disconnect();
  }, []);

  const values: Record<string, React.ReactNode[]> = {
    slots: [
      "3",
      "35",
      <Box key="capacity">
        <Stack
          direction={{ base: "column", md: "row" }}
          gap={{ base: 0, md: 2 }}
          align="center"
          justify={{ base: "center", md: "start" }}
        >
          <span>{formatWorkspaceFeedNumber(feeds)}</span>
          <Button
            ref={changeButtonRef}
            variant="plain"
            size="sm"
            fontSize="sm"
            px={0}
            color="text.link"
            textDecoration="underline"
            aria-label="Change Team feed capacity"
            onClick={() => setCapacityOpen(true)}
          >
            Change
          </Button>
        </Stack>
        <Text display={{ base: "none", md: "block" }} fontSize="sm" color="fg">
          Scales up to {formatWorkspaceFeedNumber(WORKSPACE_MAX_FEEDS)}
        </Text>
      </Box>,
    ],
    regular: ["Every 20 minutes", "Every 2 minutes", "Every 2 minutes"],
    premium: [FREE_PERSONAL_PREMIUM_FEED_COUNT, PERSONAL_PREMIUM_FEED_COUNT, premiumFeeds],
    "premium-refresh": [freeRefresh ?? "—", paidRefresh ?? "—", workspaceRefresh ?? "—"],
    articles: [
      FREE_DAILY_ARTICLE_LIMIT.toLocaleString(),
      PAID_DAILY_ARTICLE_LIMIT.toLocaleString(),
      PAID_DAILY_ARTICLE_LIMIT.toLocaleString(),
    ],
    brand: [
      <Availability included={false} />,
      <Availability included />,
      <Availability included />,
    ],
    placeholders: [
      <Availability included={false} />,
      <Availability included />,
      <Availability included />,
    ],
    workspace: [
      <Availability included={false} />,
      <Availability included={false} />,
      "Unlimited teammates",
    ],
    rich: [
      <Availability included={false} />,
      <Availability included={false} />,
      <Availability included />,
    ],
  };

  return (
    <>
      <Box as="section" aria-labelledby="compare-plans-title" width="100%" maxW="1100px">
        <Heading id="compare-plans-title" size="lg" mb={2}>
          Compare plans
        </Heading>
        <Text color="fg.muted" mb={5}>
          See what&apos;s included in each plan.
        </Text>
        <Box
          borderWidth="1px"
          borderColor="border"
          borderRadius="xl"
          bg="bg.panel"
          overflow="visible"
        >
          <Box
            ref={planHeaderRef}
            display="grid"
            gridTemplateColumns={{
              base: "repeat(3, minmax(0, 1fr))",
              md: "repeat(4, minmax(0, 1fr))",
            }}
          >
            <Box display={{ base: "none", md: "block" }} />
            <Box role="region" aria-label="For you" display="contents">
              <Stack p={{ base: 2, md: 5 }} gap={3} minW={0}>
                <Heading size="md" minH={{ base: "16", md: "10" }}>
                  Free
                </Heading>
                <Box>
                  <Text
                    fontSize={{ base: "2xl", md: "4xl" }}
                    fontWeight="bold"
                    lineHeight="1.2"
                    mb={1}
                  >
                    {freePrice}
                  </Text>
                  <Text fontSize="sm" color="fg.muted">
                    per month
                  </Text>
                </Box>
                {isOnFreePlan && (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-disabled
                    color="fg.muted"
                    _disabled={{ opacity: 1, color: "fg.muted" }}
                    whiteSpace="normal"
                    height="auto"
                    minH="10"
                    px={2}
                  >
                    Current plan
                  </Button>
                )}
              </Stack>
              <Stack p={{ base: 2, md: 5 }} gap={3} minW={0}>
                <Heading size="md" minH={{ base: "16", md: "10" }}>
                  Personal
                </Heading>
                <Box>
                  <Text
                    fontSize={{ base: "2xl", md: "4xl" }}
                    fontWeight="bold"
                    lineHeight="1.2"
                    mb={1}
                  >
                    {personalPrice}
                  </Text>
                  <Text fontSize="sm" color="fg.muted">
                    {interval === "month" ? "per month" : "per year"}
                  </Text>
                </Box>
                {isOnPersonalPlan && !isPersonalIntervalMismatch ? (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-disabled
                    color="fg.muted"
                    _disabled={{ opacity: 1, color: "fg.muted" }}
                    whiteSpace="normal"
                    height="auto"
                    minH="10"
                    px={2}
                  >
                    Current plan
                  </Button>
                ) : (
                  <PrimaryActionButton
                    id={`pricing-action-${ProductKey.Tier1}`}
                    size="sm"
                    whiteSpace="normal"
                    height="auto"
                    minH="10"
                    px={2}
                    onClick={onChoosePersonal}
                  >
                    {isPersonalIntervalMismatch
                      ? `Switch to ${interval === "year" ? "yearly" : "monthly"} billing`
                      : "Choose Personal"}
                  </PrimaryActionButton>
                )}
              </Stack>
            </Box>
            <Stack
              ref={workspaceRegionRef}
              role="region"
              aria-label="For your team, or a bigger you"
              tabIndex={-1}
              p={{ base: 2, md: 5 }}
              gap={3}
              minW={0}
            >
              <Flex minH={{ base: "16", md: "10" }} gap={2} align="start" wrap="wrap">
                <Heading size="md">Team</Heading>
                <Badge colorPalette="blue" borderRadius="full">
                  Popular
                </Badge>
              </Flex>
              <Box aria-live="polite">
                <Text
                  fontSize={{ base: "2xl", md: "4xl" }}
                  fontWeight="bold"
                  lineHeight="1.2"
                  mb={1}
                >
                  {feeds === WORKSPACE_BASE_FEEDS && (
                    <Text as="span" fontSize="sm" fontWeight="normal" color="fg.muted">
                      from{" "}
                    </Text>
                  )}
                  {teamPrice ?? "…"}
                </Text>
                <Text fontSize="sm" color="fg.muted">
                  {interval === "month" ? "per month" : "per year"}
                </Text>
              </Box>
              <PrimaryActionButton
                size="sm"
                whiteSpace="normal"
                height="auto"
                minH="10"
                px={2}
                onClick={() =>
                  ownsWorkspaceNeedingBilling ? onGoToWorkspace(feeds) : onChooseWorkspace(feeds)
                }
              >
                {ownsWorkspaceNeedingBilling ? "Go to your workspace" : "Create your workspace"}
              </PrimaryActionButton>
            </Stack>
          </Box>
          <Box
            css={{
              "& table": {
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "0.875rem",
              },
              "& th, & td": {
                padding: "1rem 1.25rem",
                textAlign: "left",
                verticalAlign: "top",
                width: "25%",
              },
              "& tbody tr": {
                borderTop: "1px solid var(--chakra-colors-border)",
              },
              "& tbody td:last-of-type": {
                background: "rgba(37, 99, 235, 0.08)",
              },
              "& .group th": {
                background: "var(--chakra-colors-bg-emphasized)",
                width: "auto",
                fontSize: "1rem",
              },
              "& .description": {
                display: "block",
                fontWeight: "normal",
                marginTop: "0.35rem",
                lineHeight: "1.45",
                color: "var(--chakra-colors-fg-muted)",
              },
              "& thead": {
                position: "absolute",
                width: "1px",
                height: "1px",
                overflow: "hidden",
                clip: "rect(0, 0, 0, 0)",
              },
              "@media (max-width: 767px)": {
                "& table, & thead, & tbody": { display: "block" },
                "& thead": showStickyPlans
                  ? {
                      position: "sticky",
                      top: 0,
                      zIndex: 1,
                      width: "auto",
                      height: "auto",
                      overflow: "visible",
                      clip: "auto",
                      background: "var(--chakra-colors-bg-emphasized)",
                    }
                  : {
                      position: "absolute",
                      width: "1px",
                      height: "1px",
                      overflow: "hidden",
                      clip: "rect(0, 0, 0, 0)",
                    },
                "& tbody td:last-of-type": { background: "transparent" },
                "& tr": {
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                },
                "& thead th:first-of-type": { display: "none" },
                "& tbody th": {
                  gridColumn: "1 / -1",
                  padding: "1.15rem 1rem 0.3rem",
                },
                "& th, & td": {
                  width: "auto",
                  textAlign: "center",
                  padding: "0.65rem 0.5rem 1.15rem",
                },
                "& tbody th, & .group th": { textAlign: "left" },
                "& .group th": { padding: "0.9rem 1rem" },
              },
            }}
          >
            <table role="table">
              <caption
                style={{
                  position: "absolute",
                  width: 1,
                  height: 1,
                  overflow: "hidden",
                  clip: "rect(0,0,0,0)",
                }}
              >
                Plan features and limits
              </caption>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader">Feature</th>
                  {["Free", "Personal", "Team"].map((plan) => (
                    <th role="columnheader" id={`comparison-${plan}`} key={plan} scope="col">
                      {plan}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((row, index) => (
                  <Fragment key={row.id}>
                    {(index === 0 || index === 5) && (
                      <tr role="row" className="group">
                        <th role="rowheader" scope="row" colSpan={4}>
                          {index === 0 ? "Feeds" : "Delivery and collaboration"}
                        </th>
                      </tr>
                    )}
                    <tr role="row">
                      <th id={`feature-${row.id}`} role="rowheader" scope="row">
                        {row.title}
                        {"description" in row && (
                          <span className="description">{row.description}</span>
                        )}
                      </th>
                      {values[row.id]!.map((value, i) => (
                        <td
                          role="cell"
                          headers={`feature-${row.id} comparison-${["Free", "Personal", "Team"][i]}`}
                          key={["Free", "Personal", "Team"][i]}
                        >
                          {value}
                        </td>
                      ))}
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </Box>
        </Box>
      </Box>
      <DialogRoot
        open={capacityOpen}
        onOpenChange={(e) => setCapacityOpen(e.open)}
        finalFocusEl={() => changeButtonRef.current}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Adjust Team capacity</DialogTitle>
          </DialogHeader>
          <DialogCloseTrigger />
          <DialogBody pb={6}>
            <Stack gap={4}>
              <Text color="fg.muted">
                Choose from {WORKSPACE_BASE_FEEDS} to{" "}
                {formatWorkspaceFeedNumber(WORKSPACE_MAX_FEEDS)} feeds.
              </Text>
              <Text aria-live="polite">
                {formatWorkspaceFeedNumber(feeds)} feeds for {teamPrice ?? "…"}{" "}
                {interval === "month" ? "per month" : "per year"}. Includes {premiumFeeds} premium
                feeds.
              </Text>
              <CapacityPicker value={feeds} onChange={setFeeds} />
              <Text fontSize="sm" color="fg.muted">
                Set your capacity when you create the workspace. Works solo; invite people later.
              </Text>
              <Button alignSelf="end" onClick={() => setCapacityOpen(false)}>
                Done
              </Button>
            </Stack>
          </DialogBody>
        </DialogContent>
      </DialogRoot>
    </>
  );
};
