---
id: CAIM-5
title: "Dec 1 books cutover"
status: release
shape: space
touches: [ancana-api]
order: 1000
tags: [sprint-1, finance]
archived: false
createdAt: 2026-11-25T19:26:00.000Z
updatedAt: 2026-12-05T00:00:00.000Z
---

## Goal

Ancana's live double-entry books start operating on **2026-12-01** cleanly from opening balances, building on the already-deployed `shared-use-stage-1` books reset. Audited figures will be unreliable through a turbulent 3–6 month transition (Cesar, 11-25), so correcting an opening must be smooth and frequent-use during that window, and rare afterwards.

Reference: `docs/books-reset-runbook.md` ("Follow-up deploy: opening corrections (CAIM-5)", "Tell ops"), `docs/shared-use-data-model.md` (§0, §7.4–7.5), `docs/finance-core-design.md` (§0, §12), `docs/release-plan-2026-12.md` (Release 1).

## Done when

- [x] Voiding (or marking uncollectible) a pre-start invoice after its property's opening is posted lowers that party's opening fees owed.
- [x] The opening preview shows "paid with no payment recorded" as a count per property with an expandable list.
- [x] Properties with owners or invoices but no finance settings are visible in the control room.
- [x] Opening corrections: each correction is its own entry, correctable from a caim screen per property, shown on owners' statements as a labelled line.
- [x] Toured in finance tour 1 and merged (`release-1-finance-ops`: ancana_api `adedff6`, caim `0eabbd4`). No explicit "accepted" is recorded on the card; the move to `release` assumes it.
- [ ] Live in production with every property's opening posted (Rollout below).

## Where the work lives

- Merged. Ships as **release 1**, tag `release-1-finance-ops` in both repos (ancana_api `adedff6`, caim `0eabbd4`). Tags are local until pushed.
- Originally ancana_api worktree `../ancana_api-caim5`, branch `caim-5-opening-corrections` (migration `bookkeeping 0021_opening_corrections`); caim on `main`. The `ancana_api-caim5` worktree still exists in `fullstack-env/` and can be removed when Cesar says so.
- Key files: `OpeningCorrections.tsx` (caim), `tests_opening_corrections.py`, migration 0021 (`OpeningBalance.invoices`, `OpeningCorrection`).
- Rehearsal scratch DB: `caim5_scratch` (prod dump copy). Run the API with `ANCANA_DB_NAME=caim5_scratch` on :8001 and caim with `ANCANA_API_URL=http://127.0.0.1:8001 npx next dev -p 3002`; login `caim5-qa@ancana.test` / `caim5-scratch-only` (scratch only).

## Plan / milestones

- [x] Void gap: void / uncollectible of a carried invoice lowers the opening fees owed.
- [x] Back-dated invoices issued after the opening get booked on the start (13 back-dated invoices found in history).
- [x] Opening corrections: model, endpoints, screen, owners' statement line.
- [x] Quieter paid-unrecorded list (count + expandable).
- [x] "Not on the books": no code needed, the control room already lists B-102 / UAVI 202 / Demo Unit as "Not on the books → Add finance settings".
- [x] Console strings in en + es; runbook updated.
- [x] Rehearsed on `caim5_scratch` (Bolongo 508): opening carried 2 invoices and recorded 86 as settled; voiding a carried one took 12,400 off its owner's fees owed; two corrections (one through the UI) landed on 12-01; `verify_books` clean. UAVI 202's path through the screens rehearsed clean.

## Decisions

- 2026-11-25: **No "carried invoice" flag is needed (P9 already handled).** `book_invoice` never books an invoice from before the books start, and a payment after the start applied to one is booked against the opening fees owed (`allocation_on_books`; `tests_payments.py:248`; the Stripe card webhook takes the same path). Docs corrected.
- 2026-11-25: The original `opening_balance` entry is never edited. Each correction is its own entry (`opening_balance.corrected`) posting only per-party differences against the opening equity account, with a required reason, the source file and who did it.
- 2026-11-25: Corrections are dated Dec 1 while December is open; once a month is closed, rule I3 moves them to the first open month. Closed months and sent statements are never rewritten.
- 2026-11-25: Correctable from the audit: expense balance, rental earnings, reserve, cash; parties can be added. Fees owed and credit come from invoices and payments, so they're fixed by fixing those (hence the void gap).
- 2026-11-25 (Cesar): Owners' statements show each correction as "Corrección de saldo inicial: +X"; the reason stays internal.
- 2026-11-25: Per-property live date / shadow run dropped: every property starts 12-01.
- 2026-11-25: **UAVI 202** (active, 12/12 fractions owned, billed monthly through Oct, 2 open) comes on the books Dec 1 through the screens, because `reset_books_start` refuses on a non-empty ledger. **Anera B-102** (no billing since March, 9 open) is paused by ops: skip. **Demo Unit**: skip. B2C groups Casa Blancs and Familia Hernandez start 2026-11-01 by design.
- 2026-11-25 (Cesar): Cesar loads every opening and correction personally. The ops briefing covers only what changes for them.

## Waiting on you

(No `ask`: everything left is rollout, which is the human's turn by definition in `release`.)

- [ ] Confirm this card is accepted (the migration moves it to `release` on that assumption; if not, it stays `in_progress`).
- [ ] OK to remove the `ancana_api-caim5` worktree.

## Rollout

Order: back up the DB → API → `python manage.py migrate` → caim → smoke test. **Never set `BOOKS_RESET`.** Must be live **before any opening balance is posted**, so every opening records the invoices it carries.

- [ ] Push and deploy `release-1-finance-ops` (ancana_api `adedff6`, caim `0eabbd4`); migrations `bookkeeping 0021_opening_corrections` and `0022_setup_deferral` (plain `migrate`).
- [ ] `DEBUG` is now off in prod unless `DJANGO_DEBUG=1` (commit `aa253f7`): prod must **not** set `DJANGO_DEBUG`; check the API answers on its real hostnames and any page that served static files still does.
- [ ] Smoke test: console → Finanzas loads; one property → setup wizard; Pagos shows the queue; Revisiones → Revisar ahora runs.
- [ ] Confirm the production Stripe webhook endpoint is subscribed to `invoice.paid`, `invoice.payment_succeeded`, `invoice.voided`, `invoice.marked_uncollectible`, `charge.refunded`, `charge.dispute.created` and the cash balance events (an agent can check read-only via the Stripe API if keys are available). CAIM-11's rollout later adds `invoice_payment.*`.
- [ ] Ops briefing ("Tell ops" in the runbook): November's shadow books are gone; books start 2026-12-01; money before 12-01 is part of the opening; confirm unsold-fraction holders per property (Ancana vs developer).
- [ ] Finance settings per property, then openings as of 2026-12-01 (Nov 30 balances) once ops confirms each owner's figures. Cesar loads them.
- [ ] UAVI 202: finance settings from 2026-12-01 with its real fees → owners on the books (all 12 fractions owned) → load its opening.
- [ ] `verify_books` clean after the openings.

## Log

- 2026-11-25: Facts checked on code + a fresh prod dump: pre-Dec-1 open invoices on the 7 properties: 57, ≈559k MXN, none partly paid, none without a party, none uncollectible. 609 pre-Dec-1 invoices are paid with no `Payment` row (the reset wiped them); the opening counts them as settled and the preview lists each.
- 2026-11-25: Built (uncommitted at the time). Tests: ancana_api bookkeeping + parties + accounting 303 passed (10 new); caim `npm test` 346 passed, lint clean on touched files, build ok. Rehearsed on `caim5_scratch`. Planned deploy window ~11-28, before 12-01.
- 2026-11-26/27: Walked in finance tour 1 (night session, `docs/finance-tour/REPORT.md`).
- 2026-12-04: Release plan puts CAIM-5 in release 1; it records prod as still on ancana_api `7d36131` (11-24) and caim `5e7f0f0` (11-19), i.e. not yet deployed.
- 2026-12-05: Moved to `release` (card model v2), pending Cesar's confirmation that it is accepted.
