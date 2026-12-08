# ADR-012 — Keep platform-specific knowledge in the private adapters package

**Status:** Accepted

## Context

Platform integrations and providers change independently of the feed pipeline. Putting their names, URL rules, response formats, or special cases in MonitoRSS makes each integration change ripple across services, tests, documentation, and user interfaces. Historical code and specifications already contain such coupling.

## Decision

The private `@synzen/platform-adapters` package owns platform and provider knowledge, including identification, URL handling, configuration, provider requests and response parsing, and platform-specific behavior and tests. MonitoRSS consumes a generic, versioned contract. It passes opaque identities, capabilities, and metadata through without interpreting them as particular platforms or providers.

All new MonitoRSS code, configuration, fixtures, automated and live tests, specifications, and user-facing copy must remain platform-agnostic. Do not hardcode platform or provider names, URL patterns, endpoint paths, vendor payloads, or special-case decisions. User-visible supported-source information, when needed, must come from generic metadata supplied through the private-package boundary. General integration tests exercise the contract with neutral test data; platform-specific scenarios and live provider verification belong in the private package.

MonitoRSS retains responsibility for generic orchestration, authorization, credential handling, scheduling, quotas, rendering, and delivery. Where behavior differs by capability, the private package must expose an appropriate generic capability rather than requiring MonitoRSS to identify a platform. The package remains optional; public builds must still work without it.

Existing platform-specific references are migration debt, not authorization to add more. Preserve their behavior while replacing them through a deliberate migration. Historical documents must not be used as current guidance or extended with integration-specific detail. A new integration should normally require private-package changes and a dependency version update, not a new platform-specific MonitoRSS branch.

## Consequences

Adding or changing an integration is isolated to its owner and its tests. Generic contract changes require coordination and release of the private package. Existing coupled behavior and historical documentation need migration; this decision does not claim that migration is complete.
