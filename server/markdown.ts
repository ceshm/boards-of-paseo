import {
  CARD_STATUSES,
  DEFAULT_CARD_SHAPE,
  normalizeAsk,
  normalizeCardDate,
  normalizeCardShape,
  normalizeTags,
  normalizeTouches,
  type Card,
  type CardStatus,
} from "../shared/boards";

const STATUS_SET = new Set<string>(CARD_STATUSES);

const STATUS_ALIASES: Record<string, CardStatus> = {
  backlog: "backlog",
  todo: "todo",
  "to-do": "todo",
  "to_do": "todo",
  "in-progress": "in_progress",
  in_progress: "in_progress",
  inprogress: "in_progress",
  doing: "in_progress",
  // Legacy: `review` was removed in card model v2. Work under review is still part of the
  // in-progress loop, so legacy review cards land back in in_progress.
  review: "in_progress",
  "in-review": "in_progress",
  in_review: "in_progress",
  release: "release",
  ready: "release",
  "ready-to-ship": "release",
  ready_to_ship: "release",
  shipping: "release",
  done: "done",
  completed: "done",
};

export function normalizeCardStatus(raw: unknown): CardStatus {
  if (typeof raw !== "string") return "backlog";
  const key = raw.trim().toLowerCase();
  if (STATUS_SET.has(key)) return key as CardStatus;
  return STATUS_ALIASES[key] ?? "backlog";
}

function unquoteScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return String(JSON.parse(trimmed));
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseInlineArray(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === "\\" && quote === '"') {
      escape = true;
      current += ch;
      continue;
    }
    if ((ch === '"' || ch === "'") && quote === null) {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === quote) {
      quote = null;
      current += ch;
      continue;
    }
    if (ch === "," && quote === null) {
      items.push(unquoteScalar(current));
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) {
    items.push(unquoteScalar(current));
  }
  return items;
}

function parseFrontmatter(raw: string): { fields: Record<string, string | string[]>; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return { fields: {}, body: normalized.trim() };
  }

  const endMarker = normalized.indexOf("\n---", 3);
  if (endMarker === -1) {
    return { fields: {}, body: normalized.trim() };
  }

  const headerText = normalized.slice(4, endMarker);
  const afterEnd = endMarker + 4;
  let bodyStart = afterEnd;
  if (normalized[bodyStart] === "\n") bodyStart += 1;
  if (normalized[bodyStart] === "\n") bodyStart += 1;
  const body = normalized.slice(bodyStart).replace(/\n+$/, "");

  const fields: Record<string, string | string[]> = {};
  const lines = headerText.split("\n");
  let currentListKey: string | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (currentListKey && /^\s*-\s+/.test(line)) {
      const value = unquoteScalar(line.replace(/^\s*-\s+/, ""));
      const existing = fields[currentListKey];
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        fields[currentListKey] = [value];
      }
      continue;
    }

    currentListKey = null;
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;

    const key = line.slice(0, colonIdx).trim();
    const rawValue = line.slice(colonIdx + 1).trim();
    if (!rawValue) {
      fields[key] = [];
      currentListKey = key;
      continue;
    }

    if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
      fields[key] = parseInlineArray(rawValue);
    } else {
      fields[key] = unquoteScalar(rawValue);
    }
  }

  return { fields, body };
}

function formatScalar(value: string): string {
  if (
    value === "" ||
    /[:#[\]{},&*?|>!%@`"'\\]/.test(value) ||
    /^\s|\s$/.test(value) ||
    value === "true" ||
    value === "false" ||
    value === "null" ||
    /^-?\d+(\.\d+)?$/.test(value)
  ) {
    return JSON.stringify(value);
  }
  return value;
}

export function serializeCardMarkdown(card: Omit<Card, "boardSlug" | "filePath">): string {
  const tags = normalizeTags(card.tags);
  const formattedTags = `[${tags.map(formatScalar).join(", ")}]`;
  const lines = [
    "---",
    `id: ${formatScalar(card.id)}`,
    `title: ${formatScalar(card.title)}`,
    `status: ${card.status}`,
    `shape: ${card.shape ?? DEFAULT_CARD_SHAPE}`,
    ...(card.touches && card.touches.length > 0
      ? [`touches: [${card.touches.map(formatScalar).join(", ")}]`]
      : []),
    ...(card.ask ? [`ask: ${formatScalar(card.ask)}`] : []),
    ...(card.start ? [`start: ${card.start}`] : []),
    ...(card.target ? [`target: ${card.target}`] : []),
    `order: ${Number.isFinite(card.order) ? card.order : 1000}`,
    `tags: ${formattedTags}`,
    `archived: ${card.archived ? "true" : "false"}`,
    `createdAt: ${card.createdAt}`,
    `updatedAt: ${card.updatedAt}`,
    "---",
  ];
  const trimmedBody = card.body.replace(/\r\n/g, "\n").trimEnd();
  if (trimmedBody.length > 0) {
    return `${lines.join("\n")}\n\n${trimmedBody}\n`;
  }
  return `${lines.join("\n")}\n`;
}

export function parseCardMarkdown(input: {
  raw: string;
  boardSlug: string;
  fallbackId: string;
  filePath: string;
  fallbackTimestamp: string;
}): Card {
  const { fields, body } = parseFrontmatter(input.raw);
  const str = (key: string): string | undefined => {
    const val = fields[key];
    return typeof val === "string" ? val : undefined;
  };

  const id = str("id")?.trim() || input.fallbackId;
  const headingMatch = body.match(/^#\s+(.+)$/m);
  const title = str("title")?.trim() || headingMatch?.[1]?.trim() || id;
  const status = normalizeCardStatus(str("status") ?? str("column"));
  const parsedOrder = Number(str("order"));
  const order = Number.isFinite(parsedOrder) ? parsedOrder : 1000;

  const rawTags = fields.tags;
  const tags = Array.isArray(rawTags)
    ? normalizeTags(rawTags)
    : typeof rawTags === "string"
      ? normalizeTags(rawTags.split(","))
      : [];

  const shape = normalizeCardShape(str("shape"));
  const rawTouches = fields.touches;
  const touches = normalizeTouches(
    Array.isArray(rawTouches)
      ? rawTouches
      : typeof rawTouches === "string"
        ? rawTouches.split(",")
        : [],
    input.boardSlug,
  );
  const ask = normalizeAsk(str("ask"));
  const start = normalizeCardDate(str("start"));
  const target = normalizeCardDate(str("target"));

  const rawArchived = str("archived")?.toLowerCase();
  const archived = rawArchived === "true" || rawArchived === "1" || rawArchived === "yes";

  const createdAt = str("createdAt") || str("created") || input.fallbackTimestamp;
  const updatedAt = str("updatedAt") || str("updated") || createdAt;

  return {
    id,
    boardSlug: input.boardSlug,
    title,
    status,
    shape,
    touches,
    ask,
    start,
    target,
    order,
    tags,
    archived,
    body,
    createdAt,
    updatedAt,
    filePath: input.filePath,
  };
}
