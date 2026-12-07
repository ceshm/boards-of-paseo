import { useCallback, useEffect, useRef, useState } from "react";
import {
  PanResponder,
  type PanResponderGestureState,
  type PanResponderInstance,
  type View,
} from "react-native";
import type { Card, CardStatus } from "../shared/boards";

/**
 * Drag-and-drop for board cards (wide/desktop layout).
 *
 * A card starts dragging once the pointer moves a few pixels while pressed, so a plain
 * click still opens the card. Column and card positions are measured once at drag start
 * (in window coordinates); while dragging we only do hit-testing against those rects.
 */

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DropTarget {
  status: CardStatus;
  /** Insert position among the column's cards, excluding the dragged card. */
  index: number;
}

export interface DragState {
  card: Card;
  /** Ghost position relative to the board root. */
  x: number;
  y: number;
  width: number;
  target: DropTarget | null;
}

interface Session {
  card: Card;
  root: Rect;
  grabX: number;
  grabY: number;
  width: number;
  columns: [CardStatus, Rect][];
  cards: Map<string, Rect>;
  target: DropTarget | null;
}

const DRAG_THRESHOLD = 6;
/** Clicks right after a drop are the tail of the drag, not a request to open the card. */
const CLICK_SUPPRESS_MS = 250;

export const cardKey = (card: Pick<Card, "boardSlug" | "id">) => `${card.boardSlug}:${card.id}`;

function measure(view: View | null | undefined): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!view) {
      resolve(null);
      return;
    }
    view.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
  });
}

export function useCardDrag({
  enabled,
  cardsByStatus,
  onDrop,
}: {
  enabled: boolean;
  cardsByStatus: Record<CardStatus, Card[]>;
  onDrop: (card: Card, target: DropTarget) => void;
}) {
  const [drag, setDrag] = useState<DragState | null>(null);

  const rootRef = useRef<View | null>(null);
  const columnViews = useRef(new Map<CardStatus, View>());
  const cardViews = useRef(new Map<string, View>());
  const responders = useRef(new Map<string, PanResponderInstance>());
  const session = useRef<Session | null>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const dragEndedAt = useRef(0);

  // Handlers are created once per card; read the latest props through refs.
  const cardsByStatusRef = useRef(cardsByStatus);
  const onDropRef = useRef(onDrop);
  useEffect(() => {
    cardsByStatusRef.current = cardsByStatus;
    onDropRef.current = onDrop;
  });

  const computeTarget = (s: Session, px: number, py: number): DropTarget | null => {
    const column = s.columns.find(([, r]) => px >= r.x && px <= r.x + r.width);
    if (!column) return null;
    const [status] = column;
    const dragKey = cardKey(s.card);
    let index = 0;
    for (const c of cardsByStatusRef.current[status]) {
      const key = cardKey(c);
      if (key === dragKey) continue;
      const r = s.cards.get(key);
      if (r && r.y + r.height / 2 < py) index += 1;
    }
    return { status, index };
  };

  const update = (px: number, py: number) => {
    lastPointer.current = { x: px, y: py };
    const s = session.current;
    if (!s) return;
    s.target = computeTarget(s, px, py);
    setDrag({
      card: s.card,
      x: px - s.root.x - s.grabX,
      y: py - s.root.y - s.grabY,
      width: s.width,
      target: s.target,
    });
  };

  const start = async (card: Card, g: PanResponderGestureState) => {
    lastPointer.current = { x: g.moveX, y: g.moveY };
    const [root, cardRect, columns, cards] = await Promise.all([
      measure(rootRef.current),
      measure(cardViews.current.get(cardKey(card))),
      Promise.all(
        [...columnViews.current].map(async ([status, view]) => [status, await measure(view)] as const),
      ),
      Promise.all(
        [...cardViews.current].map(async ([key, view]) => [key, await measure(view)] as const),
      ),
    ]);
    // Released before measuring finished: nothing to do.
    if (!lastPointer.current || !root || !cardRect) return;
    session.current = {
      card,
      root,
      grabX: g.x0 - cardRect.x,
      grabY: g.y0 - cardRect.y,
      width: cardRect.width,
      columns: columns.filter((entry): entry is [CardStatus, Rect] => entry[1] !== null),
      cards: new Map(cards.filter((entry): entry is [string, Rect] => entry[1] !== null)),
      target: null,
    };
    update(lastPointer.current.x, lastPointer.current.y);
  };

  const end = (commit: boolean) => {
    const s = session.current;
    session.current = null;
    lastPointer.current = null;
    setDrag(null);
    dragEndedAt.current = Date.now();
    if (commit && s?.target) onDropRef.current(s.card, s.target);
  };

  const panHandlersFor = (card: Card) => {
    if (!enabled) return undefined;
    const key = cardKey(card);
    let responder = responders.current.get(key);
    if (!responder) {
      const cardRef = { current: card };
      responder = PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponderCapture: (_, g) =>
          Math.abs(g.dx) + Math.abs(g.dy) > DRAG_THRESHOLD,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (_, g) => {
          // Use the freshest card object (status/order may have changed since creation).
          cardRef.current =
            Object.values(cardsByStatusRef.current)
              .flat()
              .find((c) => cardKey(c) === key) ?? cardRef.current;
          void start(cardRef.current, g);
        },
        onPanResponderMove: (_, g) => update(g.moveX, g.moveY),
        onPanResponderRelease: () => end(true),
        onPanResponderTerminate: () => end(false),
      });
      responders.current.set(key, responder);
    }
    return responder.panHandlers;
  };

  const registerColumn = useCallback(
    (status: CardStatus) => (view: View | null) => {
      if (view) columnViews.current.set(status, view);
      else columnViews.current.delete(status);
    },
    [],
  );

  const registerCard = useCallback(
    (key: string) => (view: View | null) => {
      if (view) cardViews.current.set(key, view);
      else cardViews.current.delete(key);
    },
    [],
  );

  /** True if a click arriving now is just the end of a drag. */
  const shouldIgnoreClick = () => Date.now() - dragEndedAt.current < CLICK_SUPPRESS_MS;

  return { drag, rootRef, registerColumn, registerCard, panHandlersFor, shouldIgnoreClick };
}
