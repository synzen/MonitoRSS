# Premium feed policy

The authoritative default policy is `services/backend-api/src/shared/premium-feed-policy.json`. It defines personal allowances, the workspace capacity ladder, and the default refresh-rate floors. Account and workspace benefits still determine the applicable plan, including legacy subscription and dormant-workspace handling.

After changing the policy, run the following from the repository root, replacing the path with the landing-page checkout being updated:

```sh
node services/backend-api/scripts/sync-premium-feed-policy.cjs --landing <landing-page-checkout>
node services/backend-api/scripts/sync-premium-feed-policy.cjs --check --landing <landing-page-checkout>
```

Commit the generated client and landing-page JSON snapshots with their respective changes. The backend and client builds reject an out-of-date client snapshot. The landing page is an independently deployed repository, so its snapshot must be updated and checked as part of the same release.

`BACKEND_API_PREMIUM_FEEDS_MIN_REFRESH_RATE_SECONDS` can override the provider floor for a deployment. The application reads the configured floor from `/api/v1/subscription-products/premium-feed-policy` when displaying plan rates. The landing-page snapshot advertises the policy's default and does not read deployment-specific environment overrides.
