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

export interface CorrectionSummary {
  /** New (non-legacy) repetition sets that can be compared: their raw camera count is known. */
  comparedSets: number;
  /** Of those, sets where the camera count and the final count differ. Decided per set, so corrections never cancel. */
  adjustedSets: number;
  /** Final minus camera over compared sets. Only meaningful to show when exactly one set was adjusted. */
  netDelta: number;
  /** Legacy sets left out of the comparison. */
  legacySets: number;
}

/** Per-set comparison of the camera count with the final count, over new sets only. Holds compare nothing. */
export function summarizeCorrections(sets: MirrorSetData[], exerciseId: ExerciseKey): CorrectionSummary {
  const legacySets = sets.filter((set) => isLegacySet(set)).length;
  if (isHoldExercise(exerciseId)) return { comparedSets: 0, adjustedSets: 0, netDelta: 0, legacySets };
  const recorded = sets.filter((set) => !isLegacySet(set));
  let adjustedSets = 0;
  let netDelta = 0;
  for (const set of recorded) {
    const camera = resolveSetDetectedReps(set, exerciseId);
    const final = resolveSetFinalReps(set, exerciseId);
    if (camera !== final) adjustedSets += 1;
    netDelta += final - camera;
  }
  return { comparedSets: recorded.length, adjustedSets, netDelta, legacySets };
}

/**
 * Wording for the corrections the user made. One adjusted set may show its own change; several adjusted sets never
 * show a net number, because opposite corrections in different sets would cancel into a misleading "+0".
 */
export function describeCorrections(summary: CorrectionSummary): string | null {
  const { comparedSets, adjustedSets, netDelta } = summary;
  if (adjustedSets === 0) return null;
  const signed = `${netDelta > 0 ? '+' : ''}${netDelta}`;
  if (comparedSets <= 1) return `Adjusted by you (${signed})`;
  if (adjustedSets === 1) return `Adjusted by you in 1 of ${comparedSets} sets (${signed})`;
  return `Adjusted by you in ${adjustedSets} of ${comparedSets} sets`;
}

export type TrackingQuality =
  | {
      available: true;
      percent: number;
      adjusted: boolean;
      adjustedSets: number;
      comparedSets: number;
      legacyExcluded: boolean;
    }
  | { available: false; reason: 'hold' | 'legacy' | 'no-reps' };

/**
 * How closely the camera count agrees with the final count, compared PER SET and then aggregated without
 * cancellation:  sum(min(camera_i, final_i)) / sum(max(camera_i, final_i)).
 *
 * Comparing summed totals would let opposite corrections cancel (camera 10 / final 8 and camera 8 / final 10 are
 * 18 and 18, a false 100%). Per set, a correction in either direction always lowers the result. `adjusted` is true
 * when at least one individual set differs.
 *
 * Legacy sets are excluded. It is unavailable, never an invented percentage, for holds, for sessions made only of
 * legacy records (no raw camera count exists) and when every compared set is zero versus zero.
 */
export function computeTrackingQuality(sets: MirrorSetData[], exerciseId: ExerciseKey): TrackingQuality {
  if (isHoldExercise(exerciseId)) return { available: false, reason: 'hold' };
  const recorded = sets.filter((set) => !isLegacySet(set));
  if (recorded.length === 0) return { available: false, reason: 'legacy' };
  let agreed = 0;
  let larger = 0;
  for (const set of recorded) {
    const camera = resolveSetDetectedReps(set, exerciseId);
    const final = resolveSetFinalReps(set, exerciseId);
    agreed += Math.min(camera, final);
    larger += Math.max(camera, final);
  }
  if (larger === 0) return { available: false, reason: 'no-reps' };
  const summary = summarizeCorrections(sets, exerciseId);
  return {
    available: true,
    percent: Math.round((agreed / larger) * 100),
    adjusted: summary.adjustedSets > 0,
    adjustedSets: summary.adjustedSets,
    comparedSets: summary.comparedSets,
    legacyExcluded: summary.legacySets > 0,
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
  // The denominator is the sets that carry a target, not every set in the workout.
  if (outcome.reached === outcome.evaluated) return `${subject} reached in all ${outcome.evaluated} targeted sets`;
  if (outcome.reached === 0) return `${subject} not reached in any targeted set`;
  return `${subject} reached in ${outcome.reached} of ${outcome.evaluated} targeted sets`;
}
