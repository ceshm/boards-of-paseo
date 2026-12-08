import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const CARD_STATUSES = [
  "backlog",
  "todo",
  "in_progress",
  "release",
  "done",
] as const;

export type CardStatus = (typeof CARD_STATUSES)[number];

export const CARD_SHAPES = ["space", "grab-bag"] as const;
export type CardShape = (typeof CARD_SHAPES)[number];
export const DEFAULT_CARD_SHAPE: CardShape = "space";

/** Whose move it is on a card. `null` when the card is not in play (backlog, todo, done). */
export type CardTurn = "agent" | "human" | null;

export interface ColumnDefinition {
  readonly id: CardStatus;
  readonly label: string;
  readonly shortLabel: string;
  readonly accent: string;
}

export const CANONICAL_COLUMNS: readonly ColumnDefinition[] = [
  { id: "backlog", label: "Backlog", shortLabel: "Backlog", accent: "#7E8494" },
  { id: "todo", label: "Todo", shortLabel: "Todo", accent: "#D4D7DF" },
  { id: "in_progress", label: "In Progress", shortLabel: "Doing", accent: "#3B82F6" },
  { id: "release", label: "Release", shortLabel: "Release", accent: "#22C55E" },
  { id: "done", label: "Done", shortLabel: "Done", accent: "#7E8494" },
] as const;

export const BOARD_PALETTE = [
  "#2E8B8B", // analogue teal
  "#D97742", // burnt amber
  "#5E8C61", // pine moss
  "#B55D7A", // dusty rose
  "#5472AE", // slate blue
  "#C49B3B", // warm ochre
  "#8468B5", // muted violet
  "#C95A49", // terracotta
] as const;

export const AGENT_CARD_METADATA_KEY = "boards.card";
export const AGENT_CARDS_METADATA_KEY = "boards.cards";

export const AgentCardLinkSchema = z.object({
  boardSlug: z.string().min(1),
  cardId: z.string().min(1),
  pinned: z.boolean().optional(),
});

export type AgentCardLink = z.infer<typeof AgentCardLinkSchema>;

export const AgentCardLinksSchema = z.array(AgentCardLinkSchema);

export function extractAgentCardLink(metadata: unknown): AgentCardLink | null {
  const links = extractAgentCardLinks(metadata);
  return links[0] ?? null;
}

export function extractAgentCardLinks(metadata: unknown): AgentCardLink[] {
  if (!metadata || typeof metadata !== "object") return [];
  const record = metadata as Record<string, unknown>;
  const result: AgentCardLink[] = [];
  const seen = new Set<string>();

  const pushUnique = (link: AgentCardLink) => {
    const key = `${link.boardSlug}:${link.cardId.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push(link);
  };

  const rawList = record[AGENT_CARDS_METADATA_KEY];
  const parsedList = AgentCardLinksSchema.safeParse(rawList);
  if (parsedList.success) {
    for (const item of parsedList.data) pushUnique(item);
  }

  const rawSingle = record[AGENT_CARD_METADATA_KEY];
  const parsedSingle = AgentCardLinkSchema.safeParse(rawSingle);
  if (parsedSingle.success) {
    pushUnique(parsedSingle.data);
  }

  return result;
}

export function mergeAgentCardLinks(
  existing: readonly AgentCardLink[],
  additions: readonly AgentCardLink[],
  maxCards = 20,
): AgentCardLink[] {
  const next: AgentCardLink[] = existing.map((item) => ({ ...item }));
  for (const addition of additions) {
    const idx = next.findIndex(
      (item) =>
        item.boardSlug === addition.boardSlug &&
        item.cardId.toLowerCase() === addition.cardId.toLowerCase(),
    );
    if (idx >= 0) {
      if (addition.pinned && !next[idx].pinned) {
        next[idx] = { ...next[idx], pinned: true };
      }
      continue;
    }
    if (next.length < maxCards) {
      next.push({
        boardSlug: addition.boardSlug,
        cardId: addition.cardId,
        ...(addition.pinned ? { pinned: true } : {}),
      });
    }
  }
  return next;
}

export function removeAgentCardLink(
  existing: readonly AgentCardLink[],
  target: { boardSlug?: string; cardId: string },
): AgentCardLink[] {
  const targetId = target.cardId.toLowerCase();
  return existing.filter((item) => {
    if (item.cardId.toLowerCase() !== targetId) return true;
    if (target.boardSlug && item.boardSlug !== target.boardSlug) return true;
    return false;
  });
}

const FOCAL_STATUS_PRIORITY: Record<CardStatus, number> = {
  in_progress: 0,
  release: 1,
  todo: 2,
  done: 3,
  backlog: 4,
};

const LIST_STATUS_PRIORITY: Record<CardStatus, number> = {
  in_progress: 0,
  release: 1,
  todo: 2,
  backlog: 3,
  done: 4,
};

export function pickFocalCard(cards: readonly Card[]): Card | null {
  if (cards.length === 0) return null;
  let best = cards[0];
  let bestRank = FOCAL_STATUS_PRIORITY[best.status];
  for (let i = 1; i < cards.length; i += 1) {
    const candidate = cards[i];
    const rank = FOCAL_STATUS_PRIORITY[candidate.status];
    if (rank < bestRank) {
      best = candidate;
      bestRank = rank;
    }
  }
  return best;
}

export function sortCardsForPillList(cards: readonly Card[]): Card[] {
  return [...cards].sort((a, b) => {
    const rankDiff = LIST_STATUS_PRIORITY[a.status] - LIST_STATUS_PRIORITY[b.status];
    if (rankDiff !== 0) return rankDiff;
    if (a.order !== b.order) return a.order - b.order;
    return a.id.localeCompare(b.id);
  });
}

export function cardKey(card: Pick<Card, "boardSlug" | "id">): string {
  return `${card.boardSlug}:${card.id.toLowerCase()}`;
}

/**
 * Derives whose turn it is on a card.
 * - in_progress: the agent's turn while a linked agent is running, otherwise the human's
 *   (including cards no agent ever touched).
 * - release: always the human's turn (rollout is human work).
 * - backlog / todo / done: not in play.
 */
export function deriveCardTurn(
  card: Pick<Card, "boardSlug" | "id" | "status">,
  agentTurnCardKeys: ReadonlySet<string>,
): CardTurn {
  if (card.status === "release") return "human";
  if (card.status !== "in_progress") return null;
  return agentTurnCardKeys.has(cardKey(card)) ? "agent" : "human";
}

/** True when the card belongs to the project, either as its home board or via `touches`. */
export function cardInProject(card: Pick<Card, "boardSlug" | "touches">, slug: string): boolean {
  return card.boardSlug === slug || card.touches.includes(slug);
}

export function normalizeCardShape(raw: unknown): CardShape {
  if (typeof raw !== "string") return DEFAULT_CARD_SHAPE;
  const key = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (key === "grab-bag" || key === "grabbag" || key === "bag") return "grab-bag";
  return DEFAULT_CARD_SHAPE;
}

export function normalizeTouches(raw: readonly string[], homeSlug?: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const slug = item.trim().toLowerCase();
    if (!slug || slug === homeSlug || seen.has(slug)) continue;
    seen.add(slug);
    result.push(slug);
  }
  return result;
}

export function normalizeAsk(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.replace(/\s+/g, " ").trim();
  if (!value || value === "null" || value === "~") return null;
  return value;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/** Normalizes a calendar date to `YYYY-MM-DD`, or `null` if blank/invalid. */
export function normalizeCardDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "null" || trimmed === "~") return null;
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function getColumnByStatus(status: CardStatus): ColumnDefinition {
  return CANONICAL_COLUMNS.find((col) => col.id === status) ?? CANONICAL_COLUMNS[0];
}

export function statusDotSvg(status: CardStatus): string {
  if (status === "backlog") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><circle cx="6" cy="6" r="3.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
  }
  if (status === "todo") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4" fill="currentColor"/></svg>`;
  }
  const color = getColumnByStatus(status).accent;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4" fill="${color}"/></svg>`;
}

/** Returns all cards whose exact ID appears in `text`, ordered by first occurrence. */
export function findAllCardIdsInText(text: string, cards: readonly Card[]): Card[] {
  if (!text.trim() || cards.length === 0) return [];
  const hits: { card: Card; index: number }[] = [];

  for (const card of cards) {
    const escaped = card.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`, "i").exec(text);
    if (match) {
      hits.push({ card, index: match.index });
    }
  }

  hits.sort((a, b) => a.index - b.index);
  return hits.map((h) => h.card);
}

/** Returns the first card whose exact ID appears in `text` (ordered by position in `text`). */
export function findCardIdInText(text: string, cards: readonly Card[]): Card | null {
  return findAllCardIdsInText(text, cards)[0] ?? null;
}

/** Extracts cards referenced via `cards/<ID>.md` paths in text, ordered by first appearance. */
export function findCardPathsInText(text: string, cards: readonly Card[]): Card[] {
  if (!text.trim() || cards.length === 0) return [];
  const byId = new Map(cards.map((c) => [c.id.toLowerCase(), c]));
  const matches: Card[] = [];
  const seen = new Set<string>();
  const regex = /(?:^|[\s"'`=:/\\])cards[/\\]([A-Za-z0-9]+-\d+)\.md(?=$|[\s"'`;,)\]}])/gi;

  for (const match of text.matchAll(regex)) {
    const id = match[1]?.toLowerCase();
    if (!id || seen.has(id)) continue;
    const card = byId.get(id);
    if (card) {
      seen.add(id);
      matches.push(card);
    }
  }
  return matches;
}

export const CardStatusSchema = z.enum(CARD_STATUSES);

export const BoardConfigSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  prefix: z.string().min(1),
  color: z.string().min(1),
  repos: z.array(z.string()),
});

export type BoardConfig = z.infer<typeof BoardConfigSchema>;

export const CardSchema = z.object({
  id: z.string().min(1),
  boardSlug: z.string().min(1),
  title: z.string().min(1),
  status: CardStatusSchema,
  shape: z.enum(CARD_SHAPES),
  touches: z.array(z.string()),
  ask: z.string().nullable(),
  /** Human-only scheduling intent (`YYYY-MM-DD`): when to pick this up. */
  start: z.string().nullable(),
  /** Human-only scheduling intent (`YYYY-MM-DD`): rough target ship date. */
  target: z.string().nullable(),
  order: z.number(),
  tags: z.array(z.string()),
  archived: z.boolean(),
  body: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  filePath: z.string(),
});

export type Card = z.infer<typeof CardSchema>;

export const GitBackupStatusSchema = z.object({
  isGitRepo: z.boolean(),
  hasRemote: z.boolean(),
  branch: z.string().nullable(),
  dirtyCount: z.number(),
  ahead: z.number(),
  behind: z.number(),
  lastError: z.string().nullable(),
});

export type GitBackupStatus = z.infer<typeof GitBackupStatusSchema>;

export const BoardsSettingsSchema = z.object({
  boardsDir: z.string().default(""),
  injectAgentContext: z.boolean().default(true),
});

export type BoardsSettingsValues = z.infer<typeof BoardsSettingsSchema>;

export const boardsSettings = defineSettings({
  id: "boards",
  scope: "host",
  version: 1,
  schema: BoardsSettingsSchema,
});

export const boardsSnapshotRpc = defineRpc({
  name: "boards.snapshot",
  input: z.object({
    includeArchived: z.boolean().optional(),
  }),
  output: z.object({
    boardsDir: z.string(),
    boards: z.array(BoardConfigSchema),
    cards: z.array(CardSchema),
    /** `cardKey()`s of cards with a linked agent currently running (agent's turn). */
    agentTurnCardKeys: z.array(z.string()),
    gitStatus: GitBackupStatusSchema,
  }),
});

export const resolveWorkspaceBoardRpc = defineRpc({
  name: "boards.resolve_workspace",
  input: z.object({
    directory: z.string(),
    projectDisplayName: z.string().optional(),
  }),
  output: z.object({
    matchedSlug: z.string().nullable(),
    suggestedSlug: z.string(),
    suggestedName: z.string(),
    suggestedPrefix: z.string(),
    suggestedColor: z.string(),
    normalizedRepo: z.string().nullable(),
  }),
});

export const createBoardRpc = defineRpc({
  name: "boards.create_board",
  input: z.object({
    name: z.string().min(1),
    slug: z.string().optional(),
    prefix: z.string().min(1),
    color: z.string().optional(),
    repos: z.array(z.string()).optional(),
  }),
  output: z.object({
    board: BoardConfigSchema,
  }),
});

export const updateBoardRpc = defineRpc({
  name: "boards.update_board",
  input: z.object({
    slug: z.string().min(1),
    name: z.string().min(1).optional(),
    color: z.string().min(1).optional(),
    repos: z.array(z.string()).optional(),
  }),
  output: z.object({
    board: BoardConfigSchema,
  }),
});

export const createCardRpc = defineRpc({
  name: "boards.create_card",
  input: z.object({
    boardSlug: z.string().min(1),
    title: z.string().min(1),
    status: CardStatusSchema.optional(),
    shape: z.enum(CARD_SHAPES).optional(),
    touches: z.array(z.string()).optional(),
    ask: z.string().nullable().optional(),
    start: z.string().nullable().optional(),
    target: z.string().nullable().optional(),
    tags: z.array(z.string()).optional(),
    body: z.string().optional(),
    position: z.enum(["top", "bottom"]).optional(),
  }),
  output: z.object({
    card: CardSchema,
  }),
});

export const updateCardRpc = defineRpc({
  name: "boards.update_card",
  input: z.object({
    boardSlug: z.string().min(1),
    id: z.string().min(1),
    title: z.string().min(1).optional(),
    status: CardStatusSchema.optional(),
    shape: z.enum(CARD_SHAPES).optional(),
    touches: z.array(z.string()).optional(),
    ask: z.string().nullable().optional(),
    start: z.string().nullable().optional(),
    target: z.string().nullable().optional(),
    order: z.number().optional(),
    tags: z.array(z.string()).optional(),
    archived: z.boolean().optional(),
    body: z.string().optional(),
  }),
  output: z.object({
    card: CardSchema,
  }),
});

export const reorderCardRpc = defineRpc({
  name: "boards.reorder_card",
  input: z.object({
    boardSlug: z.string().min(1),
    id: z.string().min(1),
    targetStatus: CardStatusSchema,
    beforeCardId: z.string().nullable().optional(),
    afterCardId: z.string().nullable().optional(),
    orderedIdsInColumn: z.array(z.object({ boardSlug: z.string(), id: z.string() })).optional(),
  }),
  output: z.object({
    card: CardSchema,
  }),
});

export const archiveCardsRpc = defineRpc({
  name: "boards.archive_cards",
  input: z.object({
    cards: z.array(
      z.object({
        boardSlug: z.string().min(1),
        id: z.string().min(1),
      }),
    ),
    archived: z.boolean(),
  }),
  output: z.object({
    count: z.number(),
  }),
});

export const deleteCardRpc = defineRpc({
  name: "boards.delete_card",
  input: z.object({
    boardSlug: z.string().min(1),
    id: z.string().min(1),
  }),
  output: z.object({
    deleted: z.boolean(),
  }),
});

export const gitSyncRpc = defineRpc({
  name: "boards.git_sync",
  input: z.object({
    action: z.enum(["status", "init", "backup", "pull"]),
    message: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    summary: z.string(),
    gitStatus: GitBackupStatusSchema,
  }),
});

export const boardsChangedSub = defineSubscription({
  name: "boards.changed",
  input: z.object({}),
  event: z.object({
    version: z.number(),
    reason: z.string(),
  }),
});

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9._/-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    const clean = normalizeTag(tag);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

export function slugifyBoardName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "board";
}

export function suggestPrefix(name: string): string {
  const words = name
    .trim()
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return "TASK";
  if (words.length === 1) {
    return words[0].slice(0, 4).toUpperCase();
  }
  const acronym = words
    .map((w) => w[0])
    .join("")
    .slice(0, 4)
    .toUpperCase();
  return acronym.length >= 2 ? acronym : words[0].slice(0, 4).toUpperCase();
}
