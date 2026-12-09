/**
 * Workout Mirror: pure calculations behind the post-workout report. No React, no storage.
 *
 * All counts come from the single count model in `repCount.ts`; this file only decides how they are compared and
 * labelled, so the report never has to guess:
 *
 *   - a record WITHOUT `finalReps` is a legacy record (its total is resolved by the legacy rules, but it was not
 *     produced by the delta model, so it is never presented as a camera-verified count);
 *   - tracking quality is only reported where a camera count and a final count both exist and can be compared;
 *   - a target is only "reached" when the actual final count (or hold time) meets the target stored on that set.
 */
import { MirrorSetData, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import {
  isHoldExercise,
  resolveSetDetectedReps,
  resolveSetFinalReps,
  resolveSetHoldSeconds,
  toCount,
} from './repCount';

type ExerciseKey = WorkoutMirrorExerciseId | string | undefined;

/** A legacy record has no usable `finalReps`. A stored 0 is a real value, so it is NOT legacy. */
export function isLegacySet(set: Partial<Pick<MirrorSetData, 'finalReps'>>): boolean {
  return toCount(set.finalReps) === null;
}

export interface CountProvenance {
  /** Sets recorded with the final-count model: their raw camera count is known. */
  recordedSets: MirrorSetData[];
  /** Legacy sets: only a historical total exists. Their raw camera count is unavailable. */
  legacySets: MirrorSetData[];
  /** Raw camera count summed over recorded sets only. Never includes a legacy set, never invented. */
  detectedReps: number;
  /** Final count summed over recorded sets only. */
  recordedFinalReps: number;
  /** Final count over all sets, legacy included (their historical total, resolved by the legacy rules). */
  totalFinalReps: number;
}

export function splitCountProvenance(sets: MirrorSetData[], exerciseId: ExerciseKey): CountProvenance {
  const recordedSets = sets.filter((set) => !isLegacySet(set));
  const legacySets = sets.filter((set) => isLegacySet(set));
  const sum = (list: MirrorSetData[], pick: (set: MirrorSetData) => number) =>
    list.reduce((total, set) => total + pick(set), 0);
  return {
    recordedSets,
    legacySets,
    detectedReps: sum(recordedSets, (set) => resolveSetDetectedReps(set, exerciseId)),
    recordedFinalReps: sum(recordedSets, (set) => resolveSetFinalReps(set, exerciseId)),
    totalFinalReps: sum(sets, (set) => resolveSetFinalReps(set, exerciseId)),
  };
}

export type TrackingQuality =
  | { available: true; percent: number; adjusted: boolean; legacyExcluded: boolean }
  | { available: false; reason: 'hold' | 'legacy' | 'no-reps' };

/**
 * How closely the camera count agrees with the final count: min / max of the two, over recorded sets only, so a
 * correction in EITHER direction lowers it (it is never capped at 100 just because the user removed false reps).
 *
 * It is unavailable, never an invented percentage, for holds, for sessions made only of legacy records (no raw
 * camera count exists) and when both counts are zero (nothing to compare).
 */
export function computeTrackingQuality(sets: MirrorSetData[], exerciseId: ExerciseKey): TrackingQuality {
  if (isHoldExercise(exerciseId)) return { available: false, reason: 'hold' };
  const { recordedSets, legacySets, detectedReps, recordedFinalReps } = splitCountProvenance(sets, exerciseId);
  if (recordedSets.length === 0) return { available: false, reason: 'legacy' };
  const larger = Math.max(detectedReps, recordedFinalReps);
  if (larger === 0) return { available: false, reason: 'no-reps' };
  return {
    available: true,
    percent: Math.round((Math.min(detectedReps, recordedFinalReps) / larger) * 100),
    adjusted: detectedReps !== recordedFinalReps,
    legacyExcluded: legacySets.length > 0,
  };
}

export interface TargetOutcome {
  kind: 'reps' | 'hold';
  /** Sets that carry a usable target (greater than zero). */
  evaluated: number;
  /** Of those, sets whose actual final count (or hold seconds) meets the target. */
  reached: number;
}

/**
 * Compares each set's actual result with the target stored on that same set. A set without a stored target is not
 * evaluated, and no default target is invented. Holds are judged by hold seconds, never by repetitions.
 */
export function evaluateTargets(sets: MirrorSetData[], exerciseId: ExerciseKey): TargetOutcome {
  const hold = isHoldExercise(exerciseId);
  let evaluated = 0;
  let reached = 0;
  for (const set of sets) {
    const target = toCount(hold ? set.targetDurationSec : set.targetReps);
    if (target === null || target <= 0) continue;
    evaluated += 1;
    const actual = hold ? resolveSetHoldSeconds(set, exerciseId) : resolveSetFinalReps(set, exerciseId);
    if (actual >= target) reached += 1;
  }
  return { kind: hold ? 'hold' : 'reps', evaluated, reached };
}

export function describeTargetOutcome(outcome: TargetOutcome): string {
  const subject = outcome.kind === 'hold' ? 'Hold target' : 'Target';
  if (outcome.evaluated === 0) return 'No target set';
  if (outcome.evaluated === 1) return outcome.reached === 1 ? `${subject} reached` : `${subject} not reached`;
  if (outcome.reached === outcome.evaluated) return `${subject} reached in all ${outcome.evaluated} sets`;
  if (outcome.reached === 0) return `${subject} not reached in any set`;
  return `${subject} reached in ${outcome.reached} of ${outcome.evaluated} sets`;
}
