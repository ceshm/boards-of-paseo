import {
  defineAgentTool,
  type AgentToolDefinition,
  type PluginHandlerContext,
  type PluginHookAgent,
  type PluginServerContext,
} from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  AGENT_CARDS_METADATA_KEY,
  AGENT_CARD_METADATA_KEY,
  CARD_STATUSES,
  CardStatusSchema,
  extractAgentCardLinks,
  findAllCardIdsInText,
  findCardPathsInText,
  mergeAgentCardLinks,
  normalizeTag,
  type Card,
} from "../shared/boards";
import type { BoardsStore } from "./store";

type PaseoApi = PluginHandlerContext["paseo"];

export function extractCardsFromShellCommand(
  command: string,
  cards: readonly Card[],
  boardsDir: string,
): Card[] {
  const found: Card[] = [];
  const pushUnique = (items: readonly Card[]) => {
    for (const card of items) {
      if (!found.some((c) => c.boardSlug === card.boardSlug && c.id === card.id)) {
        found.push(card);
      }
    }
  };

  pushUnique(findCardPathsInText(command, cards));

  // If the shell command explicitly targets the boards directory (e.g. a bash helper function
  // like `B=~/.paseo-boards; card obrist OBRI-2 ...`), also match exact card IDs in the command.
  const lowerCmd = command.toLowerCase();
  const lowerDir = boardsDir.toLowerCase();
  if (
    lowerCmd.includes(lowerDir) ||
    lowerCmd.includes(".paseo-boards") ||
    lowerCmd.includes("/cards/")
  ) {
    pushUnique(findAllCardIdsInText(command, cards));
  }

  return found;
}

async function linkAgentToCards(
  paseo: PaseoApi,
  agent: Pick<PluginHookAgent, "id" | "metadata">,
  cards: readonly Pick<Card, "boardSlug" | "id">[],
  options?: { pinned?: boolean },
): Promise<void> {
  if (cards.length === 0) return;

  const currentSnapshot = paseo.agents.ref(agent.id).current();
  const baseMetadata = currentSnapshot?.metadata ?? agent.metadata;
  const existing = extractAgentCardLinks(baseMetadata);
  const additions = cards.map((card) => ({
    boardSlug: card.boardSlug,
    cardId: card.id,
    ...(options?.pinned ? { pinned: true } : {}),
  }));
  const merged = mergeAgentCardLinks(existing, additions);

  const hasLegacySingle =
    baseMetadata &&
    typeof baseMetadata === "object" &&
    AGENT_CARD_METADATA_KEY in baseMetadata &&
    (baseMetadata as Record<string, unknown>)[AGENT_CARD_METADATA_KEY] != null;

  const unchanged =
    !hasLegacySingle &&
    merged.length === existing.length &&
    merged.every(
      (item, idx) =>
        item.boardSlug === existing[idx]?.boardSlug &&
        item.cardId === existing[idx]?.cardId &&
        Boolean(item.pinned) === Boolean(existing[idx]?.pinned),
    );
  if (unchanged) return;

  try {
    await paseo.agents.ref(agent.id).setMetadata({
      [AGENT_CARDS_METADATA_KEY]: merged,
      [AGENT_CARD_METADATA_KEY]: null,
    });
  } catch {
    // Non-fatal if host doesn't support entityMetadata or agent closed
  }
}

async function inspectTurnAndLink(
  paseo: PaseoApi,
  agent: Pick<PluginHookAgent, "id" | "title" | "metadata" | "background">,
  store: BoardsStore,
): Promise<void> {
  if (agent.background) return;

  try {
    const cards = await store.listCards({ includeArchived: true });
    if (cards.length === 0) return;

    const boardsDir = store.getBoardsDir();
    const discovered: Card[] = [];
    const pushUnique = (found: readonly Card[]) => {
      for (const card of found) {
        if (!discovered.some((c) => c.boardSlug === card.boardSlug && c.id === card.id)) {
          discovered.push(card);
        }
      }
    };

    if (agent.title) {
      pushUnique(findAllCardIdsInText(agent.title, cards));
    }

    const timeline = await paseo.agents
      .ref(agent.id)
      .timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });

    const entries = (timeline as { entries?: readonly unknown[] }).entries ?? [];
    const promptCards: Card[] = [];
    const writtenCards: Card[] = [];
    const readCards: Card[] = [];

    const pushTo = (list: Card[], found: readonly Card[]) => {
      for (const card of found) {
        if (!list.some((c) => c.boardSlug === card.boardSlug && c.id === card.id)) {
          list.push(card);
        }
      }
    };

    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const item = (entry as { item?: unknown }).item;
      if (!item || typeof item !== "object") continue;
      const record = item as {
        type?: unknown;
        text?: unknown;
        detail?: {
          type?: unknown;
          command?: unknown;
          filePath?: unknown;
        };
      };

      if (record.type === "user_message" && typeof record.text === "string") {
        pushTo(promptCards, findAllCardIdsInText(record.text, cards));
        continue;
      }

      if (record.type === "tool_call" && record.detail && typeof record.detail === "object") {
        const detail = record.detail;
        if (
          (detail.type === "edit" || detail.type === "write") &&
          typeof detail.filePath === "string"
        ) {
          pushTo(writtenCards, findCardPathsInText(detail.filePath, cards));
        } else if (detail.type === "read" && typeof detail.filePath === "string") {
          pushTo(readCards, findCardPathsInText(detail.filePath, cards));
        } else if (detail.type === "shell" && typeof detail.command === "string") {
          pushTo(readCards, extractCardsFromShellCommand(detail.command, cards, boardsDir));
        }
      }
    }

    // Priority order: explicit prompt IDs, then edited/written files, then read/shell commands
    pushUnique(promptCards);
    pushUnique(writtenCards);
    pushUnique(readCards);

    if (discovered.length > 0) {
      await linkAgentToCards(paseo, agent, discovered);
    }
  } catch {
    // Ignore turn-inspection failures
  }
}

function createBoardTools(store: BoardsStore): AgentToolDefinition[] {
  const getCardTool = defineAgentTool({
    name: "boards_get_card",
    title: "Get board card",
    description:
      "Read a Boards of Paseo task card by its ID (e.g. CAIM-32, case-insensitive). Returns full metadata, status, tags, file path, and markdown body.",
    input: z.object({
      id: z.string().min(1).describe("Card ID such as CAIM-32"),
    }),
    async execute({ id }, context) {
      const card = await store.findCardById(id);
      if (!card) {
        return {
          isError: true,
          text: `No card found with ID "${id}".`,
        };
      }
      await linkAgentToCards(context.paseo, context.agent, [card]);
      return {
        text: [
          `${card.id}: ${card.title}`,
          `Board: ${card.boardSlug} | Status: ${card.status} | Archived: ${card.archived}`,
          `Tags: ${card.tags.length > 0 ? card.tags.map((t) => `#${t}`).join(", ") : "(none)"}`,
          `File: ${card.filePath}`,
          "",
          card.body || "(no description)",
        ].join("\n"),
        structuredContent: card,
      };
    },
  });

  const listCardsTool = defineAgentTool({
    name: "boards_list_cards",
    title: "List board cards",
    description:
      "List task cards from Boards of Paseo. Optionally filter by board slug, status (backlog, todo, in_progress, review, done), or tag.",
    input: z.object({
      boardSlug: z.string().optional().describe("Optional board slug, e.g. caim"),
      status: CardStatusSchema.optional().describe("Optional canonical status filter"),
      tag: z.string().optional().describe("Optional tag filter without leading #"),
      includeArchived: z.boolean().optional(),
    }),
    async execute({ boardSlug, status, tag, includeArchived }) {
      let cards = await store.listCards({ boardSlug, includeArchived: includeArchived ?? false });
      if (status) {
        cards = cards.filter((c) => c.status === status);
      }
      if (tag) {
        const cleanTag = normalizeTag(tag);
        cards = cards.filter((c) => c.tags.includes(cleanTag));
      }
      if (cards.length === 0) {
        return { text: "No matching cards found.", structuredContent: { cards: [] } };
      }
      const lines = cards.map((c) => {
        const tags = c.tags.length > 0 ? ` [${c.tags.map((t) => `#${t}`).join(" ")}]` : "";
        return `- ${c.id} (${c.boardSlug} / ${c.status}): ${c.title}${tags}`;
      });
      return {
        text: lines.join("\n"),
        structuredContent: { cards },
      };
    },
  });

  const updateCardTool = defineAgentTool({
    name: "boards_update_card",
    title: "Update board card",
    description:
      "Update a Boards of Paseo card's status (backlog, todo, in_progress, review, done), title, tags, or body/notes.",
    input: z.object({
      id: z.string().min(1).describe("Card ID such as CAIM-32"),
      status: CardStatusSchema.optional(),
      title: z.string().min(1).optional(),
      tags: z.array(z.string()).optional(),
      body: z.string().optional().describe("Replace the full markdown body"),
      appendNote: z.string().optional().describe("Append a note to the end of the markdown body"),
    }),
    async execute({ id, status, title, tags, body, appendNote }, context) {
      const existing = await store.findCardById(id);
      if (!existing) {
        return { isError: true, text: `No card found with ID "${id}".` };
      }
      let nextBody = body;
      if (appendNote && appendNote.trim()) {
        const base = (body ?? existing.body).trimEnd();
        nextBody = base ? `${base}\n\n${appendNote.trim()}` : appendNote.trim();
      }
      const updated = await store.updateCard({
        boardSlug: existing.boardSlug,
        id: existing.id,
        status,
        title,
        tags,
        body: nextBody,
      });
      await linkAgentToCards(context.paseo, context.agent, [updated]);
      return {
        text: `Updated ${updated.id} (${updated.status}): ${updated.title}`,
        structuredContent: updated,
      };
    },
  });

  const createCardTool = defineAgentTool({
    name: "boards_create_card",
    title: "Create board card",
    description: "Create a new task card in a Boards of Paseo board.",
    input: z.object({
      boardSlug: z.string().min(1),
      title: z.string().min(1),
      status: CardStatusSchema.optional(),
      tags: z.array(z.string()).optional(),
      body: z.string().optional(),
    }),
    async execute(input, context) {
      const card = await store.createCard(input);
      await linkAgentToCards(context.paseo, context.agent, [card]);
      return {
        text: `Created ${card.id} in ${card.boardSlug}/${card.status}: ${card.title} (${card.filePath})`,
        structuredContent: card,
      };
    },
  });

  return [getCardTool, listCardsTool, updateCardTool, createCardTool];
}

export interface BoardsAgentIntegrationHandle {
  notifyPaseo(paseo: PaseoApi): void;
  dispose(): void;
}

export function registerBoardsAgentHook(
  server: PluginServerContext,
  store: BoardsStore,
  isEnabled: () => Promise<boolean>,
): BoardsAgentIntegrationHandle {
  const tools = createBoardTools(store);
  const runningAgents = new Map<string, PluginHookAgent>();
  let latestPaseo: PaseoApi | null = null;
  let initialScanDone = false;
  let fsScanTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const scanRunningAgents = async (paseo: PaseoApi) => {
    if (disposed) return;
    const targets: Pick<PluginHookAgent, "id" | "title" | "metadata" | "background">[] = [];

    if (runningAgents.size > 0) {
      for (const agent of runningAgents.values()) {
        targets.push(agent);
      }
    } else {
      try {
        const listed = await paseo.agents.list({
          page: { limit: 30 },
          sort: [{ key: "updated_at", direction: "desc" }],
        });
        for (const { agent } of listed.entries) {
          if (agent.status === "running" && !agent.background) {
            targets.push({
              id: agent.id,
              title: agent.title ?? null,
              metadata: (agent.metadata ?? {}) as Record<string, never>,
              background: Boolean(agent.background),
            });
          }
        }
      } catch {
        return;
      }
    }

    for (const agent of targets) {
      if (disposed) return;
      await inspectTurnAndLink(paseo, agent, store);
    }
  };

  const notifyPaseo = (paseo: PaseoApi) => {
    latestPaseo = paseo;
    if (!initialScanDone) {
      initialScanDone = true;
      void scanRunningAgents(paseo);
    }
  };

  // Live mid-turn linking: when an agent creates or edits a card .md file on disk
  // while mid-turn (e.g. via bash/Write), scan running agents within ~300ms so the pill
  // appears immediately without waiting for the turn to finish.
  const unsubscribeStore = store.subscribe((event) => {
    if (disposed || !event.reason.startsWith("fs.watch")) return;
    if (!latestPaseo) return;
    if (fsScanTimer) clearTimeout(fsScanTimer);
    fsScanTimer = setTimeout(() => {
      fsScanTimer = null;
      if (latestPaseo) {
        void scanRunningAgents(latestPaseo);
      }
    }, 300);
  });

  const unregisterOpen = server.addHook("agent.open.before", async ({ request }, context) => {
    notifyPaseo(context.paseo);
    if (!(await isEnabled())) return;

    const [boards, resolved] = await Promise.all([
      store.listBoards(),
      request.cwd
        ? store.resolveWorkspaceBoard({ directory: request.cwd }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const boardList =
      boards.length > 0
        ? boards.map((b) => `${b.slug} (prefix ${b.prefix})`).join(", ")
        : "none created yet";

    const currentBoardLine = resolved?.matchedSlug
      ? `Current workspace board: "${resolved.matchedSlug}".`
      : "No board is matched to this workspace yet.";

    const promptLines = [
      "## Boards of Paseo (Local Task Tracker)",
      `Task cards are stored as Markdown files in ${store.getBoardsDir()}/<board>/cards/<ID>.md.`,
      currentBoardLine,
      `Available boards: ${boardList}.`,
      `Canonical card statuses: ${CARD_STATUSES.join(", ")}.`,
      "When the user references a task ID (e.g. 'work on CAIM-32'), call boards_get_card (or read the card .md file directly) before starting.",
      "Move cards to in_progress when starting work and to review (with a concise progress note) when ready for human review, unless asked otherwise.",
      "",
      "### Guidelines for creating cards",
      "- Size each card around one autonomous agent-to-human review cycle: bundle tightly related subtasks that an agent can finish end-to-end without human back-and-forth (e.g., model + endpoint + tests = one card, not separate micro-cards), while keeping scope small enough to land cleanly in a single focused session without sprawling.",
      "- Split work into separate cards at natural human checkpoints: clean commit points, DB/schema migrations or high-risk changes, human validation or design-decision gates, and cross-repo boundaries (one card per repo, linked with a shared #tag).",
      "- Write self-contained card bodies (goal, concrete scope/files if known, acceptance criteria, open questions) so a fresh session can pick up the card cold.",
    ];

    const existingPrompt = request.appendSystemPrompt ?? [];
    const existingToolNames = new Set(request.tools.map((t) => t.name));
    const mergedTools = [...request.tools];
    for (const tool of tools) {
      if (!existingToolNames.has(tool.name)) {
        mergedTools.push(tool);
      }
    }

    return {
      ...request,
      appendSystemPrompt: [...existingPrompt, promptLines.join("\n")],
      tools: mergedTools,
    };
  });

  const unregisterTurnBefore = server.addHook("agent.turn.before", async ({ agent }, context) => {
    notifyPaseo(context.paseo);
    if (!agent.background) {
      runningAgents.set(agent.id, agent);
    }
  });

  const unregisterTurnAfter = server.addHook("agent.turn.after", async ({ agent }, context) => {
    notifyPaseo(context.paseo);
    runningAgents.delete(agent.id);
    await inspectTurnAndLink(context.paseo, agent, store);
  });

  const unregisterClose = server.addHook("agent.close.after", async ({ agent }) => {
    runningAgents.delete(agent.id);
  });

  return {
    notifyPaseo,
    dispose() {
      disposed = true;
      if (fsScanTimer) {
        clearTimeout(fsScanTimer);
        fsScanTimer = null;
      }
      unsubscribeStore();
      unregisterOpen();
      unregisterTurnBefore();
      unregisterTurnAfter();
      unregisterClose();
      runningAgents.clear();
    },
  };
}
