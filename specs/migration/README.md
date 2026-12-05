# Card migration draft (card model v2)

Status: **applied** · 2026-12-05 (merged-away cards set to `status: done`, `archived: true`)

Proposed new card files for the "Migration of existing cards" table in `../card-model-v2.md`. Each file here is the exact on-disk content proposed for `~/.paseo-boards/<board>/cards/<ID>.md`. Nothing under `~/.paseo-boards` has been changed. Every row needs Cesar's OK before it is applied.

| File | Home board | Replaces |
|---|---|---|
| `CAIM-11.md` | caim | CAIM-11 (survivor), CAIM-21, CAIM-31, CAIM-32, ANCAPI-9 |
| `OBRI-3.md` | obrist | OBRI-3 (survivor), ANCAPI-4, GUTE-1 |
| `CAIM-40.md` | caim | CAIM-40 (survivor), ANCAPI-10 |
| `CAIM-5.md` | caim | CAIM-5 (restructured) |
| `ANCAPI-3.md` | ancana-api | ANCAPI-3 (survivor), ANCAPI-6 |
| `ALEP-1.md` | aleph | ALEP-1 (restructured) |

## Every source card and its fate

| Card | Board | Status now | Archived now | Fate | Status after |
|---|---|---|---|---|---|
| CAIM-11 | caim | review | no | **Survivor**: "Owner statements & finance automation" | in_progress, ask = walk finance tour 2 |
| CAIM-21 | caim | review | no | Merged into CAIM-11 (Stripe decisions + audit summary → Decisions; E2E → Log) | archived |
| CAIM-31 | caim | review | no | Merged into CAIM-11 | archived |
| CAIM-32 | caim | review | no | Merged into CAIM-11 (its deploy notes → Rollout) | archived |
| ANCAPI-9 | ancana-api | todo | no | Merged into CAIM-11 as its **Rollout** section | archived |
| OBRI-3 | obrist | review | no | **Survivor**: "Obrist M1: brochure shadow mode", touches ancana-api + gutenberg | in_progress, ask = review + service-user role + OK commit/merge |
| ANCAPI-4 | ancana-api | review | no | Merged into OBRI-3 | archived |
| GUTE-1 | gutenberg | review | no | Merged into OBRI-3 | archived |
| CAIM-40 | caim | review | no | **Survivor**: "Console navigation + Homes at-a-glance", touches ancana-api | in_progress, ask = visual check + "partes"/"fracciones" + OK push |
| ANCAPI-10 | ancana-api | review | no | Merged into CAIM-40 | archived |
| CAIM-5 | caim | review | no | **Restructured**: "Dec 1 books cutover", Rollout = release 1 steps | release (if Cesar confirms it's accepted) |
| CAIM-27 | caim | review | **yes** | Status change only | done (stays archived) |
| CAIM-28 | caim | review | **yes** | Status change only | done (stays archived) |
| CAIM-29 | caim | review | **yes** | Status change only | done (stays archived) |
| CAIM-30 | caim | review | **yes** | Status change only; its open ops question (which reserve number, "marcar como apartado") moves to CAIM-11 → Waiting on you | done (stays archived) |
| CAIM-9 | caim | backlog | **yes** | Status change only (already folded into CAIM-7 on 11-26) | done (stays archived) |
| ANCAPI-3 | ancana-api | backlog | no | **Survivor**: "ancana_api hygiene", `shape: grab-bag` | backlog |
| ANCAPI-6 | ancana-api | backlog | no | Merged into ANCAPI-3 as one checklist item | archived |
| ALEP-1 | aleph | in_progress | no | **Restructured** to the template, touches caim + ancana-api | in_progress, ask = host / Slack webhook / uptime account / support-routing agreement |
| every other card | all | — | — | Unchanged | unchanged |

How merged cards are archived (per the spec's merging rule): `archived: true`, a first body line `> Merged into <ID> on 2026-12-05 (card model v2).`, body otherwise kept. The spec doesn't say what `status` a merged card gets; this draft leaves it as is (legacy `review` then reads as in_progress, `ANCAPI-9` stays todo, `ANCAPI-6` backlog). Setting them to `done` would be wrong (not live); an alternative is to leave them alone entirely since archived cards are hidden. **Decide before applying.**

### The legacy `review` alias

Any card still saying `status: review` is read as `in_progress` by the new parser, so nothing is lost before or without this migration. **In practice there is no "other" review card.** The cards on disk with `status: review` (archived ones included) are:

- caim (10): CAIM-5, 11, 21, 27, 28, 29, 30, 31, 32, 40
- ancana-api (2): ANCAPI-4, ANCAPI-10
- gutenberg (1): GUTE-1
- obrist (1): OBRI-3

That is **14**, every one covered by a row above. (The spec's "Why" says 15; either a card left review since it was written or the count is off by one.) After this migration no card on disk has `status: review`, so the alias only matters for cards written later by agents still on the old prompt.

## Contradictions and judgement calls found in the sources

1. **ANCAPI-4's state vs the plan.** The card (11-24) says the ancana_api work is *uncommitted*; the plan says it's on local branch `obrist-render-webhook` @ `f68d55b`, 1 ahead / ~51 behind `master`. The OBRI-3 draft uses the plan's (newer) state and notes the difference. Not verified here (git was off-limits).
2. **Finance tour 2: started or not?** `TOUR-2-HANDOFF.md` (12-02) says "not started yet". ALEP-1 says its approach was "decided in finance tour 2 (2026-12-03)", and `release-plan-2026-12.md` (12-04) lists release 3 as "tour 2 (today)". Tour 2 may be partly walked, so CAIM-11's `ask` ("walk finance tour 2") may need to say "finish".
3. **CAIM-5 acceptance and deploy.** The card has no explicit "accepted"; it was walked in finance tour 1 and is in tag `release-1-finance-ops`, so the draft moves it to `release` with a "confirm accepted" line. The release plan (12-04) records prod still on ancana_api `7d36131` (11-24) / caim `5e7f0f0` (11-19): release 1 was **not deployed by Dec 1**, despite the card's ~11-28 deploy window and the rule "live before any opening is posted". The spec's Rollout list (migration 0021, webhooks, openings, UAVI 202) is extended with what release 1 also carries: migration `0022_setup_deferral`, the `DEBUG`-off change (`aa253f7`), smoke test, ops briefing, `verify_books`.
4. **CAIM-27..30 and CAIM-9 are already archived** (27–30 with `status: review`, 9 with `backlog`). The migration only fixes their status to `done`. CAIM-30's open question was never answered; it moves to CAIM-11.
5. **ANCAPI-6's failure list is stale.** It lists 15 failures (incl. 7 in `bankfeeds`); ANCAPI-10's full run on 12-04 shows 7 (groups 4+2, mitti 1), CAIM-21's run shows 1 (mitti). Kept the old list in ANCAPI-3 with the newer counts beside it.
6. **ANCAPI-3's `DEBUG = True` item may be done**: the release plan says DEBUG is off in prod unless `DJANGO_DEBUG=1` since `aa253f7`. Left unticked with a "verify" note.
7. **ANCAPI-9 is slightly out of date**: its pre-deploy check names branch commits (`ed9630a`, `5eda892`) that are now superseded by the merge (`447a735`, `4653d53`), and its field list for migration 0032 (`stripe_sync`, `stripe_sync_attempts` …) differs from CAIM-21's rule 3. The Rollout section uses the merged state and the release plan's wording.
8. **CAIM-21's proposed rule 4 (re-issue the Stripe invoice on Quitar) was never built**: Cesar's 12-01 decision (lock Quitar after sync) replaced it. The draft records the decision, not the rule.
9. **Unpushed `main`.** CAIM-40 is merged on caim `main`, 17 ahead of origin; CAIM-11's stack was merged on the same `main` on 12-02 and was local then. If both are still unpushed, CAIM-40's "OK the push" also pushes CAIM-11's not-yet-toured code (they're one line of commits, per the release plan). Flagged on CAIM-40; not verified.
10. **ALEP-1 spans more than `touches` can say**: ancana-backoffice, the uptime monitor, and later caim-mobile / bursty / gutenberg have no boards (or aren't touched yet). Listed under "Where the work lives" instead.
11. **Tags.** Kept every source tag, deduped. CAIM-40 inherits ANCAPI-10's `caim-40` tag, which is redundant on CAIM-40 itself; drop it if you prefer.
12. **Condensing.** Full detail that was summarised rather than copied: CAIM-21's 22-row audit table and Stripe test-mode findings, and the per-part scratch-DB run commands. Archived CAIM-21/31/32 keep them verbatim; the survivor points there.
