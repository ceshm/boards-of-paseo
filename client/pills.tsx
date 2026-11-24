import { useAgent } from "@getpaseo/plugin/client";
import type {
  PluginButton,
  PluginButtonContentProps,
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { Icon, Markdown, ScrollView, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ComponentType } from "react";
import { Pressable, Text, View } from "react-native";
import {
  AGENT_CARDS_METADATA_KEY,
  AGENT_CARD_METADATA_KEY,
  CANONICAL_COLUMNS,
  archiveCardsRpc,
  boardsChangedSub,
  boardsSnapshotRpc,
  extractAgentCardLinks,
  findAllCardIdsInText,
  getColumnByStatus,
  mergeAgentCardLinks,
  normalizeTag,
  normalizeTags,
  pickFocalCard,
  removeAgentCardLink,
  sortCardsForPillList,
  updateCardRpc,
  type AgentCardLink,
  type BoardConfig,
  type Card,
  type CardStatus,
} from "../shared/boards";
import { PILL_STATUS_ICONS, StatusDot, getStatusVisual } from "./StatusDot";

const PAGE_SIZE = 200;
const MAX_PAGES = 10;

interface TrackedAgent {
  id: string;
  workspaceId: string;
  title: string | null;
  metadata: Readonly<Record<string, unknown>>;
}

interface BoardsCacheState {
  boards: readonly BoardConfig[];
  cards: readonly Card[];
  loaded: boolean;
}

interface BoardsClientStore {
  getSnapshot(): BoardsCacheState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
}

function createBoardsClientStore(client: PluginClientContext): {
  store: BoardsClientStore;
  start(): void;
  stop(): void;
} {
  let state: BoardsCacheState = { boards: [], cards: [], loaded: false };
  const listeners = new Set<() => void>();
  let stopped = false;
  let unsub: (() => void) | null = null;
  let pendingRefresh: Promise<void> | null = null;

  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Ignore listener errors
      }
    }
  };

  const refresh = async (): Promise<void> => {
    if (stopped) return;
    if (pendingRefresh) return pendingRefresh;
    pendingRefresh = (async () => {
      try {
        const snapshot = await client.rpc(boardsSnapshotRpc, { includeArchived: true });
        if (stopped) return;
        state = {
          boards: snapshot.boards,
          cards: snapshot.cards,
          loaded: true,
        };
        notify();
      } catch {
        // Ignore transient RPC errors
      } finally {
        pendingRefresh = null;
      }
    })();
    return pendingRefresh;
  };

  const start = () => {
    void refresh();
    const handle = client.subscribe(boardsChangedSub, {}, () => {
      void refresh();
    });
    unsub = () => handle();
  };

  const stop = () => {
    stopped = true;
    unsub?.();
    unsub = null;
    listeners.clear();
  };

  return {
    store: {
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      refresh,
    },
    start,
    stop,
  };
}

function truncateLabel(text: string, maxLength = 28): string {
  const clean = text.trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

function resolveCardsForLinks(links: readonly AgentCardLink[], cards: readonly Card[]): Card[] {
  const resolved: Card[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    const match =
      cards.find(
        (c) =>
          c.boardSlug === link.boardSlug && c.id.toLowerCase() === link.cardId.toLowerCase(),
      ) ?? cards.find((c) => c.id.toLowerCase() === link.cardId.toLowerCase());
    if (!match) continue;
    const key = `${match.boardSlug}:${match.id.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    resolved.push(match);
  }
  return resolved;
}

function resolveCardsForAgent(agent: TrackedAgent, cards: readonly Card[]): Card[] {
  const links = extractAgentCardLinks(agent.metadata);
  if (links.length > 0) {
    return resolveCardsForLinks(links, cards);
  }
  if (agent.title) {
    return findAllCardIdsInText(agent.title, cards);
  }
  return [];
}

function createCardsPillPopover(
  client: PluginClientContext,
  store: BoardsClientStore,
  subscribeAgents: (listener: () => void) => () => void,
  getAgentById: (id: string) => TrackedAgent | undefined,
  boundAgentId: string,
  boundWorkspaceId: string,
): ComponentType<PluginButtonContentProps> {
  return function CardsPillPopover(props: PluginButtonContentProps) {
    const { theme, layout, close } = props;
    const agentId = props.context === "agent" ? props.agentId : boundAgentId;
    const workspaceId = props.workspaceId || boundWorkspaceId;
    const toast = useToast();
    const isMobileSheet = layout.compact || layout.platform !== "web";
    const containerSizing = isMobileSheet
      ? { width: "100%" as const }
      : { minWidth: 320, maxWidth: 440 };
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const getTrackedAgent = useCallback(() => getAgentById(agentId), [agentId]);
    const trackedAgent = useSyncExternalStore(subscribeAgents, getTrackedAgent, getTrackedAgent);
    const liveAgent = useAgent(agentId);

    const agent: TrackedAgent | undefined = useMemo(() => {
      if (liveAgent) {
        return {
          id: liveAgent.id,
          workspaceId: liveAgent.workspaceId,
          title: liveAgent.title ?? null,
          metadata: (liveAgent.metadata ?? {}) as Readonly<Record<string, unknown>>,
        };
      }
      return trackedAgent;
    }, [liveAgent, trackedAgent]);

    const rawLinks = useMemo(() => extractAgentCardLinks(agent?.metadata), [agent?.metadata]);
    const linkedCards = useMemo(() => {
      const resolved = agent ? resolveCardsForAgent(agent, snapshot.cards) : [];
      return sortCardsForPillList(resolved);
    }, [agent, snapshot.cards]);

    // When only 1 card is linked, jump straight into its detail view; when 2+, start on the list.
    const [selectedKey, setSelectedKey] = useState<string | null>(() =>
      linkedCards.length === 1 ? `${linkedCards[0].boardSlug}:${linkedCards[0].id}` : null,
    );
    const [addingCard, setAddingCard] = useState(false);
    const [addQuery, setAddQuery] = useState("");
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState(false);

    const activeCard = useMemo(() => {
      if (selectedKey) {
        const found = linkedCards.find((c) => `${c.boardSlug}:${c.id}` === selectedKey);
        if (found) return found;
      }
      if (linkedCards.length === 1) return linkedCards[0];
      return null;
    }, [linkedCards, selectedKey]);

    const activeBoard = activeCard
      ? snapshot.boards.find((b) => b.slug === activeCard.boardSlug)
      : undefined;

    const [titleDraft, setTitleDraft] = useState(activeCard?.title ?? "");
    const [bodyDraft, setBodyDraft] = useState(activeCard?.body ?? "");
    const [tagsDraft, setTagsDraft] = useState<string[]>(activeCard?.tags ?? []);
    const [newTag, setNewTag] = useState("");

    useEffect(() => {
      if (!activeCard || editing) return;
      setTitleDraft(activeCard.title);
      setBodyDraft(activeCard.body);
      setTagsDraft(activeCard.tags);
    }, [activeCard, editing]);

    const saveAgentLinks = async (nextLinks: AgentCardLink[]) => {
      await client.paseo.agents.ref(agentId).setMetadata({
        [AGENT_CARDS_METADATA_KEY]: nextLinks.length > 0 ? nextLinks : null,
        [AGENT_CARD_METADATA_KEY]: null,
      });
    };

    const currentEffectiveLinks = (): AgentCardLink[] => {
      if (rawLinks.length > 0) return rawLinks;
      return linkedCards.map((c) => ({ boardSlug: c.boardSlug, cardId: c.id }));
    };

    const handleAttachCard = async (target: Card) => {
      setBusy(true);
      try {
        const nextLinks = mergeAgentCardLinks(currentEffectiveLinks(), [
          { boardSlug: target.boardSlug, cardId: target.id, pinned: true },
        ]);
        await saveAgentLinks(nextLinks);
        setAddingCard(false);
        setAddQuery("");
        toast.show(`Linked ${target.id} to session`, { variant: "success" });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not link card.");
      } finally {
        setBusy(false);
      }
    };

    const handleUnlinkCard = async (target: Card) => {
      setBusy(true);
      try {
        const nextLinks = removeAgentCardLink(currentEffectiveLinks(), {
          boardSlug: target.boardSlug,
          cardId: target.id,
        });
        await saveAgentLinks(nextLinks);
        if (selectedKey === `${target.boardSlug}:${target.id}`) {
          setSelectedKey(null);
          setEditing(false);
        }
        if (nextLinks.length === 0) {
          close();
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not unlink card.");
      } finally {
        setBusy(false);
      }
    };

    const handleClearAll = async () => {
      setBusy(true);
      try {
        await saveAgentLinks([]);
        close();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not clear session cards.");
      } finally {
        setBusy(false);
      }
    };

    const linkedKeySet = useMemo(
      () => new Set(linkedCards.map((c) => `${c.boardSlug}:${c.id.toLowerCase()}`)),
      [linkedCards],
    );

    const preferredBoardSlug = linkedCards[0]?.boardSlug ?? null;
    const attachCandidates = useMemo(() => {
      const q = addQuery.trim().toLowerCase();
      return snapshot.cards
        .filter((c) => !c.archived)
        .filter((c) => !linkedKeySet.has(`${c.boardSlug}:${c.id.toLowerCase()}`))
        .filter((c) => {
          if (!q) return true;
          return (
            c.id.toLowerCase().includes(q) ||
            c.title.toLowerCase().includes(q) ||
            c.boardSlug.toLowerCase().includes(q) ||
            c.tags.some((t) => t.includes(q))
          );
        })
        .sort((a, b) => {
          if (preferredBoardSlug) {
            const aSame = a.boardSlug === preferredBoardSlug ? 0 : 1;
            const bSame = b.boardSlug === preferredBoardSlug ? 0 : 1;
            if (aSame !== bSame) return aSame - bSame;
          }
          return a.order - b.order;
        })
        .slice(0, 25);
    }, [snapshot.cards, linkedKeySet, addQuery, preferredBoardSlug]);

    // 1) Add / Link card picker view
    if (addingCard) {
      return (
        <View style={{ gap: 10, ...containerSizing }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "700" }}>
              Link card to session
            </Text>
            <Pressable
              onPress={() => {
                setAddingCard(false);
                setAddQuery("");
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                Back
              </Text>
            </Pressable>
          </View>

          <TextInput
            value={addQuery}
            onChangeText={setAddQuery}
            autoFocus
            placeholder="Search by ID, title, project, or tag..."
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 7,
              paddingHorizontal: 9,
              paddingVertical: 6,
              fontSize: 12,
            }}
          />

          <ScrollView
            nestedScrollEnabled
            style={isMobileSheet ? { height: 260, flexGrow: 0 } : { maxHeight: 240 }}
            contentContainerStyle={{ gap: 5 }}
          >
            {attachCandidates.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, padding: 8 }}>
                No matching unlinked cards.
              </Text>
            ) : (
              attachCandidates.map((candidate) => (
                <Pressable
                  key={`${candidate.boardSlug}:${candidate.id}`}
                  disabled={busy}
                  onPress={() => void handleAttachCard(candidate)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 7,
                    paddingHorizontal: 8,
                    paddingVertical: 7,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <StatusDot status={candidate.status} theme={theme} size={7} />
                  <Text
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "700",
                    }}
                  >
                    {candidate.id}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      color: theme.colors.foreground,
                      fontSize: 12,
                      fontWeight: "500",
                    }}
                  >
                    {candidate.title}
                  </Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      );
    }

    // 2) Multi-card overview list (when 2+ cards are linked and none drilled into)
    if (!activeCard) {
      const listContent =
        linkedCards.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, padding: 8 }}>
            No cards linked to this session.
          </Text>
        ) : (
          linkedCards.map((item) => {
            const board = snapshot.boards.find((b) => b.slug === item.boardSlug);
            const badgeColor = board?.color ?? theme.colors.accent;
            const col = getColumnByStatus(item.status);
            return (
              <Pressable
                key={`${item.boardSlug}:${item.id}`}
                onPress={() => {
                  setEditing(false);
                  setSelectedKey(`${item.boardSlug}:${item.id}`);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 9,
                  paddingVertical: 8,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                }}
              >
                <StatusDot status={item.status} theme={theme} size={8} />
                <View
                  style={{
                    backgroundColor: `${badgeColor}22`,
                    borderColor: `${badgeColor}55`,
                    borderWidth: 1,
                    borderRadius: 4,
                    paddingHorizontal: 5,
                    paddingVertical: 1,
                  }}
                >
                  <Text style={{ color: badgeColor, fontSize: 10, fontWeight: "700" }}>
                    {item.id}
                  </Text>
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                  <Text
                    numberOfLines={1}
                    style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}
                  >
                    {item.title}
                  </Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                    {col.label}
                    {board ? ` · ${board.name}` : ""}
                  </Text>
                </View>
                <Pressable
                  disabled={busy}
                  onPress={(event) => {
                    event.stopPropagation();
                    void handleUnlinkCard(item);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Unlink ${item.id}`}
                  style={{ padding: 4, borderRadius: 5 }}
                >
                  <Icon name="X" size={12} color={theme.colors.foregroundMuted} />
                </Pressable>
              </Pressable>
            );
          })
        );

      return (
        <View style={{ gap: 10, ...containerSizing }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "700" }}>
              Session cards ({linkedCards.length})
            </Text>
            <Pressable
              onPress={() => setAddingCard(true)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: theme.colors.accent,
              }}
            >
              <Icon name="Plus" size={11} color={theme.colors.accentForeground} />
              <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "700" }}>
                Link card
              </Text>
            </Pressable>
          </View>

          {isMobileSheet && linkedCards.length <= 5 ? (
            <View style={{ gap: 6 }}>{listContent}</View>
          ) : (
            <ScrollView
              nestedScrollEnabled
              style={isMobileSheet ? { height: 320, flexGrow: 0 } : { maxHeight: 320 }}
              contentContainerStyle={{ gap: 6 }}
            >
              {listContent}
            </ScrollView>
          )}

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingTop: 6,
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
            }}
          >
            <Pressable
              onPress={() => {
                close();
                client.openPanel("project-board", { workspaceId, location: "workspace" });
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 5,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Icon name="Kanban" size={11} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                Board
              </Text>
            </Pressable>

            <Pressable
              disabled={busy}
              onPress={() => void handleClearAll()}
              style={{ paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6 }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
                Clear all
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }

    // 3) Single-card Detail view
    const col = getColumnByStatus(activeCard.status);
    const badgeColor = activeBoard?.color ?? theme.colors.accent;

    const handleStatusChange = async (nextStatus: CardStatus) => {
      if (nextStatus === activeCard.status || busy) return;
      setBusy(true);
      try {
        await client.rpc(updateCardRpc, {
          boardSlug: activeCard.boardSlug,
          id: activeCard.id,
          status: nextStatus,
        });
        await store.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update status.");
      } finally {
        setBusy(false);
      }
    };

    const handleSaveEdit = async () => {
      const cleanTitle = titleDraft.trim();
      if (!cleanTitle) {
        toast.error("Card title cannot be empty.");
        return;
      }
      const nextTags = newTag.trim() ? normalizeTags([...tagsDraft, newTag]) : tagsDraft;
      setBusy(true);
      try {
        await client.rpc(updateCardRpc, {
          boardSlug: activeCard.boardSlug,
          id: activeCard.id,
          title: cleanTitle,
          tags: nextTags,
          body: bodyDraft,
        });
        await store.refresh();
        setNewTag("");
        setEditing(false);
        toast.show(`Updated ${activeCard.id}`, { variant: "success" });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to save card.");
      } finally {
        setBusy(false);
      }
    };

    const handleToggleArchive = async () => {
      setBusy(true);
      try {
        await client.rpc(archiveCardsRpc, {
          cards: [{ boardSlug: activeCard.boardSlug, id: activeCard.id }],
          archived: !activeCard.archived,
        });
        await store.refresh();
        toast.show(
          activeCard.archived ? `Restored ${activeCard.id}` : `Archived ${activeCard.id}`,
          { variant: "success" },
        );
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to archive card.");
      } finally {
        setBusy(false);
      }
    };

    const addDraftTag = () => {
      const clean = normalizeTag(newTag);
      if (!clean) return;
      setTagsDraft((prev) => normalizeTags([...prev, clean]));
      setNewTag("");
    };

    return (
      <View style={{ gap: 11, ...containerSizing }}>
        {/* Header: Back (when multi-card) + ID badge, project, and Edit toggle */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
            {linkedCards.length > 1 ? (
              <Pressable
                onPress={() => {
                  setEditing(false);
                  setSelectedKey(null);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: 5,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Icon name="ChevronLeft" size={12} color={theme.colors.foregroundMuted} />
                <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                  All ({linkedCards.length})
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={async () => {
                try {
                  await copyText(activeCard.id);
                  toast.show(`Copied ${activeCard.id}`, { variant: "success" });
                } catch {
                  // Ignore
                }
              }}
              style={{
                backgroundColor: `${badgeColor}24`,
                borderColor: `${badgeColor}66`,
                borderWidth: 1,
                borderRadius: 5,
                paddingHorizontal: 6,
                paddingVertical: 2,
              }}
            >
              <Text style={{ color: badgeColor, fontSize: 11, fontWeight: "700" }}>
                {activeCard.id}
              </Text>
            </Pressable>
            {activeBoard ? (
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "500" }}
              >
                {activeBoard.name}
              </Text>
            ) : null}
          </View>

          <Pressable
            onPress={() => {
              if (editing) {
                setTitleDraft(activeCard.title);
                setBodyDraft(activeCard.body);
                setTagsDraft(activeCard.tags);
                setNewTag("");
              }
              setEditing((prev) => !prev);
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.surface2,
            }}
          >
            <Icon name={editing ? "X" : "Pencil"} size={11} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
              {editing ? "Cancel" : "Edit"}
            </Text>
          </Pressable>
        </View>

        {/* Title */}
        {editing ? (
          <TextInput
            value={titleDraft}
            onChangeText={setTitleDraft}
            placeholder="Card title"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 7,
              paddingHorizontal: 9,
              paddingVertical: 6,
              fontSize: 13,
              fontWeight: "600",
            }}
          />
        ) : (
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: 15,
              lineHeight: 20,
              fontWeight: "700",
            }}
          >
            {activeCard.title}
          </Text>
        )}

        {/* 1-tap Status Switcher */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
          {CANONICAL_COLUMNS.map((stage) => {
            const active = stage.id === activeCard.status;
            const visual = getStatusVisual(stage.id, theme);
            return (
              <Pressable
                key={stage.id}
                disabled={busy}
                onPress={() => void handleStatusChange(stage.id)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: active ? visual.activeBorderColor : theme.colors.border,
                  backgroundColor: active ? visual.activeBackgroundColor : theme.colors.surface1,
                }}
              >
                <StatusDot status={stage.id} theme={theme} size={7} />
                <Text
                  style={{
                    color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                    fontSize: 11,
                    fontWeight: active ? "700" : "500",
                  }}
                >
                  {stage.shortLabel}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Tags */}
        {editing ? (
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
              {tagsDraft.map((tag) => (
                <Pressable
                  key={tag}
                  onPress={() => setTagsDraft((prev) => prev.filter((t) => t !== tag))}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 7,
                    paddingVertical: 3,
                    borderRadius: 5,
                    backgroundColor: theme.colors.surface2,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>#{tag}</Text>
                  <Icon name="X" size={10} color={theme.colors.foregroundMuted} />
                </Pressable>
              ))}
            </View>
            <View style={{ flexDirection: "row", gap: 5 }}>
              <TextInput
                value={newTag}
                onChangeText={setNewTag}
                onSubmitEditing={addDraftTag}
                placeholder="Add tag..."
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  flex: 1,
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.border,
                  borderWidth: 1,
                  borderRadius: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  fontSize: 12,
                }}
              />
              <Pressable
                onPress={addDraftTag}
                style={{
                  paddingHorizontal: 9,
                  justifyContent: "center",
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                  Add
                </Text>
              </Pressable>
            </View>
          </View>
        ) : activeCard.tags.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            {activeCard.tags.map((tag) => (
              <View
                key={tag}
                style={{
                  backgroundColor: theme.colors.surface2,
                  borderRadius: 5,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
                  #{tag}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Notes / Markdown Body */}
        {editing ? (
          <TextInput
            value={bodyDraft}
            onChangeText={setBodyDraft}
            multiline
            placeholder="Card notes (Markdown)..."
            placeholderTextColor={theme.colors.foregroundMuted}
            textAlignVertical="top"
            style={{
              minHeight: 130,
              maxHeight: 240,
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 7,
              paddingHorizontal: 9,
              paddingVertical: 7,
              fontSize: 12,
              lineHeight: 17,
            }}
          />
        ) : isMobileSheet && activeCard.body.trim().length < 220 ? (
          <View
            style={{
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 8,
              padding: 12,
            }}
          >
            <Markdown>{activeCard.body.trim() || "*No description yet.*"}</Markdown>
          </View>
        ) : (
          <ScrollView
            nestedScrollEnabled
            style={{
              ...(isMobileSheet ? { height: 260, flexGrow: 0 } : { maxHeight: 240 }),
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 8,
            }}
            contentContainerStyle={{ padding: 12 }}
          >
            <Markdown>{activeCard.body.trim() || "*No description yet.*"}</Markdown>
          </ScrollView>
        )}

        {/* Footer Actions */}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            paddingTop: 6,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Pressable
              onPress={() => {
                close();
                client.openPanel("project-board", { workspaceId, location: "workspace" });
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 5,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Icon name="Kanban" size={11} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                Board
              </Text>
            </Pressable>

            <Pressable
              disabled={busy}
              onPress={() => {
                setEditing(false);
                setAddingCard(true);
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 5,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Icon name="Plus" size={11} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                Add
              </Text>
            </Pressable>

            {col.id === "done" || activeCard.archived ? (
              <Pressable
                disabled={busy}
                onPress={() => void handleToggleArchive()}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Icon
                  name={activeCard.archived ? "ArchiveRestore" : "Archive"}
                  size={11}
                  color={theme.colors.foregroundMuted}
                />
                <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                  {activeCard.archived ? "Restore" : "Archive"}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              disabled={busy}
              onPress={() => void handleUnlinkCard(activeCard)}
              style={{ paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6 }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
                Unlink
              </Text>
            </Pressable>
          </View>

          {editing ? (
            <Pressable
              disabled={busy}
              onPress={() => void handleSaveEdit()}
              style={{
                paddingHorizontal: 11,
                paddingVertical: 5,
                borderRadius: 6,
                backgroundColor: theme.colors.accent,
                opacity: busy ? 0.6 : 1,
              }}
            >
              <Text
                style={{
                  color: theme.colors.accentForeground,
                  fontSize: 12,
                  fontWeight: "700",
                }}
              >
                {busy ? "Saving..." : "Save"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  };
}

export function contributeComposerPills(client: PluginClientContext): () => void {
  const { store, start, stop } = createBoardsClientStore(client);
  const agents = new Map<string, TrackedAgent>();
  const agentListeners = new Set<() => void>();
  const subscribeAgents = (listener: () => void) => {
    agentListeners.add(listener);
    return () => {
      agentListeners.delete(listener);
    };
  };
  const notifyAgents = () => {
    for (const listener of agentListeners) {
      try {
        listener();
      } catch {
        // Ignore listener errors
      }
    }
  };
  const getAgentById = (id: string) => agents.get(id);
  const pills = new Map<
    string,
    { registration: PluginButtonRegistration; key: string; popover: ComponentType<PluginButtonContentProps> }
  >();
  const lifetime = new AbortController();
  let stopped = false;

  const sync = () => {
    if (stopped) return;
    const { cards } = store.getSnapshot();

    for (const [agentId, pill] of pills) {
      if (!agents.has(agentId)) {
        pill.registration.remove();
        pills.delete(agentId);
      }
    }

    for (const agent of agents.values()) {
      const linkedCards = resolveCardsForAgent(agent, cards);
      const focal = pickFocalCard(linkedCards);
      const existing = pills.get(agent.id);

      if (!focal) {
        if (existing) {
          existing.registration.remove();
          pills.delete(agent.id);
        }
        continue;
      }

      const extraCount = linkedCards.length - 1;
      const col = getColumnByStatus(focal.status);
      const label =
        extraCount > 0
          ? `${truncateLabel(focal.title, 22)} +${extraCount}`
          : truncateLabel(focal.title, 28);
      const title =
        extraCount > 0
          ? `${focal.id} · ${focal.title} (+${extraCount} more)`
          : `${focal.id} · ${focal.title} (${col.label})`;
      const icon = PILL_STATUS_ICONS[focal.status];
      const key = `${focal.boardSlug}:${focal.id}:${focal.status}:${label}:${linkedCards
        .map((c) => `${c.boardSlug}:${c.id}:${c.status}`)
        .join(",")}`;

      if (existing) {
        if (existing.key !== key) {
          const updated: PluginButton = {
            title,
            label,
            icon,
            behavior: {
              kind: "popover",
              Content: existing.popover,
            },
          };
          existing.registration.update(updated);
          existing.key = key;
        }
        continue;
      }

      const popover = createCardsPillPopover(
        client,
        store,
        subscribeAgents,
        getAgentById,
        agent.id,
        agent.workspaceId,
      );

      try {
        const registration = client.addComposerPill({
          id: "active-card",
          workspaceId: agent.workspaceId,
          agentId: agent.id,
          button: {
            title,
            label,
            icon,
            behavior: {
              kind: "popover",
              Content: popover,
            },
          },
        });
        pills.set(agent.id, { registration, key, popover });
      } catch (error) {
        console.warn("[Boards of Paseo] could not add composer card pill", error);
      }
    }
  };

  const unsubscribeStore = store.subscribe(sync);
  start();

  const track = (agent: {
    id: string;
    workspaceId?: string | null;
    title?: string | null;
    metadata?: Readonly<Record<string, unknown>> | null;
  }) => {
    if (!agent.workspaceId) return;
    agents.set(agent.id, {
      id: agent.id,
      workspaceId: agent.workspaceId,
      title: agent.title ?? null,
      metadata: agent.metadata ?? {},
    });
  };

  const newestFirst = () => [{ key: "updated_at" as const, direction: "desc" as const }];
  let snapshots = 0;

  async function loadOlder(cursor: string | null, generation: number): Promise<void> {
    for (let page = 1; cursor && page < MAX_PAGES; page += 1) {
      const result = await client.paseo.agents.list({
        signal: lifetime.signal,
        sort: newestFirst(),
        page: { limit: PAGE_SIZE, cursor },
      });
      if (stopped || generation !== snapshots) return;
      for (const { agent } of result.entries) track(agent);
      notifyAgents();
      sync();
      cursor = result.pageInfo.hasMore ? (result.pageInfo.nextCursor ?? null) : null;
    }
  }

  void client.paseo.agents
    .list({
      subscribe: {},
      signal: lifetime.signal,
      sort: newestFirst(),
      page: { limit: PAGE_SIZE },
    })
    .then(({ subscription }) => {
      subscription.subscribe({
        snapshot: ({ entries, pageInfo }) => {
          const generation = ++snapshots;
          agents.clear();
          for (const { agent } of entries) track(agent);
          notifyAgents();
          sync();
          const next = pageInfo.hasMore ? (pageInfo.nextCursor ?? null) : null;
          void loadOlder(next, generation).catch(() => undefined);
        },
        update: (message) => {
          if (message.type !== "agent_update") return;
          const update = message.payload;
          if (update.kind === "remove") {
            agents.delete(update.agentId);
          } else {
            track(update.agent);
          }
          notifyAgents();
          sync();
        },
      });
      return undefined;
    })
    .catch((error: unknown) => {
      if (!stopped) console.warn("[Boards of Paseo] agent observation failed", error);
    });

  return () => {
    stopped = true;
    lifetime.abort();
    unsubscribeStore();
    stop();
    agentListeners.clear();
    for (const pill of pills.values()) pill.registration.remove();
    pills.clear();
  };
}
