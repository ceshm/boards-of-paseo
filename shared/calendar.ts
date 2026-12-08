import type { Card } from "./boards";

export type CardScheduleKind = "unscheduled" | "start_only" | "target_only" | "range";

export interface IsoDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface CalendarDayCell {
  iso: string;
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  dayOfWeek: number; // 0 = Mon .. 6 = Sun
  isWeekend: boolean;
  isFirstOfMonth: boolean;
  /** True when the cell to its immediate left in the same week belongs to the previous month. */
  monthStartsOnLeft: boolean;
  /** True when the cell directly above it (7 days earlier) belongs to the previous month. */
  monthStartsOnTop: boolean;
  /** Alternates per calendar month so adjacent months can be subtly distinguished. */
  monthParity: 0 | 1;
}

export interface CalendarWeekRow {
  weekStartIso: string;
  weekEndIso: string;
  days: CalendarDayCell[];
}

export interface CardSpan {
  start: string;
  end: string;
  kind: Exclude<CardScheduleKind, "unscheduled">;
}

export interface WeekSegment {
  card: Card;
  kind: Exclude<CardScheduleKind, "unscheduled">;
  lane: number;
  colStart: number; // 0..6
  colSpan: number; // 1..7
  continuesLeft: boolean;
  continuesRight: boolean;
  spanStart: string;
  spanEnd: string;
}

export type CalendarDragMode = "schedule" | "move" | "resize-start" | "resize-end";

export const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const LONG_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MS_PER_DAY = 86_400_000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** Local calendar date in `YYYY-MM-DD` form. */
export function todayIsoDate(now: Date = new Date()): string {
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function parseIsoDate(iso: string): IsoDateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isoToDayNum(iso: string): number {
  const parts = parseIsoDate(iso);
  if (!parts) {
    throw new Error(`Invalid ISO date: "${iso}"`);
  }
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / MS_PER_DAY);
}

export function dayNumToIso(dayNum: number): string {
  const d = new Date(dayNum * MS_PER_DAY);
  return formatIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(iso: string, delta: number): string {
  return dayNumToIso(isoToDayNum(iso) + delta);
}

export function diffDays(fromIso: string, toIso: string): number {
  return isoToDayNum(toIso) - isoToDayNum(fromIso);
}

/** 0 = Monday .. 6 = Sunday */
export function mondayDayOfWeek(iso: string): number {
  const parts = parseIsoDate(iso);
  if (!parts) return 0;
  const jsDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return (jsDay + 6) % 7;
}

/** Returns the Monday (`YYYY-MM-DD`) of the week containing `iso`. */
export function startOfWeekIso(iso: string): string {
  return addDays(iso, -mondayDayOfWeek(iso));
}

/** Returns the next Monday strictly after `iso`. */
export function nextMondayIso(iso: string): string {
  const dow = mondayDayOfWeek(iso);
  return addDays(iso, 7 - dow);
}

export function formatShortDate(iso: string, includeYear = false): string {
  const parts = parseIsoDate(iso);
  if (!parts) return iso;
  const base = `${SHORT_MONTHS[parts.month - 1]} ${parts.day}`;
  return includeYear ? `${base}, ${parts.year}` : base;
}

export function formatMonthYear(year: number, month: number): string {
  return `${LONG_MONTHS[month - 1] ?? ""} ${year}`.trim();
}

export function formatShortMonth(month: number): string {
  return SHORT_MONTHS[month - 1] ?? "";
}

export function getCardScheduleKind(card: Pick<Card, "start" | "target">): CardScheduleKind {
  if (card.start && card.target) return "range";
  if (card.start) return "start_only";
  if (card.target) return "target_only";
  return "unscheduled";
}

export function getCardSpan(card: Pick<Card, "start" | "target">): CardSpan | null {
  if (card.start && card.target) {
    return card.start <= card.target
      ? { start: card.start, end: card.target, kind: "range" }
      : { start: card.target, end: card.start, kind: "range" };
  }
  if (card.start) {
    return { start: card.start, end: card.start, kind: "start_only" };
  }
  if (card.target) {
    return { start: card.target, end: card.target, kind: "target_only" };
  }
  return null;
}

/** True when a card has a target date strictly before `todayIso` and is not done/archived. */
export function isCardOverdue(
  card: Pick<Card, "status" | "archived" | "target">,
  todayIso: string,
): boolean {
  if (card.archived || card.status === "done" || !card.target) return false;
  return card.target < todayIso;
}

/** Compact human-friendly date label for Kanban cards / badges. */
export function formatCardScheduleLabel(card: Pick<Card, "start" | "target">): string | null {
  if (card.start && card.target) {
    if (card.start === card.target) return formatShortDate(card.start);
    return `${formatShortDate(card.start)} – ${formatShortDate(card.target)}`;
  }
  if (card.start) return `${formatShortDate(card.start)} →`;
  if (card.target) return `By ${formatShortDate(card.target)}`;
  return null;
}

/**
 * Generates continuous Monday–Sunday week rows from the week containing `startIso`
 * through the week containing `endIso` (inclusive), annotated with Airbnb-style
 * stepped month-boundary metadata.
 */
export function buildContinuousWeeks(startIso: string, endIso: string): CalendarWeekRow[] {
  const firstMonday = startOfWeekIso(startIso);
  const lastMonday = startOfWeekIso(endIso);
  const totalWeeks = Math.max(1, Math.floor(diffDays(firstMonday, lastMonday) / 7) + 1);
  const weeks: CalendarWeekRow[] = [];

  for (let w = 0; w < totalWeeks; w += 1) {
    const weekStartIso = addDays(firstMonday, w * 7);
    const weekEndIso = addDays(weekStartIso, 6);
    const days: CalendarDayCell[] = [];

    for (let d = 0; d < 7; d += 1) {
      const iso = addDays(weekStartIso, d);
      const parts = parseIsoDate(iso)!;
      const isFirstOfMonth = parts.day === 1;
      const monthParity = ((parts.year * 12 + (parts.month - 1)) % 2) as 0 | 1;

      days.push({
        iso,
        year: parts.year,
        month: parts.month,
        day: parts.day,
        dayOfWeek: d,
        isWeekend: d >= 5,
        isFirstOfMonth,
        monthStartsOnLeft: isFirstOfMonth && d > 0,
        monthStartsOnTop: parts.day <= 7,
        monthParity,
      });
    }

    weeks.push({ weekStartIso, weekEndIso, days });
  }

  return weeks;
}

/**
 * Packs all cards whose schedule overlaps a given week row into non-overlapping
 * horizontal lanes (0-based). When `hideWeekends` is true, clips to Mon–Fri (5 columns).
 */
export function layoutWeekSegments(
  week: Pick<CalendarWeekRow, "weekStartIso" | "weekEndIso">,
  cards: readonly Card[],
  options?: { hideWeekends?: boolean },
): { segments: WeekSegment[]; laneCount: number } {
  const visibleEndIso = options?.hideWeekends
    ? addDays(week.weekStartIso, 4)
    : week.weekEndIso;
  const overlapping: { card: Card; span: CardSpan; colStart: number; colEnd: number }[] = [];

  for (const card of cards) {
    const span = getCardSpan(card);
    if (!span) continue;
    if (span.end < week.weekStartIso || span.start > visibleEndIso) continue;

    const clampedStart = span.start < week.weekStartIso ? week.weekStartIso : span.start;
    const clampedEnd = span.end > visibleEndIso ? visibleEndIso : span.end;
    const colStart = diffDays(week.weekStartIso, clampedStart);
    const colEnd = diffDays(week.weekStartIso, clampedEnd);
    overlapping.push({ card, span, colStart, colEnd });
  }

  // Sort: earlier spanStart first, then longer spans first, then order, then ID.
  overlapping.sort((a, b) => {
    if (a.span.start !== b.span.start) return a.span.start.localeCompare(b.span.start);
    const lenA = diffDays(a.span.start, a.span.end);
    const lenB = diffDays(b.span.start, b.span.end);
    if (lenA !== lenB) return lenB - lenA;
    if (a.card.order !== b.card.order) return a.card.order - b.card.order;
    return a.card.id.localeCompare(b.card.id);
  });

  // Track the rightmost occupied column per lane.
  const laneEnds: number[] = [];
  const segments: WeekSegment[] = [];

  for (const entry of overlapping) {
    let lane = laneEnds.findIndex((endCol) => endCol < entry.colStart);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(entry.colEnd);
    } else {
      laneEnds[lane] = entry.colEnd;
    }

    segments.push({
      card: entry.card,
      kind: entry.span.kind,
      lane,
      colStart: entry.colStart,
      colSpan: entry.colEnd - entry.colStart + 1,
      continuesLeft: entry.span.start < week.weekStartIso,
      continuesRight: entry.span.end > visibleEndIso,
      spanStart: entry.span.start,
      spanEnd: entry.span.end,
    });
  }

  return { segments, laneCount: laneEnds.length };
}

/** True when a card's entire schedule falls on Saturday and/or Sunday. */
export function isWeekendOnlyCard(card: Pick<Card, "start" | "target">): boolean {
  const span = getCardSpan(card);
  if (!span) return false;
  if (diffDays(span.start, span.end) > 1) return false;
  return mondayDayOfWeek(span.start) >= 5 && mondayDayOfWeek(span.end) >= 5;
}

/**
 * Computes the next `{ start, target }` dates for a calendar drag or edge-resize gesture.
 *
 * Rules:
 * - `schedule` (unscheduled card dropped onto a day): sets `start = hoverDate, target = null`.
 * - `move`: shifts whichever date(s) exist by `diffDays(anchorDate, hoverDate)`.
 * - `resize-start` (left handle): edits `start` (clamped `<= target` when target exists, promoting
 *   a `target_only` card into a range).
 * - `resize-end` (right handle): edits `target` (clamped `>= start` when start exists, promoting
 *   a `start_only` card into a range).
 */
export function computeDatesForCalendarDrag(input: {
  card: Pick<Card, "start" | "target">;
  mode: CalendarDragMode;
  anchorDate: string;
  hoverDate: string;
}): { start: string | null; target: string | null } {
  const { card, mode, anchorDate, hoverDate } = input;

  if (mode === "schedule") {
    return { start: hoverDate, target: null };
  }

  if (mode === "move") {
    const delta = diffDays(anchorDate, hoverDate);
    if (delta === 0) return { start: card.start, target: card.target };
    return {
      start: card.start ? addDays(card.start, delta) : null,
      target: card.target ? addDays(card.target, delta) : null,
    };
  }

  if (mode === "resize-start") {
    if (card.target) {
      const nextStart = hoverDate <= card.target ? hoverDate : card.target;
      return { start: nextStart, target: card.target };
    }
    return { start: hoverDate, target: null };
  }

  // mode === "resize-end"
  if (card.start) {
    const nextTarget = hoverDate >= card.start ? hoverDate : card.start;
    return { start: card.start, target: nextTarget };
  }
  return { start: null, target: hoverDate };
}
