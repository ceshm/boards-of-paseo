import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import {
  AGENT_CARDS_METADATA_KEY,
  AGENT_CARD_METADATA_KEY,
  CARD_STATUSES,
  cardInProject,
  cardKey,
  deriveCardTurn,
  extractAgentCardLink,
  extractAgentCardLinks,
  findAllCardIdsInText,
  findCardIdInText,
  findCardPathsInText,
  mergeAgentCardLinks,
  normalizeCardDate,
  pickFocalCard,
  removeAgentCardLink,
  statusDotSvg,
} from "../shared/boards";
import {
  buildContinuousWeeks,
  computeDatesForCalendarDrag,
  formatCardScheduleLabel,
  getCardScheduleKind,
  isCardOverdue,
  isWeekendOnlyCard,
  layoutWeekSegments,
} from "../shared/calendar";
import { extractCardsFromShellCommand } from "./agent-integration";
import { normalizeGitRemote } from "./git";
import { parseCardMarkdown, serializeCardMarkdown } from "./markdown";
import { BoardsStore } from "./store";

describe("markdown frontmatter round-trip", () => {
  it("serializes and parses titles with colons, tags, and markdown body", () => {
    const serialized = serializeCardMarkdown({
      id: "CAIM-32",
      title: "Fix billing: export CSV & totals",
      status: "in_progress",
      shape: "grab-bag",
      touches: ["ancana-api", "gutenberg"],
      ask: "Check the totals: does the CSV match?",
      start: "2026-12-08",
      target: "2026-12-12",
      order: 2500,
      tags: ["#Billing-V2", "q4", "billing-v2"],
      archived: false,
      body: "## Scope\n- Export CSV\n- Verify totals",
      createdAt: "2026-11-23T10:00:00.000Z",
      updatedAt: "2026-11-23T11:00:00.000Z",
    });

    const parsed = parseCardMarkdown({
      raw: serialized,
      boardSlug: "caim",
      fallbackId: "CAIM-32",
      filePath: "/tmp/CAIM-32.md",
      fallbackTimestamp: "2026-11-23T09:00:00.000Z",
    });

    assert.equal(parsed.id, "CAIM-32");
    assert.equal(parsed.title, "Fix billing: export CSV & totals");
    assert.equal(parsed.status, "in_progress");
    assert.equal(parsed.order, 2500);
    assert.equal(parsed.shape, "grab-bag");
    assert.deepEqual(parsed.touches, ["ancana-api", "gutenberg"]);
    assert.equal(parsed.ask, "Check the totals: does the CSV match?");
    assert.equal(parsed.start, "2026-12-08");
    assert.equal(parsed.target, "2026-12-12");
    assert.deepEqual(parsed.tags, ["billing-v2", "q4"]);
    assert.equal(parsed.archived, false);
    assert.equal(parsed.body, "## Scope\n- Export CSV\n- Verify totals");
  });

  it("parses hand-edited multi-line YAML tags and status aliases", () => {
    const handWritten = [
      "---",
      "id: API-7",
      "title: Add webhook retries",
      "column: in-review",
      "tags:",
      "  - Billing",
      "  - urgent",
      "---",
      "",
      "Retry exponential backoff.",
    ].join("\n");

    const parsed = parseCardMarkdown({
      raw: handWritten,
      boardSlug: "ancana-api",
      fallbackId: "API-7",
      filePath: "/tmp/API-7.md",
      fallbackTimestamp: "2026-11-23T09:00:00.000Z",
    });

    // Legacy review statuses fold back into the in-progress loop (card model v2).
    assert.equal(parsed.status, "in_progress");
    assert.equal(parsed.shape, "space");
    assert.deepEqual(parsed.touches, []);
    assert.equal(parsed.ask, null);
    assert.deepEqual(parsed.tags, ["billing", "urgent"]);
    assert.equal(parsed.body, "Retry exponential backoff.");
  });
});

describe("git remote normalization", () => {
  it("normalizes ssh and https remotes identically", () => {
    assert.equal(
      normalizeGitRemote("git@github.com:Ancana/Caim.git"),
      "github.com/ancana/caim",
    );
    assert.equal(
      normalizeGitRemote("https://github.com/ancana/caim.git"),
      "github.com/ancana/caim",
    );
  });
});

describe("BoardsStore", () => {
  it("creates boards, increments IDs monotonically, reorders, and archives cleanly", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "boards-of-paseo-test-"));
    const store = new BoardsStore(tmpDir);

    try {
      const board = await store.createBoard({
        name: "Caim",
        prefix: "CAIM",
        repos: ["git@github.com:ancana/caim.git"],
      });
      assert.equal(board.slug, "caim");
      assert.equal(board.prefix, "CAIM");
      assert.deepEqual(board.repos, ["github.com/ancana/caim"]);

      const c1 = await store.createCard({
        boardSlug: "caim",
        title: "First card",
        status: "todo",
        tags: ["billing-v2"],
      });
      const c2 = await store.createCard({
        boardSlug: "caim",
        title: "Second card",
        status: "todo",
        tags: ["billing-v2"],
      });
      const c3 = await store.createCard({
        boardSlug: "caim",
        title: "Third card",
        status: "todo",
      });

      assert.equal(c1.id, "CAIM-1");
      assert.equal(c2.id, "CAIM-2");
      assert.equal(c3.id, "CAIM-3");

      // Move c3 between c1 and c2
      const moved = await store.reorderCard({
        boardSlug: "caim",
        id: "CAIM-3",
        targetStatus: "todo",
        orderedIdsInColumn: [
          { boardSlug: "caim", id: "CAIM-1" },
          { boardSlug: "caim", id: "CAIM-3" },
          { boardSlug: "caim", id: "CAIM-2" },
        ],
      });
      assert.equal(moved.order, 1500);

      const ordered = await store.listCards({ boardSlug: "caim" });
      assert.deepEqual(
        ordered.map((c) => c.id),
        ["CAIM-1", "CAIM-3", "CAIM-2"],
      );

      // Case-insensitive lookup for AI agents
      const found = await store.findCardById("caim-2");
      assert.equal(found?.title, "Second card");

      // Archive c1 and ensure it disappears from active list but stays findable
      const archivedCount = await store.archiveCards([{ boardSlug: "caim", id: "CAIM-1" }], true);
      assert.equal(archivedCount, 1);

      const active = await store.listCards({ boardSlug: "caim" });
      assert.deepEqual(
        active.map((c) => c.id),
        ["CAIM-3", "CAIM-2"],
      );
      assert.equal((await store.findCardById("CAIM-1"))?.archived, true);

      // Next ID should still be CAIM-4 even with CAIM-1 archived
      const c4 = await store.createCard({ boardSlug: "caim", title: "Fourth" });
      assert.equal(c4.id, "CAIM-4");
    } finally {
      store.dispose();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("composer pill helpers", () => {
  it("generates valid Paseo SVG dots for every canonical status", () => {
    for (const status of CARD_STATUSES) {
      const svg = statusDotSvg(status);
      assert.equal(findSvgIconProblem(svg), null, `SVG invalid for status ${status}`);
    }
  });

  it("extracts agent card link metadata safely", () => {
    assert.deepEqual(
      extractAgentCardLink({
        [AGENT_CARD_METADATA_KEY]: { boardSlug: "caim", cardId: "CAIM-32" },
      }),
      { boardSlug: "caim", cardId: "CAIM-32" },
    );
    assert.equal(extractAgentCardLink({}), null);
    assert.equal(extractAgentCardLink({ [AGENT_CARD_METADATA_KEY]: null }), null);
  });

  it("matches exact card IDs in text without partial false positives", () => {
    const cards = [
      {
        id: "CAIM-1",
        boardSlug: "caim",
        title: "First",
        status: "in_progress" as const,
        shape: "space" as const,
        touches: [],
        ask: null,
        start: null,
        target: null,
        order: 1000,
        tags: [],
        archived: false,
        body: "",
        createdAt: "2026-11-23T00:00:00.000Z",
        updatedAt: "2026-11-23T00:00:00.000Z",
        filePath: "/tmp/CAIM-1.md",
      },
      {
        id: "CAIM-12",
        boardSlug: "caim",
        title: "Twelfth",
        status: "todo" as const,
        shape: "space" as const,
        touches: [],
        ask: null,
        start: null,
        target: null,
        order: 2000,
        tags: [],
        archived: false,
        body: "",
        createdAt: "2026-11-23T00:00:00.000Z",
        updatedAt: "2026-11-23T00:00:00.000Z",
        filePath: "/tmp/CAIM-12.md",
      },
    ];
    assert.equal(findCardIdInText("Please work on caim-12 now", cards)?.id, "CAIM-12");
    assert.equal(findCardIdInText("Work on CAIM-12 and also read CAIM-1", cards)?.id, "CAIM-12");
    assert.equal(findCardIdInText("Unrelated text CAIM-120", cards), null);
  });

  it("extracts card paths from shell commands and file reads in order", () => {
    const cards = [
      {
        id: "ANCAPI-1",
        boardSlug: "ancana-api",
        title: "Obrist spec",
        status: "in_progress" as const,
        shape: "space" as const,
        touches: [],
        ask: null,
        start: null,
        target: null,
        order: 1000,
        tags: [],
        archived: false,
        body: "",
        createdAt: "2026-11-23T00:00:00.000Z",
        updatedAt: "2026-11-23T00:00:00.000Z",
        filePath: "/Users/cesar/.paseo-boards/ancana-api/cards/ANCAPI-1.md",
      },
      {
        id: "CAIM-2",
        boardSlug: "caim",
        title: "UI",
        status: "todo" as const,
        shape: "space" as const,
        touches: [],
        ask: null,
        start: null,
        target: null,
        order: 2000,
        tags: [],
        archived: false,
        body: "",
        createdAt: "2026-11-23T00:00:00.000Z",
        updatedAt: "2026-11-23T00:00:00.000Z",
        filePath: "/Users/cesar/.paseo-boards/caim/cards/CAIM-2.md",
      },
    ];
    const found = findCardPathsInText(
      "cat /Users/cesar/.paseo-boards/ancana-api/cards/ANCAPI-1.md; cat ~/.paseo-boards/caim/cards/CAIM-2.md",
      cards,
    );
    assert.deepEqual(
      found.map((c) => c.id),
      ["ANCAPI-1", "CAIM-2"],
    );
  });

  it("supports multi-card metadata links, deduped merging, removal, and focal priority", () => {
    const extracted = extractAgentCardLinks({
      [AGENT_CARDS_METADATA_KEY]: [
        { boardSlug: "ancana-api", cardId: "ANCAPI-1" },
        { boardSlug: "caim", cardId: "CAIM-2", pinned: true },
      ],
      [AGENT_CARD_METADATA_KEY]: { boardSlug: "ancana-api", cardId: "ANCAPI-1" },
    });
    assert.equal(extracted.length, 2);

    const merged = mergeAgentCardLinks(extracted, [
      { boardSlug: "ancana-api", cardId: "ANCAPI-1", pinned: true },
      { boardSlug: "caim", cardId: "CAIM-3" },
    ]);
    assert.deepEqual(
      merged.map((m) => [m.cardId, Boolean(m.pinned)]),
      [
        ["ANCAPI-1", true],
        ["CAIM-2", true],
        ["CAIM-3", false],
      ],
    );

    const afterRemove = removeAgentCardLink(merged, { cardId: "caim-2" });
    assert.deepEqual(
      afterRemove.map((m) => m.cardId),
      ["ANCAPI-1", "CAIM-3"],
    );

    const sampleCards = [
      {
        id: "CAIM-1",
        boardSlug: "caim",
        title: "Done task",
        status: "done" as const,
        shape: "space" as const,
        touches: [],
        ask: null,
        start: null,
        target: null,
        order: 1000,
        tags: [],
        archived: false,
        body: "",
        createdAt: "2026-11-23T00:00:00.000Z",
        updatedAt: "2026-11-23T00:00:00.000Z",
        filePath: "/tmp/CAIM-1.md",
      },
      {
        id: "CAIM-2",
        boardSlug: "caim",
        title: "Release task",
        status: "release" as const,
        shape: "space" as const,
        touches: [],
        ask: null,
        start: null,
        target: null,
        order: 2000,
        tags: [],
        archived: false,
        body: "",
        createdAt: "2026-11-23T00:00:00.000Z",
        updatedAt: "2026-11-23T00:00:00.000Z",
        filePath: "/tmp/CAIM-2.md",
      },
      {
        id: "CAIM-3",
        boardSlug: "caim",
        title: "Active task",
        status: "in_progress" as const,
        shape: "space" as const,
        touches: [],
        ask: null,
        start: null,
        target: null,
        order: 3000,
        tags: [],
        archived: false,
        body: "",
        createdAt: "2026-11-23T00:00:00.000Z",
        updatedAt: "2026-11-23T00:00:00.000Z",
        filePath: "/tmp/CAIM-3.md",
      },
    ];

    assert.equal(pickFocalCard(sampleCards)?.id, "CAIM-3");
    assert.equal(pickFocalCard(sampleCards.slice(0, 2))?.id, "CAIM-2");
    assert.deepEqual(
      findAllCardIdsInText("Tackle CAIM-3 then verify CAIM-1", sampleCards).map((c) => c.id),
      ["CAIM-3", "CAIM-1"],
    );

    const bashScript = [
      'set -e',
      'B=/Users/cesar/.paseo-boards',
      'card() { cat > "$B/$1/cards/$2.md" <<EOF',
      'EOF',
      '}',
      'card caim CAIM-2 "Release task" todo 2000',
      'card caim CAIM-3 "Active task" in_progress 3000',
    ].join("\n");
    assert.deepEqual(
      extractCardsFromShellCommand(bashScript, sampleCards, "/Users/cesar/.paseo-boards").map(
        (c) => c.id,
      ),
      ["CAIM-2", "CAIM-3"],
    );
  });
});

describe("card model v2", () => {
  const parse = (lines: string[], boardSlug = "caim") =>
    parseCardMarkdown({
      raw: lines.join("\n"),
      boardSlug,
      fallbackId: "CAIM-9",
      filePath: "/tmp/CAIM-9.md",
      fallbackTimestamp: "2026-12-05T00:00:00.000Z",
    });

  it("has release instead of review as a canonical status", () => {
    assert.deepEqual([...CARD_STATUSES], ["backlog", "todo", "in_progress", "release", "done"]);
  });

  it("maps release aliases and legacy review to the v2 statuses", () => {
    const statusOf = (raw: string) => parse(["---", `status: ${raw}`, "---"]).status;
    assert.equal(statusOf("release"), "release");
    assert.equal(statusOf("ready-to-ship"), "release");
    assert.equal(statusOf("review"), "in_progress");
    assert.equal(statusOf("in_review"), "in_progress");
  });

  it("normalizes touches (drops the home board, dedupes) and nullable ask", () => {
    const card = parse([
      "---",
      "touches: [Ancana-API, caim, ancana-api, gutenberg]",
      "ask: null",
      "shape: Grab bag",
      "---",
    ]);
    assert.deepEqual(card.touches, ["ancana-api", "gutenberg"]);
    assert.equal(card.ask, null);
    assert.equal(card.shape, "grab-bag");
    assert.equal(parse(["---", 'ask: ""', "---"]).ask, null);
    assert.equal(parse(["---", "shape: whatever", "---"]).shape, "space");
  });

  it("omits empty touches and ask from serialized frontmatter", () => {
    const serialized = serializeCardMarkdown({
      id: "CAIM-9",
      title: "Plain card",
      status: "todo",
      shape: "space",
      touches: [],
      ask: null,
      start: null,
      target: null,
      order: 1000,
      tags: [],
      archived: false,
      body: "",
      createdAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
    });
    assert.match(serialized, /^shape: space$/m);
    assert.doesNotMatch(serialized, /^touches:/m);
    assert.doesNotMatch(serialized, /^ask:/m);
    assert.doesNotMatch(serialized, /^start:/m);
    assert.doesNotMatch(serialized, /^target:/m);
  });

  it("derives whose turn it is from status and running linked agents", () => {
    const base = { boardSlug: "obrist", id: "OBRI-3" };
    const running = new Set([cardKey({ boardSlug: "obrist", id: "obri-3" })]);
    assert.equal(deriveCardTurn({ ...base, status: "in_progress" }, running), "agent");
    assert.equal(deriveCardTurn({ ...base, status: "in_progress" }, new Set()), "human");
    assert.equal(deriveCardTurn({ ...base, status: "release" }, running), "human");
    assert.equal(deriveCardTurn({ ...base, status: "todo" }, new Set()), null);
    assert.equal(deriveCardTurn({ ...base, status: "done" }, new Set()), null);
  });

  it("matches projects on home board or touches", () => {
    const card = { boardSlug: "obrist", touches: ["ancana-api", "gutenberg"] };
    assert.equal(cardInProject(card, "obrist"), true);
    assert.equal(cardInProject(card, "gutenberg"), true);
    assert.equal(cardInProject(card, "caim"), false);
  });

  it("creates and updates touches/ask/shape through the store", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "boards-v2-"));
    const store = new BoardsStore();
    try {
      await store.setBoardsDir(dir);
      await store.createBoard({ name: "obrist", prefix: "OBRI" });
      const created = await store.createCard({
        boardSlug: "obrist",
        title: "Obrist M1",
        status: "in_progress",
        touches: ["ancana-api", "obrist", "gutenberg"],
        ask: "Review the service-user role",
      });
      assert.deepEqual(created.touches, ["ancana-api", "gutenberg"]);
      assert.equal(created.shape, "space");
      assert.equal(created.ask, "Review the service-user role");

      const unchanged = await store.updateCard({ boardSlug: "obrist", id: created.id, title: "Obrist M1 (shadow)" });
      assert.equal(unchanged.ask, "Review the service-user role");

      const cleared = await store.updateCard({
        boardSlug: "obrist",
        id: created.id,
        ask: null,
        shape: "grab-bag",
        status: "release",
      });
      assert.equal(cleared.ask, null);
      assert.equal(cleared.shape, "grab-bag");

      const [reloaded] = await store.listCards({ boardSlug: "obrist" });
      assert.equal(reloaded.ask, null);
      assert.equal(reloaded.status, "release");
      assert.deepEqual(reloaded.touches, ["ancana-api", "gutenberg"]);
    } finally {
      store.dispose?.();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("calendar dates and layout", () => {
  const makeCard = (
    overrides: Partial<{
      id: string;
      status: "backlog" | "todo" | "in_progress" | "release" | "done";
      start: string | null;
      target: string | null;
      order: number;
      archived: boolean;
    }>,
  ) => ({
    id: overrides.id ?? "TOYO-1",
    boardSlug: "toyota",
    title: overrides.id ?? "Sample card",
    status: overrides.status ?? "todo",
    shape: "space" as const,
    touches: [],
    ask: null,
    start: overrides.start ?? null,
    target: overrides.target ?? null,
    order: overrides.order ?? 1000,
    tags: [],
    archived: overrides.archived ?? false,
    body: "",
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    filePath: "/tmp/TOYO-1.md",
  });

  it("normalizes valid ISO dates and rejects invalid calendar dates", () => {
    assert.equal(normalizeCardDate("2026-12-08"), "2026-12-08");
    assert.equal(normalizeCardDate("2026-12-08T15:30:00Z"), "2026-12-08");
    assert.equal(normalizeCardDate("2026-02-30"), null);
    assert.equal(normalizeCardDate("not-a-date"), null);
    assert.equal(normalizeCardDate("null"), null);
    assert.equal(normalizeCardDate(""), null);
    assert.equal(normalizeCardDate(null), null);
  });

  it("classifies all four schedule states and overdue checks accurately", () => {
    assert.equal(getCardScheduleKind({ start: null, target: null }), "unscheduled");
    assert.equal(getCardScheduleKind({ start: "2026-12-08", target: null }), "start_only");
    assert.equal(getCardScheduleKind({ start: null, target: "2026-12-12" }), "target_only");
    assert.equal(getCardScheduleKind({ start: "2026-12-08", target: "2026-12-12" }), "range");

    assert.equal(formatCardScheduleLabel({ start: "2026-12-08", target: null }), "Dec 8 →");
    assert.equal(formatCardScheduleLabel({ start: null, target: "2026-12-12" }), "By Dec 12");
    assert.equal(formatCardScheduleLabel({ start: "2026-12-08", target: "2026-12-12" }), "Dec 8 – Dec 12");

    assert.equal(isCardOverdue(makeCard({ status: "in_progress", target: "2026-12-07" }), "2026-12-08"), true);
    assert.equal(isCardOverdue(makeCard({ status: "in_progress", target: "2026-12-08" }), "2026-12-08"), false);
    assert.equal(isCardOverdue(makeCard({ status: "done", target: "2026-12-01" }), "2026-12-08"), false);
    assert.equal(isCardOverdue(makeCard({ status: "todo", start: "2026-12-01", target: null }), "2026-12-08"), false);
  });

  it("annotates Airbnb-style stepped month boundaries across continuous weeks", () => {
    // Week containing Thu Jan 1, 2027: Mon Dec 28 .. Sun Jan 3
    const weeks = buildContinuousWeeks("2026-12-28", "2027-01-10");
    assert.equal(weeks.length, 2);
    const transitionWeek = weeks[0];
    assert.equal(transitionWeek.weekStartIso, "2026-12-28");
    const jan1 = transitionWeek.days.find((d) => d.iso === "2027-01-01")!;
    assert.equal(jan1.dayOfWeek, 4); // Friday (2027-01-01 is Friday)
    assert.equal(jan1.isFirstOfMonth, true);
    assert.equal(jan1.monthStartsOnLeft, true);
    assert.equal(jan1.monthStartsOnTop, true);

    const dec31 = transitionWeek.days.find((d) => d.iso === "2026-12-31")!;
    assert.equal(dec31.monthStartsOnLeft, false);
    assert.equal(dec31.monthStartsOnTop, false);
    assert.notEqual(dec31.monthParity, jan1.monthParity);

    // Second week: Mon Jan 4..Thu Jan 7 have monthStartsOnTop=true (Dec 28..31 above them);
    // Fri Jan 8..Sun Jan 10 have monthStartsOnTop=false (Jan 1..3 above them).
    const secondWeek = weeks[1];
    assert.equal(secondWeek.days.find((d) => d.iso === "2027-01-07")!.monthStartsOnTop, true);
    assert.equal(secondWeek.days.find((d) => d.iso === "2027-01-08")!.monthStartsOnTop, false);
  });

  it("packs multi-week spanning pills and single-date pills into non-overlapping lanes", () => {
    const [week1, week2] = buildContinuousWeeks("2026-12-07", "2026-12-20");
    const cards = [
      makeCard({ id: "TOYO-1", start: "2026-12-09", target: "2026-12-16" }), // Wed wk1 -> Wed wk2
      makeCard({ id: "TOYO-2", start: "2026-12-07", target: "2026-12-08" }), // Mon-Tue wk1 (fits same lane!)
      makeCard({ id: "TOYO-3", start: "2026-12-10", target: null }), // Thu wk1 start_only (overlaps TOYO-1 -> lane 1)
      makeCard({ id: "TOYO-4", start: null, target: "2026-12-15" }), // Tue wk2 target_only
    ];

    const layout1 = layoutWeekSegments(week1, cards);
    assert.equal(layout1.laneCount, 2);
    const seg1 = layout1.segments.find((s) => s.card.id === "TOYO-1")!;
    const seg2 = layout1.segments.find((s) => s.card.id === "TOYO-2")!;
    const seg3 = layout1.segments.find((s) => s.card.id === "TOYO-3")!;
    assert.equal(seg2.lane, 0);
    assert.equal(seg1.lane, 0); // Fits after TOYO-2 in lane 0
    assert.equal(seg1.colStart, 2);
    assert.equal(seg1.colSpan, 5);
    assert.equal(seg1.continuesLeft, false);
    assert.equal(seg1.continuesRight, true);
    assert.equal(seg3.lane, 1);
    assert.equal(seg3.kind, "start_only");

    const layout2 = layoutWeekSegments(week2, cards);
    const seg1w2 = layout2.segments.find((s) => s.card.id === "TOYO-1")!;
    const seg4w2 = layout2.segments.find((s) => s.card.id === "TOYO-4")!;
    assert.equal(seg1w2.continuesLeft, true);
    assert.equal(seg1w2.continuesRight, false);
    assert.equal(seg1w2.colStart, 0);
    assert.equal(seg1w2.colSpan, 3);
    assert.equal(seg4w2.kind, "target_only");
    assert.equal(seg4w2.lane, 1);
  });

  it("clips segments to Mon-Fri and detects weekend-only cards when hiding weekends", () => {
    const [week] = buildContinuousWeeks("2026-12-07", "2026-12-13");
    const cards = [
      makeCard({ id: "TOYO-1", start: "2026-12-10", target: "2026-12-13" }), // Thu -> Sun
      makeCard({ id: "TOYO-2", start: "2026-12-12", target: "2026-12-13" }), // Sat -> Sun only
      makeCard({ id: "TOYO-3", start: "2026-12-12", target: null }), // Sat only
    ];

    assert.equal(isWeekendOnlyCard(cards[0]), false);
    assert.equal(isWeekendOnlyCard(cards[1]), true);
    assert.equal(isWeekendOnlyCard(cards[2]), true);

    const layout = layoutWeekSegments(week, cards, { hideWeekends: true });
    assert.equal(layout.segments.length, 1);
    assert.equal(layout.segments[0].card.id, "TOYO-1");
    assert.equal(layout.segments[0].colStart, 3); // Thu
    assert.equal(layout.segments[0].colSpan, 2); // Thu-Fri
    assert.equal(layout.segments[0].continuesRight, true);
  });

  it("computes dates for schedule, move, and edge-resize gestures cleanly", () => {
    // Schedule unscheduled card onto a day -> start_only
    assert.deepEqual(
      computeDatesForCalendarDrag({
        card: { start: null, target: null },
        mode: "schedule",
        anchorDate: "2026-12-10",
        hoverDate: "2026-12-10",
      }),
      { start: "2026-12-10", target: null },
    );

    // Move range shifts both dates
    assert.deepEqual(
      computeDatesForCalendarDrag({
        card: { start: "2026-12-08", target: "2026-12-11" },
        mode: "move",
        anchorDate: "2026-12-09",
        hoverDate: "2026-12-12",
      }),
      { start: "2026-12-11", target: "2026-12-14" },
    );

    // Dragging right edge of a start_only card promotes it to a range
    assert.deepEqual(
      computeDatesForCalendarDrag({
        card: { start: "2026-12-10", target: null },
        mode: "resize-end",
        anchorDate: "2026-12-10",
        hoverDate: "2026-12-14",
      }),
      { start: "2026-12-10", target: "2026-12-14" },
    );

    // Dragging left edge of a target_only card promotes it to a range
    assert.deepEqual(
      computeDatesForCalendarDrag({
        card: { start: null, target: "2026-12-14" },
        mode: "resize-start",
        anchorDate: "2026-12-14",
        hoverDate: "2026-12-11",
      }),
      { start: "2026-12-11", target: "2026-12-14" },
    );

    // Clamps when dragging right edge past start
    assert.deepEqual(
      computeDatesForCalendarDrag({
        card: { start: "2026-12-10", target: "2026-12-14" },
        mode: "resize-end",
        anchorDate: "2026-12-14",
        hoverDate: "2026-12-08",
      }),
      { start: "2026-12-10", target: "2026-12-10" },
    );
  });

  it("persists, preserves, and clears start/target dates through BoardsStore", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "boards-calendar-"));
    const store = new BoardsStore();
    try {
      await store.setBoardsDir(dir);
      await store.createBoard({ name: "Toyota", prefix: "TOYO" });

      const created = await store.createCard({
        boardSlug: "toyota",
        title: "Ship calendar v1",
        start: "2026-12-08",
        target: "2026-12-12",
      });
      assert.equal(created.start, "2026-12-08");
      assert.equal(created.target, "2026-12-12");

      // Unrelated edit preserves dates
      const renamed = await store.updateCard({
        boardSlug: "toyota",
        id: created.id,
        title: "Ship calendar v1 (updated)",
      });
      assert.equal(renamed.start, "2026-12-08");
      assert.equal(renamed.target, "2026-12-12");

      // Clearing target leaves start_only
      const startOnly = await store.updateCard({
        boardSlug: "toyota",
        id: created.id,
        target: null,
      });
      assert.equal(startOnly.start, "2026-12-08");
      assert.equal(startOnly.target, null);

      const [reloaded] = await store.listCards({ boardSlug: "toyota" });
      assert.equal(reloaded.start, "2026-12-08");
      assert.equal(reloaded.target, null);
    } finally {
      store.dispose();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
