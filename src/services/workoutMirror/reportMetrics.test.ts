import { describe, it, expect } from 'vitest';
import {
  computeTrackingQuality,
  describeTargetOutcome,
  evaluateTargets,
  isLegacySet,
  splitCountProvenance,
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
  it('words each outcome from the real counts', () => {
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 0, reached: 0 })).toBe('No target set');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 1, reached: 1 })).toBe('Target reached');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 1, reached: 0 })).toBe('Target not reached');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 3, reached: 3 })).toBe('Target reached in all 3 sets');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 3, reached: 0 })).toBe('Target not reached in any set');
    expect(describeTargetOutcome({ kind: 'reps', evaluated: 3, reached: 2 })).toBe('Target reached in 2 of 3 sets');
    expect(describeTargetOutcome({ kind: 'hold', evaluated: 1, reached: 1 })).toBe('Hold target reached');
  });
});
