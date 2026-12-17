/**
 * Workout Mirror: read-only history of saved sessions. No React, no direct storage access.
 *
 * Sessions are read through `getMirrorSessions()` only (same key, same account scope, same newest-saved-first order).
 * Stored data is untrusted: an entry that is not structurally safe is SKIPPED and counted, never repaired, rewritten
 * or deleted, and nothing is ever written back. Counts are never invented: where a figure cannot be established from
 * the stored set values it is reported as unavailable (`null`) instead of a made-up number.
 */
import { MirrorSetData, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { EXERCISE_CATALOG } from './exerciseCatalog';
import { getMirrorSessions } from './mirrorStorage';
import { isLegacySet } from './reportMetrics';
import { isHoldExercise, resolveSetFinalReps, resolveSetHoldSeconds, toCount } from './repCount';

export interface MirrorHistoryItem {
  id: string;
  exerciseId: string;
  /** The name stored with the session. Never re-derived from the current catalog. */
  exerciseName: string;
  /**
   * ISO. The session's own date: `endedAt` when it is valid, otherwise the derived `startedAt`. It describes the
   * session, not the moment the record was written to storage (no storage-save time is recorded).
   */
  sessionDate: string;
  /** Active workout time in seconds (not wall-clock length). */
  activeSec: number;
  setCount: number;
  /** True only for a known static hold (Plank). */
  isHold: boolean;
  /** Exercise id is not in the current catalog, so repetition vs hold cannot be told apart. */
  exerciseKnown: boolean;
  /** Total final repetitions. null for holds, for an unknown exercise, or when a set's count cannot be established. */
  totalReps: number | null;
  /** Total hold seconds. null for repetition exercises, an unknown exercise, or when a set's time cannot be established. */
  totalHoldSeconds: number | null;
  /** Sets saved by an earlier version of the Mirror (no final count recorded). Their counts are not camera-verified. */
  legacySetCount: number;
  /**
   * The stored sets of this session, exactly as read (structurally checked, never copied or edited). Only for the
   * read-only detail view, which must read set figures through `readSavedSetFigures` and `readAttempts`.
   */
  sets: readonly MirrorSetData[];
}

export interface MirrorHistoryResult {
  /** Readable sessions, in storage order (newest saved first). */
  items: MirrorHistoryItem[];
  /** Stored entries that could not be displayed. They are left untouched in storage. */
  skippedCount: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isParseableDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

/** A raw stored count that can be trusted as it is: a finite number that is not negative. */
export const trustedCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;

const finiteOrNull = (value: number): number | null => (Number.isFinite(value) ? value : null);

/**
 * The trustworthy value of one set, or null. It walks the same fields in the same order as `resolveSetFinalReps`
 * (finalReps, then the legacy userAdjustedReps total, then detectedReps) or `resolveSetHoldSeconds` (holdSeconds, then
 * the legacy detectedReps), stops at the field those helpers would use, and trusts it only if the RAW value is valid.
 * Zero is a valid value and stays distinct from null (unavailable).
 */
export function trustedSetValue(set: Record<string, unknown>, hold: boolean): number | null {
  const chain = hold ? [set.holdSeconds, set.detectedReps] : [set.finalReps, set.userAdjustedReps, set.detectedReps];
  for (const raw of chain) {
    if (toCount(raw) !== null) return trustedCount(raw);
  }
  return null;
}

/** Reads one stored entry. Returns null when it is not safe to display. Never throws, never mutates the entry. */
function toHistoryItem(entry: unknown): MirrorHistoryItem | null {
  if (!isRecord(entry)) return null;
  const { id, exerciseId, exerciseName, startedAt, endedAt, totalDurationSec, sets } = entry;
  if (!isNonEmptyString(id) || !isNonEmptyString(exerciseId) || !isNonEmptyString(exerciseName)) return null;
  if (!Array.isArray(sets) || !sets.every(isRecord)) return null;
  if (!isParseableDate(startedAt)) return null;
  if (typeof totalDurationSec !== 'number' || !Number.isFinite(totalDurationSec) || totalDurationSec < 0) return null;

  const exerciseKnown = Object.prototype.hasOwnProperty.call(EXERCISE_CATALOG, exerciseId);
  const hold = exerciseKnown && isHoldExercise(exerciseId);
  const id_ = exerciseId as WorkoutMirrorExerciseId;
  const sessionDate = isParseableDate(endedAt) ? endedAt : startedAt;

  // A figure is only reported when EVERY set yields a trustworthy value. `toCount` floors and clamps (a stored -4
  // becomes 0, a stored 3.7 becomes 3), so on its own it can turn bad data into a plausible number. The check below
  // follows the exact field the resolve helpers would use for the set, and requires THAT raw value to be a finite,
  // non-negative number. Any other set makes the whole total unavailable instead of being counted as zero.
  let countable = exerciseKnown;
  let legacySetCount = 0;
  for (const raw of sets) {
    const set = raw as Record<string, unknown>;
    if (hold ? toCount(set.holdSeconds) === null : isLegacySet(set)) legacySetCount += 1;
    if (trustedSetValue(set, hold) === null) countable = false;
  }

  const setList = sets as Record<string, unknown>[];
  return {
    id,
    exerciseId,
    exerciseName,
    sessionDate,
    activeSec: totalDurationSec,
    setCount: sets.length,
    isHold: hold,
    exerciseKnown,
    totalReps: countable && !hold ? finiteOrNull(setList.reduce((sum, set) => sum + resolveSetFinalReps(set, id_), 0)) : null,
    totalHoldSeconds: countable && hold ? finiteOrNull(setList.reduce((sum, set) => sum + resolveSetHoldSeconds(set, id_), 0)) : null,
    legacySetCount,
    sets: setList as unknown as MirrorSetData[],
  };
}

/** Saved sessions that can be shown, plus how many stored entries had to be skipped. Read-only. */
export function readMirrorHistory(): MirrorHistoryResult {
  const stored: unknown[] = getMirrorSessions();
  const items: MirrorHistoryItem[] = [];
  let skippedCount = 0;
  for (const entry of stored) {
    let item: MirrorHistoryItem | null = null;
    try {
      item = toHistoryItem(entry);
    } catch {
      item = null; // a hostile value (getter, odd prototype) must never break the list
    }
    if (item) items.push(item);
    else skippedCount += 1;
  }
  return { items, skippedCount };
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function formatSessionDate(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? DATE_FORMAT.format(new Date(ms)) : 'Date unavailable';
}

export function formatActiveTime(totalSeconds: number): string {
  const whole = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(whole / 60)}m ${whole % 60}s`;
}

export interface SavedSetFigures {
  /** `unknown`: the exercise is not in the current catalog, so a count cannot be told from a hold. */
  kind: 'reps' | 'hold' | 'unknown';
  /** Saved by an earlier version: no separate camera count (reps) or no stored hold time (holds). */
  legacy: boolean;
  /** Raw camera count. null for legacy sets, unknown exercises and unusable values. */
  camera: number | null;
  /** Final minus camera, as the live report shows it. null unless both are trustworthy. */
  adjustment: number | null;
  /** Final repetitions. null when the stored value cannot be trusted. */
  final: number | null;
  /** Hold seconds for a static hold. null when the stored value cannot be trusted. */
  holdSeconds: number | null;
}

/**
 * One saved set's figures for display. Follows the same resolution order as the existing count helpers, but a value
 * that is missing, negative or not finite is reported as null ("Not recorded") and never clamped or turned into zero.
 */
export function readSavedSetFigures(
  set: MirrorSetData,
  item: Pick<MirrorHistoryItem, 'exerciseKnown' | 'isHold'>
): SavedSetFigures {
  if (!item.exerciseKnown) return { kind: 'unknown', legacy: false, camera: null, adjustment: null, final: null, holdSeconds: null };
  if (item.isHold) {
    return {
      kind: 'hold',
      legacy: toCount(set.holdSeconds) === null,
      camera: null,
      adjustment: null,
      final: null,
      holdSeconds: trustedSetValue(set as unknown as Record<string, unknown>, true),
    };
  }
  const legacy = isLegacySet(set);
  const final = trustedSetValue(set as unknown as Record<string, unknown>, false);
  const camera = legacy ? null : trustedCount(set.detectedReps);
  return {
    kind: 'reps',
    legacy,
    camera,
    adjustment: camera !== null && final !== null ? final - camera : null,
    final,
    holdSeconds: null,
  };
}
