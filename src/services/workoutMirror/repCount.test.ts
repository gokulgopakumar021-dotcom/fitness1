import { describe, it, expect } from 'vitest';
import {
  applyRepAdjustment,
  computeFinalReps,
  resolveSetDetectedReps,
  resolveSetFinalReps,
  resolveSetHoldSeconds,
  sumFinalReps,
  sumHoldSeconds,
  toCount,
} from './repCount';

/** Replays +/- presses the way LiveMirrorView does: the adjustment is a delta clamped against the detected count. */
function press(detected: number, presses: number[]) {
  let adjustment = 0;
  for (const d of presses) adjustment = applyRepAdjustment(detected, adjustment, d);
  return { adjustment, final: computeFinalReps(detected, adjustment) };
}

describe('final count model', () => {
  it('detect 3, +1 gives 4', () => expect(press(3, [1]).final).toBe(4));
  it('detect 3, -1 gives 2', () => expect(press(3, [-1]).final).toBe(2));
  it('detect 3, -3 gives 0', () => expect(press(3, [-1, -1, -1]).final).toBe(0));
  it('detect 3, -4 stays 0 and a later +1 gives 1 (no hidden negative debt)', () => {
    const r = press(3, [-1, -1, -1, -1]);
    expect(r.final).toBe(0);
    expect(r.adjustment).toBe(-3);
    expect(press(3, [-1, -1, -1, -1, 1]).final).toBe(1);
  });
  it('detect 0, +1 gives 1', () => expect(press(0, [1]).final).toBe(1));
  it('detect 0, -1 stays 0', () => expect(press(0, [-1]).final).toBe(0));
  it('repeated increments and decrements are predictable', () => {
    expect(press(5, [1, 1, -1, 1, -1, -1, -1]).final).toBe(4);
    expect(press(2, [1, 1, 1, -1, -1]).final).toBe(3);
  });
  it('the adjustment stays valid when more reps are detected later', () => {
    const { adjustment } = press(3, [1]);
    expect(computeFinalReps(3, adjustment)).toBe(4);
    expect(computeFinalReps(4, adjustment)).toBe(5); // one new camera rep adds exactly one
  });
  it('never returns a negative or fractional final count', () => {
    expect(computeFinalReps(2, -10)).toBe(0);
    expect(computeFinalReps(2.9, 0)).toBe(2);
    expect(computeFinalReps(NaN, 3)).toBe(3);
  });
});

describe('resolveSetFinalReps', () => {
  it('uses a stored finalReps, including a real zero', () => {
    expect(resolveSetFinalReps({ detectedReps: 3, userAdjustedReps: -3, finalReps: 0 }, 'squat')).toBe(0);
    expect(resolveSetFinalReps({ detectedReps: 3, userAdjustedReps: 1, finalReps: 4 }, 'squat')).toBe(4);
  });
  it('legacy record (no finalReps): userAdjustedReps held the final total', () => {
    expect(resolveSetFinalReps({ detectedReps: 12, userAdjustedReps: 12 }, 'squat')).toBe(12);
    expect(resolveSetFinalReps({ detectedReps: 8, userAdjustedReps: 10 }, 'squat')).toBe(10);
  });
  it('legacy record with a stored zero total keeps zero instead of falling back to the detected count', () => {
    expect(resolveSetFinalReps({ detectedReps: 4, userAdjustedReps: 0 }, 'squat')).toBe(0);
  });
  it('a missing value is not treated as a valid zero', () => {
    expect(resolveSetFinalReps({ detectedReps: 7 } as never, 'squat')).toBe(7);
    expect(resolveSetFinalReps({ detectedReps: 7, userAdjustedReps: undefined, finalReps: undefined } as never, 'squat')).toBe(7);
    expect(resolveSetFinalReps({ detectedReps: 7, userAdjustedReps: 'x', finalReps: null } as never, 'squat')).toBe(7);
  });
  it('never returns a negative count from stored data', () => {
    expect(resolveSetFinalReps({ detectedReps: 3, userAdjustedReps: -2, finalReps: -5 }, 'squat')).toBe(0);
    expect(toCount(-1)).toBe(0);
    expect(toCount(undefined)).toBeNull();
  });
  it('raw detected count is read separately', () => {
    expect(resolveSetDetectedReps({ detectedReps: 3, userAdjustedReps: -3, finalReps: 0 }, 'squat')).toBe(3);
  });
  it('sums final counts across sets, zero included', () => {
    const sets = [
      { detectedReps: 3, userAdjustedReps: -3, finalReps: 0 },
      { detectedReps: 5, userAdjustedReps: 1, finalReps: 6 },
      { detectedReps: 9, userAdjustedReps: 9 }, // legacy
    ];
    expect(sumFinalReps(sets, 'squat')).toBe(15);
  });
});

describe('Plank is a hold, not repetitions', () => {
  it('reports 0 reps and the stored hold seconds', () => {
    const set = { detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 42 };
    expect(resolveSetFinalReps(set, 'plank')).toBe(0);
    expect(resolveSetDetectedReps(set, 'plank')).toBe(0);
    expect(resolveSetHoldSeconds(set, 'plank')).toBe(42);
    expect(sumHoldSeconds([set, { ...set, holdSeconds: 8 }], 'plank')).toBe(50);
  });
  it('legacy Plank records kept the seconds in detectedReps', () => {
    const legacy = { detectedReps: 30, userAdjustedReps: 30 };
    expect(resolveSetHoldSeconds(legacy, 'plank')).toBe(30);
    expect(resolveSetFinalReps(legacy, 'plank')).toBe(0);
  });
  it('repetition exercises have no hold seconds', () => {
    expect(resolveSetHoldSeconds({ detectedReps: 10, userAdjustedReps: 10 }, 'squat')).toBe(0);
  });
});
