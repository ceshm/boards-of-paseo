---
id: CAIM-11
title: "Owner statements & finance automation"
status: in_progress
shape: space
touches: [ancana-api]
ask: "Walk finance tour 2 (caim/docs/finance-tour/TOUR-2-HANDOFF.md), then accept or send back"
order: 1100
tags: [sprint-2, b2b, finance, statements, stripe]
archived: false
createdAt: 2026-11-27T01:00:00.000Z
updatedAt: 2026-12-05T00:00:00.000Z
---

## Goal

Statements closed in Caim reach owners, and the monthly finance chores run themselves. The owner portal shows each owner's frozen statements and a live balance per property, and lets them pay fees from rental earnings or ask for a payout. Statements go out as the PDF/Excel files owners and developers already know, plus developer statements and a reserve section. The billing cycle, expense digest, close reminders and ops alerts run on a schedule. Whenever money is applied to an invoice in Caim, fully or partly, Stripe shows the same amount left: nothing is counted twice, and any disagreement shows up in Revisiones before an owner notices it.

Deadline: December closes in early January, and owners must see those statements (found in the CAIM-10 tour, 11-29). Part of the Sprint 2 rework (see `CAIM-6`). Released as **release 3** (`release-3-owner`) in `caim/docs/release-plan-2026-12.md`.

Reference: `docs/finance-core-design.md` §12 Phase 5b; `docs/ceo-lovable-app-overview.md` §8 rule 11 ("Statement Excel format is sacred"). Lovable sources (in `../ancana-ops-platform`): `src/utils/generateStatementPDF.ts`, `generateStatementXLSX.ts`, `src/lib/developerStatement*.ts`, `src/lib/reserveStatementSection.ts`, `src/lib/currentBalance.ts`, `src/pages/OwnerStatements.tsx`, Lovable plan `automatizar-el-ciclo-mensual-de-facturación-*` (2026-08-26), `send-notifications` digest. Stripe docs: [partial payments](https://docs.stripe.com/invoicing/partial-payments), [bank transfers for invoices](https://docs.stripe.com/invoicing/bank-transfer), [cash balance reconciliation](https://docs.stripe.com/payments/customer-balance/reconciliation), [payment application](https://docs.stripe.com/invoicing/apply-payments).

## Done when

**Statements and balances (was CAIM-11)**
- [ ] Close a property month in the console → the owner sees the statement in the portal (Finanzas → Estados de cuenta), and Saldo shows the same numbers as the owner's party page in the console.
- [ ] Saldo → "Pagar cuotas con mis rentas" lowers fees owed by the amount; "Solicitar un retiro" shows under Por hacer and Pagos de renta; ops Pagar (date + reference) → the owner sees it paid, rentals down by the amount; Rechazar needs a reason.

**Statement files (was CAIM-31)**
- [ ] One statement downloads as PDF and Excel, and the month as ZIP / workbook; the Excel matches a Lovable export (`scratch/caim31/compare_xlsx.py`).
- [ ] The developer statement for a property with unsold fractions: opening + charges − payments = closing.
- [ ] The reserve section matches the property's reserve report.
- [ ] "Enviar al dueño" sends PDF + Excel and records "Enviado a … el …"; the owner downloads both from the portal.

**Automation (was CAIM-32)**
- [ ] Finanzas → ⋯ → Automatización (now `/operator/settings/automation`): the four rows switch on/off; a preview day after the send day is refused.
- [ ] Ticks for the 20th / 22nd / 25th: preview + Slack summary; reminder only for unapproved properties; only approved properties' invoices issued; a second run the same day does nothing.
- [ ] The 2nd / 17th digest email lists spend per property; closing a month gives "Mes cerrado" in Historial (Slack in production).

**Stripe partial payments (was CAIM-21)**
- [ ] For each scenario in the audit table, Caim's invoice page and the Stripe Dashboard show the same amount remaining (Caim's invoice page shows Stripe's amount left next to Caim's amount due).
- [ ] Replaying each webhook allocates nothing twice.
- [ ] Quitar before sync: both sides return to the start. After sync: refused by the API and disabled in Caim with an explanation.
- [ ] The drift check stays clean after synced scenarios, flags planted mismatches (`amount_remaining`, `unsynced`, `cash_balance`), and **Sincronizar con Stripe** in Revisiones clears them.

**Live**
- [ ] Every Rollout item below is ticked.

## Where the work lives

- caim: merged into `main` on 2026-12-02 (`4653d53`), then a UI pass to the console conventions (`bf14d9e`). **Local, not pushed** as of the 12-02 handoff (caim `main` was 17 commits ahead of origin in the 12-05 sweep; see CAIM-40).
- ancana_api: merged into `master` on 2026-12-02 (`447a735`). Local, not pushed.
- Original stacked branches, all merged and deletable when Cesar says so: `claude/caim-11-owner-statements` (api `b8e12a0`, caim `01cf7fa`) → `claude/caim-31-statement-files` (api `f19b97b`, caim `b4082f7`) → `claude/caim-32-finance-automation` (api `fa9b8ee`, caim `250cd09`) → `claude/caim-21-stripe-partials` (api `ed9630a`, caim `5eda892`). Worktrees under `<repo>/.claude/worktrees/caim-{11,31,32,21}-…`.
- Migrations: `bookkeeping` 0028 (payout requests), 0029 (statement emails), 0030 + 0031 (automation models + hourly schedule), 0032 (Stripe partial payments); `stripe` 0012.
- Main code: `bookkeeping/owner_portal.py`, `statement_files.py`, `statement_emails.py`, `automation.py`, `stripe_payments.py`, `stripe_events.py`, `drift.py`, `checks.py`; `accounting/stripe_sync.py`; `lib/stripe/models.py`. caim: `app/(owner)/` Finanzas (Saldo, Estados de cuenta, `components/owner/finances/CaimStatementDetail.tsx`), console Pagos de renta, Cierre de mes "Descargar ▾", statement page, Automatización, Revisiones, invoice page, `components/operator/finances/books/PaymentActions.tsx`, `lib/bookkeepingActions.ts`, BFF file routes `app/api/operator/finances/statements/…`, `app/api/owner/statements/…`.
- Docs: `finance-rules.md` §3.10, §3.15, §3.16, §4, §5; `finance-core-design.md` §7.4, §10.3, status + scheduling note; `owners-api-contract.md`.
- Tour stack: API :8002 + web :3002 on scratch DB `caim_review_tour` (login `caim5-qa@ancana.test` / `caim5-scratch-only`); migrations 0028–0032 and `stripe` 0012 applied. Seeded: pending payout request from Carlos (party 3, Bolongo 215, $20,000 > his $17,432 rental balance); closed month Vista al Río 6 · Sept 2026 (statement 11). Never run `qcluster` on it.
- Older per-part scratch DBs (still usable): `caim11_scratch` (:8021/:3011), `caim31_scratch` (:8031/:3031), `caim32_scratch` (:8032/:3032), `caim21_scratch` (:8021/:3021), setup scripts and `env.sh` in `fullstack-env/scratch/caim{11,31,32,21}/`. Scratch logins: console `andres@ancanaliving.com`, owners `kevinvillarraga@gmail.com`, `pavelcarrillo2000@yahoo.com.mx`, password `caim11-scratch`.
- Evidence: screenshots in `scratch/caim{11,31,21}/shots/`, `scratch/caim32/` (shots, `cycle-*.txt`, `slack.txt`, `emails/`); file samples in `scratch/caim31/samples/` (incl. Lovable output for comparison).

## Plan / milestones

- [x] Owner statements endpoint, owner account / pay-from-rental / payout-request API, console payout queue, portal Saldo + Estados de cuenta, Home "Tu saldo" tile (CAIM-11)
- [x] Statement files: owner Excel + PDF, developer PDF, month ZIP / workbook, developer ZIP, manual send, portal downloads, reserve section (CAIM-31)
- [x] Finance automation: hourly tick, billing cycle, expense digest, close reminders, ops alerts, console settings + history (CAIM-32)
- [x] Stripe partial payments: audit, rules, per-allocation sync, webhooks, drift kinds, Revisiones sync, refund guard, pinned API version (CAIM-21)
- [x] Full Stripe test-mode E2E of every audit scenario (CAIM-21)
- [x] Merge the stack into `main` / `master` (12-02) and UI pass to console conventions
- [ ] Finance tour 2 with Cesar, fixing friction on `main` (see Waiting on you)
- [ ] Tour leftovers, if wanted: explanatory subtitles on Cierre de mes and Pagos de renta; hand-built header on `/operator/finances/payments/[id]`
- [ ] Push `main` / `master`, tag `release-3-owner`

## Decisions

**Statements and balances (CAIM-11)**
- 2026-12-01: One endpoint for both kinds (`/v1/owner-statements/my-statements/`). A Caim statement replaces the old one for the same property, owner and month. Caim rows get `id = -statement_id` so ids never collide and stay numeric. `caim-mobile` doesn't read `my-statements` (checked), so only caim and the legacy web app are affected; both keep working.
- 2026-12-01: Old-shape mapping: `expense_balance` initial/final = the statement's expense balance; fee invoices are `DEPOSIT` lines; rentals go to `str_rental_json`. Major units there; `content` keeps minor units.
- 2026-12-01: Portal balances = exactly the console's party numbers (same function, `balances.party_balances`), as of today. Shown only where Caim keeps the books (`on_books`); elsewhere no Saldo tab or tile.
- 2026-12-01: Payouts are for **rental earnings only** (an expense-balance surplus is refunded at the fee review, by ops). Asking posts nothing; approving records a `rental_payout` movement ("Retiro de rentas") on the paid date with the reference; reject needs a reason. One pending request per owner and property, up to what they can draw today; while pending its amount is set aside. Approve uses `move_balance`.
- 2026-12-01: "Pay fees from rental" pays every open invoice oldest-first with all usable rental (API accepts `invoice`, UI doesn't offer it). Stripe is told through the existing out-of-band task.
- 2026-12-01: No emails or Slack on a payout request from the portal itself; ops see it in Por hacer (the Slack alert comes from automation, below).

**Statement files (CAIM-31)**
- 2026-12-01: PDFs with **fpdf2** (new requirement, pure Python). Header = operator's brand name as text; footer = Facturama issuer name + RFC when connected, else the brand.
- 2026-12-01: Excel checked cell for cell against Lovable's `generateStatementXLSX.ts` on the same data: all 172 cells match. Deliberate differences: G5 has no "(code)"; a "Resumen de la Cuenta / Ingresos por Renta / Fondo de Reserva (propiedad)" block under the totals. Fee invoices are "Depósito Propietario". "Saldo de Rentas" never appears (rentals pay fees owed, not the expense balance).
- 2026-12-01: PDF follows Lovable, except: the security-deposit box becomes fees owed + net balance (red/green); no Código column (owners don't read codes, CAIM-10); no "Adeudo por período" or annual rentals block (not in the frozen content).
- 2026-12-01: Developer statement = the inventory holder's statement read as debt (opening = −expense opening; coded line = charge; codeless credit = payment); refuses to render unless opening + charges − payments = closing. Never emailed; not in the owners' ZIP/workbook.
- 2026-12-01: Reserve section is informative only and matches `reports.reserve`.
- 2026-12-01: Send is per statement only (no bulk send). Owner emails stay manual.
- 2026-12-01: Default English movement labels now read in Spanish ("Pago recibido · {reference}"); files translate older statements too. Statements issued before CAIM-31 get the new fields only in files (`closing.complete_content`), not on screen.

**Automation (CAIM-32)**
- 2026-12-01: "Approved" = the property's `BillingRun` for the month approved in the console. The 25th only issues approved runs, never approves. A property whose holders are all billed needs no approval.
- 2026-12-01: One hourly django-q tick, steps keyed by month or day: catch-up after an outage, never twice (`AutomationRun` unique `(operator, key)`). A missed send day is caught up for **2 days** only.
- 2026-12-01: Everything **off by default** except team alerts. Days configurable per operator in the console, no CLI config.
- 2026-12-01: Slack in Spanish, with console links; only the platform owner posts (`send_ops_slack`); other operators' runs are recorded ("Solo aquí"). Skipped when `SLACK_BOT_TOKEN` is blank.
- 2026-12-01: Digest recipients: listed addresses, else the operator's active admins + finance staff; sent from the operator's sender, gated by `delivery_allowed()`.
- 2026-12-01: Close reminders list **complete** months still open (Caim closes a month after it ends), not the current month.
- 2026-12-01: Nothing here emails an owner (Lovable turned automatic owner emails off on 10-06). Lovable's last-day escalation email to Andrés became a `<!channel>` Slack mention. Statement sends are synchronous, so they are not in the stuck-email sweep.

**Stripe partial payments (CAIM-21)**
- 2026-12-01: Audit basis (full 22-row scenario table and the test-mode findings stay on archived CAIM-21): Stripe only heard about **full** settlement (`paid_out_of_band`), so every partial was invisible to it and hand-applied SPEI money stayed in the cash balance (double money). Tried in test mode: partial payments from outside money work and are GA (Payment Records); an invoice's own PaymentIntent refuses a partial cash-balance apply, a separate PaymentIntent works; `detach_payment` is preview-only, a Payment Record can't be detached, and an invoice with paid payments can't be voided or revised.
- 2026-12-01 (Cesar): **Quitar is locked once a payment has synced to Stripe.** After sync the button is disabled with a short explanation and a wrong application is corrected by hand. Re-issuing the Stripe invoice (proposed rule 4) is **not built**; only if owners/ops ask for it.
- 2026-12-01: Outside money (cash, bank transfer, other, rental earnings, surplus, opening carries) → one Stripe Payment Record per allocation (`report_payment` + `attach_payment`), channel label in Spanish. `paid_out_of_band` stays only for invoices paid before allocations existed. Records, not credit notes ("nota de crédito" is a fiscal term in Mexico).
- 2026-12-01: Stripe money (SPEI in the cash balance) → one `customer_balance` PaymentIntent per allocation, `apply_customer_balance`, `attach_payment`. `match_transfer` now allocates then syncs (one path); `pay_with_balance` and the 2019 `invoice.payment_intent` dependency go away. A refused sync is marked unsynced and shows in Revisiones; no blind retries.
- 2026-12-01: Idempotency: sync fields on `PaymentAllocation`, `Idempotency-Key` per step (`caim-alloc-<id>-pi|-apply|-record|-attach`); webhooks recognise Caim's own allocations (`caim_allocation_id` metadata); new `invoice_payment.paid` / `.detached` handlers; webhook-made allocations are never written back.
- 2026-12-01: Void stays refused while anything is applied; `stripe_sync.void` maps Stripe's "paid payments" error to `IssueRefused`. Caim's refund form refuses `stripe_card` / `stripe_transfer` payments ("refund it in Stripe").
- 2026-12-01: Drift compares `amount_remaining` vs `amount_due`, `amount_paid` vs allocated at any status, cash balance vs unallocated `stripe_transfer` money, and lists sync errors / allocations unsynced after an hour. One fix button, "Sincronizar con Stripe", also does the one-off backfill. No CLI-only step.
- 2026-12-01: Pin `STRIPE_API_VERSION = '2019-12-03'` (the account default; nothing pinned before, so an SDK upgrade could break `pay_with_balance` silently). Upgrading is its own card. Leave "partial payments" **off** on the hosted invoice page.
- 2026-12-01: Connect tenants (`ANCAPI-8`): build against `stripe_account=`; ANCAPI-8 must try `report_payment`, `attach_payment` and the cash-balance PaymentIntent on a connected account. If refused, those tenants keep partials Caim-only until fully covered.

## Waiting on you

- [ ] Walk finance tour 2 (`caim/docs/finance-tour/TOUR-2-HANDOFF.md`, order CAIM-11 → 31 → 32 → 21), then accept or send back. Stripe test keys needed in the scratch env for the CAIM-21 part.
- [ ] Ops question carried from CAIM-30: which reserve number do they work from (the reserve balance or the month's inflow, both shown in "Dinero por propiedad"), and do they move the month's reserve to another account (could become "marcar como apartado")?
- [ ] OK to delete the merged `claude/caim-{11,31,32,21}-…` branches and worktrees in both repos.
- [ ] Decide before ~Dec 20–25: January invoices are issued by Caim (automation) or the old way, never both (release plan).

## Rollout

Order (release plan): back up the DB → API → `python manage.py migrate` → caim → smoke test. Never set `BOOKS_RESET`. No new env vars (uses `SLACK_BOT_TOKEN`, `SLACK_OPS_CHANNEL`, `CAIM_CONSOLE_URL`).

**Before deploy**
- [ ] Push `main` (caim) and `master` (ancana_api); tag `release-3-owner` in both.
- [ ] `fpdf2` is in `requirements.txt` and installs on the API host.
- [ ] The django-q worker (`qcluster`) is running in production (needed for the hourly automation schedule and the post-commit `sync_allocation` tasks).
- [ ] Stripe Dashboard → Developers → API version: the production account default is still `2019-12-03`.
- [ ] Stripe Dashboard → Billing → Invoices: "Allow partial payments on hosted invoice page" stays **OFF**.

**Deploy**
- [ ] Migrations `bookkeeping` 0028–0032 and `stripe` 0012 (plain `migrate`; additive, zero-downtime). 0031 installs the hourly `bookkeeping.automation.tick` `Schedule` row.

**Stripe webhooks** (production endpoint pointing at `ancana_api`)
- [ ] Add `invoice_payment.paid` and `invoice_payment.detached`.
- [ ] Keep enabled: `invoice.paid`, `invoice.payment_succeeded`, `invoice.voided`, `invoice.marked_uncollectible`, `customer_cash_balance_transaction.created`, `charge.refunded`, `charge.dispute.created`.
- [ ] Deliveries return 200 and land in Finanzas → Revisiones → Eventos de Stripe.

**Automation chores**
- [ ] Switch on for Ancana in Ajustes → Automatización (Cuotas del mes, Resumen de gastos, Recordatorios de cierre); set the digest addresses. All off until then except team alerts.

**Backfill of existing partials** (Finanzas → Revisiones)
- [ ] Revisar ahora; check the `amount_remaining` ("Falta un monto distinto en Stripe") and `cash_balance` ("El saldo SPEI no coincide con Stripe") groups. Erika Porras (Bolongo 508, invoice #1263: $800 SPEI applied, $5,400 due in Caim vs $6,200 in Stripe) should appear.
- [ ] **#1263 alone first:** Sincronizar con Stripe (`POST /v1/journal-invoices/<id>/sync-stripe/`). In Stripe: the $800 left her cash balance via a `customer_balance` PaymentIntent attached to the invoice; `amount_remaining` $6,200 → $5,400. The resulting webhooks are recognised as Caim's own (no double allocation).
- [ ] Then Sincronizar todos (`POST /v1/bookkeeping/control/checks/sync-stripe/`) for the remaining legacy partials and carried opening partials (the `_write` guard skips anything Stripe already counts).

**Verify**
- [ ] Revisar ahora again: 0 unexpected `amount_remaining`, `amount_paid`, `unsynced` or `cash_balance` warnings.
- [ ] #1263 shows $5,400 remaining in Caim and in Stripe; her cash balance no longer holds the $800.
- [ ] One synced payment in Caim: Quitar disabled with "Ya está en Stripe; no se puede quitar."
- [ ] Smoke test: console Finanzas loads; Automatización loads; one statement downloads.
- [ ] Monitor Revisiones → Eventos de Stripe for **24h**: no `failed` or unexpected `needs_review` on `invoice_payment.*` or `customer_cash_balance_transaction.created`.

**Owners**
- [ ] The legacy portal (ancana-web-app) starts listing Caim statements from `/v1/owner-statements/my-statements/` once a month is closed (nothing before December closes, early January). Switch owners to the Caim portal before then.

## Log

- 2026-11-27: Card created (owners see Caim statements + balances).
- 2026-11-29: CAIM-21 opened from the CAIM-10 tour (Erika Porras #1263: Caim and Stripe disagree on partial payments).
- 2026-12-01: CAIM-11 split into 11 / 31 / 32; built as one stack 11 → 31 → 32 → 21 (order of 32 and 21 swapped while the Quitar rule waited for Cesar). Each part reviewed on its own scratch DB. Tests at the top of the stack: ancana_api 964 passed (1 unrelated pre-existing date-window failure in `lib/mitti/tests_sync.py`), `makemigrations --check` clean; caim 434/434, lint 0 errors, build clean. A migrate from an empty DB still stops at the pre-existing `tenancy.0010` (unrelated). Stripe test-mode E2E passed for audit rows 1–5, 7 (before/after sync), 8, 10–13, 22 (clean + planted drift + Sincronizar). Test customers drained and deleted; no live Stripe objects.
- 2026-12-01: ANCAPI-9 created to hold the production steps (now the Rollout section above).
- 2026-12-02: Stack merged into `main` / `master` (caim `4653d53`, ancana_api `447a735`; API 705 tests, caim 450, build clean), UI pass `bf14d9e`. Tour 2 handoff written.
- 2026-12-05: Merged CAIM-21, CAIM-31, CAIM-32 and ANCAPI-9 into this card (card model v2).

Known caveats kept from the sources: Pavel's November invoice on `caim11_scratch` was marked paid before Phase 3, so his fees owed reads 12,400 high (old data, not this card). Audit rows 16 and 18 (Stripe partial SPEI reconciliation by invoice reference, partial apply from the Dashboard) were not tried.
