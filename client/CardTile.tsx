import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import {
  CARD_STATUSES,
  type BoardConfig,
  type Card,
  type CardStatus,
  type CardTurn,
} from "../shared/boards";
import { formatCardScheduleLabel, isCardOverdue, todayIsoDate } from "../shared/calendar";

export const HUMAN_TURN_AMBER = "#F59E0B";

/** Max project dots shown for `touches` before collapsing the rest into "+N". */
const MAX_TOUCH_DOTS = 4;

function parseColor(color: string): [number, number, number] | null {
  const hex = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  }
  const rgb = color.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

function withAlpha(color: string, alpha: number, fallback: string): string {
  const rgb = parseColor(color);
  return rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})` : fallback;
}

/** Blend `a` toward `b` by `t` (0..1). Returns `a` unchanged if either color can't be parsed. */
function mix(a: string, b: string, t: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return a;
  const [r, g, bl] = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `rgb(${r}, ${g}, ${bl})`;
}

/**
 * Board surfaces. Dark themes: columns sit darker than the board background (recessed) and
 * cards a touch lighter than the board, so cards stand out without drifting toward the tag
 * chips. Light themes keep white cards on the grey column.
 */
export function boardSurfaces(theme: PluginTheme) {
  const rgb = parseColor(theme.colors.surface0);
  const dark = rgb ? (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 < 0.5 : false;
  if (!dark) {
    return {
      column: theme.colors.surface1,
      card: theme.colors.surface0,
      cardBorder: theme.colors.border,
      chip: theme.colors.surface2,
    };
  }
  return {
    column: mix(theme.colors.surface0, "#000000", 0.2),
    card: mix(theme.colors.surface0, theme.colors.surface1, 0.5),
    cardBorder: withAlpha(theme.colors.foreground, 0.12, theme.colors.border),
    chip: withAlpha(theme.colors.foreground, 0.08, theme.colors.surface1),
  };
}

interface CardTileProps {
  card: Card;
  board: BoardConfig | undefined;
  /** Boards for the projects listed in `card.touches` (unknown slugs shown by name). */
  touchedBoards: { slug: string; board: BoardConfig | undefined }[];
  turn: CardTurn;
  showProjectBadge: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Show the ‹ › ↑ ↓ buttons. Off where cards can be dragged instead. */
  showMoveControls: boolean;
  /** Dimmed while this card is being dragged. */
  dragging?: boolean;
  theme: PluginTheme;
  onPress: () => void;
  onMoveStatus: (nextStatus: CardStatus) => void;
  onMoveOrder: (direction: "up" | "down") => void;
}

export function CardTile({
  card,
  board,
  touchedBoards,
  turn,
  showProjectBadge,
  canMoveUp,
  canMoveDown,
  showMoveControls,
  dragging = false,
  theme,
  onPress,
  onMoveStatus,
  onMoveOrder,
}: CardTileProps) {
  const statusIdx = CARD_STATUSES.indexOf(card.status);
  const prevStatus = statusIdx > 0 ? CARD_STATUSES[statusIdx - 1] : null;
  const nextStatus = statusIdx < CARD_STATUSES.length - 1 ? CARD_STATUSES[statusIdx + 1] : null;
  const badgeColor = board?.color ?? theme.colors.accent;
  const hasBody = card.body.trim().length > 0;
  const surface = boardSurfaces(theme);
  const touchDots = touchedBoards.slice(0, MAX_TOUCH_DOTS);
  const hiddenTouches = touchedBoards.length - touchDots.length;
  const scheduleLabel = formatCardScheduleLabel(card);
  const overdue = isCardOverdue(card, todayIsoDate());
  const chipStyle = {
    backgroundColor: surface.chip,
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
  } as const;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${card.id}: ${card.title}`}
      style={({ pressed }) => ({
        backgroundColor: surface.card,
        borderColor: surface.cardBorder,
        borderWidth: 1,
        borderRadius: 10,
        padding: 10,
        gap: 7,
        opacity: dragging ? 0.35 : card.archived ? 0.62 : pressed ? 0.88 : 1,
      })}
    >
      {/* Top row: project/ID badge + subtle indicators */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
          <View
            style={{
              backgroundColor: `${badgeColor}24`,
              borderColor: `${badgeColor}66`,
              borderWidth: 1,
              borderRadius: 5,
              paddingHorizontal: 6,
              paddingVertical: 2,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: badgeColor,
                fontSize: 11,
                fontWeight: "700",
                letterSpacing: 0.3,
              }}
            >
              {card.id}
            </Text>
          </View>
          {showProjectBadge && board ? (
            <Text
              numberOfLines={1}
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 11,
                fontWeight: "500",
                flexShrink: 1,
              }}
            >
              {board.name}
            </Text>
          ) : null}
          {touchedBoards.length > 0 ? (
            <View
              accessibilityLabel={`Also touches ${touchedBoards
                .map(({ slug, board: touched }) => touched?.name ?? slug)
                .join(", ")}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>+</Text>
              {touchDots.map(({ slug, board: touched }) => (
                <View
                  key={slug}
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: touched?.color ?? theme.colors.foregroundMuted,
                  }}
                />
              ))}
              {hiddenTouches > 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "600" }}>
                  +{hiddenTouches}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          {turn === "agent" ? (
            <View
              accessibilityLabel="Agent working"
              style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: theme.colors.accent }}
            />
          ) : null}
          {card.archived ? (
            <View
              style={{
                backgroundColor: surface.chip,
                borderRadius: 4,
                paddingHorizontal: 5,
                paddingVertical: 1,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "600" }}>
                Archived
              </Text>
            </View>
          ) : null}
          {hasBody ? <Icon name="FileText" size={12} color={theme.colors.foregroundMuted} /> : null}
        </View>
      </View>

      {/* Card Title */}
      <Text
        numberOfLines={3}
        style={{
          color: theme.colors.foreground,
          fontSize: 13,
          lineHeight: 18,
          fontWeight: "500",
        }}
      >
        {card.title}
      </Text>

      {/* Ask: what this card needs from the user */}
      {card.ask ? (
        <View
          style={{
            borderLeftWidth: 2,
            borderLeftColor: turn === "human" ? HUMAN_TURN_AMBER : surface.cardBorder,
            paddingLeft: 7,
          }}
        >
          <Text
            numberOfLines={3}
            style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}
          >
            {card.ask}
          </Text>
        </View>
      ) : null}

      {/* Tags & schedule */}
      {scheduleLabel || card.tags.length > 0 || card.shape === "grab-bag" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {scheduleLabel ? (
            <View
              style={{
                ...chipStyle,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                backgroundColor: overdue ? `${theme.colors.statusWarning}22` : surface.chip,
                borderWidth: overdue ? 1 : 0,
                borderColor: overdue ? `${theme.colors.statusWarning}66` : "transparent",
              }}
            >
              <Icon
                name="Calendar"
                size={10}
                color={overdue ? theme.colors.statusWarning : theme.colors.foregroundMuted}
              />
              <Text
                style={{
                  color: overdue ? theme.colors.statusWarning : theme.colors.foregroundMuted,
                  fontSize: 11,
                  fontWeight: overdue ? "600" : "500",
                }}
              >
                {scheduleLabel}
              </Text>
            </View>
          ) : null}
          {card.shape === "grab-bag" ? (
            <View
              style={{
                ...chipStyle,
                backgroundColor: "transparent",
                borderWidth: 1,
                borderColor: surface.cardBorder,
                paddingVertical: 1,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                Grab-bag
              </Text>
            </View>
          ) : null}
          {card.tags.map((tag) => (
            <View key={tag} style={chipStyle}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
                #{tag}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* Footer: move controls (layouts without drag-and-drop) */}
      {showMoveControls ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingTop: 4,
            borderTopWidth: 1,
            borderTopColor: `${theme.colors.border}80`,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Pressable
              disabled={!prevStatus}
              onPress={(event) => {
                event.stopPropagation();
                if (prevStatus) onMoveStatus(prevStatus);
              }}
              accessibilityRole="button"
              accessibilityLabel="Move card left"
              style={{
                padding: 4,
                borderRadius: 5,
                backgroundColor: prevStatus ? theme.colors.surface1 : "transparent",
                opacity: prevStatus ? 1 : 0.25,
              }}
            >
              <Icon name="ChevronLeft" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
            <Pressable
              disabled={!nextStatus}
              onPress={(event) => {
                event.stopPropagation();
                if (nextStatus) onMoveStatus(nextStatus);
              }}
              accessibilityRole="button"
              accessibilityLabel="Move card right"
              style={{
                padding: 4,
                borderRadius: 5,
                backgroundColor: nextStatus ? theme.colors.surface1 : "transparent",
                opacity: nextStatus ? 1 : 0.25,
              }}
            >
              <Icon name="ChevronRight" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
            <Pressable
              disabled={!canMoveUp}
              onPress={(event) => {
                event.stopPropagation();
                if (canMoveUp) onMoveOrder("up");
              }}
              accessibilityRole="button"
              accessibilityLabel="Move card higher priority"
              style={{
                padding: 4,
                borderRadius: 5,
                backgroundColor: canMoveUp ? theme.colors.surface1 : "transparent",
                opacity: canMoveUp ? 1 : 0.25,
              }}
            >
              <Icon name="ArrowUp" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
            <Pressable
              disabled={!canMoveDown}
              onPress={(event) => {
                event.stopPropagation();
                if (canMoveDown) onMoveOrder("down");
              }}
              accessibilityRole="button"
              accessibilityLabel="Move card lower priority"
              style={{
                padding: 4,
                borderRadius: 5,
                backgroundColor: canMoveDown ? theme.colors.surface1 : "transparent",
                opacity: canMoveDown ? 1 : 0.25,
              }}
            >
              <Icon name="ArrowDown" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}
