Boards of Paseo adds local-first Kanban boards backed by plain Markdown files and optional Git backups.

Each board uses five fixed stages: Backlog, Todo, In Progress (the whole agent ↔ human loop), Release (accepted and merged, only rollout left) and Done (live). Cards are outcome-sized spaces or grab-bags that can touch several projects, and each in-progress card shows whose turn it is plus an optional one-line ask. Cards are stored as individual `.md` files with YAML frontmatter under `~/.paseo-boards/<project>/cards/<ID>.md` (configurable in plugin settings), and Paseo watches the directory for live updates.

## Surfaces

- **Boards screen (sidebar):** View all projects' cards together with colored project badges, filter by project, tag, or search text, and archive completed cards once an initiative finishes.
- **Board tab (workspace panel):** Automatically matches each Paseo workspace to its board by normalized Git remote (or folder name) so boards stay aligned across machines.
- **Session composer pill:** Displays the card(s) linked to an agent session above the composer with a status-colored dot (e.g. `• Obrist spec +2`). Clicking the pill opens a popover listing all linked cards with drill-down Markdown notes, 1-tap stage switching, inline editing, and `/card` slash command support.
- **Agent integration:** When enabled in settings, new Paseo agent sessions receive board location context plus `boards_get_card`, `boards_list_cards`, `boards_update_card`, and `boards_create_card` tools so you can ask an agent to work on any card ID directly.

## Requirements and storage

Requires Paseo `>=0.17.3`. All data is stored locally in the configured boards directory on the daemon host. Git init, commit/push backup, and pull actions run local `git` commands in that directory when triggered manually.
