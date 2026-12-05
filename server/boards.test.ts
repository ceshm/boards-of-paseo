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
  pickFocalCard,
  removeAgentCardLink,
  statusDotSvg,
} from "../shared/boards";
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
