import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { PostWorkoutMirrorReport } from './PostWorkoutMirrorReport';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import type { MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

describe('PostWorkoutMirrorReport: legacy labelling, tracking quality and targets', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  async function render(exerciseId: 'squat' | 'plank', sets: MirrorSetData[]) {
    const session: WorkoutMirrorSession = {
      id: 's1',
      userId: 'u1',
      exerciseId,
      exerciseName: EXERCISE_CATALOG[exerciseId].name,
      startedAt: new Date().toISOString(),
      totalDurationSec: 60,
      overallConsistencyScore: 90,
      primaryObservations: [],
      feedbackNotes: [],
      sets,
    };
    await act(async () => {
      root.render(
        <PostWorkoutMirrorReport exercise={EXERCISE_CATALOG[exerciseId]} session={session} onLogAnotherSet={() => {}} onSaveAndExit={() => {}} onDiscard={() => {}} />
      );
    });
  }
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
  const total = () => host.querySelector('.text-2xl.font-bold')?.textContent;

  describe('tracking quality', () => {
    it('zero final reps with a zero camera count shows N/A, never 100%', async () => {
      await render('squat', [fresh(0, 0)]);
      expect(q('report-agreement-value')).toBe('N/A');
      expect(q('report-agreement-caption')).toBe('No reps to compare');
      expect(host.textContent).not.toContain('100%');
    });

    it('a stored zero stays zero and does not imply good tracking', async () => {
      await render('squat', [fresh(3, -3)]);
      expect(total()).toBe('0');
      expect(q('report-agreement-value')).toBe('0%');
      expect(q('report-adjusted-note')).toContain('Adjusted by you (-3)');
    });

    it('a final count above the raw count: raw and final are shown separately and flagged as a correction', async () => {
      await render('squat', [fresh(3, 2)]);
      expect(total()).toBe('5');
      expect(q('report-total-caption')).toBe('3 counted by camera');
      expect(q('report-adjusted-note')).toContain('Adjusted by you (+2)');
      expect(q('report-agreement-value')).toBe('60%');
      expect(q('report-agreement-caption')).toBe('Adjusted by you');
      expect(host.textContent).not.toContain('High confidence');
    });

    it('a final count below the raw count is not shown as 100%', async () => {
      await render('squat', [fresh(10, -2)]);
      expect(total()).toBe('8');
      expect(q('report-agreement-value')).toBe('80%');
      expect(q('report-adjusted-note')).toContain('(-2)');
    });

    it('an uncorrected count shows no adjustment note', async () => {
      await render('squat', [fresh(10, 0)]);
      expect(q('report-agreement-value')).toBe('100%');
      expect(q('report-agreement-caption')).toBe('No manual corrections');
      expect(q('report-adjusted-note')).toBeNull();
    });
  });

  describe('multiple sets', () => {
    it('opposite corrections across sets are not shown as 100% or as no corrections', async () => {
      await render('squat', [fresh(10, -2), fresh(8, 2, { setNumber: 2 })]);
      expect(total()).toBe('18');
      expect(q('report-agreement-value')).toBe('80%');
      expect(q('report-agreement-caption')).toBe('Adjusted in 2 of 2 sets');
      expect(q('report-adjusted-note')).toBe('Adjusted by you in 2 of 2 sets');
      expect(host.textContent).not.toContain('No manual corrections');
      expect(host.textContent).not.toContain('+0');
    });

    it('only one of several sets adjusted: says which share, with that set\'s own change', async () => {
      await render('squat', [fresh(10, 0), fresh(8, 2, { setNumber: 2 }), fresh(12, 0, { setNumber: 3 })]);
      expect(q('report-agreement-value')).toBe('94%');
      expect(q('report-agreement-caption')).toBe('Adjusted in 1 of 3 sets');
      expect(q('report-adjusted-note')).toBe('Adjusted by you in 1 of 3 sets (+2)');
    });

    it('several unadjusted sets show 100% and no adjustment note', async () => {
      await render('squat', [fresh(10, 0), fresh(8, 0, { setNumber: 2 })]);
      expect(q('report-agreement-value')).toBe('100%');
      expect(q('report-agreement-caption')).toBe('No manual corrections');
      expect(q('report-adjusted-note')).toBeNull();
    });

    it('mixed legacy and new sets: legacy is excluded from tracking and corrections, and labelled', async () => {
      await render('squat', [fresh(10, -2), legacy(99, 7, { setNumber: 2 }), fresh(8, 2, { setNumber: 3 })]);
      expect(total()).toBe('25');
      expect(q('report-agreement-value')).toBe('80%');
      expect(q('report-agreement-caption')).toBe('Adjusted in 2 of 2 sets • new sets only');
      expect(q('report-legacy-note')).toContain('Includes 1 legacy set, not camera-verified');
    });

    it('target captions name targeted sets when only some sets have a target', async () => {
      await render('squat', [fresh(10, 0, { targetReps: 10 }), fresh(3, 0, { setNumber: 2 }), fresh(12, 0, { setNumber: 3, targetReps: 10 })]);
      expect(q('report-target-caption')).toBe('Target reached in all 2 targeted sets');
      await render('squat', [fresh(4, 0, { targetReps: 10 }), fresh(3, 0, { setNumber: 2 }), fresh(5, 0, { setNumber: 3, targetReps: 10 })]);
      expect(q('report-target-caption')).toBe('Target not reached in any targeted set');
    });

    it('Plank duration targets with a missing target on one set', async () => {
      await render('plank', [
        fresh(0, 0, { holdSeconds: 50, targetDurationSec: 45 }),
        fresh(0, 0, { setNumber: 2, holdSeconds: 10 }),
        fresh(0, 0, { setNumber: 3, holdSeconds: 20, targetDurationSec: 45 }),
      ]);
      expect(q('report-target-caption')).toBe('Hold target reached in 1 of 2 targeted sets');
      expect(q('report-agreement-value')).toBe('N/A');
    });
  });

  describe('legacy records', () => {
    it('a legacy record keeps its historical total, is labelled legacy, and gets no invented camera count or percentage', async () => {
      await render('squat', [legacy(40, 12)]);
      expect(total()).toBe('12');
      expect(q('report-total-caption')).toBe('Legacy count, not camera-verified');
      expect(host.textContent).not.toContain('counted by camera');
      expect(q('report-agreement-value')).toBe('N/A');
      expect(q('report-agreement-caption')).toBe('Not available for legacy records');
    });

    it('a legacy record with a stored zero total stays zero', async () => {
      await render('squat', [legacy(5, 0)]);
      expect(total()).toBe('0');
      expect(q('report-total-caption')).toBe('Legacy count, not camera-verified');
    });

    it('a new record shows raw and final separately, without a legacy label', async () => {
      await render('squat', [fresh(3, 1)]);
      expect(q('report-total-caption')).toBe('3 counted by camera');
      expect(q('report-legacy-note')).toBeNull();
      expect(host.textContent).not.toContain('Legacy');
    });

    it('a mixed session totals both, counts only new sets as camera-counted, and says so', async () => {
      await render('squat', [fresh(4, 0), legacy(50, 8, { setNumber: 2 })]);
      expect(total()).toBe('12');
      expect(q('report-total-caption')).toBe('4 counted by camera');
      expect(q('report-legacy-note')).toContain('Includes 1 legacy set, not camera-verified');
      expect(q('report-agreement-caption')).toContain('new sets only');
    });
  });

  describe('target messaging', () => {
    it('target reached when the final count meets the stored target', async () => {
      await render('squat', [fresh(8, 2, { targetReps: 10 })]);
      expect(q('report-target-caption')).toBe('Target reached');
    });

    it('target not reached when the final count is below it, even if the raw count would have met it', async () => {
      await render('squat', [fresh(12, -3, { targetReps: 10 })]);
      expect(q('report-target-caption')).toBe('Target not reached');
    });

    it('is never claimed just because a report exists', async () => {
      await render('squat', [fresh(2, 0, { targetReps: 10 })]);
      expect(host.textContent).not.toContain('Target achieved');
      expect(q('report-target-caption')).toBe('Target not reached');
    });

    it('says so when there is no target instead of claiming success', async () => {
      await render('squat', [fresh(5, 0)]);
      expect(q('report-target-caption')).toBe('No target set');
    });

    it('reports per-set results across sets', async () => {
      await render('squat', [fresh(10, 0, { targetReps: 10 }), fresh(6, 0, { setNumber: 2, targetReps: 10 })]);
      expect(q('report-target-caption')).toBe('Target reached in 1 of 2 targeted sets');
    });
  });

  describe('Plank', () => {
    it('uses hold-duration logic: reached by seconds, no repetition target, no tracking percentage', async () => {
      await render('plank', [fresh(0, 0, { holdSeconds: 50, targetDurationSec: 45, targetReps: 99 })]);
      expect(host.textContent).toContain('50s');
      expect(host.textContent).not.toContain('Total Reps');
      expect(host.textContent).not.toContain('Confirmed Reps');
      expect(q('report-target-caption')).toBe('Hold target reached');
      expect(q('report-agreement-value')).toBe('N/A');
      expect(q('report-agreement-caption')).toBe('Not applicable to holds');
    });

    it('a hold shorter than its duration target is not reached', async () => {
      await render('plank', [fresh(0, 0, { holdSeconds: 20, targetDurationSec: 45 })]);
      expect(q('report-target-caption')).toBe('Hold target not reached');
    });
  });
});
