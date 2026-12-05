---
id: OBRI-3
title: "Obrist M1: brochure shadow mode"
status: in_progress
shape: space
touches: [ancana-api, gutenberg]
ask: "Review the M1 diff in all three repos, decide the service-user role (operator_field vs a new Membership.Role), then OK commit/merge"
order: 5000
tags: [m1, obrist, brochure, shadow-mode, obrist-m1]
archived: false
createdAt: 2026-11-23T20:00:00.000Z
updatedAt: 2026-12-05T00:00:00.000Z
---

## Goal

When a brochure is rendered in ancana_api, Obrist inspects it end to end (deterministic checks plus a vision and copy review) and posts its findings to a private Slack shadow channel, where people label each one 👍 Useful / 👎 Wrong. Shadow mode only: no apply buttons, no changes to production brochures or Drive. This is what M1.5 calibration and M2's apply loop build on.

Spec: `/Users/cesar/Documents/ancana/fullstack-env/obrist/SPEC.md` §7 (flow, review strategy, starter catalog, "Concrete thin contract needed in ancana_api" items 1–2, "Concrete dumb extensions needed in gutenberg"), §9 (M1 shadow channel), §10 (M1). Depends on OBRI-2 (M0, done).

## Done when

- [x] ancana_api: rendering a brochure delivers a signed webhook Obrist accepts; Obrist being down doesn't affect generation (tests on both sides; not yet against a deployed Obrist).
- [x] gutenberg: `/rasterize` and `/inspect` return the documented shapes on a real filled brochure; ~1–2s rasterize for 15 pages (0.64s / 19 pages).
- [ ] A real re-rendered brochure on staging triggers an end-to-end inspection without touching production brochures/Drive.
- [ ] Findings post in the shadow channel; 👍/👎 labels persist on `findings`.

## Where the work lives

- obrist: `main`, **uncommitted** working tree.
- ancana_api: local branch `obrist-render-webhook` @ `f68d55b`, 1 commit ahead / ~51 behind `master` → **needs a rebase** before merge. (The ANCAPI-4 card still described this as uncommitted on 11-24; the 12-05 status sweep found it committed on this branch.)
- gutenberg: `main`, **uncommitted**. Pre-existing uncommitted files (`WHERE_WE_LEFT_OFF.md`, 3 `.pptx`) are not part of this work; leave them alone.

**obrist pieces:** `connectors/ancana_api.py` (read-only Token client + `flatten_copy`), `connectors/gutenberg.py` (typed `/rasterize` + `/inspect`, unknown fields ignored), `connectors/pathfinder.py` (minimal), `storage.py` (S3Store / MemoryStore); `workflows/brochure/` `schemas.py`, `deterministic.py`, `perception/crops.py`, `perception/prompt.py`, `review.py`, `workflow.py`; migration `0004` (`review_runs.title`); pipeline contract `close()` hook.

**ancana_api pieces:** `presentations/obrist.py`, `presentations/services.py` (`generate(..., provenance, correlation_id)`), `refresh.py`, `manage.py provision_obrist [--rotate]`, settings + `.env.sample` (`OBRIST_WEBHOOK_URL`, `OBRIST_WEBHOOK_SECRET`, `OBRIST_WEBHOOK_TIMEOUT`), `presentations/README.md`, `presentations/tests_obrist.py`.

**gutenberg pieces:** new `app/raster.py`, `app/measure.py`, `tests/test_measure.py`; edited `main.py`, `app/models.py` (`InspectResponse`), `requirements.txt` (+`pypdfium2`, `pdfplumber`), `CLAUDE.md`, `requests.http`.

## Plan / milestones

**ancana_api: service token + signed `presentation.rendered` webhook (was ANCAPI-4)**
- [x] Fail-open signed webhook: queued via `transaction.on_commit` → django_q `send_rendered` after a **parent** brochure's (`parent_id is None`) successful (`READY`) render; 3 attempts (2s, 10s), 4xx not retried, never raises. Teasers / failed renders not sent; unset URL/secret sends nothing.
- [x] Signature matches `obrist/src/obrist/webhooks.py`: `X-Obrist-Timestamp: <unix seconds>`, `X-Obrist-Signature: sha256=<hex HMAC-SHA256(OBRIST_WEBHOOK_SECRET, f"{timestamp}.{raw_body}")>`, 5-minute tolerance; POST to `{OBRIST_URL}/webhooks/ancana`.
- [x] Payload: `event_type: "presentation.rendered"`, unique `event_id` (Obrist dedupes on it), `presentation_id, listing_id, template_id, namespace, language, pptx_key, pdf_key, generated_at, provenance, correlation_id, drive_eligible`, plus `event_at` (for M2a `based_on_event_at`), `status`, `pptx_uri` / `pdf_uri`, `pdf_error`.
- [x] Provenance `human | auto_refresh | obrist` (unknown → `ValueError`) + `correlation_id`, recorded on RENDERED / RENDER_FAILED `detail`, threaded through every async/queued generate path with backward-compatible defaults; `refresh.py` passes `auto_refresh`.
- [x] Service identity `obrist-service` via `provision_obrist` (see Decisions; pending review).
- [ ] Rebase `obrist-render-webhook` on `master`, rerun tests, merge.

**gutenberg: `/rasterize` + `/inspect` (was GUTE-1)** — business-agnostic, permissive licenses only (`pypdfium2` Apache-2.0, `pdfplumber` MIT; no PyMuPDF)
- [x] `POST /rasterize` `{pdf_uri, output_prefix_uri, max_width: 1200, quality: 82}` → JPEG per page on S3 → `{page_count, pages: [{page, uri, width, height}]}`. pypdfium2, lock-guarded (pdfium isn't thread-safe), sync endpoint; page height `round()`ed so pages and `/inspect` boxes share one pixel grid. 0.64s / 19 pages, ~227 KB/page.
- [x] `POST /inspect` `{pptx_uri, pdf_uri}` (0.34s on 22 slides): `slides` (slide→page, hidden → `page: null`), `unreplaced_tokens`, `empty_shapes`, `images` (`slot`, `source_px`, `box_inches`, `effective_dpi` incl. `srcRect` crop), `text_boxes` (`line_count`, `fill_ratio`, `last_line_words`, `words_outside_box` + `outside_words`, `text_box_page_px`, `auto_size`, `overlaps_text_of`, `located` / `match_ratio`, `text` first 2000 chars), every shape's `box_emu` + `box_page_px` (group `chOff`/`chExt` + rotation applied), `warnings`.
- [x] Tests: 147 pass (8 new; text tests render via LibreOffice and skip without it).
- [ ] Commit on `main`.

**obrist: the M1 workflow**
- [x] Connectors + storage (tested with `httpx.MockTransport` / respx).
- [x] Webhook payload schema; registered for `("ancana_api", "presentation.rendered")`, lock `brochure_review:presentation:{id}`; `obrist`-provenance renders ignored (shadow mode).
- [x] `deterministic.py` (pure): missing PDF, unreplaced tokens, blank fields, DPI <60 critical / 60–100 improvement (configurable), placeholder/junk and field-name-as-value copy, unreviewed `ai_draft` (`CopyValueOrigin`), template sample text, glyph collisions → findings; fixed-box overflow, crowding, orphans, floor-plan pages → hints.
- [x] Perception: padded/zoomed evidence crops from `box_page_px`, downscale, thumbnails; vault-driven prompts per role and criterion (`text_fit`, `layout_balance`, `image_crop`, `photo_choice`, `copy`); `fast_worker` copy-vs-intent; vision batched N pages/call (out-of-batch pages dropped).
- [x] `BrochureWorkflow`: parallel gather, page refs on evidence (`page:N`), crops under `runs/{run_id}/crops/`; run + findings persisted.
- [x] Slack: card title from `review_runs.title`, "Page N" labels, up to `OBRIST_SLACK_MAX_THUMBNAILS` evidence thumbnails in the thread (best-effort, never duplicates the card); only 👍/👎.
- [x] Tests: 102 pass (deterministic 29, perception 7, connectors 4, workflow 4 with `TestModel`, brochure e2e on Postgres 2, + M0). Real gutenberg `/inspect` output for `output/v7/mazul_real` and `output/v8/a_bolongo` parses into Obrist's `Inspection` model and drives the deterministic checks (collisions + low-DPI flags as expected).
- [ ] Commit on `main`.

**End to end (needs humans / infra)**
- [ ] Deploy Obrist + gutenberg to staging; gutenberg gets PutObject on Obrist's bucket.
- [ ] Provision `OBRIST_ANCANA_API_TOKEN` (`provision_obrist`), model keys, Slack shadow channel; set `OBRIST_WEBHOOK_URL` / `_SECRET` on staging ancana_api.
- [ ] Re-render a real brochure on staging → inspection runs → findings in the shadow channel → labels persist.

## Decisions

- 2026-11-24 (agent, **pending Cesar's review**): Service identity = user `obrist-service` (unusable password, DRF token printed once) with a Membership on the platform-owner operator using the module-less `operator_field` role (scopes it to Ancana's tenant; the role path grants nothing), plus `view_*` perms on `presentations` models and `housing.Listing` only. No tenancy code change. Alternatives: `compliance` platform role (read-only but every module × every tenant: too broad); a new `Membership.Role` (cleanest, but a tenancy model change + migration). Caveat: it shows as a "Field" member of Ancana in team lists. Service user reads `presentations/{id}`, events, slides outline, checklist, copy fields, gallery, payload (200) and is refused generate / PATCH / DELETE (403).
- 2026-11-24: gutenberg locates text by content (char-level, nearest-band-first) because overflowing text sits outside its box; letter-spaced headings defeat word-level matching.
- 2026-11-24: How Obrist reads `/inspect` (contract notes from GUTE-1): use `slides[].page` (hidden slides have `page: null`) and honour `warnings` (slide/page mismatch disables text measurement). `auto_size == "shape"` boxes are grown by the renderer, so discount their overflow unless `overlaps_text_of` is non-empty; glyph collisions are the strongest crowding evidence (validated: "Disfrut/a" and "PORTAL DE/DUEÑOS" on `mazul_real` are real). Several static template boxes overflow in every deck, so a per-template baseline matters (M1.5). `located: false` / low `match_ratio` → no measurement, hand the box to vision. Filter images to `slot != null` for gallery/DPI findings (logos and decoration have `slot: null`). Request `/rasterize` `max_width` == `/inspect` `page_width_px` (both default 1200) so `box_page_px` crops page JPEGs directly.
- 2026-11-24: Known gutenberg limits accepted for M1: table text is scanned for tokens only (not measured); group rotation ignored (no template rotates groups); text in rotated boxes not measured (`located: false`).

## Waiting on you

- [ ] Review the diff in obrist, ancana_api (`obrist-render-webhook`) and gutenberg.
- [ ] Decide the service-user role: keep `operator_field` (no migration, shows as a "Field" member) or add a new `Membership.Role` (tenancy migration).
- [ ] OK to commit obrist and gutenberg on `main`, and to rebase + merge `obrist-render-webhook` into ancana_api `master`.
- [ ] Staging infra for the end-to-end run (see Plan): bucket permission, tokens, model keys, Slack shadow channel.

## Rollout

- [ ] ancana_api: deploy with the webhook settings (`OBRIST_WEBHOOK_URL`, `OBRIST_WEBHOOK_SECRET`, `OBRIST_WEBHOOK_TIMEOUT`); run `manage.py provision_obrist` once and store the token as Obrist's `OBRIST_ANCANA_API_TOKEN`.
- [ ] gutenberg: deploy with `pypdfium2` + `pdfplumber`; PutObject on Obrist's bucket.
- [ ] Obrist: deploy, run migrations (incl. `0004`), Slack shadow channel + model keys configured.
- [ ] First real render on staging inspected end to end; findings and labels visible.

## Log

- 2026-11-23: Cards created from the Obrist spec (OBRI-3 + ANCAPI-4 + GUTE-1, shared tag `#obrist-m1`).
- 2026-11-24: gutenberg endpoints built (+ `text` on text boxes during OBRI-3). ancana_api webhook + service identity built; `presentations/` + `tenancy/` (incl. CI ratchet) 667 passed; full suite 1911 passed, 15 failed, the same 15 failing on clean `master` (→ ANCAPI-6). Obrist M1 workflow built, 102 tests pass.
- 2026-11-24: Not done: real staging run. Hint volume is high (~45 per brochure, mostly orphans); crops are capped, calibrate in M1.5 (OBRI-4).
- 2026-12-05: Merged ANCAPI-4 and GUTE-1 into this card (card model v2).
