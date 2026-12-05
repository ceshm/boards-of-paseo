import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginButtonIconProps } from "@getpaseo/plugin/client";
import { View } from "react-native";
import type { CardStatus } from "../shared/boards";

export const IN_PROGRESS_BLUE = "#3B82F6";
export const RELEASE_GREEN = "#22C55E";

export interface StatusVisual {
  hollow: boolean;
  dotColor: string;
  dotOpacity?: number;
  activeBorderColor: string;
  activeBackgroundColor: string;
}

export function getStatusVisual(status: CardStatus, theme: PluginTheme): StatusVisual {
  switch (status) {
    case "backlog":
      return {
        hollow: true,
        dotColor: theme.colors.foregroundMuted,
        activeBorderColor: theme.colors.foregroundMuted,
        activeBackgroundColor: theme.colors.surface2,
      };
    case "todo":
      return {
        hollow: false,
        dotColor: theme.colors.foreground,
        activeBorderColor: theme.colors.foreground,
        activeBackgroundColor: theme.colors.surface2,
      };
    case "in_progress":
      return {
        hollow: false,
        dotColor: IN_PROGRESS_BLUE,
        activeBorderColor: IN_PROGRESS_BLUE,
        activeBackgroundColor: `${IN_PROGRESS_BLUE}22`,
      };
    case "release":
      return {
        hollow: false,
        dotColor: RELEASE_GREEN,
        activeBorderColor: RELEASE_GREEN,
        activeBackgroundColor: `${RELEASE_GREEN}22`,
      };
    case "done":
      return {
        hollow: false,
        dotColor: theme.colors.foregroundMuted,
        dotOpacity: 0.42,
        activeBorderColor: theme.colors.foregroundMuted,
        activeBackgroundColor: theme.colors.surface2,
      };
  }
}

export function StatusDot({
  status,
  theme,
  size = 8,
}: {
  status: CardStatus;
  theme: PluginTheme;
  size?: number;
}) {
  const visual = getStatusVisual(status, theme);
  const radius = size / 2;

  if (visual.hollow) {
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          borderWidth: 1.5,
          borderColor: visual.dotColor,
          backgroundColor: "transparent",
        }}
      />
    );
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        backgroundColor: visual.dotColor,
        opacity: visual.dotOpacity ?? 1,
      }}
    />
  );
}

function makePillStatusIcon(status: CardStatus) {
  return function PillStatusIcon({ theme, size }: PluginButtonIconProps) {
    const dotSize = Math.max(8, Math.min(10, Math.round(size * 0.62)));
    return (
      <View
        style={{
          width: size,
          height: size,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <StatusDot status={status} theme={theme} size={dotSize} />
      </View>
    );
  };
}

export const PILL_STATUS_ICONS: Record<CardStatus, (props: PluginButtonIconProps) => React.JSX.Element> = {
  backlog: makePillStatusIcon("backlog"),
  todo: makePillStatusIcon("todo"),
  in_progress: makePillStatusIcon("in_progress"),
  release: makePillStatusIcon("release"),
  done: makePillStatusIcon("done"),
};
