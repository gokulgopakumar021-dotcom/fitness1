import { describe, it, expect } from 'vitest';
import {
  computeTrackingQuality,
  describeCorrections,
  describeTargetOutcome,
  evaluateTargets,
  isLegacySet,
  splitCountProvenance,
  summarizeCorrections,
} from './reportMetrics';
import type { MirrorSetData } from '../../types/workoutMirror';

const base = { activeDurationSec: 20, averageFormScore: 90, reps: [], observationsSummary: {} };
const fresh = (detected: number, adj: number, over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  ...base,
  setNumber: 1,
  detectedReps: detected,
  userAdjustedReps: adj,
  finalReps: Math.max(0, detected + adj),
  ...over,
});
const legacy = (detected: number, total: number, over: Partial<MirrorSetData> = {}) =>
  ({ ...base, setNumber: 1, detectedReps: detected, userAdjustedReps: total, ...over }) as MirrorSetData;

describe('isLegacySet', () => {
  it('a record without finalReps is legacy; a stored zero is not', () => {
    expect(isLegacySet(legacy(5, 5))).toBe(true);
    expect(isLegacySet(fresh(3, -3))).toBe(false);
    expect(isLegacySet({ finalReps: 0 })).toBe(false);
    expect(isLegacySet({ finalReps: null as unknown as number })).toBe(true);
  });
});

describe('splitCountProvenance', () => {
  it('keeps the raw camera count to recorded sets only and never invents one for legacy sets', () => {
    const p = splitCountProvenance([fresh(3, 1), legacy(99, 10)], 'squat');
    expect(p.detectedReps).toBe(3);
    expect(p.recordedFinalReps).toBe(4);
    expect(p.totalFinalReps).toBe(14);
    expect(p.legacySets).toHaveLength(1);
  });
  it('a legacy-only list has no raw camera count', () => {
    expect(splitCountProvenance([legacy(12, 12)], 'squat').detectedReps).toBe(0);
  });
});

describe('computeTrackingQuality', () => {
  it('both counts zero is unavailable, never 100%', () => {
    expect(computeTrackingQuality([fresh(0, 0)], 'squat')).toEqual({ available: false, reason: 'no-reps' });
  });
  it('an unadjusted set is 100% with no correction flagged', () => {
    expect(computeTrackingQuality([fresh(10, 0)], 'squat')).toMatchObject({ available: true, percent: 100, adjusted: false });
  });
  it('a final count above the camera count lowers it and is flagged as adjusted', () => {
    expect(computeTrackingQuality([fresh(3, 1)], 'squat')).toMatchObject({ available: true, percent: 75, adjusted: true });
  });
  it('a final count below the camera count is NOT capped at 100', () => {
    expect(computeTrackingQuality([fresh(10, -2)], 'squat')).toMatchObject({ available: true, percent: 80, adjusted: true });
  });
  it('a count corrected to zero is 0%, not 100%', () => {
    expect(computeTrackingQuality([fresh(3, -3)], 'squat')).toMatchObject({ available: true, percent: 0 });
  });
  it('legacy-only sessions are unavailable', () => {
    expect(computeTrackingQuality([legacy(12, 12)], 'squat')).toEqual({ available: false, reason: 'legacy' });
  });
  it('legacy sets are excluded from a mixed session and that is flagged', () => {
    expect(computeTrackingQuality([fresh(4, 0), legacy(50, 8)], 'squat')).toMatchObject({
      available: true,
      percent: 100,
      legacyExcluded: true,
    });
  });
  it('holds are not applicable', () => {
    expect(computeTrackingQuality([fresh(0, 0, { holdSeconds: 40 })], 'plank')).toEqual({ available: false, reason: 'hold' });
  });
});

describe('evaluateTargets', () => {
  it('reached when the final count meets the set target, using the corrected count not the raw one', () => {
    // raw 8 would miss a target of 10, the corrected 10 reaches it
    expect(evaluateTargets([fresh(8, 2, { targetReps: 10 })], 'squat')).toEqual({ kind: 'reps', evaluated: 1, reached: 1 });
    // raw 12 would reach 10, the corrected 9 does not
    expect(evaluateTargets([fresh(12, -3, { targetReps: 10 })], 'squat')).toEqual({ kind: 'reps', evaluated: 1, reached: 0 });
  });
  it('a set with no stored target is not evaluated and no default is invented', () => {
    expect(evaluateTargets([fresh(5, 0)], 'squat')).toEqual({ kind: 'reps', evaluated: 0, reached: 0 });
    expect(evaluateTargets([fresh(5, 0, { targetReps: 0 })], 'squat').evaluated).toBe(0);
  });
  it('a stored zero final count never reaches a target', () => {
    expect(evaluateTargets([fresh(2, -2, { targetReps: 10 })], 'squat').reached).toBe(0);
  });
  it('legacy sets are judged by their resolved historical total', () => {
    expect(evaluateTargets([legacy(30, 10, { targetReps: 10 })], 'squat').reached).toBe(1);
  });
  it('holds use hold seconds and the duration target, never repetitions', () => {
    const hold = (sec: number, target: number) => fresh(0, 0, { holdSeconds: sec, targetDurationSec: target, targetReps: 1 });
    expect(evaluateTargets([hold(45, 45)], 'plank')).toEqual({ kind: 'hold', evaluated: 1, reached: 1 });
    expect(evaluateTargets([hold(30, 45)], 'plank')).toEqual({ kind: 'hold', evaluated: 1, reached: 0 });
  });
});

describe('describeTargetOutcome', () => {
  it('words each outcome from the real counts, naming targeted sets as the denominator', () => {
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 0, reached: 0 })).toBe('No target set');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 1, reached: 1 })).toBe('Target reached');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 1, reached: 0 })).toBe('Target not reached');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 2, reached: 2 })).toBe('Target reached in all 2 targeted sets');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 3, reached: 0 })).toBe('Target not reached in any targeted set');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 2, reached: 1 })).toBe('Target reached in 1 of 2 targeted sets');
    expect(describeTargetOutcome({ kind: 'hold', evaluated: 1, reached: 1 })).toBe('Hold target reached');
    expect(describeTargetOutcome({ kind: 'hold', evaluated: 2, reached: 1 })).toBe('Hold target reached in 1 of 2 targeted sets');
  });
});

describe('targets across sets where only some have a target', () => {
  const caption = (sets: MirrorSetData[], id = 'squat') => describeTargetOutcome(evaluateTargets(sets, id));
  it('all targeted sets reached: untargeted sets are not in the denominator', () => {
    const sets = [fresh(10, 0, { targetReps: 10 }), fresh(3, 0, { setNumber: 2 }), fresh(12, 0, { setNumber: 3, targetReps: 10 })];
    expect(evaluateTargets(sets, 'squat')).toMatchObject({ evaluated: 2, reached: 2 });
    expect(caption(sets)).toBe('Target reached in all 2 targeted sets');
  });
  it('some targeted sets reached', () => {
    const sets = [fresh(10, 0, { targetReps: 10 }), fresh(3, 0, { setNumber: 2 }), fresh(4, 0, { setNumber: 3, targetReps: 10 })];
    expect(caption(sets)).toBe('Target reached in 1 of 2 targeted sets');
  });
  it('no targeted set reached', () => {
    const sets = [fresh(5, 0, { targetReps: 10 }), fresh(15, 0, { setNumber: 2 }), fresh(6, 0, { setNumber: 3, targetReps: 10 })];
    expect(caption(sets)).toBe('Target not reached in any targeted set');
  });
  it('a single targeted set among untargeted ones keeps the single wording', () => {
    expect(caption([fresh(10, 0, { targetReps: 10 }), fresh(3, 0, { setNumber: 2 })])).toBe('Target reached');
  });
  it('no set has a target', () => {
    expect(caption([fresh(10, 0), fresh(3, 0, { setNumber: 2 })])).toBe('No target set');
  });
  it('Plank duration targets with mixed missing targets', () => {
    const hold = (sec: number, target?: number, n = 1) =>
      fresh(0, 0, { setNumber: n, holdSeconds: sec, ...(target === undefined ? {} : { targetDurationSec: target }) });
    expect(caption([hold(45, 45), hold(10, undefined, 2), hold(50, 45, 3)], 'plank')).toBe('Hold target reached in all 2 targeted sets');
    expect(caption([hold(45, 45), hold(10, undefined, 2), hold(20, 45, 3)], 'plank')).toBe('Hold target reached in 1 of 2 targeted sets');
    expect(caption([hold(20, 45), hold(10, undefined, 2), hold(30, 45, 3)], 'plank')).toBe('Hold target not reached in any targeted set');
    expect(caption([hold(45), hold(10, undefined, 2)], 'plank')).toBe('No target set');
  });
});

describe('per-set tracking quality (no cancellation across sets)', () => {
  /** The old calculation: min/max of the summed totals. Kept here only to prove the new result differs. */
  const oldAggregate = (sets: MirrorSetData[]) => {
    const cam = sets.reduce((t, x) => t + x.detectedReps, 0);
    const fin = sets.reduce((t, x) => t + (x.finalReps ?? 0), 0);
    return Math.round((Math.min(cam, fin) / Math.max(cam, fin)) * 100);
  };

  it('1. two sets corrected in opposite directions are not 100% and are flagged as adjusted', () => {
    const sets = [fresh(10, -2), fresh(8, 2, { setNumber: 2 })]; // camera 18, final 18 in total
    expect(oldAggregate(sets)).toBe(100); // the bug this fixes
    // per set: min 8 + 8 = 16, max 10 + 10 = 20
    expect(computeTrackingQuality(sets, 'squat')).toMatchObject({
      available: true,
      percent: 80,
      adjusted: true,
      adjustedSets: 2,
      comparedSets: 2,
    });
  });

  it('2. several sets where only one is adjusted', () => {
    const sets = [fresh(10, 0), fresh(8, 2, { setNumber: 2 }), fresh(12, 0, { setNumber: 3 })];
    // min 10 + 8 + 12 = 30, max 10 + 10 + 12 = 32
    expect(computeTrackingQuality(sets, 'squat')).toMatchObject({
      available: true,
      percent: 94,
      adjusted: true,
      adjustedSets: 1,
      comparedSets: 3,
    });
  });

  it('3. several unadjusted sets are 100% with no corrections', () => {
    const sets = [fresh(10, 0), fresh(8, 0, { setNumber: 2 }), fresh(12, 0, { setNumber: 3 })];
    expect(computeTrackingQuality(sets, 'squat')).toMatchObject({ available: true, percent: 100, adjusted: false, adjustedSets: 0 });
  });

  it('4. mixed legacy and new sets: legacy sets are excluded from the calculation and the adjustment check', () => {
    const sets = [fresh(10, -2), legacy(99, 3, { setNumber: 2 }), fresh(8, 2, { setNumber: 3 })];
    expect(computeTrackingQuality(sets, 'squat')).toMatchObject({
      available: true,
      percent: 80,
      adjusted: true,
      adjustedSets: 2,
      comparedSets: 2,
      legacyExcluded: true,
    });
    // an unadjusted new set next to a legacy set stays unadjusted: the legacy set cannot flag it
    expect(computeTrackingQuality([fresh(6, 0), legacy(1, 40, { setNumber: 2 })], 'squat')).toMatchObject({ percent: 100, adjusted: false });
  });

  it('5. zero-count handling', () => {
    // every set zero versus zero: nothing to compare
    expect(computeTrackingQuality([fresh(0, 0), fresh(0, 0, { setNumber: 2 })], 'squat')).toEqual({ available: false, reason: 'no-reps' });
    // a zero-versus-zero set does not dilute or inflate a comparable one
    expect(computeTrackingQuality([fresh(0, 0), fresh(10, -5, { setNumber: 2 })], 'squat')).toMatchObject({ percent: 50, adjusted: true });
    // corrected from 3 to 0 and from 0 to 3 across two sets: 0% agreement, never 100%
    expect(computeTrackingQuality([fresh(3, -3), fresh(0, 3, { setNumber: 2 })], 'squat')).toMatchObject({ percent: 0, adjusted: true });
  });

  it('6. the per-set aggregate differs from the old aggregate-total calculation', () => {
    const sets = [fresh(10, 3), fresh(10, -3, { setNumber: 2 }), fresh(5, 0, { setNumber: 3 })];
    // totals: camera 25, final 25 -> old 100. per set: min 10+7+5 = 22, max 13+10+5 = 28 -> 79
    expect(oldAggregate(sets)).toBe(100);
    expect(computeTrackingQuality(sets, 'squat')).toMatchObject({ percent: 79 });
  });

  it('legacy-only, holds and a single set keep their previous behaviour', () => {
    expect(computeTrackingQuality([legacy(12, 12)], 'squat')).toEqual({ available: false, reason: 'legacy' });
    expect(computeTrackingQuality([fresh(0, 0, { holdSeconds: 40 })], 'plank')).toEqual({ available: false, reason: 'hold' });
    expect(computeTrackingQuality([fresh(3, 1)], 'squat')).toMatchObject({ percent: 75, adjusted: true, comparedSets: 1 });
  });
});

describe('summarizeCorrections and describeCorrections', () => {
  it('opposite corrections across sets are counted per set, not netted to zero', () => {
    const summary = summarizeCorrections([fresh(10, -2), fresh(8, 2, { setNumber: 2 })], 'squat');
    expect(summary).toMatchObject({ comparedSets: 2, adjustedSets: 2, netDelta: 0 });
    const text = describeCorrections(summary);
    expect(text).toBe('Adjusted by you in 2 of 2 sets');
    expect(text).not.toContain('+0');
    expect(text).not.toContain('(0)');
  });
  it('a single adjusted set keeps its own signed change', () => {
    expect(describeCorrections(summarizeCorrections([fresh(3, 2)], 'squat'))).toBe('Adjusted by you (+2)');
    expect(describeCorrections(summarizeCorrections([fresh(3, -3)], 'squat'))).toBe('Adjusted by you (-3)');
    expect(describeCorrections(summarizeCorrections([fresh(5, 0), fresh(8, 2, { setNumber: 2 })], 'squat'))).toBe(
      'Adjusted by you in 1 of 2 sets (+2)'
    );
  });
  it('no corrections, holds and legacy-only sessions produce no note', () => {
    expect(describeCorrections(summarizeCorrections([fresh(5, 0), fresh(6, 0, { setNumber: 2 })], 'squat'))).toBeNull();
    expect(describeCorrections(summarizeCorrections([fresh(0, 0, { holdSeconds: 30 })], 'plank'))).toBeNull();
    expect(describeCorrections(summarizeCorrections([legacy(9, 9)], 'squat'))).toBeNull();
  });
});
