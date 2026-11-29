const portOffset = Number(process.env.E2E_INSTANCE || 0) * 1000;

function e2ePort(name: string, defaultPort: number): number {
  return Number(process.env[name]) || defaultPort + portOffset;
}

export const MOCK_RSS_SERVER_PORT = e2ePort("E2E_MOCK_RSS_PORT", 3001);
export const MOCK_RSS_HOST = "host.docker.internal";
export const MOCK_RSS_FEED_URL = `http://${MOCK_RSS_HOST}:${MOCK_RSS_SERVER_PORT}/feed.xml?v=${Date.now()}`;
export const MOCK_RSS_FEED_500_URL = `http://${MOCK_RSS_HOST}:${MOCK_RSS_SERVER_PORT}/feed-500?v=${Date.now()}`;
export const MOCK_RSS_FEED_403_URL = `http://${MOCK_RSS_HOST}:${MOCK_RSS_SERVER_PORT}/feed-403?v=${Date.now()}`;
export const MOCK_RSS_FEED_404_URL = `http://${MOCK_RSS_HOST}:${MOCK_RSS_SERVER_PORT}/feed-404?v=${Date.now()}`;
export const MOCK_RSS_HTML_PAGE_URL = `http://${MOCK_RSS_HOST}:${MOCK_RSS_SERVER_PORT}/html-with-feed?v=${Date.now()}`;
// A feed that starts healthy and can be flipped to failing mid-test (see the /flaky
// routes in mock-rss-server.ts). The feed URL is what the backend fetches (Docker ->
// host); the fail toggle is POSTed by the spec itself (host -> host).
export const mockRssFlakyFeedUrl = (key: string) =>
  `http://${MOCK_RSS_HOST}:${MOCK_RSS_SERVER_PORT}/flaky/${key}.xml`;
// Toggles for the flaky URL's response mode (see mock-rss-server.ts): fail
// (500), ok (200) to restore a recovered source, and rate-limit (429 with a
// multi-hour Retry-After the retry backoff must respect).
export const mockRssFlakyFeedFailUrl = (key: string) =>
  `http://localhost:${MOCK_RSS_SERVER_PORT}/flaky/${key}/fail`;
export const mockRssFlakyFeedOkUrl = (key: string) =>
  `http://localhost:${MOCK_RSS_SERVER_PORT}/flaky/${key}/ok`;
export const mockRssFlakyFeedRateLimitUrl = (key: string) =>
  `http://localhost:${MOCK_RSS_SERVER_PORT}/flaky/${key}/rate-limit`;

export const FRONTEND_URL = process.env.E2E_BASE_URL || "http://localhost:3000";
// Default host 27019 matches docker-compose.e2e.yml's mongo mapping, kept distinct
// from the dev stack's 27018 so both stacks can run at once; parameterized so
// concurrent e2e runs can each bind a distinct host port.
export const MONGO_URI = `mongodb://127.0.0.1:${e2ePort("E2E_MONGO_PORT", 27019)}/rss`;

// Host-mapped feed-requests Postgres (feedrequests DB, feedrequests schema), used
// by specs to shift request-row timestamps — the retry backoff derives its state
// from those rows, so backdating them is the only way to fast-forward 24h/14d
// tiers in a test.
export const E2E_POSTGRES_URI = `postgres://postgres:postgres@127.0.0.1:${e2ePort("E2E_POSTGRES_PORT", 5433)}/feedrequests`;
export const MOCK_DISCORD_SERVER_PORT = e2ePort("E2E_MOCK_DISCORD_PORT", 3002);

// The platform vendor doubles (the vendor APIs' response shapes) live in
// the private package's mock-vendor export, so vendor API shapes never leak
// into this repo. The gated platform specs (E2E_PLATFORM=1) point feed-requests
// at this server via PLATFORM_SOURCE_PROVIDER_BASE_URL in
// docker-compose.e2e.yml and drive its extend control hooks.
export const VENDOR_MOCK_SERVER_PORT = e2ePort("E2E_VENDOR_MOCK_PORT", 3007);
// The package's mock-vendor mounts every platform double's extend control hook
// at /{platform}/{identityKind}/{value}/extend (twitter + instagram doubles:
// user, reddit double: subreddit), so callers pass the pair matching the
// double they drive and a package adding a platform double needs no edit here.
export const vendorMockExtendUrl = (
  platform: string,
  identityKind: string,
  value: string,
) =>
  `http://localhost:${VENDOR_MOCK_SERVER_PORT}/${platform}/${identityKind}/${value}/extend`;

// Mock Reddit OAuth + authenticated-feed server. The backend (in Docker) and the
// browser popup both reach it via host.docker.internal (see docker-compose.e2e.yml
// BACKEND_API_REDDIT_* env vars).
export const MOCK_REDDIT_SERVER_PORT = e2ePort("E2E_MOCK_REDDIT_PORT", 3006);

// The mock mailer listens for plain SMTP on one port and exposes captured
// messages over HTTP on another (the HTTP port doubles as Playwright's readiness
// probe, since it can't health-check a raw SMTP socket). The backend (in Docker)
// reaches the SMTP port via host.docker.internal.
export const MOCK_SMTP_SERVER_PORT = e2ePort("E2E_MOCK_SMTP_PORT", 3004);
export const MOCK_SMTP_HTTP_PORT = e2ePort("E2E_MOCK_SMTP_HTTP_PORT", 3005);
export const MOCK_SMTP_HOST = "host.docker.internal";
