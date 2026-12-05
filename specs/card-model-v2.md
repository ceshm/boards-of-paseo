# Boards of Paseo: card model v2

Status: **draft for review** · 2026-12-05

## Why

The board is not a Scrum board. It is the **primary interface between a human and agents**: each card is a self-contained space (a Markdown document) for one thing to tackle, not a ticket on a sprint.

The current guidelines (in `server/agent-integration.ts`) push the other way, and the boards show the results:

- **Ticket-sized cards.** CAIM-27–30 were one review (finance tour 2) split across four cards.
- **Cards split by repo.** Obrist M1 is OBRI-3, ANCAPI-4 and GUTE-1, so you have to read three boards to see it is blocked.
- **Rollout cards.** ANCAPI-9 exists only to hold manual production steps for CAIM-21. Two rules created it: "split at migrations / high-risk changes" and "one card per repo".
- **Review has too many meanings.** 15 cards sit in `review`. Some need a look, some a decision, some a push or deploy, and some are already finished. The real loop (agent works → human checks → prompts → agent works…) has no status of its own, so cards get moved to review once and stay there.

## Principles

1. **A card is an outcome**, something the human can accept or reject in one go. It is not a step towards one.
2. **Two shapes, both legitimate:**
   - **Space**: one outcome, done when it is live or accepted.
   - **Grab-bag**: a themed batch of loose tasks ("ancana_api hygiene"), done when the list is empty or the human closes it.
3. **Tasks are checklist lines, not cards.** A small task lives inside a space or a grab-bag.
4. **Rollout is never a card.** It is a section of the card it ships. A card is not done until its rollout is ticked, because shipped means live, not merged.
5. **Split by outcome and by human checkpoint, never by repo.** A card can touch several projects. The test for where one card ends: *would these be reviewed or deployed together?* If yes, they are one card.
6. **Breadth needs a finish line.** A broad card must still state what "done" means, and it tracks its milestones in the body. It does not spawn sub-cards.

## Statuses

`backlog → todo → in_progress → release → done`. **`review` is removed.**

| Status | Meaning | Enters when | Leaves when |
|---|---|---|---|
| backlog | Captured, not committed to | created | prioritised |
| todo | Committed, not started | prioritised | first agent or human work starts |
| in_progress | The whole iterative loop: agent works, human checks, prompts, repeat | work starts | the human **accepts** it and the code is **merged** |
| release | Accepted **and** merged; only the rollout section remains (push, deploy, migrations, dashboards, backfills) | accepted + merged | every rollout item is ticked → done. If rollout needs code, it goes back to in_progress |
| done | Live | rollout complete (or no rollout needed) | — |

Rules:
- **Agents never move a card to `release` or `done` on their own judgement.** Only an explicit "accepted" from the human does that, and the agent checks that the work is merged before moving it.
- A card with no rollout steps goes straight from in_progress to done on acceptance.

## Whose turn: a flag, not a column

Inside `in_progress` the ball bounces many times a day. Moving the card between columns on every round is noise, so turn is a **flag**:

- **Derived:** if an agent linked to the card is running → *agent's turn*; otherwise (including cards no agent ever touched) → *your turn*. Applies to in_progress and release; release is always your turn. The plugin already tracks this (`runningAgents` plus the agent↔card links in `agent-integration.ts`).
- **Explicit:** when an agent stops and hands back, it writes a one-line **`ask`** in the frontmatter saying what it needs: a check, a decision, an approval, credentials… The agent clears it when the human answers.

The board shows the flag and the `ask` on the tile. A "Waiting on me" filter on in_progress plus the release column answer the Monday question: *what needs my check, feedback or approval, and what is ready for me to deploy?*

## Data model

Frontmatter changes:

```yaml
id: OBRI-3
title: "Obrist M1: brochure shadow mode"
status: in_progress            # backlog | todo | in_progress | release | done
shape: space                   # space | grab-bag (default space)
touches: [ancana-api, gutenberg]   # other projects this card changes; the home board is implicit
ask: "Review the service-user role (operator_field vs new role), then OK the merge"   # nullable
tags: [obrist-m1]
updatedAt: ...
```

- **Home board**: the folder the card lives in, and its ID prefix. It is where the outcome lives. IDs never change when `touches` changes.
- **`touches`**: board slugs. Filtering by project matches cards whose home **or** `touches` includes that project, so backend work inside a cross-repo card stays visible on the backend's board.
- Folders stay as they are. Together they act as one board; the projects are filters.

## Card body template

```markdown
## Goal
One paragraph: the outcome and why it matters.

## Done when
- [ ] observable acceptance criteria

## Where the work lives
- obrist: main / branch …
- ancana_api: branch `obrist-render-webhook`
- gutenberg: …

## Plan / milestones
- [x] …
- [ ] …

## Decisions
- 2026-11-24: … (who decided, why)

## Waiting on you
- [ ] the open decisions / checks (mirrors `ask`)

## Rollout
- [ ] push / deploy / migrations / dashboard changes / backfills / monitor

## Log
- 2026-12-02: short progress notes, newest last
```

Grab-bags use the same template, with `Plan` as a flat checklist and `Done when` being "list empty or closed by the human".

## New agent prompt text (replaces the current block)

```
## Boards of Paseo (human ↔ agent workspace)
Cards are Markdown files in <dir>/<board>/cards/<ID>.md. Each card is a self-contained space for one outcome (or a themed grab-bag of loose tasks), not a ticket. Boards are projects; together they form one board.
Statuses: backlog, todo, in_progress, release, done.
- When the user references a card ID, read it (boards_get_card) before starting.
- Move a card to in_progress when work starts. It stays there through every round of agent work and human feedback.
- When you stop and hand back, update the card: a Log line, the checklists, and a one-line `ask` saying exactly what you need from the user (a check, a decision, an approval, credentials). Clear `ask` when it is answered.
- Move to release only when the user explicitly accepts the work AND it is merged. Move to done only when every Rollout item is ticked (or there is none). If rollout needs code, move back to in_progress.

### Creating and shaping cards
- A card is an outcome the user can accept in one go. Small tasks are checklist lines inside a card, never their own card.
- Use a grab-bag card (shape: grab-bag) for loose, themed tasks without a single outcome.
- Split by outcome and by where the user steps in, never by repo. If things would be reviewed or deployed together, they are one card. A card may change several projects: list them in `touches` and branches in "Where the work lives".
- Production steps (deploys, migrations, dashboard changes, backfills) go in the card's Rollout section, never in a separate card.
- Before creating a card, check whether an existing card already owns that outcome; extend it instead.
- Write bodies a fresh session can pick up cold: Goal, Done when, Where the work lives, Plan, Decisions, Waiting on you, Rollout, Log.
```

## Plugin changes

| File | Change |
|---|---|
| `shared/boards.ts` | `CARD_STATUSES` → `backlog, todo, in_progress, release, done`. Columns: "In Progress", then "Release" (`shortLabel: "Release"`). Update the focal and list priority maps. Add `shape`, `touches` and `ask` to `Card`. |
| `server/markdown.ts` | Parse and serialise `shape`, `touches` and `ask`. Status aliases: `release`/`ready`/`ready_to_ship` → release. Legacy **`review` → in_progress** (the safe default; migration fixes individual cases). |
| `server/agent-integration.ts` | Replace the prompt block (above). Tool descriptions list the new statuses. `boards_update_card` and `boards_create_card` accept `touches`, `shape` and `ask`. `boards_list_cards` filters by project on home ∪ touches, and gets a `waitingOnMe` filter. |
| `server/store.ts` | Project filter includes `touches`. Expose turn state per card (any linked running agent). |
| `client/*` | Tile shows the turn flag and the `ask` line, plus `touches` badges. Release column. "Waiting on me" filter. `StatusDot` gets a release style; drop review. |
| `server/boards.test.ts` | Status aliases incl. legacy review; `touches` round-trip; project filter; turn derivation. |
| `OVERVIEW.md`, `README.md` | Describe the five stages and the card model. |

## Migration of existing cards (proposal, each needs the human's OK)

Merging rule: the surviving card keeps its ID. Merged cards are archived with a `Merged into <ID>` line, and their bodies are folded into the survivor's Decisions/Log.

| New card | Merges | Home + touches | Status | ask |
|---|---|---|---|---|
| Owner statements & finance automation | CAIM-11 (survivor), 21, 31, 32 + ANCAPI-9 (as Rollout) | caim + ancana-api | in_progress | Walk finance tour 2 |
| Obrist M1 | OBRI-3 (survivor), ANCAPI-4, GUTE-1 | obrist + ancana-api, gutenberg | in_progress | Review; decide the service-user role; OK commit/merge |
| Console navigation + Homes at-a-glance | CAIM-40 (survivor), ANCAPI-10 | caim + ancana-api | in_progress | Visual check; "partes" vs "fracciones"; OK the push |
| Dec 1 books cutover | CAIM-5 | caim + ancana-api | release (if accepted) | — (Rollout: prod migration 0021, webhooks, openings, UAVI 202) |
| Finances page pass | CAIM-27, 28, 29, 30 | caim | done | CAIM-30's reserve question goes to the finance card |
| ancana_api hygiene (grab-bag) | ANCAPI-3 (survivor), ANCAPI-6 | ancana-api | backlog | — |
| — | CAIM-9 (already folded into CAIM-7) | — | done/archived | — |
| Aleph error tracking | ALEP-1 | aleph + caim, ancana-api | in_progress | Host, Slack webhook, uptime account |

Everything else keeps its status. Legacy `review` maps to in_progress, so nothing is lost before the migration runs.

## Follow-ups (separate cards)

- **Monday brief command**: prints "Waiting on me" (in_progress cards with your turn plus their `ask`) and the release column with rollout checklists.
- Cards for the work found in the 2026-12-05 status sweep: propfinder security (API auth, secret rotation), the web-app SEO epic, repo/worktree cleanup.

## Resolved decisions (2026-12-05)

1. **`shape` is a field** (`space | grab-bag`, default `space`), not a tag.
2. **`ask` exists on every status and is nullable.** It is mostly used in in_progress, but a release card can carry one too (e.g. "pick a deploy window").
3. **Turn flag when no agent is linked:** shows *your turn*. The flag signals whenever the human holds the turn: no linked agent is running, whether or not an agent was ever linked. It applies to in_progress and release. Release is always the human's turn, since rollout is human work.
4. **No automatic archiving of done cards.** Done is a real column and has to show what was finished, so archiving stays manual (the existing "archive completed cards" action).
