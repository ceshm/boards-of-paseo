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
  CARD_SHAPES,
  CARD_STATUSES,
  CardStatusSchema,
  cardInProject,
  cardKey,
  deriveCardTurn,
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

function describeCardMeta(card: Card, turn: ReturnType<typeof deriveCardTurn>): string {
  const parts = [`${card.boardSlug} / ${card.status}`];
  if (card.shape !== "space") parts.push(card.shape);
  if (card.touches.length > 0) parts.push(`touches ${card.touches.join(", ")}`);
  if (turn) parts.push(turn === "human" ? "user's turn" : "agent's turn");
  return parts.join(" · ");
}

function createBoardTools(
  store: BoardsStore,
  getAgentTurnCardKeys: () => string[],
): AgentToolDefinition[] {
  const turnOf = (card: Card) => deriveCardTurn(card, new Set(getAgentTurnCardKeys()));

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
          `Board: ${card.boardSlug} | Status: ${card.status} | Shape: ${card.shape} | Archived: ${card.archived}`,
          `Touches: ${card.touches.length > 0 ? card.touches.join(", ") : "(home board only)"}`,
          `Ask: ${card.ask ?? "(none)"}`,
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
      "List cards from Boards of Paseo. Optionally filter by project (matches a card's home board or its `touches`), status (backlog, todo, in_progress, release, done), tag, or whose turn it is.",
    input: z.object({
      boardSlug: z
        .string()
        .optional()
        .describe("Optional project slug, e.g. caim. Matches cards whose home board is this project or that touch it."),
      status: CardStatusSchema.optional().describe("Optional canonical status filter"),
      tag: z.string().optional().describe("Optional tag filter without leading #"),
      turn: z
        .enum(["human", "agent"])
        .optional()
        .describe("Optional: only cards where it is the user's turn (human) or an agent's turn (agent)"),
      includeArchived: z.boolean().optional(),
    }),
    async execute({ boardSlug, status, tag, turn, includeArchived }) {
      let cards = await store.listCards({ includeArchived: includeArchived ?? false });
      if (boardSlug) {
        const slug = boardSlug.trim().toLowerCase();
        cards = cards.filter((c) => cardInProject(c, slug));
      }
      if (status) {
        cards = cards.filter((c) => c.status === status);
      }
      if (turn) {
        cards = cards.filter((c) => turnOf(c) === turn);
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
        const ask = c.ask ? `\n    ask: ${c.ask}` : "";
        return `- ${c.id} (${describeCardMeta(c, turnOf(c))}): ${c.title}${tags}${ask}`;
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
      "Update a Boards of Paseo card's status (backlog, todo, in_progress, release, done), shape, touches, ask, title, tags, or body/notes.",
    input: z.object({
      id: z.string().min(1).describe("Card ID such as CAIM-32"),
      status: CardStatusSchema.optional(),
      shape: z.enum(CARD_SHAPES).optional().describe("space (one outcome) or grab-bag (themed batch of loose tasks)"),
      touches: z
        .array(z.string())
        .optional()
        .describe("Replace the list of other project slugs this card changes (home board is implicit)"),
      ask: z
        .string()
        .nullable()
        .optional()
        .describe("One line saying exactly what you need from the user; null clears it"),
      title: z.string().min(1).optional(),
      tags: z.array(z.string()).optional(),
      body: z.string().optional().describe("Replace the full markdown body"),
      appendNote: z.string().optional().describe("Append a note to the end of the markdown body"),
    }),
    async execute({ id, status, shape, touches, ask, title, tags, body, appendNote }, context) {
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
        shape,
        touches,
        ask,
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
    description:
      "Create a card (an outcome-sized space or a grab-bag) in a Boards of Paseo board. Check first that no existing card already owns the outcome.",
    input: z.object({
      boardSlug: z.string().min(1).describe("Home project: where the outcome lives; sets the ID prefix"),
      title: z.string().min(1),
      status: CardStatusSchema.optional(),
      shape: z.enum(CARD_SHAPES).optional(),
      touches: z.array(z.string()).optional().describe("Other project slugs this card changes"),
      ask: z.string().nullable().optional(),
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
  getAgentTurnCardKeys(): string[];
  dispose(): void;
}

export function registerBoardsAgentHook(
  server: PluginServerContext,
  store: BoardsStore,
  isEnabled: () => Promise<boolean>,
): BoardsAgentIntegrationHandle {
  const runningAgents = new Map<string, PluginHookAgent>();
  let latestPaseo: PaseoApi | null = null;

  const getAgentTurnCardKeys = (): string[] => {
    const keys = new Set<string>();
    for (const agent of runningAgents.values()) {
      const metadata = latestPaseo?.agents.ref(agent.id).current()?.metadata ?? agent.metadata;
      for (const link of extractAgentCardLinks(metadata)) {
        keys.add(cardKey({ boardSlug: link.boardSlug, id: link.cardId }));
      }
    }
    return [...keys];
  };

  const tools = createBoardTools(store, getAgentTurnCardKeys);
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
      `Statuses: ${CARD_STATUSES.join(", ")}.`,
      "Cards are the user's interface with agents: each one is a self-contained space for one outcome (or a themed grab-bag of loose tasks), not a ticket. Projects are boards; together they form one board.",
      "- When the user references a card ID (e.g. 'work on CAIM-32'), read it (boards_get_card) before starting.",
      "- Move a card to in_progress when work starts. It stays there through every round of agent work and user feedback; never bounce it between columns per round.",
      "- When you stop and hand back, update the card: a Log line, the checklists, and a one-line `ask` saying exactly what you need from the user (a check, a decision, an approval, credentials). Clear `ask` (null) once it is answered.",
      "- Move to release only when the user explicitly accepts the work AND it is merged. Move to done only when every Rollout item is ticked (or there is none). If rollout needs code changes, move it back to in_progress. Never move to release or done on your own judgement.",
      "- Optional `start` and `target` dates in card frontmatter are human-only scheduling notes for personal capacity. Never set, edit, or estimate them, and never cut corners or alter engineering scope based on them.",
      "",
      "### Creating and shaping cards",
      "- A card is an outcome the user can accept in one go. Small tasks are checklist lines inside a card, never their own card.",
      "- Use shape: grab-bag for a themed batch of loose tasks without a single outcome; done when the list is empty or the user closes it.",
      "- Split by outcome and by where the user steps in, never by repo. If things would be reviewed or deployed together, they are one card. A card may change several projects: list the others in `touches` and the repos/branches under \"Where the work lives\".",
      "- Production steps (deploys, migrations, dashboard changes, backfills, monitoring) go in the card's Rollout section, never in a separate card.",
      "- Before creating a card, check whether an existing card already owns that outcome; extend it instead.",
      "- Write bodies a fresh session can pick up cold, with these sections: Goal, Done when, Where the work lives, Plan, Decisions, Waiting on you, Rollout, Log.",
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
      store.notifyChange(`agent.turn.start:${agent.id}`);
    }
  });

  const unregisterTurnAfter = server.addHook("agent.turn.after", async ({ agent }, context) => {
    notifyPaseo(context.paseo);
    const wasRunning = runningAgents.delete(agent.id);
    await inspectTurnAndLink(context.paseo, agent, store);
    if (wasRunning) store.notifyChange(`agent.turn.end:${agent.id}`);
  });

  const unregisterClose = server.addHook("agent.close.after", async ({ agent }) => {
    if (runningAgents.delete(agent.id)) store.notifyChange(`agent.close:${agent.id}`);
  });

  return {
    notifyPaseo,
    getAgentTurnCardKeys,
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
