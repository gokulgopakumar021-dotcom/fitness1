import type { WorkoutSession } from '../types';

/**
 * Shared local-calendar-day helpers (U6-B).
 *
 * Two different things are kept apart on purpose:
 *  - an INSTANT is a moment (an ISO timestamp such as startTime/endTime). It is stored as-is.
 *  - a DAY KEY is a 'YYYY-MM-DD' string naming a LOCAL calendar day (nutrition log, sleep log, body metric,
 *    the day a workout belongs to). It is never a moment and is never parsed with `new Date('YYYY-MM-DD')`,
 *    which would read it as UTC midnight and can shift it by a day.
 *
 * Calendar arithmetic runs on whole-day numbers (days since 1970-01-01 of the key's own Y/M/D), so it is
 * independent of the host timezone and of daylight-saving changes. No 24-hour millisecond maths on local times.
 */

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000; // only ever applied to UTC day numbers, which have no DST

/** True for a real calendar date in 'YYYY-MM-DD' form (rejects e.g. 2026-02-31). */
export function isValidDayKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DAY_KEY_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** Whole days since 1970-01-01 for a valid day key. Throws RangeError for an invalid key. */
export function dayNumber(key: string): number {
  const m = DAY_KEY_RE.exec(key);
  if (!m || !isValidDayKey(key)) throw new RangeError(`Invalid day key: ${key}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY;
}

export function dayKeyFromNumber(n: number): string {
  return new Date(n * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Add (or, when negative, subtract) whole calendar days. Throws RangeError for an invalid key. */
export function addDays(key: string, days: number): string {
  return dayKeyFromNumber(dayNumber(key) + days);
}

/** Like addDays but returns null instead of throwing for an invalid key. */
export function safeAddDays(key: unknown, days: number): string | null {
  return isValidDayKey(key) ? addDays(key, days) : null;
}

/** Calendar days from `from` to `to` (positive when `to` is later). Null when either key is invalid. */
export function diffDays(from: unknown, to: unknown): number | null {
  if (!isValidDayKey(from) || !isValidDayKey(to)) return null;
  return dayNumber(to) - dayNumber(from);
}

/** Orders day keys chronologically. Valid keys sort before invalid ones; invalid keys compare equal. */
export function compareDayKeys(a: unknown, b: unknown): number {
  const va = isValidDayKey(a);
  const vb = isValidDayKey(b);
  if (va && vb) return dayNumber(a) - dayNumber(b);
  if (va) return -1;
  if (vb) return 1;
  return 0;
}

/** Inclusive list of day keys from `start` to `end`. Empty for an invalid or reversed range. */
export function dayRange(start: unknown, end: unknown): string[] {
  const span = diffDays(start, end);
  if (span === null || span < 0) return [];
  const first = dayNumber(start as string);
  return Array.from({ length: span + 1 }, (_, i) => dayKeyFromNumber(first + i));
}

/** The LOCAL calendar day of an instant, or null for an invalid Date. */
export function localDayKey(date: Date): string | null {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Today's LOCAL calendar day. `now` is injectable so tests never depend on the machine's clock. */
export function todayKey(now: Date = new Date()): string {
  return localDayKey(now) ?? (localDayKey(new Date()) as string);
}

/**
 * The local day of an instant given as an ISO string, epoch milliseconds or a Date. Returns null for
 * anything unusable. A bare 'YYYY-MM-DD' string is a date, not an instant, so it is rejected here rather
 * than silently read as UTC midnight.
 */
export function dayKeyFromInstant(value: unknown): string | null {
  if (value instanceof Date) return localDayKey(value);
  if (typeof value === 'number') return Number.isFinite(value) ? localDayKey(new Date(value)) : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || DAY_KEY_RE.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? localDayKey(new Date(ms)) : null;
}

/**
 * A Date for a day key at LOCAL noon, for display and for local calendar widgets. Noon (not midnight) so a
 * zone whose clock skips midnight on a DST day still lands on the right calendar day. Null if invalid.
 */
export function dayKeyToLocalDate(key: unknown): Date | null {
  if (!isValidDayKey(key)) return null;
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

/** Monday of the week containing the day (the Monday-start rule Home already used). Null if invalid. */
export function weekStartKey(key: unknown): string | null {
  if (!isValidDayKey(key)) return null;
  const n = dayNumber(key);
  const dow = new Date(n * MS_PER_DAY).getUTCDay(); // 0 = Sunday, from the key's own Y/M/D
  return dayKeyFromNumber(n - (dow === 0 ? 6 : dow - 1));
}

/** 'YYYY-MM' for a day key, or null. */
export function monthKeyOf(key: unknown): string | null {
  return isValidDayKey(key) ? key.slice(0, 7) : null;
}

export function daysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

/** Readable date for a day key ("3 Dec 2026"). Falls back to the raw text, or '' when there is none. */
export function formatDayKey(
  key: unknown,
  locale?: string,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
): string {
  const date = dayKeyToLocalDate(key);
  if (!date) return typeof key === 'string' ? key : '';
  return date.toLocaleDateString(locale, options);
}

export type DayPrecision = 'start-time' | 'date-only';

export interface SessionDay {
  /** Local calendar day, 'YYYY-MM-DD'. */
  day: string;
  /**
   * 'start-time': derived from the session's start instant (local day).
   * 'date-only': fell back to the stored date-only value, which for sessions saved before U6-B is a UTC day
   * and may therefore be a day off for people far from UTC.
   */
  precision: DayPrecision;
}

/**
 * Establishes the local calendar day a session belongs to, without rewriting anything.
 *
 * Prefers `startTime`: it is a real instant, and its LOCAL day is the day the person lived. The stored date-only
 * `date` is stamped at the same moment but, for sessions saved before U6-B, it is the UTC day, which is a day
 * off for part of every day outside UTC. When `startTime` is missing or unusable the stored date is used as
 * written (precision 'date-only'); it is never reinterpreted or guessed. Returns null when neither is usable.
 */
export function getSessionDay(
  session: Pick<WorkoutSession, 'startTime' | 'date'> & { originalStartTime?: string }
): SessionDay | null {
  // The original start (when Resume / Reset Timer has moved the clock anchor) decides the day, so a reset after
  // midnight cannot move the workout to another day.
  const start = dayKeyFromInstant(session?.originalStartTime) ? session.originalStartTime : session?.startTime;
  const fromStart = dayKeyFromInstant(start);
  if (fromStart) return { day: fromStart, precision: 'start-time' };
  if (isValidDayKey(session?.date)) return { day: session.date, precision: 'date-only' };
  if (typeof start === 'string' && isValidDayKey(start)) return { day: start, precision: 'date-only' };
  return null;
}

/** The session's local day key, or null when it cannot be determined. */
export function sessionDayKey(
  session: Pick<WorkoutSession, 'startTime' | 'date'> & { originalStartTime?: string }
): string | null {
  return getSessionDay(session)?.day ?? null;
}

/**
 * The real moment a session started, in epoch ms: `originalStartTime` when present and usable, else `startTime`.
 * Null when neither is a usable instant (a date-only value is never read as an instant).
 */
export function sessionStartInstantMs(session: Pick<WorkoutSession, 'startTime'> & { originalStartTime?: string }): number | null {
  return instantMs(session?.originalStartTime) ?? instantMs(session?.startTime);
}

const instantMs = (value: unknown): number | null => {
  if (typeof value !== 'string' || value.length === 0 || DAY_KEY_RE.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};

/**
 * Oldest-first ordering of sessions: by local day, then by start instant within a day. Sessions with no
 * usable day sort first (they cannot be placed). Equal sessions compare 0, so a stable sort keeps stored order.
 */
export function compareSessionsChronologically(
  a: Pick<WorkoutSession, 'startTime' | 'date'> & { originalStartTime?: string },
  b: Pick<WorkoutSession, 'startTime' | 'date'> & { originalStartTime?: string }
): number {
  const da = sessionDayKey(a);
  const db = sessionDayKey(b);
  if (da !== db) {
    if (da === null) return -1;
    if (db === null) return 1;
    return dayNumber(da) - dayNumber(db);
  }
  const sa = sessionStartInstantMs(a);
  const sb = sessionStartInstantMs(b);
  if (sa !== null && sb !== null) return sa - sb;
  return 0;
}
