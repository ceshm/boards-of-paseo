import { useCallback, useEffect, useRef, useState } from "react";
import {
  PanResponder,
  type PanResponderGestureState,
  type PanResponderInstance,
  type View,
} from "react-native";
import type { Card } from "../shared/boards";
import {
  addDays,
  computeDatesForCalendarDrag,
  type CalendarDragMode,
} from "../shared/calendar";
import { cardKey } from "./useCardDrag";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CalendarDragState {
  card: Card;
  mode: CalendarDragMode;
  /** Pointer position relative to calendar root (used for floating ghost on unscheduled drag). */
  pointerX: number;
  pointerY: number;
  hoverDate: string | null;
  overUnscheduleDropZone: boolean;
  /** Live preview dates while hovering a day cell (null if over unschedule drop zone or outside). */
  previewDates: { start: string | null; target: string | null } | null;
}

interface DragSession {
  card: Card;
  mode: CalendarDragMode;
  root: Rect;
  weeks: [string, Rect][];
  unscheduleRect: Rect | null;
  anchorDate: string | null;
  hoverDate: string | null;
  overUnscheduleDropZone: boolean;
  previewDates: { start: string | null; target: string | null } | null;
}

const DRAG_THRESHOLD = 5;
const CLICK_SUPPRESS_MS = 260;

function measure(view: View | null | undefined): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!view) {
      resolve(null);
      return;
    }
    view.measureInWindow((x, y, width, height) => {
      if (!Number.isFinite(x) || !Number.isFinite(width) || width <= 0 || height <= 0) {
        resolve(null);
        return;
      }
      resolve({ x, y, width, height });
    });
  });
}

function pointInRect(px: number, py: number, r: Rect): boolean {
  return px >= r.x && px <= r.x + r.width && py >= r.y && py <= r.y + r.height;
}

function hitTestDate(
  weeks: readonly [string, Rect][],
  visibleCols: number,
  px: number,
  py: number,
): string | null {
  if (weeks.length === 0) return null;

  for (const [weekStartIso, rect] of weeks) {
    if (pointInRect(px, py, rect)) {
      const ratio = (px - rect.x) / rect.width;
      const col = Math.max(0, Math.min(visibleCols - 1, Math.floor(ratio * visibleCols)));
      return addDays(weekStartIso, col);
    }
  }

  // Subpixel-seam fallback: if pointer is horizontally inside the grid and within
  // 4px of a week boundary, snap to the nearest week row.
  let bestWeek: [string, Rect] | null = null;
  let bestDist = Infinity;
  for (const entry of weeks) {
    const [, rect] = entry;
    if (px < rect.x || px > rect.x + rect.width) continue;
    const dist = py < rect.y ? rect.y - py : py > rect.y + rect.height ? py - (rect.y + rect.height) : 0;
    if (dist <= 4 && dist < bestDist) {
      bestDist = dist;
      bestWeek = entry;
    }
  }
  if (bestWeek) {
    const [weekStartIso, rect] = bestWeek;
    const ratio = (px - rect.x) / rect.width;
    const col = Math.max(0, Math.min(visibleCols - 1, Math.floor(ratio * visibleCols)));
    return addDays(weekStartIso, col);
  }

  return null;
}

export function useCalendarDrag({
  enabled,
  visibleCols = 7,
  cards,
  onCommit,
}: {
  enabled: boolean;
  visibleCols?: number;
  cards: readonly Card[];
  onCommit: (card: Card, nextDates: { start: string | null; target: string | null }) => void;
}) {
  const [drag, setDrag] = useState<CalendarDragState | null>(null);

  const rootRef = useRef<View | null>(null);
  const weekViews = useRef(new Map<string, View>());
  const unscheduleZoneRef = useRef<View | null>(null);
  const responders = useRef(new Map<string, PanResponderInstance>());
  const session = useRef<DragSession | null>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const dragEndedAt = useRef(0);

  const cardsByKeyRef = useRef(new Map<string, Card>());
  const visibleColsRef = useRef(visibleCols);
  const onCommitRef = useRef(onCommit);
  useEffect(() => {
    cardsByKeyRef.current = new Map(cards.map((c) => [cardKey(c), c]));
    visibleColsRef.current = visibleCols;
    onCommitRef.current = onCommit;
  });

  const update = (px: number, py: number) => {
    lastPointer.current = { x: px, y: py };
    const s = session.current;
    if (!s) return;

    const overUnschedule =
      s.mode === "move" && s.unscheduleRect !== null && pointInRect(px, py, s.unscheduleRect);

    const hoverDate = overUnschedule ? null : hitTestDate(s.weeks, visibleColsRef.current, px, py);
    let previewDates: { start: string | null; target: string | null } | null = null;

    if (overUnschedule) {
      previewDates = { start: null, target: null };
    } else if (hoverDate) {
      const anchor = s.anchorDate ?? hoverDate;
      previewDates = computeDatesForCalendarDrag({
        card: s.card,
        mode: s.mode,
        anchorDate: anchor,
        hoverDate,
      });
    }

    s.overUnscheduleDropZone = overUnschedule;
    s.hoverDate = hoverDate;
    s.previewDates = previewDates;

    setDrag({
      card: s.card,
      mode: s.mode,
      pointerX: px - s.root.x,
      pointerY: py - s.root.y,
      hoverDate,
      overUnscheduleDropZone: overUnschedule,
      previewDates,
    });
  };

  const start = async (
    card: Card,
    mode: CalendarDragMode,
    g: PanResponderGestureState,
  ) => {
    lastPointer.current = { x: g.moveX || g.x0, y: g.moveY || g.y0 };
    const [root, unscheduleRect, measuredWeeks] = await Promise.all([
      measure(rootRef.current),
      measure(unscheduleZoneRef.current),
      Promise.all(
        [...weekViews.current].map(
          async ([weekStartIso, view]) => [weekStartIso, await measure(view)] as const,
        ),
      ),
    ]);

    if (!lastPointer.current || !root) return;
    const weeks = measuredWeeks.filter(
      (entry): entry is [string, Rect] => entry[1] !== null,
    );
    const anchorDate =
      mode === "move"
        ? hitTestDate(weeks, visibleColsRef.current, g.x0, g.y0) ?? card.start ?? card.target
        : card.start ?? card.target;

    session.current = {
      card,
      mode,
      root,
      weeks,
      unscheduleRect,
      anchorDate,
      hoverDate: null,
      overUnscheduleDropZone: false,
      previewDates: null,
    };
    update(lastPointer.current.x, lastPointer.current.y);
  };

  const end = (commit: boolean) => {
    const s = session.current;
    session.current = null;
    lastPointer.current = null;
    setDrag(null);
    dragEndedAt.current = Date.now();

    if (!commit || !s || !s.previewDates) return;
    const { start: nextStart, target: nextTarget } = s.previewDates;
    if (nextStart === s.card.start && nextTarget === s.card.target) return;
    onCommitRef.current(s.card, { start: nextStart, target: nextTarget });
  };

  const panHandlersFor = (card: Card, mode: CalendarDragMode) => {
    if (!enabled) return undefined;
    const cKey = cardKey(card);
    const responderKey = `${cKey}::${mode}`;
    let responder = responders.current.get(responderKey);
    if (!responder) {
      const isResize = mode === "resize-start" || mode === "resize-end";
      responder = PanResponder.create({
        // Resize handles claim immediately on press so they feel crisp and never open the modal.
        // Move/schedule use capture after DRAG_THRESHOLD so child Pressable doesn't swallow drags
        // while plain clicks still open the card.
        onStartShouldSetPanResponder: () => isResize,
        onStartShouldSetPanResponderCapture: () => isResize,
        onMoveShouldSetPanResponderCapture: (_, g) =>
          isResize || Math.abs(g.dx) + Math.abs(g.dy) > DRAG_THRESHOLD,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (_, g) => {
          const fresh = cardsByKeyRef.current.get(cKey) ?? card;
          void start(fresh, mode, g);
        },
        onPanResponderMove: (_, g) => update(g.moveX, g.moveY),
        onPanResponderRelease: () => end(true),
        onPanResponderTerminate: () => end(false),
      });
      responders.current.set(responderKey, responder);
    }
    return responder.panHandlers;
  };

  const registerWeekRow = useCallback(
    (weekStartIso: string) => (view: View | null) => {
      if (view) weekViews.current.set(weekStartIso, view);
      else weekViews.current.delete(weekStartIso);
    },
    [],
  );

  const registerUnscheduleZone = useCallback((view: View | null) => {
    unscheduleZoneRef.current = view;
  }, []);

  const shouldIgnoreClick = () => Date.now() - dragEndedAt.current < CLICK_SUPPRESS_MS;

  return {
    drag,
    rootRef,
    registerWeekRow,
    registerUnscheduleZone,
    panHandlersFor,
    shouldIgnoreClick,
  };
}
