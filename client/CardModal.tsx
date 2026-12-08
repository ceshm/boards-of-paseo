import type { PluginTheme } from "@getpaseo/plugin";
import {
  Icon,
  Markdown,
  Modal,
  ScrollView,
  TextInput,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  CANONICAL_COLUMNS,
  CARD_SHAPES,
  normalizeCardDate,
  normalizeTag,
  normalizeTags,
  type BoardConfig,
  type Card,
  type CardShape,
  type CardStatus,
} from "../shared/boards";
import {
  addDays,
  formatShortDate,
  isCardOverdue,
  nextMondayIso,
  todayIsoDate,
} from "../shared/calendar";
import { HUMAN_TURN_AMBER } from "./CardTile";
import { StatusDot, getStatusVisual } from "./StatusDot";

interface CardModalProps {
  card: Card | null;
  board: BoardConfig | undefined;
  /** All boards, for picking the other projects a card touches. */
  boards: readonly BoardConfig[];
  allTags: readonly string[];
  theme: PluginTheme;
  compact: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: (patch: {
    boardSlug: string;
    id: string;
    title: string;
    status: CardStatus;
    shape: CardShape;
    touches: string[];
    ask: string | null;
    start: string | null;
    target: string | null;
    tags: string[];
    body: string;
  }) => Promise<void>;
  onToggleArchive: (card: Card) => Promise<void>;
  onDelete: (card: Card) => Promise<void>;
  onSendToAgent: (card: Card) => void;
}

export function CardModal({
  card,
  board,
  boards,
  allTags,
  theme,
  compact,
  saving,
  onClose,
  onSave,
  onToggleArchive,
  onDelete,
  onSendToAgent,
}: CardModalProps) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<CardStatus>("todo");
  const [shape, setShape] = useState<CardShape>("space");
  const [touches, setTouches] = useState<string[]>([]);
  const [ask, setAsk] = useState("");
  const [startDate, setStartDate] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [tagInputFocused, setTagInputFocused] = useState(false);
  const [touchesOpen, setTouchesOpen] = useState(false);
  const tagBlurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [body, setBody] = useState("");
  const [previewMode, setPreviewMode] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const lastLoadedKeyRef = useRef<string | null>(null);

  const cardKey = card ? `${card.boardSlug}:${card.id}` : null;

  useEffect(() => {
    if (!card || !cardKey) {
      lastLoadedKeyRef.current = null;
      return;
    }
    if (lastLoadedKeyRef.current === cardKey) return;
    lastLoadedKeyRef.current = cardKey;
    setTitle(card.title);
    setStatus(card.status);
    setShape(card.shape);
    setTouches(card.touches);
    setAsk(card.ask ?? "");
    setStartDate(card.start ?? "");
    setTargetDate(card.target ?? "");
    setTags(card.tags);
    setTagDraft("");
    setTagInputFocused(false);
    setTouchesOpen(false);
    setBody(card.body);
    setPreviewMode(card.body.trim().length > 0);
    setConfirmDelete(false);
  }, [card, cardKey]);

  if (!card) {
    if (compact) {
      return (
        <Modal title="Card" open={false} onOpenChange={() => onClose()}>
          <Modal.Content>
            <View />
          </Modal.Content>
        </Modal>
      );
    }
    return null;
  }

  const badgeColor = board?.color ?? theme.colors.accent;
  const tagQuery = normalizeTag(tagDraft);
  const suggestedTags = allTags
    .filter((t) => !tags.includes(t) && (!tagQuery || t.includes(tagQuery)))
    .slice(0, 10);
  const showTagSuggestions = (tagInputFocused || tagDraft.trim().length > 0) && suggestedTags.length > 0;
  const otherBoards = boards.filter((b) => b.slug !== card.boardSlug);
  const visibleTouchBoards = touchesOpen
    ? otherBoards
    : otherBoards.filter((b) => touches.includes(b.slug));

  const labelStyle = { color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" } as const;

  const addDraftTag = () => {
    const clean = normalizeTag(tagDraft);
    if (!clean) return;
    setTags((prev) => normalizeTags([...prev, clean]));
    setTagDraft("");
  };

  const handleSave = async () => {
    const trimmed = title.trim();
    if (!trimmed) {
      toast.error("Card title cannot be empty.");
      return;
    }
    const cleanStart = startDate.trim() ? normalizeCardDate(startDate) : null;
    if (startDate.trim() && !cleanStart) {
      toast.error("Start date must be a valid YYYY-MM-DD date.");
      return;
    }
    const cleanTarget = targetDate.trim() ? normalizeCardDate(targetDate) : null;
    if (targetDate.trim() && !cleanTarget) {
      toast.error("Target date must be a valid YYYY-MM-DD date.");
      return;
    }
    if (cleanStart && cleanTarget && cleanTarget < cleanStart) {
      toast.error("Target date cannot be earlier than start date.");
      return;
    }
    const finalTags = tagDraft.trim() ? normalizeTags([...tags, tagDraft]) : tags;
    await onSave({
      boardSlug: card.boardSlug,
      id: card.id,
      title: trimmed,
      status,
      shape,
      touches,
      ask: ask.trim() ? ask.trim() : null,
      start: cleanStart,
      target: cleanTarget,
      tags: finalTags,
      body,
    });
    onClose();
  };

  const quickActions = (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <View
        style={{
          backgroundColor: `${badgeColor}22`,
          borderColor: `${badgeColor}66`,
          borderWidth: 1,
          borderRadius: 6,
          paddingHorizontal: 8,
          paddingVertical: 4,
        }}
      >
        <Text style={{ color: badgeColor, fontSize: 12, fontWeight: "700" }}>{card.id}</Text>
      </View>
      {board ? (
        <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "700" }}>
          {board.name}
        </Text>
      ) : null}

      <Pressable
        onPress={() => onSendToAgent(card)}
        accessibilityRole="button"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: 6,
          backgroundColor: theme.colors.accent,
        }}
      >
        <Icon name="Sparkles" size={13} color={theme.colors.accentForeground} />
        <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>
          Work on {card.id}
        </Text>
      </Pressable>

      <Pressable
        onPress={async () => {
          try {
            await copyText(card.id);
            toast.show(`Copied ${card.id}`, { variant: "success" });
          } catch {
            toast.error("Could not copy to clipboard.");
          }
        }}
        accessibilityRole="button"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 9,
          paddingVertical: 5,
          borderRadius: 6,
          backgroundColor: theme.colors.surface2,
        }}
      >
        <Icon name="Copy" size={12} color={theme.colors.foregroundMuted} />
        <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>Copy ID</Text>
      </Pressable>

      <Pressable
        onPress={async () => {
          try {
            await copyText(card.filePath);
            toast.show("Copied markdown file path", { variant: "success" });
          } catch {
            toast.error("Could not copy file path.");
          }
        }}
        accessibilityRole="button"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 9,
          paddingVertical: 5,
          borderRadius: 6,
          backgroundColor: theme.colors.surface2,
        }}
      >
        <Icon name="FileText" size={12} color={theme.colors.foregroundMuted} />
        <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>Copy path</Text>
      </Pressable>
    </View>
  );

  const formFields = (
    <View style={{ gap: 14 }}>
      {compact ? quickActions : null}

      {/* Title */}
      <View style={{ gap: 5 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
          Title
        </Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Task title"
          placeholderTextColor={theme.colors.foregroundMuted}
          style={{
            color: theme.colors.foreground,
            backgroundColor: theme.colors.surface1,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 8,
            paddingHorizontal: 10,
            paddingVertical: 8,
            fontSize: 14,
            fontWeight: "600",
          }}
        />
      </View>

      {/* Ask: set by agents, read-only here; clearing it is the only action */}
      {ask ? (
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={labelStyle}>Ask</Text>
            <Pressable
              onPress={() => setAsk("")}
              accessibilityRole="button"
              accessibilityLabel="Clear ask"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 7,
                paddingVertical: 3,
                borderRadius: 5,
              }}
            >
              <Icon name="X" size={11} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                Clear
              </Text>
            </Pressable>
          </View>
          <View style={{ borderLeftWidth: 2, borderLeftColor: HUMAN_TURN_AMBER, paddingLeft: 12 }}>
            <Text selectable style={{ color: theme.colors.foreground, fontSize: 15, lineHeight: 23 }}>
              {ask}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Canonical Status */}
      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
          Stage
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {CANONICAL_COLUMNS.map((col) => {
            const selected = status === col.id;
            const visual = getStatusVisual(col.id, theme);
            return (
              <Pressable
                key={col.id}
                onPress={() => setStatus(col.id)}
                accessibilityRole="button"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: selected ? visual.activeBorderColor : theme.colors.border,
                  backgroundColor: selected ? visual.activeBackgroundColor : theme.colors.surface1,
                }}
              >
                <StatusDot status={col.id} theme={theme} size={8} />
                <Text
                  style={{
                    color: selected ? theme.colors.foreground : theme.colors.foregroundMuted,
                    fontSize: 12,
                    fontWeight: selected ? "700" : "500",
                  }}
                >
                  {col.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Shape */}
      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
          Shape
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {CARD_SHAPES.map((option) => {
            const selected = shape === option;
            return (
              <Pressable
                key={option}
                onPress={() => setShape(option)}
                accessibilityRole="button"
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: selected ? theme.colors.accent : theme.colors.border,
                  backgroundColor: selected ? `${theme.colors.accent}20` : theme.colors.surface1,
                }}
              >
                <Text
                  style={{
                    color: selected ? theme.colors.foreground : theme.colors.foregroundMuted,
                    fontSize: 12,
                    fontWeight: selected ? "700" : "500",
                  }}
                >
                  {option === "space" ? "Space (one outcome)" : "Grab-bag (loose tasks)"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Schedule (human-only personal capacity window) */}
      {(() => {
        const today = todayIsoDate();
        const parsedStart = normalizeCardDate(startDate);
        const parsedTarget = normalizeCardDate(targetDate);
        const overdue = isCardOverdue(
          { status, archived: card.archived, target: parsedTarget },
          today,
        );
        const targetBase = parsedStart ?? today;
        const nudgeDate = (current: string, delta: number, setter: (v: string) => void) => {
          const valid = normalizeCardDate(current);
          setter(addDays(valid ?? today, delta));
        };
        const chipBtnStyle = {
          paddingHorizontal: 7,
          paddingVertical: 3,
          borderRadius: 5,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        } as const;
        return (
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={labelStyle}>Schedule</Text>
                {overdue ? (
                  <Text style={{ color: theme.colors.statusWarning, fontSize: 11, fontWeight: "600" }}>
                    · Overdue
                  </Text>
                ) : null}
              </View>
              {startDate || targetDate ? (
                <Pressable
                  onPress={() => {
                    setStartDate("");
                    setTargetDate("");
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Clear schedule dates"
                  style={{ flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 4 }}
                >
                  <Icon name="X" size={11} color={theme.colors.foregroundMuted} />
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                    Clear dates
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <View style={{ flexDirection: compact ? "column" : "row", gap: 10 }}>
              {/* Start date */}
              <View style={{ flex: 1, gap: 5 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                    Start{parsedStart ? ` · ${formatShortDate(parsedStart)}` : ""}
                  </Text>
                  {startDate ? (
                    <Pressable onPress={() => setStartDate("")} style={{ paddingHorizontal: 2 }}>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>Clear</Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Pressable
                    onPress={() => nudgeDate(startDate, -1, setStartDate)}
                    accessibilityRole="button"
                    accessibilityLabel="Previous start day"
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface1,
                    }}
                  >
                    <Icon name="ChevronLeft" size={13} color={theme.colors.foregroundMuted} />
                  </Pressable>
                  <TextInput
                    value={startDate}
                    onChangeText={setStartDate}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={{
                      flex: 1,
                      color: theme.colors.foreground,
                      backgroundColor: theme.colors.surface1,
                      borderColor:
                        startDate.trim() && !parsedStart
                          ? theme.colors.statusDanger
                          : theme.colors.border,
                      borderWidth: 1,
                      borderRadius: 7,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      fontSize: 12,
                    }}
                  />
                  <Pressable
                    onPress={() => nudgeDate(startDate, 1, setStartDate)}
                    accessibilityRole="button"
                    accessibilityLabel="Next start day"
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface1,
                    }}
                  >
                    <Icon name="ChevronRight" size={13} color={theme.colors.foregroundMuted} />
                  </Pressable>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                  {[
                    { label: "Today", value: today },
                    { label: "Tomorrow", value: addDays(today, 1) },
                    { label: "Next Mon", value: nextMondayIso(today) },
                  ].map((preset) => (
                    <Pressable
                      key={preset.label}
                      onPress={() => {
                        setStartDate(preset.value);
                        if (parsedTarget && parsedTarget < preset.value) {
                          setTargetDate(preset.value);
                        }
                      }}
                      style={chipBtnStyle}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                        {preset.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Target ship date */}
              <View style={{ flex: 1, gap: 5 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text
                    style={{
                      color: overdue ? theme.colors.statusWarning : theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    Target ship{parsedTarget ? ` · ${formatShortDate(parsedTarget)}` : ""}
                  </Text>
                  {targetDate ? (
                    <Pressable onPress={() => setTargetDate("")} style={{ paddingHorizontal: 2 }}>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>Clear</Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Pressable
                    onPress={() => nudgeDate(targetDate, -1, setTargetDate)}
                    accessibilityRole="button"
                    accessibilityLabel="Previous target day"
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface1,
                    }}
                  >
                    <Icon name="ChevronLeft" size={13} color={theme.colors.foregroundMuted} />
                  </Pressable>
                  <TextInput
                    value={targetDate}
                    onChangeText={setTargetDate}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={{
                      flex: 1,
                      color: theme.colors.foreground,
                      backgroundColor: theme.colors.surface1,
                      borderColor:
                        targetDate.trim() && !parsedTarget
                          ? theme.colors.statusDanger
                          : overdue
                            ? theme.colors.statusWarning
                            : theme.colors.border,
                      borderWidth: 1,
                      borderRadius: 7,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      fontSize: 12,
                    }}
                  />
                  <Pressable
                    onPress={() => nudgeDate(targetDate, 1, setTargetDate)}
                    accessibilityRole="button"
                    accessibilityLabel="Next target day"
                    style={{
                      padding: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface1,
                    }}
                  >
                    <Icon name="ChevronRight" size={13} color={theme.colors.foregroundMuted} />
                  </Pressable>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                  {[
                    { label: "Today", value: today },
                    { label: "+2d", value: addDays(targetBase, 2) },
                    { label: "+5d", value: addDays(targetBase, 5) },
                    { label: "+1w", value: addDays(targetBase, 7) },
                  ].map((preset) => (
                    <Pressable
                      key={preset.label}
                      onPress={() => setTargetDate(preset.value)}
                      style={chipBtnStyle}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                        {preset.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            </View>
          </View>
        );
      })()}

      {/* Touches: other projects this card changes. Collapsed to the selected ones. */}
      {otherBoards.length > 0 ? (
        <View style={{ gap: 6 }}>
          <Text style={labelStyle}>Also touches</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            {visibleTouchBoards.map((b) => {
              const selected = touches.includes(b.slug);
              return (
                <Pressable
                  key={b.slug}
                  disabled={!touchesOpen}
                  onPress={() =>
                    setTouches((prev) =>
                      prev.includes(b.slug) ? prev.filter((s) => s !== b.slug) : [...prev, b.slug],
                    )
                  }
                  accessibilityRole="button"
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 5,
                    paddingHorizontal: 9,
                    paddingVertical: 5,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: selected ? b.color : theme.colors.border,
                    backgroundColor: selected ? `${b.color}24` : theme.colors.surface1,
                  }}
                >
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: b.color }} />
                  <Text
                    style={{
                      color: selected ? theme.colors.foreground : theme.colors.foregroundMuted,
                      fontSize: 12,
                      fontWeight: selected ? "700" : "500",
                    }}
                  >
                    {b.name}
                  </Text>
                </Pressable>
              );
            })}
            {!touchesOpen && visibleTouchBoards.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Only this project</Text>
            ) : null}
            <Pressable
              onPress={() => setTouchesOpen((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={touchesOpen ? "Done choosing projects" : "Change projects"}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 5,
                borderRadius: 6,
              }}
            >
              <Icon
                name={touchesOpen ? "Check" : "Pencil"}
                size={11}
                color={theme.colors.foregroundMuted}
              />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                {touchesOpen ? "Done" : "Change"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Tags */}
      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
          Tags
        </Text>
        {tags.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            {tags.map((tag) => (
              <Pressable
                key={tag}
                onPress={() => setTags((prev) => prev.filter((t) => t !== tag))}
                accessibilityRole="button"
                accessibilityLabel={`Remove tag ${tag}`}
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
                <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>#{tag}</Text>
                <Icon name="X" size={11} color={theme.colors.foregroundMuted} />
              </Pressable>
            ))}
          </View>
        ) : null}

        <View style={{ flexDirection: "row", gap: 6 }}>
          <TextInput
            value={tagDraft}
            onChangeText={setTagDraft}
            onSubmitEditing={addDraftTag}
            onFocus={() => {
              if (tagBlurTimerRef.current) clearTimeout(tagBlurTimerRef.current);
              setTagInputFocused(true);
            }}
            onBlur={() => {
              // Delay so a tap on a suggestion lands before the list hides.
              tagBlurTimerRef.current = setTimeout(() => setTagInputFocused(false), 200);
            }}
            placeholder="Add tag…"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{
              flex: 1,
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 7,
              paddingHorizontal: 10,
              paddingVertical: 6,
              fontSize: 13,
            }}
          />
          {tagDraft.trim() ? (
          <Pressable
            onPress={addDraftTag}
            accessibilityRole="button"
            style={{
              paddingHorizontal: 12,
              justifyContent: "center",
              borderRadius: 7,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
              Add
            </Text>
          </Pressable>
          ) : null}
        </View>

        {showTagSuggestions ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            {suggestedTags.map((tag) => (
              <Pressable
                key={tag}
                onPress={() => setTags((prev) => normalizeTags([...prev, tag]))}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 3,
                  borderRadius: 5,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface0,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  + #{tag}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      {/* Description Markdown */}
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
            Notes
          </Text>
          <Pressable
            onPress={() => setPreviewMode((prev) => !prev)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 9,
              paddingVertical: 4,
              borderRadius: 5,
              backgroundColor: theme.colors.surface2,
            }}
          >
            <Icon
              name={previewMode ? "Pencil" : "Eye"}
              size={11}
              color={theme.colors.foregroundMuted}
            />
            <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
              {previewMode ? "Edit" : "Preview"}
            </Text>
          </Pressable>
        </View>

        {previewMode ? (
          // Reading mode sits flush with the dialog padding; only editing gets a box.
          <View style={{ paddingTop: 4 }}>
            <Markdown>{body.trim() || "*No notes yet.*"}</Markdown>
          </View>
        ) : (
          <TextInput
            value={body}
            onChangeText={setBody}
            multiline
            placeholder="Write acceptance criteria, links, or notes for coding agents..."
            placeholderTextColor={theme.colors.foregroundMuted}
            textAlignVertical="top"
            style={{
              minHeight: compact ? 160 : 260,
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 8,
              paddingHorizontal: 12,
              paddingVertical: 10,
              fontSize: 13,
              lineHeight: 20,
            }}
          />
        )}
      </View>
    </View>
  );

  const footerActions = (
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
        <Pressable
          disabled={saving}
          onPress={async () => {
            await onToggleArchive(card);
            onClose();
          }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 7,
            backgroundColor: theme.colors.surface2,
          }}
        >
          <Icon
            name={card.archived ? "ArchiveRestore" : "Archive"}
            size={13}
            color={theme.colors.foregroundMuted}
          />
          <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
            {card.archived ? "Unarchive" : "Archive"}
          </Text>
        </Pressable>

        <Pressable
          disabled={saving}
          onPress={async () => {
            if (!confirmDelete) {
              setConfirmDelete(true);
              return;
            }
            await onDelete(card);
            onClose();
          }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 7,
            backgroundColor: confirmDelete ? theme.colors.statusDanger : theme.colors.surface2,
          }}
        >
          <Icon
            name="Trash2"
            size={13}
            color={confirmDelete ? "#FFFFFF" : theme.colors.statusDanger}
          />
          <Text
            style={{
              color: confirmDelete ? "#FFFFFF" : theme.colors.statusDanger,
              fontSize: 12,
              fontWeight: "600",
            }}
          >
            {confirmDelete ? "Confirm delete" : "Delete"}
          </Text>
        </Pressable>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pressable
          onPress={onClose}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 7,
            backgroundColor: theme.colors.surface2,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            Cancel
          </Text>
        </Pressable>
        <Pressable
          disabled={saving}
          onPress={() => void handleSave()}
          style={{
            paddingHorizontal: 14,
            paddingVertical: 8,
            borderRadius: 7,
            backgroundColor: theme.colors.accent,
            opacity: saving ? 0.6 : 1,
          }}
        >
          <Text
            style={{
              color: theme.colors.accentForeground,
              fontSize: 13,
              fontWeight: "700",
            }}
          >
            {saving ? "Saving..." : "Save"}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  // Mobile / compact: use Paseo's native bottom-sheet Modal
  if (compact) {
    return (
      <Modal
        title={card.title}
        open={Boolean(card)}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <Modal.Content
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: 20,
            gap: 14,
          }}
        >
          <View style={{ gap: 14 }}>
            {formFields}
            <View
              style={{
                paddingTop: 10,
                borderTopWidth: 1,
                borderTopColor: theme.colors.border,
              }}
            >
              {footerActions}
            </View>
          </View>
        </Modal.Content>
      </Modal>
    );
  }

  // Desktop / wide: generous centered dialog for comfortable Markdown reading
  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 50,
        justifyContent: "center",
        alignItems: "center",
        padding: 24,
      }}
    >
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close card dialog"
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: "rgba(0, 0, 0, 0.56)",
        }}
      />

      <View
        style={{
          width: "92%",
          maxWidth: 880,
          maxHeight: "92%",
          backgroundColor: theme.colors.surface0,
          borderColor: theme.colors.border,
          borderWidth: 1,
          borderRadius: 14,
          overflow: "hidden",
        }}
      >
        {/* Pinned Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingHorizontal: 20,
            paddingVertical: 14,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", flex: 1 }}>
            {quickActions}
          </View>

          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
            style={{
              padding: 6,
              borderRadius: 7,
              backgroundColor: theme.colors.surface1,
            }}
          >
            <Icon name="X" size={16} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>

        {/* Scrollable Content */}
        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ padding: 20 }}
        >
          {formFields}
        </ScrollView>

        {/* Pinned Footer */}
        <View
          style={{
            paddingHorizontal: 20,
            paddingVertical: 12,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            backgroundColor: theme.colors.surface0,
          }}
        >
          {footerActions}
        </View>
      </View>
    </View>
  );
}
