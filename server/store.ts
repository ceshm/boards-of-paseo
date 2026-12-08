import { watch, type FSWatcher } from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
  BOARD_PALETTE,
  DEFAULT_CARD_SHAPE,
  normalizeAsk,
  normalizeCardDate,
  normalizeTags,
  normalizeTouches,
  slugifyBoardName,
  suggestPrefix,
  type BoardConfig,
  type Card,
  type CardShape,
  type CardStatus,
  type GitBackupStatus,
} from "../shared/boards";
import { getBoardsGitStatus, getDirectoryGitRemote, normalizeGitRemote } from "./git";
import { parseCardMarkdown, serializeCardMarkdown } from "./markdown";

export const DEFAULT_BOARDS_DIR = path.join(os.homedir(), ".paseo-boards");

export function resolveBoardsDir(configured?: string | null): string {
  const trimmed = configured?.trim();
  if (!trimmed) return DEFAULT_BOARDS_DIR;
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2));
  return path.resolve(trimmed);
}

function pickPaletteColor(existingCount: number): string {
  return BOARD_PALETTE[existingCount % BOARD_PALETTE.length];
}

function extractNumericSuffix(id: string, prefix: string): number {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = id.match(new RegExp(`^${escaped}-(\\d+)$`, "i"));
  if (match) return Number(match[1]);
  const generic = id.match(/-(\d+)$/);
  return generic ? Number(generic[1]) : 0;
}

function compareCards(a: Card, b: Card): number {
  if (a.order !== b.order) return a.order - b.order;
  if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
  return a.id.localeCompare(b.id);
}

export class BoardsStore {
  private boardsDir: string;
  private version = 1;
  private listeners = new Set<(event: { version: number; reason: string }) => void>();
  private watcher: FSWatcher | null = null;
  private watchDebounce: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(initialDir?: string) {
    this.boardsDir = resolveBoardsDir(initialDir);
  }

  getBoardsDir(): string {
    return this.boardsDir;
  }

  async setBoardsDir(nextDir?: string): Promise<void> {
    const resolved = resolveBoardsDir(nextDir);
    if (resolved === this.boardsDir && this.watcher) return;
    this.boardsDir = resolved;
    await this.ensureRootDir();
    this.restartWatcher();
    this.emitChange("settings.boardsDir");
  }

  async start(): Promise<void> {
    await this.ensureRootDir();
    this.restartWatcher();
  }

  dispose(): void {
    this.disposed = true;
    this.stopWatcher();
    this.listeners.clear();
  }

  subscribe(listener: (event: { version: number; reason: string }) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Lets other server modules (e.g. agent turn tracking) push a refresh to subscribers. */
  notifyChange(reason: string): void {
    this.emitChange(reason);
  }

  private emitChange(reason: string): void {
    if (this.disposed) return;
    this.version += 1;
    const payload = { version: this.version, reason };
    for (const listener of this.listeners) {
      try {
        listener(payload);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  private stopWatcher(): void {
    if (this.watchDebounce) {
      clearTimeout(this.watchDebounce);
      this.watchDebounce = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // Ignore close errors
      }
      this.watcher = null;
    }
  }

  private restartWatcher(): void {
    this.stopWatcher();
    if (this.disposed) return;
    try {
      this.watcher = watch(this.boardsDir, { recursive: true }, (_eventType, filename) => {
        if (typeof filename === "string") {
          const normalized = filename.replace(/\\/g, "/");
          if (normalized === ".git" || normalized.startsWith(".git/") || normalized.includes("/.git/")) {
            return;
          }
          if (normalized.endsWith(".DS_Store")) return;
        }
        if (this.watchDebounce) clearTimeout(this.watchDebounce);
        this.watchDebounce = setTimeout(() => {
          this.watchDebounce = null;
          this.emitChange("fs.watch");
        }, 120);
      });
      this.watcher.on("error", () => {
        // Ignore transient watcher errors
      });
    } catch {
      // Some filesystems don't support recursive watch; RPC mutations still emit changes
    }
  }

  private async ensureRootDir(): Promise<void> {
    await fs.mkdir(this.boardsDir, { recursive: true });
  }

  private boardDir(slug: string): string {
    return path.join(this.boardsDir, slug);
  }

  private boardConfigPath(slug: string): string {
    return path.join(this.boardDir(slug), "board.json");
  }

  private cardsDir(slug: string): string {
    return path.join(this.boardDir(slug), "cards");
  }

  private cardFilePath(slug: string, id: string): string {
    return path.join(this.cardsDir(slug), `${id}.md`);
  }

  async listBoards(): Promise<BoardConfig[]> {
    await this.ensureRootDir();
    const entries = await fs.readdir(this.boardsDir, { withFileTypes: true });
    const boards: BoardConfig[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const configPath = this.boardConfigPath(entry.name);
      try {
        const raw = await fs.readFile(configPath, "utf8");
        const parsed = JSON.parse(raw) as Partial<BoardConfig>;
        const slug = entry.name;
        const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : slug;
        const prefix =
          typeof parsed.prefix === "string" && parsed.prefix.trim()
            ? parsed.prefix.trim().toUpperCase()
            : suggestPrefix(name);
        const color =
          typeof parsed.color === "string" && parsed.color.trim()
            ? parsed.color.trim()
            : pickPaletteColor(boards.length);
        const repos = Array.isArray(parsed.repos)
          ? parsed.repos.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
          : [];
        boards.push({ slug, name, prefix, color, repos });
      } catch {
        // Skip directories without valid board.json
      }
    }

    boards.sort((a, b) => a.name.localeCompare(b.name));
    return boards;
  }

  async getBoard(slug: string): Promise<BoardConfig | null> {
    const boards = await this.listBoards();
    return boards.find((board) => board.slug === slug) ?? null;
  }

  async listCards(options?: { boardSlug?: string; includeArchived?: boolean }): Promise<Card[]> {
    const boards = options?.boardSlug
      ? (await this.listBoards()).filter((b) => b.slug === options.boardSlug)
      : await this.listBoards();

    const cards: Card[] = [];
    for (const board of boards) {
      const dir = this.cardsDir(board.slug);
      let files: string[];
      try {
        files = await fs.readdir(dir);
      } catch {
        continue;
      }

      for (const file of files) {
        if (!file.endsWith(".md")) continue;
        const fullPath = path.join(dir, file);
        try {
          const [raw, stat] = await Promise.all([fs.readFile(fullPath, "utf8"), fs.stat(fullPath)]);
          const fallbackId = file.slice(0, -3);
          const card = parseCardMarkdown({
            raw,
            boardSlug: board.slug,
            fallbackId,
            filePath: fullPath,
            fallbackTimestamp: stat.mtime.toISOString(),
          });
          if (!options?.includeArchived && card.archived) continue;
          cards.push(card);
        } catch {
          // Ignore unreadable files
        }
      }
    }

    cards.sort(compareCards);
    return cards;
  }

  async findCardById(rawId: string): Promise<Card | null> {
    const target = rawId.trim().toLowerCase();
    if (!target) return null;
    const allCards = await this.listCards({ includeArchived: true });
    return allCards.find((card) => card.id.toLowerCase() === target) ?? null;
  }

  async getSnapshot(includeArchived = false): Promise<{
    boardsDir: string;
    boards: BoardConfig[];
    cards: Card[];
    gitStatus: GitBackupStatus;
  }> {
    const [boards, cards, gitStatus] = await Promise.all([
      this.listBoards(),
      this.listCards({ includeArchived }),
      getBoardsGitStatus(this.boardsDir),
    ]);
    return {
      boardsDir: this.boardsDir,
      boards,
      cards,
      gitStatus,
    };
  }

  async resolveWorkspaceBoard(input: {
    directory: string;
    projectDisplayName?: string;
  }): Promise<{
    matchedSlug: string | null;
    suggestedSlug: string;
    suggestedName: string;
    suggestedPrefix: string;
    suggestedColor: string;
    normalizedRepo: string | null;
  }> {
    const [boards, normalizedRepo] = await Promise.all([
      this.listBoards(),
      getDirectoryGitRemote(input.directory),
    ]);

    const folderName = path.basename(input.directory.replace(/\/+$/, "")) || "project";
    const suggestedName = input.projectDisplayName?.trim() || folderName;
    const suggestedSlug = slugifyBoardName(folderName);
    const suggestedPrefix = suggestPrefix(suggestedName);
    const suggestedColor = pickPaletteColor(boards.length);

    let matched: BoardConfig | undefined;

    if (normalizedRepo) {
      matched = boards.find((board) =>
        board.repos.some((repo) => {
          const norm = normalizeGitRemote(repo) ?? repo.trim().toLowerCase();
          return norm === normalizedRepo || normalizedRepo.endsWith(`/${norm}`);
        }),
      );
    }

    if (!matched) {
      const normalizedDir = path.resolve(input.directory).toLowerCase();
      matched = boards.find((board) =>
        board.repos.some((repo) => repo.trim().toLowerCase() === normalizedDir),
      );
    }

    if (!matched) {
      const lowerSlug = suggestedSlug.toLowerCase();
      const lowerName = suggestedName.toLowerCase();
      matched = boards.find(
        (board) =>
          board.slug.toLowerCase() === lowerSlug ||
          board.name.toLowerCase() === lowerName,
      );
    }

    return {
      matchedSlug: matched?.slug ?? null,
      suggestedSlug,
      suggestedName,
      suggestedPrefix,
      suggestedColor,
      normalizedRepo,
    };
  }

  async createBoard(input: {
    name: string;
    slug?: string;
    prefix: string;
    color?: string;
    repos?: string[];
  }): Promise<BoardConfig> {
    await this.ensureRootDir();
    const existing = await this.listBoards();
    const baseSlug = slugifyBoardName(input.slug?.trim() || input.name);

    let slug = baseSlug;
    let suffix = 2;
    while (existing.some((b) => b.slug === slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const prefix = input.prefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "");
    if (!prefix) {
      throw new Error("Board prefix must contain at least one letter or digit.");
    }

    const repos = Array.from(
      new Set(
        (input.repos ?? [])
          .map((repo) => normalizeGitRemote(repo) ?? repo.trim())
          .filter(Boolean),
      ),
    );

    const board: BoardConfig = {
      slug,
      name: input.name.trim(),
      prefix,
      color: input.color?.trim() || pickPaletteColor(existing.length),
      repos,
    };

    await fs.mkdir(this.cardsDir(slug), { recursive: true });
    await fs.writeFile(this.boardConfigPath(slug), `${JSON.stringify(board, null, 2)}\n`, "utf8");
    this.emitChange(`board.create:${slug}`);
    return board;
  }

  async updateBoard(input: {
    slug: string;
    name?: string;
    color?: string;
    repos?: string[];
  }): Promise<BoardConfig> {
    const existing = await this.getBoard(input.slug);
    if (!existing) {
      throw new Error(`Board "${input.slug}" not found.`);
    }

    const updated: BoardConfig = {
      ...existing,
      name: input.name !== undefined ? input.name.trim() || existing.name : existing.name,
      color: input.color !== undefined ? input.color.trim() || existing.color : existing.color,
      repos:
        input.repos !== undefined
          ? Array.from(
              new Set(
                input.repos
                  .map((repo) => normalizeGitRemote(repo) ?? repo.trim())
                  .filter(Boolean),
              ),
            )
          : existing.repos,
    };

    await fs.writeFile(this.boardConfigPath(existing.slug), `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    this.emitChange(`board.update:${existing.slug}`);
    return updated;
  }

  async createCard(input: {
    boardSlug: string;
    title: string;
    status?: CardStatus;
    shape?: CardShape;
    touches?: string[];
    ask?: string | null;
    start?: string | null;
    target?: string | null;
    tags?: string[];
    body?: string;
    position?: "top" | "bottom";
  }): Promise<Card> {
    const board = await this.getBoard(input.boardSlug);
    if (!board) {
      throw new Error(`Board "${input.boardSlug}" not found.`);
    }

    const existingCards = await this.listCards({ boardSlug: board.slug, includeArchived: true });
    let maxNum = 0;
    for (const card of existingCards) {
      const n = extractNumericSuffix(card.id, board.prefix);
      if (n > maxNum) maxNum = n;
    }

    const id = `${board.prefix}-${maxNum + 1}`;
    const status: CardStatus = input.status ?? "todo";
    const statusCards = existingCards.filter((c) => !c.archived && c.status === status).sort(compareCards);

    let order = 1000;
    if (statusCards.length > 0) {
      if (input.position === "top") {
        order = statusCards[0].order - 1000;
      } else {
        order = statusCards[statusCards.length - 1].order + 1000;
      }
    }

    const now = new Date().toISOString();
    const filePath = this.cardFilePath(board.slug, id);
    const card: Card = {
      id,
      boardSlug: board.slug,
      title: input.title.trim(),
      status,
      shape: input.shape ?? DEFAULT_CARD_SHAPE,
      touches: normalizeTouches(input.touches ?? [], board.slug),
      ask: normalizeAsk(input.ask),
      start: normalizeCardDate(input.start),
      target: normalizeCardDate(input.target),
      order,
      tags: normalizeTags(input.tags ?? []),
      archived: false,
      body: (input.body ?? "").trimEnd(),
      createdAt: now,
      updatedAt: now,
      filePath,
    };

    await fs.mkdir(this.cardsDir(board.slug), { recursive: true });
    await fs.writeFile(filePath, serializeCardMarkdown(card), "utf8");
    this.emitChange(`card.create:${id}`);
    return card;
  }

  private async writeCard(card: Card): Promise<void> {
    await fs.mkdir(path.dirname(card.filePath), { recursive: true });
    await fs.writeFile(card.filePath, serializeCardMarkdown(card), "utf8");
  }

  async updateCard(input: {
    boardSlug: string;
    id: string;
    title?: string;
    status?: CardStatus;
    shape?: CardShape;
    touches?: string[];
    /** `null` clears the ask; `undefined` leaves it unchanged. */
    ask?: string | null;
    /** `null` clears the start date; `undefined` leaves it unchanged. */
    start?: string | null;
    /** `null` clears the target date; `undefined` leaves it unchanged. */
    target?: string | null;
    order?: number;
    tags?: string[];
    archived?: boolean;
    body?: string;
  }): Promise<Card> {
    const cards = await this.listCards({ boardSlug: input.boardSlug, includeArchived: true });
    const existing = cards.find((c) => c.id.toLowerCase() === input.id.toLowerCase());
    if (!existing) {
      throw new Error(`Card "${input.id}" not found in board "${input.boardSlug}".`);
    }

    let nextOrder = input.order ?? existing.order;
    if (input.status !== undefined && input.status !== existing.status && input.order === undefined) {
      const targetColumnCards = cards
        .filter((c) => !c.archived && c.status === input.status && c.id !== existing.id)
        .sort(compareCards);
      nextOrder =
        targetColumnCards.length > 0
          ? targetColumnCards[targetColumnCards.length - 1].order + 1000
          : 1000;
    }

    const updated: Card = {
      ...existing,
      title: input.title !== undefined ? input.title.trim() || existing.title : existing.title,
      status: input.status ?? existing.status,
      shape: input.shape ?? existing.shape,
      touches:
        input.touches !== undefined
          ? normalizeTouches(input.touches, existing.boardSlug)
          : existing.touches,
      ask: input.ask !== undefined ? normalizeAsk(input.ask) : existing.ask,
      start: input.start !== undefined ? normalizeCardDate(input.start) : existing.start,
      target: input.target !== undefined ? normalizeCardDate(input.target) : existing.target,
      order: nextOrder,
      tags: input.tags !== undefined ? normalizeTags(input.tags) : existing.tags,
      archived: input.archived ?? existing.archived,
      body: input.body !== undefined ? input.body.trimEnd() : existing.body,
      updatedAt: new Date().toISOString(),
    };

    await this.writeCard(updated);
    this.emitChange(`card.update:${updated.id}`);
    return updated;
  }

  async reorderCard(input: {
    boardSlug: string;
    id: string;
    targetStatus: CardStatus;
    beforeCardId?: string | null;
    afterCardId?: string | null;
    orderedIdsInColumn?: { boardSlug: string; id: string }[];
  }): Promise<Card> {
    const allCards = await this.listCards({ includeArchived: true });
    const card = allCards.find(
      (c) => c.boardSlug === input.boardSlug && c.id.toLowerCase() === input.id.toLowerCase(),
    );
    if (!card) {
      throw new Error(`Card "${input.id}" not found in board "${input.boardSlug}".`);
    }

    const now = new Date().toISOString();

    if (input.orderedIdsInColumn && input.orderedIdsInColumn.length > 0) {
      const targetIdx = input.orderedIdsInColumn.findIndex(
        (entry) => entry.boardSlug === card.boardSlug && entry.id.toLowerCase() === card.id.toLowerCase(),
      );

      if (targetIdx !== -1) {
        const lookup = new Map(allCards.map((c) => [`${c.boardSlug}:${c.id.toLowerCase()}`, c]));
        const prevEntry = targetIdx > 0 ? input.orderedIdsInColumn[targetIdx - 1] : null;
        const nextEntry =
          targetIdx < input.orderedIdsInColumn.length - 1
            ? input.orderedIdsInColumn[targetIdx + 1]
            : null;
        const prevCard = prevEntry
          ? lookup.get(`${prevEntry.boardSlug}:${prevEntry.id.toLowerCase()}`) ?? null
          : null;
        const nextCard = nextEntry
          ? lookup.get(`${nextEntry.boardSlug}:${nextEntry.id.toLowerCase()}`) ?? null
          : null;

        let newOrder: number | null = null;
        if (prevCard && nextCard) {
          if (nextCard.order - prevCard.order > 0.001) {
            newOrder = (prevCard.order + nextCard.order) / 2;
          }
        } else if (prevCard && !nextCard) {
          newOrder = prevCard.order + 1000;
        } else if (!prevCard && nextCard) {
          newOrder = nextCard.order - 1000;
        } else {
          newOrder = 1000;
        }

        if (newOrder !== null) {
          const updated: Card = {
            ...card,
            status: input.targetStatus,
            order: Math.round(newOrder * 1000) / 1000,
            updatedAt: now,
          };
          await this.writeCard(updated);
          this.emitChange(`card.reorder:${updated.id}`);
          return updated;
        }

        // Dense collision fallback: re-space all cards in this ordered list cleanly
        let resultCard: Card = card;
        for (let i = 0; i < input.orderedIdsInColumn.length; i += 1) {
          const entry = input.orderedIdsInColumn[i];
          const item = lookup.get(`${entry.boardSlug}:${entry.id.toLowerCase()}`);
          if (!item) continue;
          const nextItem: Card = {
            ...item,
            status: item.id === card.id && item.boardSlug === card.boardSlug ? input.targetStatus : item.status,
            order: (i + 1) * 1000,
            updatedAt: now,
          };
          await this.writeCard(nextItem);
          if (item.id === card.id && item.boardSlug === card.boardSlug) {
            resultCard = nextItem;
          }
        }
        this.emitChange(`card.reorder:${resultCard.id}`);
        return resultCard;
      }
    }

    // Fallback when moving to another column without an explicit ordered list
    const columnCards = allCards
      .filter((c) => !c.archived && c.status === input.targetStatus && !(c.boardSlug === card.boardSlug && c.id === card.id))
      .sort(compareCards);

    let nextOrder = columnCards.length > 0 ? columnCards[columnCards.length - 1].order + 1000 : 1000;
    if (input.beforeCardId) {
      const before = columnCards.find((c) => c.id.toLowerCase() === input.beforeCardId?.toLowerCase());
      if (before) {
        const idx = columnCards.indexOf(before);
        const prev = idx > 0 ? columnCards[idx - 1] : null;
        nextOrder = prev ? (prev.order + before.order) / 2 : before.order - 1000;
      }
    } else if (input.afterCardId) {
      const after = columnCards.find((c) => c.id.toLowerCase() === input.afterCardId?.toLowerCase());
      if (after) {
        const idx = columnCards.indexOf(after);
        const next = idx < columnCards.length - 1 ? columnCards[idx + 1] : null;
        nextOrder = next ? (after.order + next.order) / 2 : after.order + 1000;
      }
    }

    const updated: Card = {
      ...card,
      status: input.targetStatus,
      order: Math.round(nextOrder * 1000) / 1000,
      updatedAt: now,
    };
    await this.writeCard(updated);
    this.emitChange(`card.reorder:${updated.id}`);
    return updated;
  }

  async archiveCards(items: readonly { boardSlug: string; id: string }[], archived: boolean): Promise<number> {
    let count = 0;
    for (const item of items) {
      try {
        await this.updateCard({
          boardSlug: item.boardSlug,
          id: item.id,
          archived,
        });
        count += 1;
      } catch {
        // Ignore missing cards
      }
    }
    return count;
  }

  async deleteCard(boardSlug: string, id: string): Promise<boolean> {
    const cards = await this.listCards({ boardSlug, includeArchived: true });
    const existing = cards.find((c) => c.id.toLowerCase() === id.toLowerCase());
    if (!existing) return false;
    await fs.unlink(existing.filePath);
    this.emitChange(`card.delete:${existing.id}`);
    return true;
  }
}
