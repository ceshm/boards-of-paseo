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

export const HUMAN_TURN_AMBER = "#F59E0B";

interface CardTileProps {
  card: Card;
  board: BoardConfig | undefined;
  /** Boards for the projects listed in `card.touches` (unknown slugs shown by name). */
  touchedBoards: { slug: string; board: BoardConfig | undefined }[];
  turn: CardTurn;
  showProjectBadge: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  theme: PluginTheme;
  onPress: () => void;
  onMoveStatus: (nextStatus: CardStatus) => void;
  onMoveOrder: (direction: "up" | "down") => void;
  onSendToAgent: () => void;
}

export function CardTile({
  card,
  board,
  touchedBoards,
  turn,
  showProjectBadge,
  canMoveUp,
  canMoveDown,
  theme,
  onPress,
  onMoveStatus,
  onMoveOrder,
  onSendToAgent,
}: CardTileProps) {
  const statusIdx = CARD_STATUSES.indexOf(card.status);
  const prevStatus = statusIdx > 0 ? CARD_STATUSES[statusIdx - 1] : null;
  const nextStatus = statusIdx < CARD_STATUSES.length - 1 ? CARD_STATUSES[statusIdx + 1] : null;
  const badgeColor = board?.color ?? theme.colors.accent;
  const hasBody = card.body.trim().length > 0;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${card.id}: ${card.title}`}
      style={({ pressed }) => ({
        backgroundColor: theme.colors.surface0,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderLeftWidth: 3,
        borderLeftColor: badgeColor,
        borderRadius: 10,
        padding: 10,
        gap: 7,
        opacity: card.archived ? 0.62 : pressed ? 0.88 : 1,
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
          {touchedBoards.map(({ slug, board: touched }) => (
            <View
              key={slug}
              accessibilityLabel={`Also touches ${touched?.name ?? slug}`}
              style={{ flexDirection: "row", alignItems: "center", gap: 3 }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>+</Text>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: touched?.color ?? theme.colors.foregroundMuted,
                }}
              />
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "500" }}
              >
                {touched?.prefix ?? slug}
              </Text>
            </View>
          ))}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          {turn ? (
            <View
              accessibilityLabel={turn === "human" ? "Your turn" : "Agent working"}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                borderRadius: 4,
                paddingHorizontal: 5,
                paddingVertical: 1,
                backgroundColor: turn === "human" ? `${HUMAN_TURN_AMBER}26` : theme.colors.surface2,
              }}
            >
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: turn === "human" ? HUMAN_TURN_AMBER : theme.colors.foregroundMuted,
                }}
              />
              <Text
                style={{
                  color: turn === "human" ? theme.colors.foreground : theme.colors.foregroundMuted,
                  fontSize: 10,
                  fontWeight: "700",
                }}
              >
                {turn === "human" ? "Your turn" : "Agent"}
              </Text>
            </View>
          ) : null}
          {card.shape === "grab-bag" ? (
            <View
              style={{
                backgroundColor: theme.colors.surface2,
                borderRadius: 4,
                paddingHorizontal: 5,
                paddingVertical: 1,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "600" }}>
                Grab-bag
              </Text>
            </View>
          ) : null}
          {card.archived ? (
            <View
              style={{
                backgroundColor: theme.colors.surface2,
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
            borderLeftColor: turn === "human" ? HUMAN_TURN_AMBER : theme.colors.border,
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

      {/* Tags */}
      {card.tags.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {card.tags.map((tag) => (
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

      {/* Quick actions footer */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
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

        <Pressable
          onPress={(event) => {
            event.stopPropagation();
            onSendToAgent();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Send ${card.id} to agent`}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 7,
            paddingVertical: 3,
            borderRadius: 5,
            backgroundColor: theme.colors.surface1,
          }}
        >
          <Icon name="Sparkles" size={11} color={theme.colors.accent} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
            Agent
          </Text>
        </Pressable>
      </View>
    </Pressable>
  );
}
