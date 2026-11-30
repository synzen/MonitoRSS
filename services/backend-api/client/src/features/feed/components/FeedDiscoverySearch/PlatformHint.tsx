import { Box, Text } from "@chakra-ui/react";
import type { PropsWithChildren } from "react";

interface PlatformHintEntry {
  keywords: string[];
  description: string;
  example: string;
}

const X_PROFILE_HINT = {
  platform: "X",
  description: "To follow an account on X, paste its profile link, such as",
  example: "https://x.com/username",
};

const INSTAGRAM_PROFILE_HINT = {
  platform: "Instagram",
  description: "To follow an account on Instagram, paste its profile link, such as",
  example: "https://www.instagram.com/username/",
};

export function getPremiumProfileUrl(url: string) {
  if (!URL.canParse(url)) return null;

  const { hostname, pathname } = new URL(url);
  const host = hostname.replace(/^(www|mobile|m)\./, "");

  if (host === "x.com" || host === "twitter.com") {
    return { hint: X_PROFILE_HINT, isPost: /\/status\//i.test(pathname) };
  }

  if (host === "instagram.com") {
    return {
      hint: INSTAGRAM_PROFILE_HINT,
      isPost: /^\/(p|reel|reels|tv)\//i.test(pathname),
    };
  }

  return null;
}

export function getPremiumProfileSearchHint(query: string) {
  const platform = query.trim().toLowerCase();

  if (platform === "x" || platform === "twitter") return X_PROFILE_HINT;
  if (platform === "instagram") return INSTAGRAM_PROFILE_HINT;

  return null;
}

const PlatformHintPanel = ({ children }: PropsWithChildren) => (
  <Box
    borderWidth="1px"
    borderColor="colorPalette.emphasized"
    borderRadius="l3"
    bg="colorPalette.subtle"
    colorPalette="brand"
    px={4}
    py={3}
  >
    {children}
  </Box>
);

export const ProfileLinkHint = ({ hint }: { hint: typeof X_PROFILE_HINT }) => (
  <PlatformHintPanel>
    <Text fontSize="sm" color="fg">
      {hint.description}{" "}
      <Box as="code" fontFamily="mono">
        {hint.example}
      </Box>
      .
    </Text>
  </PlatformHintPanel>
);

const PLATFORM_HINTS: PlatformHintEntry[] = [
  {
    keywords: ["youtube", "yt"],
    description: "To add a YouTube channel, paste the channel URL.",
    example: "https://www.youtube.com/@ChannelName",
  },
  {
    keywords: ["reddit"],
    description: "To add a subreddit, paste the subreddit URL.",
    example: "https://www.reddit.com/r/SubredditName",
  },
];

const EXPECTED_RESOLUTION_HOSTNAMES = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "reddit.com",
  "www.reddit.com",
  "old.reddit.com",
]);

export function isExpectedResolutionUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url);

    return EXPECTED_RESOLUTION_HOSTNAMES.has(hostname);
  } catch {
    return false;
  }
}

export function getPlatformHint(query: string): PlatformHintEntry | null {
  const q = query.toLowerCase().trim();

  return PLATFORM_HINTS.find((hint) => hint.keywords.some((kw) => q.includes(kw))) ?? null;
}

export function getNoResultsAnnouncement(query: string): string {
  const hint = getPlatformHint(query);

  if (hint) {
    return `${hint.description} For example: ${hint.example}`;
  }

  return `No results for ${query}. Many websites have feeds - try pasting a URL (e.g., a YouTube channel or news site) and we'll check automatically.`;
}

export const PlatformHint = ({ query }: { query: string }) => {
  const hint = getPlatformHint(query);

  if (hint) {
    return (
      <PlatformHintPanel>
        <Text fontSize="sm" color="fg">
          {hint.description}
        </Text>
        <Text fontSize="sm" color="fg.muted" mt={2}>
          For example:{" "}
          <Text as="code" fontFamily="mono">
            {hint.example}
          </Text>
        </Text>
      </PlatformHintPanel>
    );
  }

  return (
    <Text color="fg.muted">
      No results for &ldquo;{query}&rdquo;. Many websites have feeds - try pasting a URL (e.g., a
      YouTube channel or news site) and we&apos;ll check automatically.
    </Text>
  );
};

export const SearchOwnFeedHint = () => (
  <Text fontSize="sm" color="fg.muted">
    Don&apos;t see what you&apos;re looking for? Many websites have feeds - try pasting a URL (e.g.,
    a YouTube channel or news site) above and we&apos;ll check automatically.
  </Text>
);
