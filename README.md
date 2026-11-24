# Boards of Paseo

Local-first Markdown and Git Kanban boards for [Paseo](https://paseo.sh) — built for managing tasks across multiple projects and collaborating seamlessly with AI coding agents on desktop, web, iOS, and Android.

## Features

- **Five fixed canonical stages:** `Backlog` → `Todo` → `In Progress` → `Review` → `Done`, with Paseo-aligned theme-aware status dots (hollow ring for Backlog, foreground dot for Todo, blue for In Progress, green for Review, dimmed gray for Done).
- **Global & per-project views:**
  - **Boards (sidebar screen):** All projects' cards together with colored project badges, project multi-filter, `#tag` initiative/sprint filters, search, and Done-column archiving.
  - **Board (workspace tab):** Automatically matches each Paseo workspace to its board via normalized Git remote (`github.com/org/repo`, SSH and HTTPS treated identically) or folder name.
- **Multi-card session composer pill:** Displays linked card(s) above an agent's composer (`• Obrist spec` or `• Obrist spec +2`) with a live status-colored dot. Click to view linked cards, switch stages in one tap, read/edit Markdown notes, or link/unlink cards.
- **Native AI agent integration:** Automatically injects board location, canonical statuses, and card-sizing guidelines into new Paseo agent sessions via `agent.open.before`, registers `boards_get_card`, `boards_list_cards`, `boards_update_card`, and `boards_create_card` tools, and live-links cards mid-turn even when agents read or create `.md` files directly via shell/file tools.
- **Plain Markdown + Git backup:** Every card is a standalone `.md` file with YAML frontmatter watched live by the daemon, with built-in **Init Git**, **Backup** (commit + push), and **Pull** controls.

## Requirements

- Paseo `>=0.17.3` with plugins enabled
- `git` (optional, for backup/sync across machines)

## Installation

Install directly from Git:

```bash
paseo plugin install git:https://github.com/ceshm/boards-of-paseo.git
```

*(On macOS desktop, the bundled CLI lives at `/Applications/Paseo.app/Contents/Resources/bin/paseo`.)*

To update an existing Git installation:

```bash
paseo plugin update boards-of-paseo
```

## Storage & Multi-Machine Setup

Boards live on the Paseo daemon host at `~/.paseo-boards/` by default (configurable in Paseo Settings → **Boards of Paseo**):

```text
~/.paseo-boards/
  caim/
    board.json
    cards/
      CAIM-1.md
      CAIM-2.md
  ancana-api/
    board.json
    cards/
      ANCAPI-1.md
```

Each card is a plain Markdown file with YAML frontmatter:

```markdown
---
id: CAIM-1
title: Replace Plaid with Stripe Financial Connections
status: in_progress
order: 1000
tags: [bank-feeds, q4]
archived: false
createdAt: 2026-11-23T16:37:52.495Z
updatedAt: 2026-11-23T16:50:41.010Z
---

Goal, scope, acceptance criteria, and agent notes...
```

### Backing up & sharing across machines

1. **Primary machine:** Click **Init Git** in the Boards header, attach a private Git remote, then click **Backup**:
   ```bash
   git -C ~/.paseo-boards remote add origin <your-private-boards-repo-url>
   ```
2. **Additional machines (running a local Paseo daemon):** Clone your private boards repo directly into `~/.paseo-boards`:
   ```bash
   rm -rf ~/.paseo-boards
   git clone <your-private-boards-repo-url> ~/.paseo-boards
   ```
   Use the **Backup** and **Pull (`↓`)** controls in the Boards header whenever switching machines.

## Session Slash Commands

Inside any Paseo agent session:

- `/card CAIM-1` — Link and pin `CAIM-1` to the session pill (supports multiple space/comma-separated IDs: `/card CAIM-1 CAIM-2`)
- `/card -CAIM-1` (or `/card remove CAIM-1`) — Unlink a single card from the session
- `/card off` (or `/card clear`) — Unlink all cards from the session

## Local Development

```bash
git clone https://github.com/ceshm/boards-of-paseo.git
cd boards-of-paseo
npm install

# Typecheck & unit tests
npm run typecheck
npm test

# Install and reload local checkout in Paseo
paseo plugin install /absolute/path/to/boards-of-paseo
paseo plugin reload boards-of-paseo
```
