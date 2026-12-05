---
id: CAIM-40
title: "Console navigation + Homes at-a-glance"
status: in_progress
shape: space
touches: [ancana-api]
ask: "Visual check of the new navigation and Homes list; pick \"partes\" or \"fracciones\"; OK the push of caim main and ancana_api master"
order: 2700
tags: [console-ui, navigation, console, homes-list, caim-40]
archived: false
createdAt: 2026-12-04T19:33:02.944Z
updatedAt: 2026-12-05T00:00:00.000Z
---

## Goal

Reorganise how the operator console is navigated (agreed with Cesar on 2026-12-04), and turn the Homes list into the portfolio at a glance. Two rules:

- **Portfolio work lives in sections.** Doing one job across many homes (collections, expenses, rounds, inspections) happens in the section pages.
- **One home lives on its own page.** Everything scoped to a single property lives on `/operator/properties/[id]`, as tabs.

No screen has two homes. Section pages link into the right tab of a home's page, and breadcrumbs remember where you came from. The Homes list shows who's in each home this week, the next arrival, money due or overdue and open attention items, with homes needing attention first, sorted on the server across all pages (the backend data and sort were ANCAPI-10).

## Done when

- [ ] The rail matches step 1 and fits a 768px-tall screen with no scrolling.
- [ ] Every per-home screen is reachable from the home's page, and old links redirect (old URLs never 404).
- [ ] The Homes list matches the approved mockup (`fullstack-env/mockups/homes-list.html`), sorted attention-first across pages, with working pills and counts against ancana_api `master`.
- [ ] `npm test`, `npm run lint` and `npm run build` pass; ancana_api glance tests pass.
- [ ] Cesar does the visual checks himself.

## Where the work lives

- caim: all eight steps merged on `main` (`f9c09ee` as of 12-04). **`main` is 17 commits ahead of origin, unpushed** (12-05 sweep). Not verified which other cards' commits are in those 17; CAIM-11's finance stack was also local-only as of 12-02. Branches used: `claude/caim-40-nav-ajustes` (`2bdbbe1`), rail branch (`c91b595`), `claude/caim-40-hub-6` (`5dc42f7`, `28aa8e1`), `claude/caim-40-homes-8` (`a87093e`).
- ancana_api: `claude/ancapi-10-homes-glance` fast-forwarded into local `master` at `5586e06` on 12-04 at Cesar's request. **`master` is 1 commit ahead of origin, unpushed.** No migration.
- caim code: `lib/consoleNav.ts` (MAIN, SETTINGS, `buildConsoleNav`), `lib/financeHome.ts` (`ADVANCED_LINKS`), shell rail components, `settings/layout.tsx`, `next.config.ts` (307 redirects), `components/operator/Breadcrumbs.tsx`, `lib/operators.ts` (`getUnitList`, `getHomesFacets`), `UnitsTable`, `lib/homesGlance.ts` (+ tests), i18n `console.homesGlance`.
- ancana_api code: `housing/glance.py` (contract in the module docstring and the `UnitViewSet` docstring; no contract doc exists elsewhere), `housing/tests_homes_glance.py`.
- Docs: `docs/console-ui-conventions.md` (navigation rule + Homes-list paragraph).

## Plan / milestones

Release priority: steps 1–5 before release; 6–7 if time; 8 may land after.

- [x] 1. Sidebar: Panel · Propiedades · Propietarios · Calendario · Inspecciones · Finanzas (Cobros · Pagos · Gastos · Reportes · Revisiones, always open, no chevron) · divider · Ajustes. No group headings; "Finanzas" highlighted only on the overview; collapsed mode shows only the Finanzas icon with a ⚠ dot.
- [x] 2. Finance sub-items 9 → 5: "Propiedades" dropped (the "Dinero por propiedad" table links into each home's Finanzas tab); Proveedores, Facturas (CFDI), Automatización move behind `⋯` / Ajustes.
- [x] 3. Finanzas `⋯` holds settings and occasional tools (Facturación, Automatización, Proveedores, Importar CSV), each pointing at its Ajustes tab.
- [x] 4. Rondas de reserva move into Calendario as a tab (Calendario · Intercambios · Rondas); old `/operator/rounds…` URLs keep working.
- [x] 5. One Ajustes page with tabs (`/operator/settings` → `/business`): Negocio · Equipo · Portal de propietarios · Facturación (CFDI) · Automatización; pages moved with `git mv`, 307 redirects for every old URL; admin-only (`isAdmin(setupState)`), finance tabs hidden when `!canReach(state, "finance")`. `/operator/finances/settings/review` (fee review, a work queue) stays.
- [x] 6. Home page as hub: shared header (photo, name, location · fractions, StatusChip, Edit); tabs Resumen · Calendario · Propietarios · Finanzas · Inspecciones · Configuración (module-gated); readiness checklist before running, needs-attention `Notice` after (prices, exchange points, finance warnings). Finances moved to `properties/[unitId]/finances/**` with redirects from `/operator/finances/properties/:id[/...]`; `/operator/calendars?unit=` redirects to the home's Calendario.
- [x] 7. Home Finanzas tab: 10 tabs → 4 `PillSwitch` views: Resumen (balances + reserve), Resultados (results + budget), Movimientos (months / journal via `?view=journal`), Configuración (settings + owners + opening). Warnings are a count `Notice`, not a view. Old tab URLs redirect; setup wizard host moved to the home layout.
- [x] 8a. ancana_api (was ANCAPI-10): `GET /v1/housing-units/?glance=1` (with `glance` in `fields`) → per-row `glance` + envelope `attention_count`; filters `attention=1`, `occupied_this_week=1` (plus existing availability for "Sin vender"); `ordering=glance` (default with `glance=1`) applied in SQL from annotations: sort group, severity, next arrival, name. Read-only, bulk aggregation per page (flat query count).
- [x] 8b. caim Homes list: columns Propiedad · Esta semana · Próxima llegada · Dinero · Atención · chevron (table-fixed, mockup widths), whole row links; phone shows stacked cards; pills Todas · Requieren atención (n) · Ocupadas esta semana · Sin vender; subtitle `{count} {assets} · {n} requieren atención`; money per currency via `formatMoney` (minor units); chips capped at 2 + "+k"; empty states. Degrades against an API without `glance`: muted dashes, `ordering=name`, attention/occupied pills hidden.
- [x] Fixes from Cesar's review: breadcrumbs above the title everywhere in one slash style; home tabs highlight correctly (Resumen matches only exactly); the home's ⚠ on the title line; a home still in setup shows only its readiness checklist.
- [ ] **Follow-up:** add `glance` to the single-home (retrieve) endpoint in ancana_api (the viewset only builds `glance_map` in `list`), then build the hub's skipped notices: money, pending requests and "this week".

## Decisions

- 2026-12-04 (Cesar): The navigation model above (sections vs the home page; rail order; one Ajustes; Rondas under Calendario).
- 2026-12-04: Ajustes **Finanzas tab dropped**, along with its `⋯` item: the old finance-settings page only redirected to the per-property list (finance settings live on each home's page). `/operator/settings/finances` stays as a redirect. `ADVANCED_LINKS` automation points to `/operator/settings/automation`.
- 2026-12-04: **No Revisiones count in the rail**: it would need `getLatestChecks()` on every console page. The ⚠ on the Finanzas header stays.
- 2026-12-04: No gear icon exists, so Ajustes uses `BuildingIcon`.
- 2026-12-04 (Cesar): Approved the Homes-list mockup `fullstack-env/mockups/homes-list.html` (desktop and phone) as is. Default sort: attention first (by severity: overdue money, then finance warnings and flagged inspections, then overdue round and pending requests, then missing prices or keys), then occupied this week, then by next arrival, then other operational, then not-ready, then unsold; alphabetical breaks ties; done on the server across all pages.
- 2026-12-04: Glance payload: `this_week` (guest / kind / date), `next_arrival` (60-day horizon), `money` (`overdue_by_currency` with `oldest_days`, `owed_not_due_by_currency`, minor units), `attention` (`overdue_money`, `finance_warnings`, `inspection_flagged`, `round_overdue`, `pending_requests`, `missing_prices`, `missing_key_values`), `status` (`operational | not_ready | unsold`). Sources reused: `lodging.Booking` / `BookingRound` / `UnitDatePrice` / `UnitDateKeyValue`, `accounting.Invoice` + active `PaymentAllocation` (same arithmetic as `bookkeeping.payments.amount_due`), open `bookkeeping.CheckException`, latest `Inspection.flagged_count`, `Unit.ready_for_use` + ownership rows.
- 2026-12-04: Ambiguities resolved in `housing/glance.py`: Monday–Sunday week; overdue round = latest round (`-year`) with `end_date < today` and `closed` not true (mockup rule; the dashboard's "in flight" also requires `active`); pending statuses match caim's Requests widget (includes available_for_rent / trade); missing prices uses caim's `PRICED_ENOUGH = 0.95` over `get_usage_range` + 7 tail days; missing keys is stricter (any unvalued night), since a partly valued stay can't be priced for exchange; the sort's overdue-money check approximates `amount_due > 0` in SQL (OPEN + past due) while the row payload uses exact allocations.
- 2026-12-04: Hub notices for money, requests and "this week" skipped: the detail endpoint doesn't return `glance`.

## Waiting on you

- [ ] Visual check of the rail, Ajustes, the home hub, the home Finanzas views and the Homes list (with ancana_api `master` running locally, so the glance columns show).
- [ ] "partes" or "fracciones" in the Homes-list subline (both appear in `es.ts` today).
- [ ] OK the push: caim `main` (17 ahead) and ancana_api `master` (1 ahead, `5586e06`). `main` is one line of commits, so pushing it pushes whatever else is unpushed on it (check whether that includes CAIM-11's not-yet-toured finance stack).

## Rollout

- [ ] Push ancana_api `master` (`5586e06`) and deploy the API **before or with** caim (against an older API the list degrades to alphabetical with "—" columns).
- [ ] Push caim `main` and deploy.
- [ ] Smoke test in production: rail fits 768px; old URLs (`/operator/settings`, `/operator/finances/properties/:id`, `/operator/rounds…`, `/operator/calendars?unit=`) redirect; Homes list shows glance columns and the "Requieren atención" count.

## Log

- 2026-12-04: Card created with Cesar. Steps 1–5 merged on `main` (`56ca74e`). Steps 6–7 built (`5dc42f7`, `28aa8e1`). Step 8 mockup approved; ANCAPI-10 opened for the backend.
- 2026-12-04: ANCAPI-10 built (`5586e06`): 12 new glance tests; `housing/` 123 passed; `tenancy/tests_coverage.py` 9 passed; `makemigrations --check` no changes; full suite 2185 passed, 7 pre-existing failures in untouched `groups/tests_stay_emails.py` (4), `groups/tests_services.py` (2), `lib/mitti/tests_sync.py` (1). Merged into local `master` at Cesar's request, 12/12 glance tests pass there.
- 2026-12-04: Step 8 caim built (`a87093e`), all steps and review fixes on `main` at `f9c09ee`. tsc clean, lint (only the pre-existing `WishedWeeksCalendar` warning), `npm test` 480/480, build ok.
- 2026-12-05: Merged ANCAPI-10 into this card (card model v2).
