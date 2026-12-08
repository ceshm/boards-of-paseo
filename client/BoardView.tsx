import type { PluginTheme } from "@getpaseo/plugin";
import { useComposers } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import {
  AGENT_CARDS_METADATA_KEY,
  AGENT_CARD_METADATA_KEY,
  CANONICAL_COLUMNS,
  cardInProject,
  deriveCardTurn,
  extractAgentCardLinks,
  mergeAgentCardLinks,
  type BoardConfig,
  type Card,
  type CardStatus,
} from "../shared/boards";
import { BoardConfigModal } from "./BoardConfigModal";
import { CalendarView } from "./CalendarView";
import { CardModal } from "./CardModal";
import { CardTile, HUMAN_TURN_AMBER, boardSurfaces } from "./CardTile";
import { StatusDot, getStatusVisual } from "./StatusDot";
import { useBoardsActions, useBoardsSnapshot } from "./useBoardsData";
import { cardKey, useCardDrag, type DropTarget } from "./useCardDrag";

interface BoardViewProps {
  scopedBoardSlug: string | null;
  theme: PluginTheme;
  compact: boolean;
}

type BoardViewMode = "board" | "calendar";

const persistedViewModes = new Map<string, BoardViewMode>();

function viewModeStorageKey(scopedBoardSlug: string | null): string {
  return `boards-of-paseo:viewMode:${scopedBoardSlug ?? "__global__"}`;
}

function readPersistedViewMode(scopedBoardSlug: string | null): BoardViewMode {
  const key = viewModeStorageKey(scopedBoardSlug);
  const cached = persistedViewModes.get(key);
  if (cached) return cached;
  try {
    const raw = (globalThis as { localStorage?: Storage }).localStorage?.getItem(key);
    if (raw === "board" || raw === "calendar") {
      persistedViewModes.set(key, raw);
      return raw;
    }
  } catch {
    // Ignore storage access errors
  }
  return "board";
}

function writePersistedViewMode(scopedBoardSlug: string | null, mode: BoardViewMode): void {
  const key = viewModeStorageKey(scopedBoardSlug);
  persistedViewModes.set(key, mode);
  try {
    (globalThis as { localStorage?: Storage }).localStorage?.setItem(key, mode);
  } catch {
    // Ignore storage access errors
  }
}

export function BoardView({ scopedBoardSlug, theme, compact }: BoardViewProps) {
  const toast = useToast();
  const focusedComposers = useComposers({ focused: true });

  const [viewMode, setViewModeState] = useState<BoardViewMode>(() =>
    readPersistedViewMode(scopedBoardSlug),
  );
  useEffect(() => {
    setViewModeState(readPersistedViewMode(scopedBoardSlug));
  }, [scopedBoardSlug]);
  const setViewMode = (mode: BoardViewMode) => {
    setViewModeState(mode);
    writePersistedViewMode(scopedBoardSlug, mode);
  };
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [waitingOnMeOnly, setWaitingOnMeOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [activeMobileColumn, setActiveMobileColumn] = useState<CardStatus>("todo");

  // Quick-add state
  const [addingColumn, setAddingColumn] = useState<CardStatus | null>(null);
  const [quickTitle, setQuickTitle] = useState("");
  const [quickBoardSlug, setQuickBoardSlug] = useState<string | null>(null);

  // Modals
  const [editingCardKey, setEditingCardKey] = useState<{ boardSlug: string; id: string } | null>(null);
  const [boardModalOpen, setBoardModalOpen] = useState(false);
  const [editingBoard, setEditingBoard] = useState<BoardConfig | null>(null);

  const snapshot = useBoardsSnapshot(includeArchived);
  const actions = useBoardsActions();

  const boards = snapshot.data?.boards ?? [];
  const allCards = snapshot.data?.cards ?? [];
  const gitStatus = snapshot.data?.gitStatus;
  const agentTurnCardKeys = useMemo(
    () => new Set(snapshot.data?.agentTurnCardKeys ?? []),
    [snapshot.data?.agentTurnCardKeys],
  );

  const boardMap = useMemo(() => new Map(boards.map((b) => [b.slug, b])), [boards]);
  const scopedBoard = scopedBoardSlug ? boardMap.get(scopedBoardSlug) ?? null : null;

  const isGlobal = scopedBoardSlug === null;

  // All tags present across the active scope (global or single board)
  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const card of allCards) {
      if (scopedBoardSlug && !cardInProject(card, scopedBoardSlug)) continue;
      for (const tag of card.tags) {
        tagSet.add(tag);
      }
    }
    return Array.from(tagSet).sort();
  }, [allCards, scopedBoardSlug]);

  // Cards after project, tag, and search filtering
  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allCards.filter((card) => {
      if (scopedBoardSlug && !cardInProject(card, scopedBoardSlug)) return false;
      if (
        isGlobal &&
        selectedProjects.length > 0 &&
        !selectedProjects.some((slug) => cardInProject(card, slug))
      ) {
        return false;
      }
      if (selectedTag && !card.tags.includes(selectedTag)) return false;
      if (waitingOnMeOnly && deriveCardTurn(card, agentTurnCardKeys) !== "human") return false;
      if (q) {
        const boardName = boardMap.get(card.boardSlug)?.name.toLowerCase() ?? "";
        const matches =
          card.id.toLowerCase().includes(q) ||
          card.title.toLowerCase().includes(q) ||
          card.body.toLowerCase().includes(q) ||
          boardName.includes(q) ||
          card.tags.some((t) => t.includes(q));
        if (!matches) return false;
      }
      return true;
    });
  }, [
    allCards,
    scopedBoardSlug,
    isGlobal,
    selectedProjects,
    selectedTag,
    waitingOnMeOnly,
    agentTurnCardKeys,
    searchQuery,
    boardMap,
  ]);

  const waitingOnMeCount = useMemo(
    () =>
      allCards.filter(
        (card) =>
          !card.archived &&
          (!scopedBoardSlug || cardInProject(card, scopedBoardSlug)) &&
          deriveCardTurn(card, agentTurnCardKeys) === "human",
      ).length,
    [allCards, scopedBoardSlug, agentTurnCardKeys],
  );

  const cardsByStatus = useMemo(() => {
    const map: Record<CardStatus, Card[]> = {
      backlog: [],
      todo: [],
      in_progress: [],
      release: [],
      done: [],
    };
    for (const card of filteredCards) {
      map[card.status].push(card);
    }
    return map;
  }, [filteredCards]);

  const handleDrop = async (card: Card, target: DropTarget) => {
    const key = cardKey(card);
    const originalIndex = cardsByStatus[card.status].findIndex((c) => cardKey(c) === key);
    if (target.status === card.status && target.index === originalIndex) return;
    const column = cardsByStatus[target.status].filter((c) => cardKey(c) !== key);
    column.splice(target.index, 0, card);
    try {
      await actions.reorderCard.mutateAsync({
        boardSlug: card.boardSlug,
        id: card.id,
        targetStatus: target.status,
        orderedIdsInColumn: column.map((item) => ({ boardSlug: item.boardSlug, id: item.id })),
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to move card.");
    }
  };

  // Drag cards between and within columns on the wide (desktop) board; arrows elsewhere.
  const dragEnabled = viewMode === "board" && !compact && Platform.OS === "web";
  const cardDrag = useCardDrag({
    enabled: dragEnabled,
    cardsByStatus,
    onDrop: (card, target) => void handleDrop(card, target),
  });

  const editingCard = useMemo(() => {
    if (!editingCardKey) return null;
    return (
      allCards.find(
        (c) => c.boardSlug === editingCardKey.boardSlug && c.id === editingCardKey.id,
      ) ?? null
    );
  }, [allCards, editingCardKey]);

  // Default target board for quick-add
  const resolvedQuickBoardSlug = useMemo(() => {
    if (scopedBoardSlug) return scopedBoardSlug;
    if (quickBoardSlug && boardMap.has(quickBoardSlug)) return quickBoardSlug;
    if (selectedProjects.length === 1 && boardMap.has(selectedProjects[0])) {
      return selectedProjects[0];
    }
    return boards[0]?.slug ?? null;
  }, [scopedBoardSlug, quickBoardSlug, selectedProjects, boards, boardMap]);

  const toggleProjectFilter = (slug: string) => {
    setSelectedProjects((prev) =>
      prev.includes(slug) ? prev.filter((item) => item !== slug) : [...prev, slug],
    );
  };

  const handleQuickAdd = async (status: CardStatus) => {
    const title = quickTitle.trim();
    if (!title) return;
    if (!resolvedQuickBoardSlug) {
      toast.error("Create a project board first.");
      setBoardModalOpen(true);
      return;
    }
    try {
      const { card } = await actions.createCard.mutateAsync({
        boardSlug: resolvedQuickBoardSlug,
        title,
        status,
        tags: selectedTag ? [selectedTag] : [],
      });
      setQuickTitle("");
      setAddingColumn(null);
      toast.show(`Created ${card.id}`, { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to create card.");
    }
  };

  const handleMoveStatus = async (card: Card, nextStatus: CardStatus) => {
    try {
      await actions.updateCard.mutateAsync({
        boardSlug: card.boardSlug,
        id: card.id,
        status: nextStatus,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to move card.");
    }
  };

  const handleUpdateCardDates = async (
    card: Card,
    nextDates: { start: string | null; target: string | null },
  ) => {
    try {
      await actions.updateCard.mutateAsync({
        boardSlug: card.boardSlug,
        id: card.id,
        start: nextDates.start,
        target: nextDates.target,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to update card schedule.");
    }
  };

  const handleMoveOrder = async (columnCards: Card[], index: number, direction: "up" | "down") => {
    const targetIdx = direction === "up" ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= columnCards.length) return;
    const card = columnCards[index];
    const reordered = [...columnCards];
    const [removed] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, removed);

    try {
      await actions.reorderCard.mutateAsync({
        boardSlug: card.boardSlug,
        id: card.id,
        targetStatus: card.status,
        orderedIdsInColumn: reordered.map((item) => ({
          boardSlug: item.boardSlug,
          id: item.id,
        })),
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to reorder card.");
    }
  };

  const handleSendToAgent = async (card: Card) => {
    const prompt = `Work on ${card.id}: ${card.title}`;
    const composer = focusedComposers[0];
    if (composer) {
      try {
        composer.insertText(prompt);
        const existingLinks = extractAgentCardLinks(composer.agent.metadata);
        const nextLinks = mergeAgentCardLinks(existingLinks, [
          {
            boardSlug: card.boardSlug,
            cardId: card.id,
            pinned: true,
          },
        ]);
        void composer
          .setMetadata({
            [AGENT_CARDS_METADATA_KEY]: nextLinks,
            [AGENT_CARD_METADATA_KEY]: null,
          })
          .catch(() => undefined);
        await composer.focus();
        toast.show(`Linked & inserted ${card.id} into agent composer`, { variant: "success" });
        return;
      } catch {
        // Fall back to clipboard
      }
    }
    try {
      await copyText(prompt);
      toast.show(`Copied "${prompt}" to clipboard`, { variant: "info" });
    } catch {
      toast.error("Could not copy card prompt.");
    }
  };

  const handleArchiveAllDone = async () => {
    const doneCards = cardsByStatus.done.filter((c) => !c.archived);
    if (doneCards.length === 0) return;
    try {
      const { count } = await actions.archiveCards.mutateAsync({
        cards: doneCards.map((c) => ({ boardSlug: c.boardSlug, id: c.id })),
        archived: true,
      });
      toast.show(`Archived ${count} completed card${count === 1 ? "" : "s"}.`, {
        variant: "success",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to archive cards.");
    }
  };

  const handleGitBackup = async (action: "init" | "backup" | "pull") => {
    try {
      const res = await actions.gitSync.mutateAsync({ action });
      if (res.ok) {
        toast.show(res.summary, { variant: "success" });
      } else {
        toast.error(res.summary);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Git sync failed.");
    }
  };

  if (snapshot.isLoading) {
    return <Loading />;
  }

  if (snapshot.error) {
    return (
      <View
        style={{
          flex: 1,
          padding: 24,
          backgroundColor: theme.colors.surface0,
          justifyContent: "center",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Text style={{ color: theme.colors.statusDanger, fontSize: 14, fontWeight: "600" }}>
          Could not load boards
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          {snapshot.error instanceof Error ? snapshot.error.message : String(snapshot.error)}
        </Text>
      </View>
    );
  }

  const renderColumn = (col: (typeof CANONICAL_COLUMNS)[number], fullWidth: boolean) => {
    const cards = cardsByStatus[col.id];
    const unarchivedDoneCount =
      col.id === "done" ? cards.filter((c) => !c.archived).length : 0;
    const isAddingHere = addingColumn === col.id;

    const dropTarget = cardDrag.drag?.target?.status === col.id ? cardDrag.drag.target : null;
    const draggingKey = cardDrag.drag ? cardKey(cardDrag.drag.card) : null;
    const dropIndicator = (
      <View
        key="drop-indicator"
        // Net-zero height (2px + 8px gap - 10px margin) so cards don't shift while dragging.
        style={{ height: 2, marginVertical: -5, borderRadius: 1, backgroundColor: theme.colors.accent }}
      />
    );
    let visibleIndex = 0;

    return (
      <View
        key={col.id}
        ref={dragEnabled ? cardDrag.registerColumn(col.id) : undefined}
        style={{
          width: fullWidth ? "100%" : 284,
          flex: fullWidth ? 1 : undefined,
          backgroundColor: boardSurfaces(theme).column,
          borderColor: dropTarget ? theme.colors.accent : theme.colors.border,
          borderWidth: 1,
          borderRadius: 12,
          padding: 10,
          gap: 8,
        }}
      >
        {/* Column Header */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <StatusDot status={col.id} theme={theme} size={8} />
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "700" }}>
              {col.label}
            </Text>
            <View
              style={{
                backgroundColor: theme.colors.surface2,
                borderRadius: 10,
                paddingHorizontal: 7,
                paddingVertical: 1,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                {cards.length}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {col.id === "done" && unarchivedDoneCount > 0 ? (
              <Pressable
                onPress={() => void handleArchiveAllDone()}
                accessibilityRole="button"
                accessibilityLabel="Archive all Done cards in current view"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 7,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Icon name="Archive" size={11} color={theme.colors.foregroundMuted} />
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                  Archive
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => {
                setAddingColumn(isAddingHere ? null : col.id);
                setQuickTitle("");
              }}
              accessibilityRole="button"
              accessibilityLabel={`Add card to ${col.label}`}
              style={{
                padding: 4,
                borderRadius: 6,
                backgroundColor: isAddingHere ? theme.colors.accent : theme.colors.surface2,
              }}
            >
              <Icon
                name={isAddingHere ? "X" : "Plus"}
                size={14}
                color={isAddingHere ? theme.colors.accentForeground : theme.colors.foreground}
              />
            </Pressable>
          </View>
        </View>

        {/* Inline Quick-Add Box */}
        {isAddingHere ? (
          <View
            style={{
              backgroundColor: theme.colors.surface0,
              borderColor: theme.colors.accent,
              borderWidth: 1,
              borderRadius: 9,
              padding: 8,
              gap: 8,
            }}
          >
            {isGlobal && boards.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: "row", gap: 5 }}>
                  {boards.map((board) => {
                    const selected = resolvedQuickBoardSlug === board.slug;
                    return (
                      <Pressable
                        key={board.slug}
                        onPress={() => setQuickBoardSlug(board.slug)}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingHorizontal: 7,
                          paddingVertical: 3,
                          borderRadius: 5,
                          borderWidth: 1,
                          borderColor: selected ? board.color : theme.colors.border,
                          backgroundColor: selected ? `${board.color}22` : theme.colors.surface1,
                        }}
                      >
                        <View
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: board.color,
                          }}
                        />
                        <Text
                          style={{
                            color: selected ? theme.colors.foreground : theme.colors.foregroundMuted,
                            fontSize: 11,
                            fontWeight: selected ? "700" : "500",
                          }}
                        >
                          {board.prefix}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            ) : null}

            <TextInput
              value={quickTitle}
              onChangeText={setQuickTitle}
              onSubmitEditing={() => void handleQuickAdd(col.id)}
              autoFocus
              placeholder={
                selectedTag
                  ? `New card (auto-tagged #${selectedTag})...`
                  : "Card title..."
              }
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                color: theme.colors.foreground,
                fontSize: 13,
                paddingVertical: 4,
                paddingHorizontal: 4,
              }}
            />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
              <Pressable
                onPress={() => {
                  setAddingColumn(null);
                  setQuickTitle("");
                }}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={actions.createCard.isPending || !quickTitle.trim()}
                onPress={() => void handleQuickAdd(col.id)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: theme.colors.accent,
                  opacity: quickTitle.trim() ? 1 : 0.45,
                }}
              >
                <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "700" }}>
                  Add
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Cards List */}
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
          showsVerticalScrollIndicator={false}
        >
          {cards.length === 0 ? (
            <View
              style={{
                paddingVertical: 18,
                paddingHorizontal: 8,
                alignItems: "center",
                borderRadius: 8,
                borderWidth: 1,
                borderStyle: "dashed",
                borderColor: `${theme.colors.border}99`,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                No cards
              </Text>
            </View>
          ) : (
            cards.map((card, index) => {
              const key = cardKey(card);
              const isDragged = key === draggingKey;
              const showIndicatorBefore =
                dropTarget !== null && !isDragged && dropTarget.index === visibleIndex;
              if (!isDragged) visibleIndex += 1;
              return [
                showIndicatorBefore ? dropIndicator : null,
                <View
                  key={key}
                  ref={dragEnabled ? cardDrag.registerCard(key) : undefined}
                  {...cardDrag.panHandlersFor(card)}
                  style={dragEnabled ? ({ userSelect: "none", cursor: "grab" } as object) : undefined}
                >
                  <CardTile
                    card={card}
                    board={boardMap.get(card.boardSlug)}
                    touchedBoards={card.touches.map((slug) => ({ slug, board: boardMap.get(slug) }))}
                    turn={deriveCardTurn(card, agentTurnCardKeys)}
                    showProjectBadge={isGlobal}
                    canMoveUp={index > 0}
                    canMoveDown={index < cards.length - 1}
                    showMoveControls={!dragEnabled}
                    dragging={isDragged}
                    theme={theme}
                    onPress={() => {
                      if (cardDrag.shouldIgnoreClick()) return;
                      setEditingCardKey({ boardSlug: card.boardSlug, id: card.id });
                    }}
                    onMoveStatus={(nextStatus) => void handleMoveStatus(card, nextStatus)}
                    onMoveOrder={(direction) => void handleMoveOrder(cards, index, direction)}
                  />
                </View>,
              ];
            })
          )}
          {dropTarget !== null && dropTarget.index >= visibleIndex && cards.length > 0
            ? dropIndicator
            : null}
        </ScrollView>
      </View>
    );
  };

  const ghost = cardDrag.drag;

  return (
    <View ref={cardDrag.rootRef} style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      {/* Top Toolbar */}
      <View
        style={{
          paddingHorizontal: compact ? 10 : 16,
          paddingTop: compact ? 6 : 12,
          paddingBottom: compact ? 7 : 10,
          gap: compact ? 6 : 10,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        {/* Row 1: Compact mobile utility bar OR full desktop header */}
        {compact ? (
          mobileSearchOpen || searchQuery.length > 0 ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.accent,
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 9,
                paddingVertical: 4,
              }}
            >
              <Icon name="Search" size={14} color={theme.colors.accent} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoFocus={mobileSearchOpen}
                placeholder="Filter cards by ID, title, project, tag..."
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  flex: 1,
                  color: theme.colors.foreground,
                  fontSize: 13,
                  paddingVertical: 2,
                }}
              />
              <Pressable
                onPress={() => {
                  setSearchQuery("");
                  setMobileSearchOpen(false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Close search"
                style={{ padding: 4 }}
              >
                <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
              </Pressable>
            </View>
          ) : (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                {scopedBoard ? (
                  <>
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: scopedBoard.color,
                      }}
                    />
                    <Text
                      numberOfLines={1}
                      style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "700" }}
                    >
                      {scopedBoard.name}
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                      · {filteredCards.length}
                    </Text>
                    <Pressable
                      onPress={() => {
                        setEditingBoard(scopedBoard);
                        setBoardModalOpen(true);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Edit board settings"
                      style={{ padding: 4, borderRadius: 6, backgroundColor: theme.colors.surface1 }}
                    >
                      <Icon name="Settings" size={12} color={theme.colors.foregroundMuted} />
                    </Pressable>
                  </>
                ) : (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                    {filteredCards.length} card{filteredCards.length === 1 ? "" : "s"}
                  </Text>
                )}
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                {/* Compact Board / Calendar toggle */}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                    padding: 2,
                    gap: 2,
                  }}
                >
                  {(
                    [
                      { id: "board", icon: "Kanban", label: "Board view" },
                      { id: "calendar", icon: "Calendar", label: "Calendar view" },
                    ] as const
                  ).map((item) => {
                    const active = viewMode === item.id;
                    return (
                      <Pressable
                        key={item.id}
                        onPress={() => setViewMode(item.id)}
                        accessibilityRole="button"
                        accessibilityLabel={item.label}
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 4,
                          borderRadius: 5,
                          backgroundColor: active ? theme.colors.accent : "transparent",
                        }}
                      >
                        <Icon
                          name={item.icon}
                          size={13}
                          color={active ? theme.colors.accentForeground : theme.colors.foregroundMuted}
                        />
                      </Pressable>
                    );
                  })}
                </View>

                <Pressable
                  onPress={() => setMobileSearchOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Search cards"
                  style={{
                    padding: 6,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <Icon name="Search" size={14} color={theme.colors.foregroundMuted} />
                </Pressable>

                <Pressable
                  onPress={() => setIncludeArchived((prev) => !prev)}
                  accessibilityRole="button"
                  accessibilityLabel="Toggle archived cards"
                  style={{
                    padding: 6,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: includeArchived ? theme.colors.accent : theme.colors.border,
                    backgroundColor: includeArchived ? `${theme.colors.accent}20` : theme.colors.surface1,
                  }}
                >
                  <Icon
                    name="Archive"
                    size={14}
                    color={includeArchived ? theme.colors.accent : theme.colors.foregroundMuted}
                  />
                </Pressable>

                {gitStatus ? (
                  gitStatus.isGitRepo ? (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                      <Pressable
                        disabled={actions.gitSync.isPending}
                        onPress={() => void handleGitBackup("backup")}
                        accessibilityRole="button"
                        accessibilityLabel="Backup boards to Git"
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 3,
                          paddingHorizontal: gitStatus.dirtyCount > 0 || gitStatus.ahead > 0 ? 7 : 6,
                          paddingVertical: 6,
                          borderRadius: 7,
                          borderWidth: 1,
                          borderColor:
                            gitStatus.dirtyCount > 0 || gitStatus.ahead > 0
                              ? theme.colors.statusWarning
                              : theme.colors.border,
                          backgroundColor: theme.colors.surface1,
                          opacity: actions.gitSync.isPending ? 0.6 : 1,
                        }}
                      >
                        <Icon
                          name="GitBranch"
                          size={14}
                          color={
                            gitStatus.dirtyCount > 0 || gitStatus.ahead > 0
                              ? theme.colors.statusWarning
                              : theme.colors.statusSuccess
                          }
                        />
                        {gitStatus.dirtyCount > 0 || gitStatus.ahead > 0 ? (
                          <Text
                            style={{
                              color: theme.colors.statusWarning,
                              fontSize: 11,
                              fontWeight: "700",
                            }}
                          >
                            {gitStatus.dirtyCount > 0 ? gitStatus.dirtyCount : gitStatus.ahead}
                          </Text>
                        ) : null}
                      </Pressable>
                      {gitStatus.hasRemote ? (
                        <Pressable
                          disabled={actions.gitSync.isPending}
                          onPress={() => void handleGitBackup("pull")}
                          accessibilityRole="button"
                          accessibilityLabel="Pull latest boards from Git remote"
                          style={{
                            padding: 6,
                            borderRadius: 7,
                            borderWidth: 1,
                            borderColor: theme.colors.border,
                            backgroundColor: theme.colors.surface1,
                          }}
                        >
                          <Icon name="Download" size={14} color={theme.colors.foregroundMuted} />
                        </Pressable>
                      ) : null}
                    </View>
                  ) : (
                    <Pressable
                      disabled={actions.gitSync.isPending}
                      onPress={() => void handleGitBackup("init")}
                      accessibilityRole="button"
                      accessibilityLabel="Initialize Git repository"
                      style={{
                        padding: 6,
                        borderRadius: 7,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                      }}
                    >
                      <Icon name="GitBranch" size={14} color={theme.colors.foregroundMuted} />
                    </Pressable>
                  )
                ) : null}

                {isGlobal ? (
                  <Pressable
                    onPress={() => {
                      setEditingBoard(null);
                      setBoardModalOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Create new project board"
                    style={{
                      padding: 6,
                      borderRadius: 7,
                      backgroundColor: theme.colors.accent,
                    }}
                  >
                    <Icon name="Plus" size={15} color={theme.colors.accentForeground} />
                  </Pressable>
                ) : null}
              </View>
            </View>
          )
        ) : (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {scopedBoard ? (
                <>
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      backgroundColor: scopedBoard.color,
                    }}
                  />
                  <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "700" }}>
                    {scopedBoard.name}
                  </Text>
                  <View
                    style={{
                      backgroundColor: `${scopedBoard.color}22`,
                      borderRadius: 5,
                      paddingHorizontal: 6,
                      paddingVertical: 2,
                    }}
                  >
                    <Text style={{ color: scopedBoard.color, fontSize: 11, fontWeight: "700" }}>
                      {scopedBoard.prefix}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      setEditingBoard(scopedBoard);
                      setBoardModalOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Edit board settings"
                    style={{ padding: 4, borderRadius: 6, backgroundColor: theme.colors.surface1 }}
                  >
                    <Icon name="Settings" size={13} color={theme.colors.foregroundMuted} />
                  </Pressable>
                </>
              ) : (
                <>
                  <Icon name="Kanban" size={17} color={theme.colors.accent} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "700" }}>
                    Boards of Paseo
                  </Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                    {filteredCards.length} card{filteredCards.length === 1 ? "" : "s"}
                  </Text>
                </>
              )}
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {/* Board / Calendar view switcher */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                  padding: 2,
                  gap: 2,
                }}
              >
                {(
                  [
                    { id: "board", icon: "Kanban", label: "Board" },
                    { id: "calendar", icon: "Calendar", label: "Calendar" },
                  ] as const
                ).map((item) => {
                  const active = viewMode === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => setViewMode(item.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`Switch to ${item.label} view`}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 5,
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 5,
                        backgroundColor: active ? theme.colors.accent : "transparent",
                      }}
                    >
                      <Icon
                        name={item.icon}
                        size={12}
                        color={active ? theme.colors.accentForeground : theme.colors.foregroundMuted}
                      />
                      <Text
                        style={{
                          color: active ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                          fontSize: 12,
                          fontWeight: active ? "700" : "500",
                        }}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.border,
                  borderWidth: 1,
                  borderRadius: 7,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  minWidth: 180,
                }}
              >
                <Icon name="Search" size={13} color={theme.colors.foregroundMuted} />
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder="Filter cards..."
                  placeholderTextColor={theme.colors.foregroundMuted}
                  style={{
                    flex: 1,
                    color: theme.colors.foreground,
                    fontSize: 12,
                    paddingVertical: 2,
                  }}
                />
                {searchQuery ? (
                  <Pressable onPress={() => setSearchQuery("")}>
                    <Icon name="X" size={12} color={theme.colors.foregroundMuted} />
                  </Pressable>
                ) : null}
              </View>

              <Pressable
                onPress={() => setIncludeArchived((prev) => !prev)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: includeArchived ? theme.colors.accent : theme.colors.border,
                  backgroundColor: includeArchived ? `${theme.colors.accent}20` : theme.colors.surface1,
                }}
              >
                <Icon
                  name="Archive"
                  size={12}
                  color={includeArchived ? theme.colors.accent : theme.colors.foregroundMuted}
                />
                <Text
                  style={{
                    color: includeArchived ? theme.colors.foreground : theme.colors.foregroundMuted,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  Archived
                </Text>
              </Pressable>

              {/* Git Backup Pill */}
              {gitStatus ? (
                gitStatus.isGitRepo ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Pressable
                      disabled={actions.gitSync.isPending}
                      onPress={() => void handleGitBackup("backup")}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 5,
                        paddingHorizontal: 9,
                        paddingVertical: 6,
                        borderRadius: 7,
                        borderWidth: 1,
                        borderColor:
                          gitStatus.dirtyCount > 0 || gitStatus.ahead > 0
                            ? theme.colors.statusWarning
                            : theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                        opacity: actions.gitSync.isPending ? 0.6 : 1,
                      }}
                    >
                      <Icon
                        name="GitBranch"
                        size={12}
                        color={
                          gitStatus.dirtyCount > 0 || gitStatus.ahead > 0
                            ? theme.colors.statusWarning
                            : theme.colors.statusSuccess
                        }
                      />
                      <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                        {gitStatus.dirtyCount > 0
                          ? `Backup (${gitStatus.dirtyCount})`
                          : gitStatus.ahead > 0
                            ? `Push (${gitStatus.ahead})`
                            : "Backed up"}
                      </Text>
                    </Pressable>
                    {gitStatus.hasRemote ? (
                      <Pressable
                        disabled={actions.gitSync.isPending}
                        onPress={() => void handleGitBackup("pull")}
                        accessibilityRole="button"
                        accessibilityLabel="Pull latest boards from Git remote"
                        style={{
                          padding: 6,
                          borderRadius: 7,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                          backgroundColor: theme.colors.surface1,
                        }}
                      >
                        <Icon name="Download" size={12} color={theme.colors.foregroundMuted} />
                      </Pressable>
                    ) : null}
                  </View>
                ) : (
                  <Pressable
                    disabled={actions.gitSync.isPending}
                    onPress={() => void handleGitBackup("init")}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      borderRadius: 7,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface1,
                    }}
                  >
                    <Icon name="GitBranch" size={12} color={theme.colors.foregroundMuted} />
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                      Init Git
                    </Text>
                  </Pressable>
                )
              ) : null}

              {isGlobal ? (
                <Pressable
                  onPress={() => {
                    setEditingBoard(null);
                    setBoardModalOpen(true);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 7,
                    backgroundColor: theme.colors.accent,
                  }}
                >
                  <Icon name="Plus" size={13} color={theme.colors.accentForeground} />
                  <Text
                    style={{
                      color: theme.colors.accentForeground,
                      fontSize: 12,
                      fontWeight: "700",
                    }}
                  >
                    Board
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        )}

        {/* Row 2 (Global only): Project filter pills */}
        {isGlobal && boards.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable
                onPress={() => setSelectedProjects([])}
                style={{
                  paddingHorizontal: compact ? 8 : 9,
                  paddingVertical: compact ? 3 : 4,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor:
                    selectedProjects.length === 0 ? theme.colors.accent : theme.colors.border,
                  backgroundColor:
                    selectedProjects.length === 0 ? `${theme.colors.accent}20` : theme.colors.surface1,
                }}
              >
                <Text
                  style={{
                    color:
                      selectedProjects.length === 0
                        ? theme.colors.foreground
                        : theme.colors.foregroundMuted,
                    fontSize: compact ? 11 : 12,
                    fontWeight: selectedProjects.length === 0 ? "700" : "500",
                  }}
                >
                  {compact ? `All (${boards.length})` : `All Projects (${boards.length})`}
                </Text>
              </Pressable>

              {boards.map((board) => {
                const active = selectedProjects.includes(board.slug);
                return (
                  <Pressable
                    key={board.slug}
                    onPress={() => toggleProjectFilter(board.slug)}
                    onLongPress={() => {
                      setEditingBoard(board);
                      setBoardModalOpen(true);
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: compact ? 8 : 9,
                      paddingVertical: compact ? 3 : 4,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: active ? board.color : theme.colors.border,
                      backgroundColor: active ? `${board.color}24` : theme.colors.surface1,
                    }}
                  >
                    <View
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 4,
                        backgroundColor: board.color,
                      }}
                    />
                    <Text
                      style={{
                        color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                        fontSize: compact ? 11 : 12,
                        fontWeight: active ? "700" : "500",
                      }}
                    >
                      {board.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        ) : null}

        {/* Row 3: "Waiting on me" + tag filter pills (cross-project initiatives / sprints) */}
        {allTags.length > 0 || waitingOnMeCount > 0 || waitingOnMeOnly ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable
                onPress={() => setWaitingOnMeOnly((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel="Show only cards waiting on me"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: compact ? 7 : 8,
                  paddingVertical: compact ? 2 : 3,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: waitingOnMeOnly ? HUMAN_TURN_AMBER : theme.colors.border,
                  backgroundColor: waitingOnMeOnly ? `${HUMAN_TURN_AMBER}26` : theme.colors.surface1,
                }}
              >
                <View
                  style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: HUMAN_TURN_AMBER }}
                />
                <Text
                  style={{
                    color: waitingOnMeOnly ? theme.colors.foreground : theme.colors.foregroundMuted,
                    fontSize: 11,
                    fontWeight: waitingOnMeOnly ? "700" : "500",
                  }}
                >
                  {`Waiting on me (${waitingOnMeCount})`}
                </Text>
              </Pressable>
              {!compact ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                  Tags:
                </Text>
              ) : null}
              {allTags.map((tag) => {
                const active = selectedTag === tag;
                return (
                  <Pressable
                    key={tag}
                    onPress={() => setSelectedTag(active ? null : tag)}
                    style={{
                      paddingHorizontal: compact ? 7 : 8,
                      paddingVertical: compact ? 2 : 3,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                      backgroundColor: active ? `${theme.colors.accent}24` : theme.colors.surface1,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                        fontSize: 11,
                        fontWeight: active ? "700" : "500",
                      }}
                    >
                      #{tag}
                    </Text>
                  </Pressable>
                );
              })}
              {selectedTag ? (
                <Pressable onPress={() => setSelectedTag(null)} style={{ paddingHorizontal: 4 }}>
                  <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                    Clear
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </ScrollView>
        ) : null}
      </View>

      {/* Empty state if no boards exist yet */}
      {isGlobal && boards.length === 0 ? (
        <View
          style={{
            flex: 1,
            padding: 32,
            justifyContent: "center",
            alignItems: "center",
            gap: 12,
          }}
        >
          <Icon name="Kanban" size={34} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "700" }}>
            No project boards yet
          </Text>
          <Text
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: 13,
              textAlign: "center",
              maxWidth: 380,
            }}
          >
            Create your first board here or open the Board tab inside any Paseo workspace. Cards
            live as plain Markdown files in {snapshot.data?.boardsDir ?? "~/.paseo-boards"}.
          </Text>
          <Pressable
            onPress={() => {
              setEditingBoard(null);
              setBoardModalOpen(true);
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 9,
              borderRadius: 8,
              backgroundColor: theme.colors.accent,
            }}
          >
            <Icon name="Plus" size={14} color={theme.colors.accentForeground} />
            <Text style={{ color: theme.colors.accentForeground, fontSize: 13, fontWeight: "700" }}>
              Create first board
            </Text>
          </Pressable>
        </View>
      ) : viewMode === "calendar" ? (
        <CalendarView
          cards={filteredCards}
          boardMap={boardMap}
          agentTurnCardKeys={agentTurnCardKeys}
          showProjectBadge={isGlobal}
          theme={theme}
          compact={compact}
          onPressCard={(card) => setEditingCardKey({ boardSlug: card.boardSlug, id: card.id })}
          onUpdateCardDates={handleUpdateCardDates}
        />
      ) : compact ? (
        /* Compact / Mobile: segmented stage tabs + single column */
        <View style={{ flex: 1, paddingHorizontal: 10, paddingTop: 7, paddingBottom: 10, gap: 7 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {CANONICAL_COLUMNS.map((col) => {
                const selected = activeMobileColumn === col.id;
                const count = cardsByStatus[col.id].length;
                const visual = getStatusVisual(col.id, theme);
                return (
                  <Pressable
                    key={col.id}
                    onPress={() => setActiveMobileColumn(col.id)}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: 9,
                      paddingVertical: 5,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: selected ? visual.activeBorderColor : theme.colors.border,
                      backgroundColor: selected ? visual.activeBackgroundColor : theme.colors.surface1,
                    }}
                  >
                    <StatusDot status={col.id} theme={theme} size={7} />
                    <Text
                      style={{
                        color: selected ? theme.colors.foreground : theme.colors.foregroundMuted,
                        fontSize: 12,
                        fontWeight: selected ? "700" : "500",
                      }}
                    >
                      {col.shortLabel} ({count})
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          {renderColumn(
            CANONICAL_COLUMNS.find((c) => c.id === activeMobileColumn) ?? CANONICAL_COLUMNS[1],
            true,
          )}
        </View>
      ) : (
        /* Wide Desktop: 5 columns side by side */
        <ScrollView
          horizontal
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: 14,
            gap: 12,
            alignItems: "stretch",
            minHeight: "100%",
          }}
        >
          {CANONICAL_COLUMNS.map((col) => renderColumn(col, false))}
        </ScrollView>
      )}

      {/* Card following the pointer while dragging */}
      {ghost ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: ghost.x,
            top: ghost.y,
            width: ghost.width,
            zIndex: 40,
            transform: [{ rotate: "1.5deg" }],
            shadowColor: "#000",
            shadowOpacity: 0.35,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
          }}
        >
          <CardTile
            card={ghost.card}
            board={boardMap.get(ghost.card.boardSlug)}
            touchedBoards={ghost.card.touches.map((slug) => ({ slug, board: boardMap.get(slug) }))}
            turn={deriveCardTurn(ghost.card, agentTurnCardKeys)}
            showProjectBadge={isGlobal}
            canMoveUp={false}
            canMoveDown={false}
            showMoveControls={false}
            theme={theme}
            onPress={() => undefined}
            onMoveStatus={() => undefined}
            onMoveOrder={() => undefined}
          />
        </View>
      ) : null}

      {/* Card Detail Modal */}
      <CardModal
        card={editingCard}
        board={editingCard ? boardMap.get(editingCard.boardSlug) : undefined}
        boards={boards}
        allTags={allTags}
        theme={theme}
        compact={compact}
        saving={
          actions.updateCard.isPending ||
          actions.archiveCards.isPending ||
          actions.deleteCard.isPending
        }
        onClose={() => setEditingCardKey(null)}
        onSave={async (patch) => {
          await actions.updateCard.mutateAsync(patch);
          toast.show(`Saved ${patch.id}`, { variant: "success" });
        }}
        onToggleArchive={async (card) => {
          await actions.archiveCards.mutateAsync({
            cards: [{ boardSlug: card.boardSlug, id: card.id }],
            archived: !card.archived,
          });
          toast.show(
            card.archived ? `Restored ${card.id}` : `Archived ${card.id}`,
            { variant: "success" },
          );
        }}
        onDelete={async (card) => {
          await actions.deleteCard.mutateAsync({
            boardSlug: card.boardSlug,
            id: card.id,
          });
          toast.show(`Deleted ${card.id}`, { variant: "info" });
        }}
        onSendToAgent={(card) => void handleSendToAgent(card)}
      />

      {/* Create / Edit Board Modal */}
      <BoardConfigModal
        open={boardModalOpen}
        editingBoard={editingBoard}
        theme={theme}
        saving={actions.createBoard.isPending || actions.updateBoard.isPending}
        onClose={() => {
          setBoardModalOpen(false);
          setEditingBoard(null);
        }}
        onSubmit={async (values) => {
          if (values.slug) {
            await actions.updateBoard.mutateAsync({
              slug: values.slug,
              name: values.name,
              color: values.color,
              repos: values.repos,
            });
            toast.show(`Updated board "${values.name}"`, { variant: "success" });
          } else {
            const { board } = await actions.createBoard.mutateAsync({
              name: values.name,
              prefix: values.prefix,
              color: values.color,
              repos: values.repos,
            });
            setQuickBoardSlug(board.slug);
            toast.show(`Created board "${board.name}" (${board.prefix})`, { variant: "success" });
          }
        }}
      />
    </View>
  );
}
