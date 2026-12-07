import type { WorkoutDay, WorkoutPlan, WorkoutSession } from '../types';
import { dayKeyToLocalDate, formatDayKey, sessionDayKey } from './localDate';

/**
 * Workout selection helpers (U4-A): "Next Up", "Last done" and "Repeat last workout".
 *
 * Pure functions over the plans and sessions the app already stores. Nothing here reads or writes storage.
 *
 * How a completed session is tied to a routine day
 * - A session belongs to a routine day only when `session.planId === plan.id` AND `session.dayId` is the id
 *   of one of that plan's days. This is exactly what the existing start pathway writes.
 * - Anything else is ignored, never guessed: freestyle sessions (no planId/dayId), demo sessions (no planId),
 *   sessions from another routine, and sessions whose day no longer exists in the routine (edited or deleted).
 *   Names are never used to match, so a renamed or duplicated day cannot be confused with another one.
 * - Only `status === 'completed'` counts. In-progress and abandoned sessions are ignored.
 */

export type NextUpReason =
  /** No usable completed session in this routine: the first day. */
  | 'first'
  /** The day after the last completed one. */
  | 'next'
  /** The last completed day was the final one, so the routine starts over. */
  | 'cycled';

export interface NextUp {
  day: WorkoutDay;
  reason: NextUpReason;
  /** The most recent matching completed session (the one the suggestion is based on), or null. */
  basedOn: WorkoutSession | null;
}

/** Days in the routine's own order (`dayOrder`), keeping stored order for ties. */
export function orderedDays(plan: WorkoutPlan): WorkoutDay[] {
  return plan.days
    .map((day, index) => ({ day, index }))
    .sort((a, b) => (a.day.dayOrder ?? 0) - (b.day.dayOrder ?? 0) || a.index - b.index)
    .map((entry) => entry.day);
}

const validTime = (iso: string | undefined): number | null => {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

/** When the session happened: finish time, else start time, else the stored calendar day (UTC midnight). */
export function sessionTimeMs(session: WorkoutSession): number {
  const exact = validTime(session.endTime) ?? validTime(session.startTime);
  if (exact !== null) return exact;
  // Date-only fallback: the start of that LOCAL calendar day (never UTC midnight, which can be the day before).
  const fallback = sessionDayKey(session);
  const start = fallback ? dayKeyToLocalDate(fallback) : null;
  if (!start) return 0;
  start.setHours(0, 0, 0, 0);
  return start.getTime();
}

/** Newest first. Equal times keep their stored order reversed, so a later-saved session wins. */
const newestFirst = (sessions: WorkoutSession[]): WorkoutSession[] =>
  sessions
    .map((session, index) => ({ session, index }))
    .sort((a, b) => sessionTimeMs(b.session) - sessionTimeMs(a.session) || b.index - a.index)
    .map((entry) => entry.session);

/** Completed sessions that belong to a day of this routine, newest first. */
export function completedInPlan(sessions: WorkoutSession[], plan: WorkoutPlan): WorkoutSession[] {
  const dayIds = new Set(plan.days.map((d) => d.id));
  return newestFirst(
    sessions.filter(
      (s) => s.status === 'completed' && s.planId === plan.id && typeof s.dayId === 'string' && dayIds.has(s.dayId)
    )
  );
}

/** The most recent completed session of this routine (what "Repeat last workout" repeats), or null. */
export function lastCompletedInPlan(sessions: WorkoutSession[], plan: WorkoutPlan): WorkoutSession | null {
  return completedInPlan(sessions, plan)[0] ?? null;
}

/** Most recent completed session per day id of this routine. */
export function lastSessionByDay(sessions: WorkoutSession[], plan: WorkoutPlan): Record<string, WorkoutSession> {
  const out: Record<string, WorkoutSession> = {};
  for (const s of completedInPlan(sessions, plan)) {
    const id = s.dayId as string;
    if (!out[id]) out[id] = s; // newest first: the first one seen per day is the latest
  }
  return out;
}

/**
 * The day to suggest next, or null when the routine has no days.
 * Last completed day -> the following day in `dayOrder`; the final day -> the first; no history -> the first.
 */
export function suggestNextUp(sessions: WorkoutSession[], plan: WorkoutPlan | null | undefined): NextUp | null {
  if (!plan) return null;
  const days = orderedDays(plan);
  if (days.length === 0) return null;

  const last = lastCompletedInPlan(sessions, plan);
  if (!last) return { day: days[0], reason: 'first', basedOn: null };

  const index = days.findIndex((d) => d.id === last.dayId);
  if (index < 0) return { day: days[0], reason: 'first', basedOn: null }; // unreachable: filtered above
  if (index === days.length - 1) return { day: days[0], reason: 'cycled', basedOn: last };
  return { day: days[index + 1], reason: 'next', basedOn: last };
}

/**
 * Readable local date for a completed session ("3 Dec 2026"). Uses the real finish/start time so a late-night
 * session shows the day the person lived it; falls back to the stored calendar day when there is no usable time.
 */
export function formatSessionDate(session: WorkoutSession, locale?: string): string {
  // Same local day the History, Dashboard and Analytics group this session under (see getSessionDay).
  const day = sessionDayKey(session);
  if (day) return formatDayKey(day, locale);
  return session.date || '';
}
