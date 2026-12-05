---
id: ALEP-1
title: "Aleph: error tracking and support routing (our own, not Sentry-dependent)"
status: in_progress
shape: space
touches: [caim, ancana-api]
ask: "Pick aleph's host, provide a Slack webhook and an uptime-monitor account, and agree docs/support-routing.md with the team"
order: 100
tags: [sprint-5-or-6, error-tracking, support, platform, aleph]
archived: false
createdAt: 2026-12-03T17:00:00.000Z
updatedAt: 2026-12-05T00:00:00.000Z
---

## Goal

Know when Caim breaks before an owner writes in, and turn an owner's "I can't get into the portal" (or a photo of the error screen) into the exact failure in one lookup. We own the tracker: **`aleph`** (after Borges's *El Aleph*: a small, quiet point from which you see every tenant, satellite and white-label app at once). Sentry budget approval is slow/uncertain, and owning `aleph` gives multi-tenant blast-radius alerting and unified tracking across `N` Enterprise white-label mobile apps. Sentry (or GlitchTip) is at most an optional raw-envelope forward destination, never the system.

Already built before this card (`caim` `2ada739`, `api` `08052e2`, `8807273`): `lib/errorCode.ts` makes reference codes (`API-` / `RED-` / `WEB-` + 8 chars) and logs each as one `[caim-error] <code> …` line; the owner-portal error screen shows code, date and page and emails the tenant's `support_email`; logins say "our side, not your password" with a code. `logCodedError` is the seam this card plugs into: the screens don't change.

## Done when

Phase 1 acceptance:
- [ ] An outage pings Slack within minutes, from outside our servers.
- [ ] A forced error in `caim` and one in Django each arrive via Sentry Envelopes in `aleph` with `error_code`, `correlation_id`, tenant, person and surface; alert Slack cleanly (grouped, storm-muted, not per occurrence); and are found together by pasting the code in `ancana-backoffice`.
- [ ] Killing the main API/DB doesn't lose `caim`'s error reports (`aleph` runs on an independent host), and logs still keep every code as a backstop.
- [ ] `docs/support-routing.md` written and agreed.

## Where the work lives

- aleph: repo `ancanaliving/aleph`, intake slice `2800ef9`..`4c0f162`.
- caim: reference codes and error screen already on `main` (`2ada739`); Sentry SDK sender, correlation ID in `apiFetch`, console / `/app` error screens, "Report a problem" not started.
- ancana_api: codes already in (`08052e2`, `8807273`); `sentry-sdk[django]` sender and correlation-ID logging/forwarding not started.
- Also spans (no boards for these): `ancana-backoffice` (lookup screen), an external uptime monitor, and later `caim-mobile`, `caim-mobile-operators`, `bursty`, the PPTX FastAPI service (gutenberg) and the Data Engine as senders.
- Kept as one card on purpose (Cesar prefers few cards). Split only if a part ships or gets checked separately (e.g. Phase 2 symbolication + release health when mobile builds need it).

## Plan / milestones

**Phase 1**
- [ ] 1. **External uptime monitor** ("is it down?"), outside our servers (UptimeRobot / Better Stack free tier, or a check on a different host): web, API, DB health and bursty every minute → Slack. Can go first.
- [ ] 2. **`aleph`: headless Rust tenant-aware reliability hub** (`axum` + SQLite WAL + `sentry-types`) on its own small independent host (like `bursty`).
  - [x] Wire protocol: Sentry's `POST /api/{project_id}/envelope/`, so every runtime uses official Sentry SDKs. Own tolerant envelope parser (`sentry-types`' is SDK-side and rejects unknown item types); gzip / deflate / br with a size cap; DSN key from header / query / envelope `dsn`; CORS. Non-`event` items (`session`, `transaction`, …) get `200 OK` and are dropped in v1, so they can be stored later without client changes.
  - [x] Data model behind a thin storage trait over SQLite WAL: `issues` / `issue_tenants` / `occurrences`; grouped by fingerprint (reference codes stripped so they don't split issues) with count, first/last seen, distinct `affected_tenants`; occurrences carry `error_code`, `correlation_id`, `tenant_id`, `surface` (`portal` / `console` / `app` / `mobile-owner` / `mobile-ops` / `api` / `data-engine` …), `app_id`, `release`, `platform`, and denormalised `tenant_name` / `person_email` (never reads the main DB). SDK-retry dedupe.
  - [x] Ingest-time scrubbing of request bodies, auth headers, tokens and passwords.
  - [x] N white-label apps on one intake: all `caim-mobile` builds report into one project tagged `app_id` + `tenant_id`, so a shared bug fingerprints into one issue ("3 apps / 4 tenants") and pre-login crashes on white-label builds still attribute to their tenant. (Data model supports it; no mobile sender yet.)
  - [ ] Tenant-first Slack alerting: page immediately on multi-tenant regressions (≥2 tenants), critical paths (auth/billing), or a resolved issue regressing; auto-mute single-tenant retry storms into one summary; daily digest for low-severity / single-tenant noise.
  - [ ] Internal JSON query API for `ancana-backoffice` (no auth or web UI inside `aleph`).
  - [ ] 60–90 day retention + purge; per-tenant / global volume caps.
  - [ ] Optional raw-envelope forward to Sentry / GlitchTip; `/metrics` for external infra monitoring if needed.
  - [ ] Deploy.
- [ ] 3. **Senders** (official Sentry SDKs pointed at `aleph`):
  - [ ] `caim` (`@sentry/nextjs`): `logCodedError` emits tagged events (`error_code`, `request_id`, `tenant_id`, `surface`, person snapshot) non-blockingly, server logs kept as backstop; the browser error screen reports client-only errors.
  - [ ] `ancana_api` (`sentry-sdk[django]`): async crash reporting, logs as fallback.
  - [ ] Later, same intake: `@sentry/react-native` for `caim-mobile` (Enterprise white-label builds with build-time `tenant_id` + `app_id`) and `caim-mobile-operators`; `bursty` via `sentry-go`; PPTX FastAPI; Data Engine.
- [ ] 4. **One correlation ID across web, API and satellites:** caim stamps `request_id` / `correlation_id` (with W3C `traceparent` / `sentry-trace` alongside `X-Request-ID`) on every `apiFetch` call; Django logs it, attaches it to its Sentry scope and forwards it to `bursty` / the PPTX renderer, so an `API-` code links backend and satellite failures as one incident.
- [ ] 5. **Lookup screen in `ancana-backoffice`:** paste a code (or filter by tenant / `app_id`) → what happened, to whom, where, linked events via `correlation_id`, how often. Internal plumbing, so backoffice, not caim.
- [ ] 6. **Operator → Caim channel:** "Report a problem" in the console's help menu sends the code + context to Caim (until then, email support@ancanaliving.com).
- [ ] 7. **Error screens elsewhere:** console and `/app` get their own error screens on `lib/errorCode.ts`; mobile apps adopt the pattern with a `MOB-` prefix.
- [ ] 8. **Write `docs/support-routing.md`** (content under Decisions) and settle it with the team.

**Phase 2** (follow-up, as mobile releases and Enterprise white-label apps scale; not part of "Done when")
- Symbolication via `getsentry/symbolic`: artifact upload endpoint (from CI / EAS Build), `symcache` / `sourcemapcache` for Next.js `.js.map`, React Native Hermes maps, iOS `.dSYM`, Android ProGuard/R8 `mapping.txt`. Index artifacts by **`debug_id` (UUID)**, with `(app_id, release, dist)` as metadata, so `N` white-label binaries from one commit never collide.
- Per-app and mobile release health: ingest `session` envelopes; backoffice view of crash-free rates by `(app_id, release, platform, tenant_id)`.
- Data Engine / CRM rollups: webhooks or weekly "tenant friction" rollups to HubSpot / Customer.io.
- Optional lightweight APM: tail-sampled `transaction` envelopes (hourly p50/p95 + full span trees only for slow/errored requests), or forward traces to an OTel backend.

## Decisions

- 2026-12-03 (finance tour 2): Build our own error tracking rather than depend on Sentry. Refined the same day to **`aleph`** (Rust + Sentry Envelopes), wrapping battle-tested Sentry crates in a thin satellite.
- 2026-12-03: Don't rebuild centralised logs or infra metrics inside `aleph`: deep-link to logs by `correlation_id`, expose `/metrics` if needed.
- 2026-12-03: **Support routing** (to go in `docs/support-routing.md`):
  - Business questions (fees, weeks, payouts) → the operator. Platform problems (won't load, can't log in, error screens) → Caim.
  - Owners on white-label portals (`app/(owner)/`) and Enterprise white-label mobile apps contact **their operator** (the tenant's `support_email`), never Caim directly.
  - Operators escalate anything with a code to Caim: **support@ancanaliving.com** for now (`PLATFORM_SUPPORT_EMAIL` in `lib/constants.ts`; moves when caimhomes.com mail exists).
  - B2C `/app` users, shared `caim-mobile` users, and console / `caim-mobile-operators` staff contact Caim directly.
  - Ancana is both operator and platform today: keep the roles separate in tools and addresses anyway.

## Waiting on you

- [ ] Where `aleph` runs (its own small independent host, like `bursty`).
- [ ] A Slack incoming webhook / channel for alerts.
- [ ] An uptime-monitor account (UptimeRobot / Better Stack free tier) or a host for an external check.
- [ ] Agree `docs/support-routing.md` with the team once written.

## Rollout

- [ ] Uptime monitor live, pinging web, API, DB health and bursty → Slack.
- [ ] `aleph` deployed on its host; DSNs issued.
- [ ] caim and ancana_api deployed with their Sentry SDK DSNs pointed at `aleph`.
- [ ] Forced error in caim and in Django end to end (alert in Slack, found by code in backoffice).
- [ ] Kill-test: API/DB down, caim errors still land in `aleph`.

## Log

- 2026-12-03: Card created after finance tour 2.
- 2026-12-03: aleph intake slice (`2800ef9`..`4c0f162`): axum server + env config + `/health`, envelope endpoint, scrubbing, SQLite WAL store, fingerprint grouping, retry dedupe. Verified live with `@sentry/node` 11.23.0 and `sentry-python` 3.0.2: the same bug from 2 tenants groups into one issue ("2 tenants"), a web code and the API event share a `correlation_id`, runtime secrets are scrubbed. Recorded envelopes kept as replay tests (33 passing).
- Gotchas for the sender work:
  - Set tags on the **same scope** the error is captured in (`withScope` / `new_scope`); an event captured outside it arrives with no `error_code` / tenant. Matters for `logCodedError`.
  - Locally, `@sentry/node`'s Dedupe integration silently drops an event identical to the previous one (it appears only as a `client_report`). Disable it in test scripts, not in production.
  - The live smoke scripts lived in `/tmp/aleph-smoke` (not kept). To re-record `tests/fixtures`, point an SDK at a capture server and replace `server_name` with a same-length placeholder (Python declares item `length`).
- 2026-12-05: Restructured to the card model v2 template.
