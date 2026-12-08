import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView as NativeScrollView,
} from "react-native";
import {
  deriveCardTurn,
  type BoardConfig,
  type Card,
  type CardTurn,
} from "../shared/boards";
import {
  WEEKDAY_LABELS,
  addDays,
  buildContinuousWeeks,
  diffDays,
  formatMonthYear,
  formatShortDate,
  formatShortMonth,
  getCardSpan,
  isCardOverdue,
  isWeekendOnlyCard,
  layoutWeekSegments,
  startOfWeekIso,
  todayIsoDate,
  type CalendarDayCell,
  type CalendarWeekRow,
  type WeekSegment,
} from "../shared/calendar";
import { HUMAN_TURN_AMBER, boardSurfaces } from "./CardTile";
import { StatusDot, getStatusVisual } from "./StatusDot";
import { useCalendarDrag } from "./useCalendarDrag";
import { cardKey } from "./useCardDrag";

interface CalendarViewProps {
  cards: readonly Card[];
  boardMap: ReadonlyMap<string, BoardConfig>;
  agentTurnCardKeys: ReadonlySet<string>;
  showProjectBadge: boolean;
  theme: PluginTheme;
  compact: boolean;
  onPressCard: (card: Card) => void;
  onUpdateCardDates: (
    card: Card,
    nextDates: { start: string | null; target: string | null },
  ) => Promise<void>;
}

const DAY_HEADER_HEIGHT = 28;
const DESKTOP_PILL_HEIGHT = 42;
const COMPACT_PILL_HEIGHT = 36;
const LANE_GAP = 4;
const WEEK_BOTTOM_PAD = 10;
const DESKTOP_MIN_WEEK_HEIGHT = 124;
const COMPACT_MIN_WEEK_HEIGHT = 118;

function isDarkTheme(theme: PluginTheme): boolean {
  const hex = theme.colors.surface0.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})/i);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
  }
  const rgb = theme.colors.surface0.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  if (rgb) {
    return (0.2126 * Number(rgb[1]) + 0.7152 * Number(rgb[2]) + 0.0722 * Number(rgb[3])) / 255 < 0.5;
  }
  return true;
}

const DRAWER_OPEN_STORAGE_KEY = "boards-of-paseo:calendarDrawerOpen";
let persistedDrawerOpen: boolean | null = null;

function readPersistedDrawerOpen(defaultOpen: boolean): boolean {
  if (persistedDrawerOpen !== null) return persistedDrawerOpen;
  try {
    const raw = (globalThis as { localStorage?: Storage }).localStorage?.getItem(
      DRAWER_OPEN_STORAGE_KEY,
    );
    if (raw === "true" || raw === "false") {
      persistedDrawerOpen = raw === "true";
      return persistedDrawerOpen;
    }
  } catch {
    // Ignore storage access errors
  }
  return defaultOpen;
}

function writePersistedDrawerOpen(open: boolean): void {
  persistedDrawerOpen = open;
  try {
    (globalThis as { localStorage?: Storage }).localStorage?.setItem(
      DRAWER_OPEN_STORAGE_KEY,
      String(open),
    );
  } catch {
    // Ignore storage access errors
  }
}

const persistedHideWeekends = new Map<string, boolean>();

function hideWeekendsKey(compact: boolean): string {
  return `boards-of-paseo:hideWeekends:${compact ? "compact" : "wide"}`;
}

function readPersistedHideWeekends(compact: boolean): boolean {
  const key = hideWeekendsKey(compact);
  const cached = persistedHideWeekends.get(key);
  if (cached !== undefined) return cached;
  try {
    const raw = (globalThis as { localStorage?: Storage }).localStorage?.getItem(key);
    if (raw === "true" || raw === "false") {
      const value = raw === "true";
      persistedHideWeekends.set(key, value);
      return value;
    }
  } catch {
    // Ignore storage access errors
  }
  // Default to 5-day Mon–Fri on mobile for maximum readability, 7-day on desktop.
  return compact;
}

function writePersistedHideWeekends(compact: boolean, hide: boolean): void {
  const key = hideWeekendsKey(compact);
  persistedHideWeekends.set(key, hide);
  try {
    (globalThis as { localStorage?: Storage }).localStorage?.setItem(key, String(hide));
  } catch {
    // Ignore storage access errors
  }
}

export function CalendarView({
  cards,
  boardMap,
  agentTurnCardKeys,
  showProjectBadge,
  theme,
  compact,
  onPressCard,
  onUpdateCardDates,
}: CalendarViewProps) {
  const todayIso = todayIsoDate();
  const todayWeekStart = startOfWeekIso(todayIso);
  const dark = isDarkTheme(theme);
  const surfaces = boardSurfaces(theme);

  const [weeksBefore, setWeeksBefore] = useState(6);
  const [weeksAfter, setWeeksAfter] = useState(18);
  const [hideWeekends, setHideWeekendsState] = useState(() => readPersistedHideWeekends(compact));
  useEffect(() => {
    setHideWeekendsState(readPersistedHideWeekends(compact));
  }, [compact]);
  const toggleHideWeekends = () => {
    setHideWeekendsState((prev) => {
      const next = !prev;
      writePersistedHideWeekends(compact, next);
      return next;
    });
  };
  const visibleCols = hideWeekends ? 5 : 7;
  const pillHeight = compact ? COMPACT_PILL_HEIGHT : DESKTOP_PILL_HEIGHT;
  const minWeekHeight = compact ? COMPACT_MIN_WEEK_HEIGHT : DESKTOP_MIN_WEEK_HEIGHT;

  const [drawerOpen, setDrawerOpenState] = useState(() =>
    compact ? false : readPersistedDrawerOpen(true),
  );
  const setDrawerOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setDrawerOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      if (!compact) writePersistedDrawerOpen(value);
      return value;
    });
  };
  const [includeBacklogInDrawer, setIncludeBacklogInDrawer] = useState(false);
  const [overduePopoverOpen, setOverduePopoverOpen] = useState(false);
  const [highlightedCardKey, setHighlightedCardKey] = useState<string | null>(null);
  const [visibleMonthLabel, setVisibleMonthLabel] = useState(() => {
    const [y, m] = todayIso.split("-").map(Number);
    return formatMonthYear(y, m);
  });

  const scrollRef = useRef<NativeScrollView | null>(null);
  const weekYOffsets = useRef(new Map<string, number>());
  const didInitialScroll = useRef(false);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const dragEnabled = !compact && Platform.OS === "web";
  const calendarDrag = useCalendarDrag({
    enabled: dragEnabled,
    visibleCols,
    cards,
    onCommit: (card, nextDates) => void onUpdateCardDates(card, nextDates),
  });

  const hiddenWeekendCardCount = useMemo(
    () => (hideWeekends ? cards.filter((c) => !c.archived && isWeekendOnlyCard(c)).length : 0),
    [hideWeekends, cards],
  );

  // Overdue cards (from actual saved cards).
  const overdueCards = useMemo(() => {
    return cards
      .filter((c) => isCardOverdue(c, todayIso))
      .sort((a, b) => (a.target ?? "").localeCompare(b.target ?? ""));
  }, [cards, todayIso]);

  // Unscheduled cards for the collapsible drawer.
  const unscheduledCards = useMemo(() => {
    return cards.filter((c) => {
      if (c.start !== null || c.target !== null) return false;
      if (c.archived || c.status === "done") return false;
      if (!includeBacklogInDrawer && c.status === "backlog") return false;
      return true;
    });
  }, [cards, includeBacklogInDrawer]);

  const unscheduledBacklogCount = useMemo(
    () =>
      cards.filter(
        (c) => c.start === null && c.target === null && !c.archived && c.status === "backlog",
      ).length,
    [cards],
  );

  // Ensure the rendered range covers at least `weeksBefore` back and the oldest overdue card.
  const rangeStartIso = useMemo(() => {
    let earliest = addDays(todayWeekStart, -weeksBefore * 7);
    for (const c of overdueCards) {
      const span = getCardSpan(c);
      if (span && span.start < earliest) {
        earliest = startOfWeekIso(span.start);
      }
    }
    return earliest;
  }, [todayWeekStart, weeksBefore, overdueCards]);

  const rangeEndIso = useMemo(
    () => addDays(todayWeekStart, weeksAfter * 7 + 6),
    [todayWeekStart, weeksAfter],
  );

  const weeks = useMemo(
    () => buildContinuousWeeks(rangeStartIso, rangeEndIso),
    [rangeStartIso, rangeEndIso],
  );

  // Keep committed cards fixed in their week rows during a drag so the active PanResponder
  // target never unmounts and week-row rects never shift mid-gesture.
  const weekLayouts = useMemo(
    () => weeks.map((week) => ({ week, ...layoutWeekSegments(week, cards, { hideWeekends }) })),
    [weeks, cards, hideWeekends],
  );

  const scrollToWeek = useCallback((targetWeekStart: string, animated = true) => {
    // Scroll one week above the target so there is comfortable context above it.
    const anchorWeek = addDays(targetWeekStart, -7);
    const y = weekYOffsets.current.get(anchorWeek) ?? weekYOffsets.current.get(targetWeekStart);
    if (y !== undefined && scrollRef.current) {
      scrollRef.current.scrollTo({ y: Math.max(0, y - 6), animated });
    }
  }, []);

  const handleWeekLayout = useCallback(
    (weekStartIso: string) => (event: LayoutChangeEvent) => {
      weekYOffsets.current.set(weekStartIso, event.nativeEvent.layout.y);
      if (!didInitialScroll.current && weekStartIso === todayWeekStart) {
        didInitialScroll.current = true;
        // Wait one frame so previous week heights are recorded.
        requestAnimationFrame(() => scrollToWeek(todayWeekStart, false));
      }
    },
    [todayWeekStart, scrollToWeek],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const scrollY = event.nativeEvent.contentOffset.y + 48;
      let activeWeek: CalendarWeekRow | null = null;
      for (const week of weeks) {
        const y = weekYOffsets.current.get(week.weekStartIso);
        if (y !== undefined && y <= scrollY) {
          activeWeek = week;
        }
      }
      if (activeWeek) {
        // Use Thursday (index 3) of the top visible week as the canonical month anchor.
        const midDay = activeWeek.days[3] ?? activeWeek.days[0];
        const nextLabel = formatMonthYear(midDay.year, midDay.month);
        setVisibleMonthLabel((prev) => (prev === nextLabel ? prev : nextLabel));
      }
    },
    [weeks],
  );

  const jumpToCard = (card: Card) => {
    const span = getCardSpan(card);
    if (!span) return;
    const targetWeek = startOfWeekIso(span.end);
    scrollToWeek(targetWeek, true);
    const key = cardKey(card);
    setHighlightedCardKey(key);
    setOverduePopoverOpen(false);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => setHighlightedCardKey(null), 2200);
  };

  const rescueOverdueToToday = async (card: Card) => {
    const nextStart = card.start && card.start <= todayIso ? card.start : card.start ? todayIso : null;
    await onUpdateCardDates(card, { start: nextStart, target: todayIso });
  };

  // Visual tokens for the Airbnb-style continuous month boundaries.
  const cellGridLine = dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";
  const monthBoundaryColor = dark ? "rgba(255,255,255,0.26)" : "rgba(0,0,0,0.26)";
  const altMonthBg = dark ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.025)";
  const weekendBg = dark ? "rgba(0,0,0,0.14)" : "rgba(0,0,0,0.03)";
  const hoverCellBg = `${theme.colors.accent}24`;

  const activeDrag = calendarDrag.drag;
  const draggedKey = activeDrag ? cardKey(activeDrag.card) : null;

  const renderSegmentPill = (segment: WeekSegment, week: CalendarWeekRow) => {
    const { card, kind, lane, colStart, colSpan, continuesLeft, continuesRight } = segment;
    const key = cardKey(card);
    const board = boardMap.get(card.boardSlug);
    const boardColor = board?.color ?? theme.colors.accent;
    const turn: CardTurn = deriveCardTurn(card, agentTurnCardKeys);
    const overdue = isCardOverdue(card, todayIso);
    const isDone = card.status === "done";
    const isDragged = draggedKey === key;
    const isHighlighted = highlightedCardKey === key;
    const hasAsk = Boolean(card.ask) && !isDone;
    const showAskBadge = !compact && hasAsk && colSpan >= 2;
    const showAskIcon = !compact && hasAsk && !showAskBadge;
    const showCompactAskDot = compact && hasAsk;
    const statusVisual = getStatusVisual(card.status, theme);

    const leftPct = `${(colStart / visibleCols) * 100}%` as const;
    const widthPct = `${(colSpan / visibleCols) * 100}%` as const;
    const topPx = DAY_HEADER_HEIGHT + lane * (pillHeight + LANE_GAP);

    const padLeft = continuesLeft ? 0 : compact ? 1 : 3;
    const padRight = continuesRight ? 0 : compact ? 1 : 3;

    const pillBg = isDone
      ? dark
        ? "rgba(255,255,255,0.05)"
        : "rgba(0,0,0,0.045)"
      : `${boardColor}${dark ? "28" : "1E"}`;

    const pillBorderColor = isHighlighted
      ? theme.colors.accent
      : overdue
        ? theme.colors.statusWarning
        : `${boardColor}${dark ? "66" : "55"}`;

    const leftRadius = continuesLeft ? 0 : compact ? 5 : 6;
    const rightRadius = continuesRight ? 0 : kind === "start_only" ? 3 : compact ? 5 : 6;

    return (
      <View
        key={`${week.weekStartIso}:${key}`}
        style={{
          position: "absolute",
          left: leftPct,
          width: widthPct,
          top: topPx,
          height: pillHeight,
          paddingLeft: padLeft,
          paddingRight: padRight,
          zIndex: isDragged ? 20 : isHighlighted ? 10 : 2,
        }}
      >
        <View style={{ flex: 1, position: "relative" }}>
          {/* Pill body (move handler + press to open) */}
          <View
            {...calendarDrag.panHandlersFor(card, "move")}
            style={{
              flex: 1,
              ...(dragEnabled ? ({ userSelect: "none", cursor: isDragged ? "grabbing" : "grab" } as object) : {}),
            }}
          >
            <Pressable
              onPress={() => {
                if (calendarDrag.shouldIgnoreClick()) return;
                onPressCard(card);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${card.id}: ${card.title}`}
              style={({ pressed }) => ({
                flex: 1,
                flexDirection: "row",
                alignItems: "flex-start",
                gap: compact ? 3 : 6,
                paddingLeft: compact ? (continuesLeft ? 3 : 4) : !continuesLeft ? 8 : 6,
                paddingRight: compact ? (showCompactAskDot ? 8 : 3) : !continuesRight ? 8 : 6,
                paddingVertical: compact ? 3 : 4,
                backgroundColor: pillBg,
                borderColor: pillBorderColor,
                borderTopWidth: 1,
                borderBottomWidth: 1,
                borderLeftWidth: continuesLeft ? 0 : kind === "target_only" ? 1 : compact ? 2.5 : 3,
                borderRightWidth: continuesRight
                  ? 0
                  : kind === "target_only"
                    ? compact
                      ? 2.5
                      : 3
                    : kind === "start_only"
                      ? 0
                      : 1,
                borderLeftColor: continuesLeft
                  ? "transparent"
                  : kind === "target_only"
                    ? pillBorderColor
                    : overdue
                      ? theme.colors.statusWarning
                      : boardColor,
                borderRightColor: continuesRight
                  ? "transparent"
                  : kind === "target_only"
                    ? overdue
                      ? theme.colors.statusWarning
                      : boardColor
                    : pillBorderColor,
                borderTopLeftRadius: leftRadius,
                borderBottomLeftRadius: leftRadius,
                borderTopRightRadius: rightRadius,
                borderBottomRightRadius: rightRadius,
                opacity: isDragged ? 0.25 : isDone ? 0.48 : pressed ? 0.85 : 1,
                ...(isHighlighted
                  ? {
                      shadowColor: theme.colors.accent,
                      shadowOpacity: 0.45,
                      shadowRadius: 8,
                      shadowOffset: { width: 0, height: 0 },
                    }
                  : {}),
              })}
            >
              {compact && !continuesLeft ? (
                <View style={{ marginTop: 3 }}>
                  <StatusDot status={card.status} theme={theme} size={5} />
                </View>
              ) : null}

              <Text
                numberOfLines={2}
                style={{
                  color: isDone ? theme.colors.foregroundMuted : theme.colors.foreground,
                  fontSize: compact ? 10 : 12.5,
                  lineHeight: compact ? 13 : 16,
                  fontWeight: isDone ? "400" : "600",
                  textDecorationLine: isDone ? "line-through" : "none",
                  flexShrink: 1,
                  flexGrow: 1,
                }}
              >
                {!compact && !continuesLeft ? (
                  <>
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        borderWidth: statusVisual.hollow ? 1.5 : 0,
                        borderColor: statusVisual.hollow ? statusVisual.dotColor : undefined,
                        backgroundColor: statusVisual.hollow
                          ? "transparent"
                          : statusVisual.dotColor,
                        opacity: statusVisual.dotOpacity ?? 1,
                        transform: [{ translateY: -1.5 }],
                      }}
                    />
                    {"\u00A0\u2009"}
                    <Text
                      style={{
                        color: isDone ? theme.colors.foregroundMuted : boardColor,
                        fontSize: 11.5,
                        fontWeight: "700",
                      }}
                    >
                      {card.id}
                    </Text>
                    {"\u00A0 "}
                  </>
                ) : null}
                {continuesLeft ? `↳ ${card.title}` : card.title}
              </Text>

              {!compact && turn === "agent" ? (
                <View
                  accessibilityLabel="Agent working"
                  style={{
                    marginTop: 5,
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: theme.colors.accent,
                    flexShrink: 0,
                  }}
                />
              ) : null}

              {!compact && kind === "target_only" && !continuesLeft ? (
                <View style={{ marginTop: 3 }}>
                  <Icon
                    name="Flag"
                    size={11}
                    color={overdue ? theme.colors.statusWarning : boardColor}
                  />
                </View>
              ) : null}

              {!compact && overdue && kind !== "target_only" && !continuesLeft ? (
                <View style={{ marginTop: 3 }}>
                  <Icon name="Clock" size={11} color={theme.colors.statusWarning} />
                </View>
              ) : null}

              {showAskBadge ? (
                <View
                  accessibilityLabel={`Ask: ${card.ask}`}
                  style={{
                    marginTop: 1,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 3,
                    paddingHorizontal: 5,
                    paddingVertical: 1,
                    borderRadius: 4,
                    backgroundColor: `${HUMAN_TURN_AMBER}2A`,
                    borderWidth: 1,
                    borderColor: `${HUMAN_TURN_AMBER}70`,
                    flexShrink: 0,
                  }}
                >
                  <Icon name="MessageSquare" size={9} color={HUMAN_TURN_AMBER} />
                  <Text
                    style={{
                      color: HUMAN_TURN_AMBER,
                      fontSize: 9,
                      fontWeight: "700",
                    }}
                  >
                    Ask
                  </Text>
                </View>
              ) : showAskIcon ? (
                <View style={{ marginTop: 3 }}>
                  <Icon name="MessageSquare" size={11} color={HUMAN_TURN_AMBER} />
                </View>
              ) : null}

              {!compact && kind === "start_only" && !continuesRight ? (
                <View style={{ marginTop: 3 }}>
                  <Icon name="ArrowRight" size={11} color={theme.colors.foregroundMuted} />
                </View>
              ) : null}

              {showCompactAskDot ? (
                <View
                  accessibilityLabel={`Ask: ${card.ask}`}
                  style={{
                    position: "absolute",
                    top: 3,
                    right: 3,
                    width: 5,
                    height: 5,
                    borderRadius: 3,
                    backgroundColor: HUMAN_TURN_AMBER,
                  }}
                />
              ) : null}
            </Pressable>
          </View>

          {/* Left edge resize handle (sibling of body so gestures never collide) */}
          {dragEnabled && !continuesLeft ? (
            <View
              {...calendarDrag.panHandlersFor(card, "resize-start")}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: 8,
                zIndex: 4,
                ...({ cursor: "ew-resize", userSelect: "none" } as object),
              }}
            />
          ) : null}

          {/* Right edge resize handle */}
          {dragEnabled && !continuesRight ? (
            <View
              {...calendarDrag.panHandlersFor(card, "resize-end")}
              style={{
                position: "absolute",
                right: 0,
                top: 0,
                bottom: 0,
                width: 8,
                zIndex: 4,
                ...({ cursor: "ew-resize", userSelect: "none" } as object),
              }}
            />
          ) : null}
        </View>
      </View>
    );
  };

  const renderDragPreviewOverlay = (week: CalendarWeekRow) => {
    if (!activeDrag || !activeDrag.previewDates || activeDrag.overUnscheduleDropZone) {
      return null;
    }
    const previewSpan = getCardSpan(activeDrag.previewDates);
    if (!previewSpan) return null;
    const visibleEndIso = hideWeekends ? addDays(week.weekStartIso, 4) : week.weekEndIso;
    if (previewSpan.end < week.weekStartIso || previewSpan.start > visibleEndIso) {
      return null;
    }

    const clampedStart =
      previewSpan.start < week.weekStartIso ? week.weekStartIso : previewSpan.start;
    const clampedEnd = previewSpan.end > visibleEndIso ? visibleEndIso : previewSpan.end;
    const colStart = diffDays(week.weekStartIso, clampedStart);
    const colSpan = diffDays(week.weekStartIso, clampedEnd) - colStart + 1;
    const continuesLeft = previewSpan.start < week.weekStartIso;
    const continuesRight = previewSpan.end > visibleEndIso;
    const kind = previewSpan.kind;

    const board = boardMap.get(activeDrag.card.boardSlug);
    const boardColor = board?.color ?? theme.colors.accent;
    const statusVisual = getStatusVisual(activeDrag.card.status, theme);
    const leftRadius = continuesLeft ? 0 : 6;
    const rightRadius = continuesRight ? 0 : kind === "start_only" ? 4 : 6;

    return (
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: `${(colStart / visibleCols) * 100}%`,
          width: `${(colSpan / visibleCols) * 100}%`,
          top: DAY_HEADER_HEIGHT,
          height: pillHeight,
          paddingLeft: continuesLeft ? 0 : 3,
          paddingRight: continuesRight ? 0 : 3,
          zIndex: 30,
        }}
      >
        <View
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 6,
            paddingLeft: !continuesLeft ? 8 : 6,
            paddingRight: !continuesRight ? 8 : 6,
            paddingVertical: 4,
            backgroundColor: `${boardColor}${dark ? "44" : "30"}`,
            borderColor: theme.colors.accent,
            borderTopWidth: 1.5,
            borderBottomWidth: 1.5,
            borderLeftWidth: continuesLeft ? 0 : kind === "target_only" ? 1.5 : 3,
            borderRightWidth: continuesRight ? 0 : kind === "target_only" ? 3 : kind === "start_only" ? 0 : 1.5,
            borderLeftColor: continuesLeft
              ? "transparent"
              : kind === "target_only"
                ? theme.colors.accent
                : boardColor,
            borderRightColor: continuesRight
              ? "transparent"
              : kind === "target_only"
                ? boardColor
                : theme.colors.accent,
            borderTopLeftRadius: leftRadius,
            borderBottomLeftRadius: leftRadius,
            borderTopRightRadius: rightRadius,
            borderBottomRightRadius: rightRadius,
            shadowColor: "#000",
            shadowOpacity: 0.25,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 3 },
          }}
        >
          <Text
            numberOfLines={2}
            style={{
              color: theme.colors.foreground,
              fontSize: 12.5,
              lineHeight: 16,
              fontWeight: "700",
              flexShrink: 1,
              flexGrow: 1,
            }}
          >
            {!continuesLeft ? (
              <>
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    borderWidth: statusVisual.hollow ? 1.5 : 0,
                    borderColor: statusVisual.hollow ? statusVisual.dotColor : undefined,
                    backgroundColor: statusVisual.hollow ? "transparent" : statusVisual.dotColor,
                    opacity: statusVisual.dotOpacity ?? 1,
                    transform: [{ translateY: -1.5 }],
                  }}
                />
                {"\u00A0\u2009"}
                <Text style={{ color: boardColor, fontSize: 11.5, fontWeight: "700" }}>
                  {activeDrag.card.id}
                </Text>
                {"\u00A0 "}
              </>
            ) : null}
            {continuesLeft ? `↳ ${activeDrag.card.title}` : activeDrag.card.title}
          </Text>
          {kind === "target_only" && !continuesLeft ? (
            <View style={{ marginTop: 3 }}>
              <Icon name="Flag" size={11} color={boardColor} />
            </View>
          ) : null}
          {kind === "start_only" && !continuesRight ? (
            <View style={{ marginTop: 3 }}>
              <Icon name="ArrowRight" size={11} color={theme.colors.foregroundMuted} />
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  const renderDayCell = (cell: CalendarDayCell, isFirstWeek: boolean) => {
    const isToday = cell.iso === todayIso;
    const isHovered = activeDrag?.hoverDate === cell.iso;
    const todayYear = Number(todayIso.slice(0, 4));
    // When weekends are hidden and the 1st fell on Sat/Sun, show the month badge on Monday (2nd/3rd).
    const showMonthBadge =
      cell.isFirstOfMonth || (hideWeekends && cell.dayOfWeek === 0 && (cell.day === 2 || cell.day === 3));
    const showYear = showMonthBadge && (cell.month === 1 || cell.year !== todayYear);

    const backgroundColor = isHovered
      ? hoverCellBg
      : cell.isWeekend
        ? weekendBg
        : cell.monthParity === 1
          ? altMonthBg
          : theme.colors.surface0;

    return (
      <View
        key={cell.iso}
        style={{
          flex: 1,
          backgroundColor,
          borderLeftWidth: cell.dayOfWeek === 0 ? 0 : cell.monthStartsOnLeft ? 2 : 1,
          borderLeftColor: cell.monthStartsOnLeft ? monthBoundaryColor : cellGridLine,
          borderTopWidth: !isFirstWeek && cell.monthStartsOnTop ? 2 : 1,
          borderTopColor: !isFirstWeek && cell.monthStartsOnTop ? monthBoundaryColor : cellGridLine,
          paddingHorizontal: compact ? 4 : 6,
          paddingTop: 4,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          {showMonthBadge ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: compact ? 4 : 6,
                paddingVertical: 1,
                borderRadius: 5,
                backgroundColor: isToday
                  ? theme.colors.accent
                  : dark
                    ? "rgba(255,255,255,0.1)"
                    : "rgba(0,0,0,0.08)",
              }}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: isToday ? theme.colors.accentForeground : theme.colors.foreground,
                  fontSize: compact ? 10 : 11,
                  fontWeight: "700",
                }}
              >
                {`${formatShortMonth(cell.month)} ${cell.day}${showYear ? ` '${String(cell.year).slice(2)}` : ""}`}
              </Text>
            </View>
          ) : isToday ? (
            <View
              style={{
                minWidth: 20,
                height: 20,
                borderRadius: 10,
                paddingHorizontal: 5,
                backgroundColor: theme.colors.accent,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color: theme.colors.accentForeground,
                  fontSize: 11,
                  fontWeight: "700",
                }}
              >
                {cell.day}
              </Text>
            </View>
          ) : (
            <Text
              style={{
                color: cell.isWeekend
                  ? theme.colors.foregroundMuted
                  : theme.colors.foreground,
                opacity: cell.isWeekend ? 0.65 : 0.78,
                fontSize: 11,
                fontWeight: "500",
              }}
            >
              {cell.day}
            </Text>
          )}
        </View>
      </View>
    );
  };

  const renderUnscheduledDrawer = () => {
    const isDropHighlight = Boolean(activeDrag?.overUnscheduleDropZone);
    const isMovingScheduled = activeDrag?.mode === "move";

    return (
      <View
        ref={dragEnabled ? calendarDrag.registerUnscheduleZone : undefined}
        style={{
          width: compact ? "100%" : 272,
          flex: compact ? 1 : undefined,
          borderLeftWidth: compact ? 0 : 1,
          borderLeftColor: isDropHighlight ? theme.colors.accent : theme.colors.border,
          backgroundColor: isDropHighlight ? `${theme.colors.accent}14` : surfaces.column,
          padding: 10,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "700" }}>
              Unscheduled
            </Text>
            <View
              style={{
                backgroundColor: theme.colors.surface2,
                borderRadius: 9,
                paddingHorizontal: 6,
                paddingVertical: 1,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                {unscheduledCards.length}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {unscheduledBacklogCount > 0 ? (
              <Pressable
                onPress={() => setIncludeBacklogInDrawer((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel="Toggle backlog cards in unscheduled drawer"
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: 5,
                  borderWidth: 1,
                  borderColor: includeBacklogInDrawer ? theme.colors.accent : theme.colors.border,
                  backgroundColor: includeBacklogInDrawer
                    ? `${theme.colors.accent}20`
                    : theme.colors.surface1,
                }}
              >
                <Text
                  style={{
                    color: includeBacklogInDrawer
                      ? theme.colors.foreground
                      : theme.colors.foregroundMuted,
                    fontSize: 10,
                    fontWeight: "600",
                  }}
                >
                  + Backlog ({unscheduledBacklogCount})
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => setDrawerOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="Collapse unscheduled drawer"
              style={{
                padding: 4,
                borderRadius: 5,
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name="X" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        </View>

        {isMovingScheduled ? (
          <View
            style={{
              paddingVertical: 10,
              paddingHorizontal: 8,
              borderRadius: 8,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: isDropHighlight ? theme.colors.accent : theme.colors.border,
              backgroundColor: isDropHighlight ? `${theme.colors.accent}20` : theme.colors.surface0,
              alignItems: "center",
            }}
          >
            <Text
              style={{
                color: isDropHighlight ? theme.colors.accent : theme.colors.foregroundMuted,
                fontSize: 11,
                fontWeight: "600",
              }}
            >
              Drop here to unschedule
            </Text>
          </View>
        ) : dragEnabled ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            Drag any card onto a day, then drag its edge to set a target.
          </Text>
        ) : null}

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 6, paddingBottom: 16 }}
          showsVerticalScrollIndicator={false}
        >
          {unscheduledCards.length === 0 ? (
            <View
              style={{
                paddingVertical: 20,
                paddingHorizontal: 10,
                alignItems: "center",
                borderRadius: 8,
                borderWidth: 1,
                borderStyle: "dashed",
                borderColor: `${theme.colors.border}99`,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, textAlign: "center" }}>
                Everything active is scheduled.
              </Text>
            </View>
          ) : (
            unscheduledCards.map((card) => {
              const key = cardKey(card);
              const board = boardMap.get(card.boardSlug);
              const boardColor = board?.color ?? theme.colors.accent;
              const turn = deriveCardTurn(card, agentTurnCardKeys);
              const isDragged = draggedKey === key;

              return (
                <View
                  key={key}
                  {...calendarDrag.panHandlersFor(card, "schedule")}
                  style={dragEnabled ? ({ userSelect: "none", cursor: "grab" } as object) : undefined}
                >
                  <Pressable
                    onPress={() => {
                      if (calendarDrag.shouldIgnoreClick()) return;
                      onPressCard(card);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Unscheduled card ${card.id}: ${card.title}`}
                    style={({ pressed }) => ({
                      backgroundColor: surfaces.card,
                      borderColor: surfaces.cardBorder,
                      borderWidth: 1,
                      borderLeftWidth: 3,
                      borderLeftColor: boardColor,
                      borderRadius: 8,
                      paddingHorizontal: 9,
                      paddingVertical: 7,
                      gap: 4,
                      opacity: isDragged ? 0.35 : pressed ? 0.86 : 1,
                    })}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 }}>
                        <StatusDot status={card.status} theme={theme} size={7} />
                        <Text
                          numberOfLines={1}
                          style={{ color: boardColor, fontSize: 10, fontWeight: "700" }}
                        >
                          {card.id}
                        </Text>
                        {showProjectBadge && board ? (
                          <Text
                            numberOfLines={1}
                            style={{ color: theme.colors.foregroundMuted, fontSize: 10, flexShrink: 1 }}
                          >
                            {board.name}
                          </Text>
                        ) : null}
                      </View>

                      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                        {turn === "agent" ? (
                          <View
                            accessibilityLabel="Agent working"
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: 3,
                              backgroundColor: theme.colors.accent,
                            }}
                          />
                        ) : null}
                        <Pressable
                          onPress={(e) => {
                            e.stopPropagation();
                            void onUpdateCardDates(card, { start: todayIso, target: null });
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Schedule ${card.id} starting today`}
                          style={{
                            paddingHorizontal: 5,
                            paddingVertical: 2,
                            borderRadius: 4,
                            backgroundColor: surfaces.chip,
                          }}
                        >
                          <Text
                            style={{
                              color: theme.colors.foregroundMuted,
                              fontSize: 10,
                              fontWeight: "600",
                            }}
                          >
                            + Today
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <Text
                      numberOfLines={2}
                      style={{
                        color: theme.colors.foreground,
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "500",
                      }}
                    >
                      {card.title}
                    </Text>

                    {card.ask ? (
                      <Text
                        numberOfLines={1}
                        style={{
                          color: HUMAN_TURN_AMBER,
                          fontSize: 11,
                          fontWeight: "500",
                        }}
                      >
                        {card.ask}
                      </Text>
                    ) : null}
                  </Pressable>
                </View>
              );
            })
          )}
        </ScrollView>
      </View>
    );
  };

  return (
    <View ref={calendarDrag.rootRef} style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      {/* Calendar Sub-header */}
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: compact ? 10 : 14,
          paddingVertical: 7,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          backgroundColor: theme.colors.surface0,
          zIndex: 15,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "700" }}>
            {visibleMonthLabel}
          </Text>
          <Pressable
            onPress={() => scrollToWeek(todayWeekStart, true)}
            accessibilityRole="button"
            accessibilityLabel="Jump to today"
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
              Today
            </Text>
          </Pressable>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {/* Hide / show weekends toggle */}
          <Pressable
            onPress={toggleHideWeekends}
            accessibilityRole="button"
            accessibilityLabel={hideWeekends ? "Show weekend columns" : "Hide weekend columns"}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 7,
              paddingVertical: 4,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: hideWeekends ? theme.colors.accent : theme.colors.border,
              backgroundColor: hideWeekends ? `${theme.colors.accent}20` : theme.colors.surface1,
            }}
          >
            <Text
              style={{
                color: hideWeekends ? theme.colors.foreground : theme.colors.foregroundMuted,
                fontSize: 11,
                fontWeight: "600",
              }}
            >
              {compact ? (hideWeekends ? "5d" : "7d") : hideWeekends ? "Mon–Fri" : "Mon–Sun"}
            </Text>
            {hiddenWeekendCardCount > 0 ? (
              <View
                style={{
                  paddingHorizontal: 4,
                  borderRadius: 4,
                  backgroundColor: `${theme.colors.statusWarning}28`,
                }}
              >
                <Text style={{ color: theme.colors.statusWarning, fontSize: 10, fontWeight: "700" }}>
                  +{hiddenWeekendCardCount}
                </Text>
              </View>
            ) : null}
          </Pressable>

          {/* Overdue chip */}
          {overdueCards.length > 0 ? (
            <Pressable
              onPress={() => setOverduePopoverOpen((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={`${overdueCards.length} overdue cards`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.statusWarning,
                backgroundColor: overduePopoverOpen
                  ? `${theme.colors.statusWarning}30`
                  : `${theme.colors.statusWarning}1A`,
              }}
            >
              <Icon name="Clock" size={12} color={theme.colors.statusWarning} />
              <Text
                style={{
                  color: theme.colors.statusWarning,
                  fontSize: 11,
                  fontWeight: "700",
                }}
              >
                {overdueCards.length} overdue
              </Text>
            </Pressable>
          ) : null}

          {/* Collapsible Unscheduled drawer toggle */}
          <Pressable
            onPress={() => setDrawerOpen((prev) => !prev)}
            accessibilityRole="button"
            accessibilityLabel={drawerOpen ? "Hide unscheduled drawer" : "Show unscheduled drawer"}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: drawerOpen ? theme.colors.accent : theme.colors.border,
              backgroundColor: drawerOpen ? `${theme.colors.accent}20` : theme.colors.surface1,
            }}
          >
            <Icon
              name={drawerOpen ? "PanelRightClose" : "PanelRightOpen"}
              size={13}
              color={drawerOpen ? theme.colors.accent : theme.colors.foregroundMuted}
            />
            <Text
              style={{
                color: drawerOpen ? theme.colors.foreground : theme.colors.foregroundMuted,
                fontSize: 11,
                fontWeight: "600",
              }}
            >
              Unscheduled ({unscheduledCards.length})
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Overdue Popover */}
      {overduePopoverOpen && overdueCards.length > 0 ? (
        <View
          style={{
            position: "absolute",
            top: 44,
            right: compact ? 10 : 14,
            width: compact ? undefined : 360,
            left: compact ? 10 : undefined,
            maxHeight: 340,
            zIndex: 35,
            backgroundColor: theme.colors.surface0,
            borderColor: theme.colors.statusWarning,
            borderWidth: 1,
            borderRadius: 10,
            padding: 10,
            gap: 8,
            shadowColor: "#000",
            shadowOpacity: 0.3,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "700" }}>
              Past target date ({overdueCards.length})
            </Text>
            <Pressable onPress={() => setOverduePopoverOpen(false)} style={{ padding: 2 }}>
              <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 270 }} contentContainerStyle={{ gap: 6 }}>
            {overdueCards.map((card) => {
              const board = boardMap.get(card.boardSlug);
              const boardColor = board?.color ?? theme.colors.accent;
              const daysLate = card.target ? diffDays(card.target, todayIso) : 0;
              return (
                <View
                  key={cardKey(card)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderRadius: 7,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Pressable
                    onPress={() => jumpToCard(card)}
                    style={{ flex: 1, gap: 2 }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                      <StatusDot status={card.status} theme={theme} size={6} />
                      <Text style={{ color: boardColor, fontSize: 10, fontWeight: "700" }}>
                        {card.id}
                      </Text>
                      <Text style={{ color: theme.colors.statusWarning, fontSize: 10, fontWeight: "600" }}>
                        {`Target ${formatShortDate(card.target!)} (${daysLate}d late)`}
                      </Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "500" }}
                    >
                      {card.title}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void rescueOverdueToToday(card)}
                    accessibilityRole="button"
                    accessibilityLabel={`Move ${card.id} target to today`}
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 4,
                      borderRadius: 5,
                      backgroundColor: theme.colors.surface2,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 10, fontWeight: "600" }}>
                      → Today
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {/* Main area: Calendar grid + optional collapsible Unscheduled drawer */}
      <View style={{ flex: 1, flexDirection: "row" }}>
        {compact && drawerOpen ? (
          renderUnscheduledDrawer()
        ) : (
          <View style={{ flex: 1 }}>
            {/* Sticky Weekday Header */}
            <View
              style={{
                flexDirection: "row",
                borderBottomWidth: 1,
                borderBottomColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
              }}
            >
              {WEEKDAY_LABELS.slice(0, visibleCols).map((label, idx) => (
                <View
                  key={label}
                  style={{
                    flex: 1,
                    paddingVertical: 5,
                    paddingHorizontal: compact ? 4 : 6,
                    borderLeftWidth: idx === 0 ? 0 : 1,
                    borderLeftColor: cellGridLine,
                    backgroundColor: idx >= 5 ? weekendBg : "transparent",
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    {label}
                  </Text>
                </View>
              ))}
            </View>

            {/* Continuous Scrolling Week Grid */}
            <ScrollView
              ref={scrollRef}
              style={{ flex: 1 }}
              onScroll={handleScroll}
              scrollEventThrottle={100}
            >
              <Pressable
                onPress={() => setWeeksBefore((prev) => prev + 4)}
                style={{
                  paddingVertical: 7,
                  alignItems: "center",
                  borderBottomWidth: 1,
                  borderBottomColor: cellGridLine,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                  ↑ Load 4 earlier weeks
                </Text>
              </Pressable>

              {weekLayouts.map(({ week, segments, laneCount }, weekIdx) => {
                const rowHeight = Math.max(
                  minWeekHeight,
                  DAY_HEADER_HEIGHT + laneCount * (pillHeight + LANE_GAP) + WEEK_BOTTOM_PAD,
                );

                return (
                  <View
                    key={week.weekStartIso}
                    ref={dragEnabled ? calendarDrag.registerWeekRow(week.weekStartIso) : undefined}
                    onLayout={handleWeekLayout(week.weekStartIso)}
                    style={{
                      height: rowHeight,
                      position: "relative",
                    }}
                  >
                    {/* Visible Day Cells (5 or 7 columns) */}
                    <View style={{ flex: 1, flexDirection: "row" }}>
                      {week.days.slice(0, visibleCols).map((cell) => renderDayCell(cell, weekIdx === 0))}
                    </View>

                    {/* Spanning Notion-style Card Pills */}
                    {segments.map((segment) => renderSegmentPill(segment, week))}

                    {/* Live Drag / Resize Preview Overlay (never shifts layout or unmounts source) */}
                    {renderDragPreviewOverlay(week)}
                  </View>
                );
              })}

              <Pressable
                onPress={() => setWeeksAfter((prev) => prev + 8)}
                style={{
                  paddingVertical: 10,
                  alignItems: "center",
                  borderTopWidth: 1,
                  borderTopColor: cellGridLine,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                  ↓ Load 8 more weeks
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        )}

        {!compact && drawerOpen ? renderUnscheduledDrawer() : null}
      </View>

      {/* Floating Ghost when dragging an unscheduled card, or date badge while moving/resizing */}
      {activeDrag && activeDrag.mode === "schedule" ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: Math.max(8, activeDrag.pointerX - 90),
            top: Math.max(8, activeDrag.pointerY - 14),
            width: 196,
            zIndex: 45,
            backgroundColor: surfaces.card,
            borderColor: theme.colors.accent,
            borderWidth: 1.5,
            borderRadius: 7,
            paddingHorizontal: 9,
            paddingVertical: 6,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            shadowColor: "#000",
            shadowOpacity: 0.35,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 5 },
          }}
        >
          <StatusDot status={activeDrag.card.status} theme={theme} size={7} />
          <Text
            numberOfLines={1}
            style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600", flex: 1 }}
          >
            {activeDrag.card.title}
          </Text>
          {activeDrag.hoverDate ? (
            <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "700" }}>
              {formatShortDate(activeDrag.hoverDate)}
            </Text>
          ) : null}
        </View>
      ) : activeDrag && (activeDrag.previewDates || activeDrag.overUnscheduleDropZone) ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: Math.max(8, activeDrag.pointerX + 12),
            top: Math.max(8, activeDrag.pointerY - 26),
            zIndex: 45,
            backgroundColor: surfaces.card,
            borderColor: activeDrag.overUnscheduleDropZone
              ? theme.colors.statusWarning
              : theme.colors.accent,
            borderWidth: 1,
            borderRadius: 6,
            paddingHorizontal: 8,
            paddingVertical: 4,
            shadowColor: "#000",
            shadowOpacity: 0.28,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 3 },
          }}
        >
          <Text
            style={{
              color: activeDrag.overUnscheduleDropZone
                ? theme.colors.statusWarning
                : theme.colors.foreground,
              fontSize: 11,
              fontWeight: "600",
            }}
          >
            {activeDrag.overUnscheduleDropZone
              ? "Unschedule"
              : activeDrag.previewDates?.start && activeDrag.previewDates?.target
                ? `${formatShortDate(activeDrag.previewDates.start)} – ${formatShortDate(activeDrag.previewDates.target)}`
                : activeDrag.previewDates?.start
                  ? `${formatShortDate(activeDrag.previewDates.start)} →`
                  : activeDrag.previewDates?.target
                    ? `By ${formatShortDate(activeDrag.previewDates.target)}`
                    : ""}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
