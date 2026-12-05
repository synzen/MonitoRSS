import { useRef } from "react";
import { FaCheck, FaXmark } from "react-icons/fa6";
import { FiHelpCircle } from "react-icons/fi";
import { Button, Flex, HStack, Icon, Text, VisuallyHidden } from "@chakra-ui/react";
import {
  PopoverArrow,
  PopoverBody,
  PopoverCloseTrigger,
  PopoverContent,
  PopoverHeader,
  NestedPopoverRoot,
  PopoverTrigger,
} from "@/components/ui/popover";
import { EXTERNAL_PROPERTIES_MAX_ARTICLES } from "@/constants/externalPropertiesMaxArticles";

// "External properties" is the in-product/jargon name; on the buy screen we lead
// with the benefit instead of the mechanism. The how-it-works and the (rarely
// relevant) article-count caveat live in an info popover rather than a bullet or
// an orphaned footnote, so the always-visible copy stays plain and honest.
const EXTERNAL_PROPERTIES_LABEL = "Rich content from article pages";
const EXTERNAL_PROPERTIES_INFO_TITLE = "Rich content from article pages";
const EXTERNAL_PROPERTIES_INFO_BODY =
  "Pull extra images, links, or thumbnails from the linked article's own webpage " +
  `into your Discord message. Available on feeds with fewer than ${EXTERNAL_PROPERTIES_MAX_ARTICLES} articles.`;

// Premium feed allowances mirror PREMIUM_FEED_ALLOWANCES in
// services/backend-api/src/shared/utils/billing.ts: the personal rung, and the
// workspace ladder mapping capacity detents to premium slots. The landing-page
// pricing page mirrors the ladder too, so change both.
export const PERSONAL_PREMIUM_FEED_COUNT = 2;
const WORKSPACE_PREMIUM_FEED_LADDER = [
  { capacity: 70, premiumFeeds: 5 },
  { capacity: 140, premiumFeeds: 10 },
  { capacity: 300, premiumFeeds: 20 },
  { capacity: 500, premiumFeeds: 35 },
  { capacity: 1000, premiumFeeds: 70 },
  { capacity: 2000, premiumFeeds: 140 },
] as const;

/**
 * The premium slots included at a workspace capacity: the largest ladder rung
 * at or below it, mirroring resolveWorkspacePremiumAllowance's ladder walk.
 */
export const resolveWorkspacePremiumFeeds = (capacity: number) => {
  const clamped = Math.min(
    WORKSPACE_PREMIUM_FEED_LADDER[WORKSPACE_PREMIUM_FEED_LADDER.length - 1].capacity,
    Math.max(WORKSPACE_PREMIUM_FEED_LADDER[0].capacity, capacity),
  );

  return (
    [...WORKSPACE_PREMIUM_FEED_LADDER]
      .reverse()
      .find((rung) => rung.capacity <= clamped)?.premiumFeeds ??
    WORKSPACE_PREMIUM_FEED_LADDER[0].premiumFeeds
  );
};

export const WORKSPACE_PREMIUM_FEED_COUNT_MIN = WORKSPACE_PREMIUM_FEED_LADDER[0].premiumFeeds;
export const WORKSPACE_PREMIUM_FEED_COUNT_MAX =
  WORKSPACE_PREMIUM_FEED_LADDER[WORKSPACE_PREMIUM_FEED_LADDER.length - 1].premiumFeeds;

export const PREMIUM_FEEDS_INFO_TITLE = "Premium feeds";
// One edit point for the supported-platform list: a new platform is an append
// here, and both info bodies pick it up.
const PREMIUM_FEEDS_INFO_PREFIX =
  "Track Twitter/X, Instagram, and TikTok profiles without an RSS link.";
export const PREMIUM_FEEDS_INFO_BODY = `${PREMIUM_FEEDS_INFO_PREFIX} Each premium feed counts as one of your feed slots and is checked about once per hour.`;
export const WORKSPACE_PREMIUM_FEEDS_INFO_BODY = `${PREMIUM_FEEDS_INFO_PREFIX} Each premium feed counts as one of the workspace's feed slots and is checked about once per hour. Higher capacity includes more premium feeds.`;

interface WorkspaceFeature {
  label: string;
  // When present, the row renders a keyboard-focusable info popover next to the
  // label (used for features whose benefit needs a one-line explanation).
  info?: { title: string; body: string };
}

// The canonical workspace benefits copy, shared by the buy moment (pricing
// dialog) and the manage moment (billing activation) so the two surfaces never
// drift. Every row is a capability, not a billing mechanic: collaboration value
// leads, because prod data shows that is the real draw, not feed capacity. The
// limit-sharing value (shared feeds don't tax any member's personal limit) lives
// in the panel headline, so the teammate bullet carries the distinct other half:
// unlimited members at no per-seat cost. External properties is a
// <0.1%-of-feeds capability, so it sits last as an "and also". "Workspace" never
// appears as a bullet.
export const WORKSPACE_FEATURES: WorkspaceFeature[] = [
  { label: "Everything in Personal" },
  { label: "Add unlimited teammates, free" },
  {
    label: `From ${WORKSPACE_PREMIUM_FEED_COUNT_MIN} to ${WORKSPACE_PREMIUM_FEED_COUNT_MAX} premium feeds`,
    info: { title: PREMIUM_FEEDS_INFO_TITLE, body: WORKSPACE_PREMIUM_FEEDS_INFO_BODY },
  },
  {
    label: EXTERNAL_PROPERTIES_LABEL,
    info: { title: EXTERNAL_PROPERTIES_INFO_TITLE, body: EXTERNAL_PROPERTIES_INFO_BODY },
  },
];

// A keyboard-focusable "more info" disclosure for a feature row. Built on the
// shared Popover (not a hover tooltip) so the explanation is reachable by
// keyboard and touch, dismissible with Escape, and returns focus to the trigger.
export const FeatureInfoPopover = ({ title, body }: { title: string; body: string }) => {
  // Pin focus restoration to the trigger explicitly. This popover lives inside a
  // modal Dialog whose own focus trap competes during the Escape sequence; the
  // popover's default restore-to-previously-focused can lose that race and drop
  // focus to the dialog body. finalFocusEl makes the return deterministic.
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <NestedPopoverRoot positioning={{ placement: "top" }} finalFocusEl={() => triggerRef.current}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          variant="plain"
          color="text.link"
          minW="6"
          h="6"
          px="1"
          aria-label={`About ${title.toLowerCase()}`}
        >
          <Icon as={FiHelpCircle} boxSize="3.5" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent maxWidth="xs" width="100%">
        <PopoverArrow />
        <PopoverCloseTrigger />
        <PopoverHeader fontWeight="semibold">{title}</PopoverHeader>
        <PopoverBody>{body}</PopoverBody>
      </PopoverContent>
    </NestedPopoverRoot>
  );
};

// A single feature row. An excluded feature must be conveyed to assistive tech,
// not by the crossed icon/color alone, so it carries visually-hidden status text.
export const FeatureRow = ({
  included,
  children,
}: {
  included: boolean;
  children: React.ReactNode;
}) => (
  <HStack as="li" align="flex-start">
    {included ? (
      <Flex
        bg="brandSolid"
        rounded="full"
        boxSize={5}
        align="center"
        justify="center"
        mt={1}
        flexShrink={0}
        aria-hidden
      >
        <Icon boxSize={3} color="brand.contrast">
          <FaCheck />
        </Icon>
      </Flex>
    ) : (
      <Flex
        bg="bg.subtle"
        rounded="full"
        boxSize={5}
        align="center"
        justify="center"
        mt={1}
        flexShrink={0}
        aria-hidden
      >
        <Icon boxSize={3} color="fg.muted">
          <FaXmark />
        </Icon>
      </Flex>
    )}
    <Text fontSize="md">
      {children}
      {!included && <VisuallyHidden> (not included)</VisuallyHidden>}
    </Text>
  </HStack>
);

// Renders one canonical WORKSPACE_FEATURES entry on the shared FeatureRow (all
// workspace features are included, so it is always a checkmark), adding the info
// popover when the feature carries one. The popover button sits beside the label
// rather than inside it so it keeps its own focus ring and hit target.
export const WorkspaceFeatureRow = ({ feature }: { feature: WorkspaceFeature }) => (
  <FeatureRow included>
    <HStack as="span" gap={1} align="center">
      <span>{feature.label}</span>
      {feature.info && <FeatureInfoPopover title={feature.info.title} body={feature.info.body} />}
    </HStack>
  </FeatureRow>
);
