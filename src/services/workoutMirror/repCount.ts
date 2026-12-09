/**
 * Workout Mirror: the one place that defines how a set's repetition counts relate to each other.
 *
 *   detectedReps      raw engine count, never edited by the user
 *   userAdjustedReps  the user's correction, a DELTA
 *   finalReps         max(0, detectedReps + userAdjustedReps)
 *
 * Static holds (Plank) are not repetitions: their time is `holdSeconds` and their rep fields are 0.
 *
 * LEGACY records (saved before `finalReps` existed) stored the final total in `userAdjustedReps` and a possibly
 * inflated detected count. They are not rewritten: a missing `finalReps` is what marks them, and they resolve to the
 * total the user saw (`userAdjustedReps`) when that is a valid number, otherwise to `detectedReps`. Zero is a valid value.
 */
import { MirrorSetData, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { EXERCISE_CATALOG } from './exerciseCatalog';

/** A usable count: a finite number, floored, never negative. Anything else (undefined, null, NaN, a string) is "missing". */
export function toCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.floor(value));
}

/** The authoritative final-count calculation. */
export function computeFinalReps(detectedReps: number, adjustment: number): number {
  const detected = toCount(detectedReps) ?? 0;
  const delta = Number.isFinite(adjustment) ? Math.trunc(adjustment) : 0;
  return Math.max(0, detected + delta);
}

/**
 * The new adjustment after a +1 / -1 press. It is clamped so the final count cannot go below zero, which keeps
 * repeated presses predictable (pressing -4 on a count of 3 lands on 0, and one + then gives 1, not 0).
 */
export function applyRepAdjustment(detectedReps: number, adjustment: number, delta: number): number {
  const detected = toCount(detectedReps) ?? 0;
  const next = (Number.isFinite(adjustment) ? Math.trunc(adjustment) : 0) + Math.trunc(delta);
  return Math.max(-detected, next);
}

export function isHoldExercise(exerciseId: WorkoutMirrorExerciseId | string | undefined): boolean {
  return Boolean(exerciseId && (EXERCISE_CATALOG as Record<string, { isStaticHold?: boolean } | undefined>)[exerciseId]?.isStaticHold);
}

type SetLike = Partial<Pick<MirrorSetData, 'detectedReps' | 'userAdjustedReps' | 'finalReps' | 'holdSeconds'>>;

/** The final repetition count of a stored or fresh set. 0 for holds. Missing values are not treated as zero by accident. */
export function resolveSetFinalReps(set: SetLike, exerciseId?: WorkoutMirrorExerciseId | string): number {
  if (isHoldExercise(exerciseId)) return 0;
  const stored = toCount(set.finalReps);
  if (stored !== null) return stored; // new record: authoritative, zero included
  const legacyTotal = toCount(set.userAdjustedReps); // legacy record: this field held the final total
  if (legacyTotal !== null) return legacyTotal;
  return toCount(set.detectedReps) ?? 0;
}

/** Raw camera count of a set (0 for holds, whose time is not repetitions). */
export function resolveSetDetectedReps(set: SetLike, exerciseId?: WorkoutMirrorExerciseId | string): number {
  if (isHoldExercise(exerciseId)) return 0;
  return toCount(set.detectedReps) ?? 0;
}

/** Good-form hold seconds of a set. Legacy Plank records kept the seconds in `detectedReps`. 0 for repetition exercises. */
export function resolveSetHoldSeconds(set: SetLike, exerciseId?: WorkoutMirrorExerciseId | string): number {
  if (!isHoldExercise(exerciseId)) return 0;
  const stored = toCount(set.holdSeconds);
  if (stored !== null) return stored;
  return toCount(set.detectedReps) ?? 0;
}

export function sumFinalReps(sets: SetLike[], exerciseId?: WorkoutMirrorExerciseId | string): number {
  return sets.reduce((sum, set) => sum + resolveSetFinalReps(set, exerciseId), 0);
}

export function sumDetectedReps(sets: SetLike[], exerciseId?: WorkoutMirrorExerciseId | string): number {
  return sets.reduce((sum, set) => sum + resolveSetDetectedReps(set, exerciseId), 0);
}

export function sumHoldSeconds(sets: SetLike[], exerciseId?: WorkoutMirrorExerciseId | string): number {
  return sets.reduce((sum, set) => sum + resolveSetHoldSeconds(set, exerciseId), 0);
}

/**
 * Thrown by the Mirror container when it refuses a set at its own boundary (a repetition set whose resolved final
 * count is zero). It carries a user-facing message, and it travels the existing "set could not be recorded" path:
 * the live view catches it, releases its completion guard and shows the message instead of a generic one.
 */
export class MirrorSetRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MirrorSetRejectedError';
    Object.setPrototypeOf(this, MirrorSetRejectedError.prototype);
  }
}

export const ZERO_REP_SET_REJECTED_MESSAGE =
  'At least one repetition is required to complete a set. Use + to correct the count, or discard this set.';
