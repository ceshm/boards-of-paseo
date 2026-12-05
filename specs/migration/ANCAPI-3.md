---
id: ANCAPI-3
title: "ancana_api hygiene"
status: backlog
shape: grab-bag
order: 2000
tags: [dx, testing, hygiene]
archived: false
createdAt: 2026-11-23T21:58:00.000Z
updatedAt: 2026-12-05T00:00:00.000Z
---

## Goal

A themed batch of repo, test and agent-readiness fixes for `ancana_api`, captured during the 2026-11-23 `AGENTS.md` audit and while verifying other cards. None is an outcome on its own; together they make the repo safer for humans and agents to work in and get the full test suite green.

## Done when

The Plan list is empty, or Cesar closes the card.

## Where the work lives

- ancana_api: nothing started. Pick items off the list on short branches off `master`.

## Plan / milestones

**Testing**
- [ ] **Pre-existing test failures (was ANCAPI-6).** Found on 2026-11-24: 15 failures that also fail on a clean `master` @ `d4493e2` (verified in a throwaway worktree), likely date/clock- or env-sensitive. Find the root cause per group (clock, env keys like Plaid, ordering), fix, and get the full suite green locally and in CI. Rerun `python -m pytest bankfeeds groups lib/mitti` for the current list. As listed on 11-24:
  - `bankfeeds/tests_bank.py` (7): `test_dismiss_for_good_and_pick_a_charge_by_hand`, `test_old_history_is_shown_not_suggested`, `test_the_bank_takes_a_charge_back_and_unlinking_cleans_up`, `test_recurring_charges_are_marked`, `test_without_keys_the_bank_is_unavailable`, `test_signed_webhooks_sync_and_flag_logins`, `test_sandbox_links_go_quiet_when_plaid_switches_to_production`
  - `groups/tests_services.py` (2): `test_majority_by_share_weighs_the_split`, `test_the_rules_stop_a_stay_that_breaks_them`
  - `groups/tests_stay_emails.py` (4): `test_a_request_goes_to_the_holders_who_can_answer`, `test_own_holder_asks_only_the_share_holder`, `test_emails_go_out_in_production_after_commit`, `test_a_stay_nobody_answered_is_confirmed_and_announced`
  - `lib/mitti/tests_sync.py` (1): `TestCursor::test_cursor_advances_and_rewinds_by_a_second`
  - one more in the same run (unnamed).
  - Later runs differ: on 12-04 (ANCAPI-10) the full suite had **7** pre-existing failures: `groups/tests_stay_emails.py` (4), `groups/tests_services.py` (2), `lib/mitti/tests_sync.py` (1); the bankfeeds ones no longer appeared.
- [ ] **Revisit pytest discovery (`pytest.ini`):** `python_files = tests.py tests_*.py` exists only to avoid collecting the root scratch scripts `test_parser_debug.py` and `test_simple_parser.py`. Remove or relocate them so standard `test_*.py` discovery works too (tests named `test_foo.py` are never silently skipped).
- [ ] **Harden the `--no-migrations` + `conftest.py` shim:** pre-tenancy migrations can't replay from scratch, so raw SQL triggers/extensions in new migrations must be duplicated into `conftest.py`. Long term a squashed/reset migration baseline, or a CI check that `bookkeeping/sql.py` / raw SQL migrations stay aligned with `conftest.py`. (Related: a migrate from an empty DB stops at `tenancy.0010`, the django-q `Schedule`, as noted on several finance cards.)

**Environment and settings**
- [ ] **Unify local env loading (`env.sh` vs `.env`):** `AGENTS.md` documents `source ./env.sh`; `.env.sample` documents `cp .env.sample .env` + `set -a; source .env; set +a`. Pick one (or have `env.sh` source `.env`) and align `.env.sample` + `AGENTS.md`.
- [ ] **Remove the hardcoded production Sentry DSN fallback (`ancana_api/settings.py`):** leaving `SENTRY_DSN` unset silently reports local/CI errors to the production Sentry project unless `SENTRY_DSN=''` is exported. Default to `''`; prod supplies it via env.
- [ ] **Keep `prod-env.sh` out of the working tree:** it's gitignored but sits next to `env.sh`, so an accidental `source ./prod-env.sh` (human or agent) is a real risk, especially since `ENV_NAME=production` enables live outbound owner emails. Move production env files outside the checkout (or into a secrets manager).
- [ ] **Decouple `TEST_DATABASE_DATA` from non-test boot (`ancana_api/settings.py`):** `ANCANA_TEST_DB_*` are read with `os.environ[...]` at import time even for `runserver` / production workers. Use `.get(...)` defaults or read them only when testing.
- [ ] **Revisit the `DEBUG = True` default (`ancana_api/settings.py`):** drive it from an env var (`DJANGO_DEBUG`) with a safe production default. Possibly already done: `docs/release-plan-2026-12.md` (caim) says DEBUG is off in prod unless `DJANGO_DEBUG=1` since commit `aa253f7`. Verify and tick.
- [ ] **Review the default `PAGE_SIZE = 3` (`settings.py`, `ancana_api/pagination.py`):** check whether legacy clients depend on it, or move remaining endpoints to explicit pagination classes.

**Architecture and repo hygiene**
- [ ] **Add missing apps to OpenAPI `tag_groups` (`ancana_api/urls.py`):** `realtime`, `conversations`, `groups`, `bankfeeds` are on `router` but not in `tag_groups`.
- [ ] **Audit and retire legacy `admin.py` files:** the team rule is *never use Django admin*, yet `access/admin.py`, `comms/admin.py`, `conversations/admin.py`, `lib/audit/admin.py`, `statements/admin.py`, `tenancy/admin.py` remain, with `django.contrib.admin` in `INSTALLED_APPS` / `urls.py`. Delete or mark deprecated.
- [ ] **Clean up stale `.claude/worktrees/`:** four September 2026 worktrees (`env-sh-from-example-d1b74b`, `pathfinder-health`, `property-calendar-demo-seed`, `week-exchange-e2e`) duplicate the repo, pollute grep and can trick agents into editing stale copies. `git worktree remove` / `prune`. (Since then the merged `claude/caim-{11,31,32,21}-…` worktrees were added; their deletion waits on Cesar in CAIM-11.)
- [ ] **Decide the fate of legacy `nbdev` artifacts:** `readme.md` (autogenerated, outdated), `settings.ini`, `setup.py`, `MANIFEST.in`, `ancana/`, `nbs/`, `_docs/`, deactivated `.github/workflows/{test,deploy}.yaml`. If nbdev is retired, archive them and replace `readme.md` with a real README (or point it at `AGENTS.md`).
- [ ] **Clarify `package.json` (`mjml`):** if still used to compile email templates, add the build script to `package.json` and `AGENTS.md`; if not, remove it.
- [ ] *(optional)* **README for the groups / realtime stack:** once `groups/`, `conversations/`, `realtime/`, `bankfeeds/` settle, a short README on how they connect to `caim/app/(app)/` and `bursty`.

## Decisions

- 2026-11-24: The 15 failing tests are unrelated to the Obrist work (they fail on clean `master`); tracked here rather than blocking OBRI-3.

## Waiting on you

(nothing)

## Rollout

- [ ] Items touching production settings (Sentry DSN default, `DEBUG`, `prod-env.sh` location) need the production env checked at deploy: `SENTRY_DSN` set, `DJANGO_DEBUG` not set.

## Log

- 2026-11-23: Captured during the `AGENTS.md` audit.
- 2026-11-24: ANCAPI-6 opened for the 15 pre-existing test failures found while verifying ANCAPI-4.
- 2026-12-05: Merged ANCAPI-6 into this card as a grab-bag (card model v2).
