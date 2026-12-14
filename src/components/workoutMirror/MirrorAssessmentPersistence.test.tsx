/**
 * U6-D Phase 4 Stage 3 Correction 1: attempt assessments are saved with their set and can be shown again from the stored record.
 * Real mirrorStorage (localStorage), real assessment builders and the real set-by-set review component. The app has no saved-history
 * screen yet, so "history" here is the record read back by getMirrorSessions and rendered by that component.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MirrorSetReviewList } from './MirrorSetReviewList';
import { WorkoutMirrorContainer } from './WorkoutMirrorContainer';
import { getFormInsights, getMirrorSessions, saveMirrorSessionChecked } from '../../services/workoutMirror/mirrorStorage';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import {
  abandonedAttempt,
  completedAttempt,
  incompleteRangeAttempt,
  uncertainRangeAttempt,
} from '../../services/workoutMirror/exerciseEngines/attemptAssessment';
import { unavailableRom } from '../../services/workoutMirror/exerciseEngines/romAssessment';
import type { MirrorSetData, WorkoutMirrorExerciseId, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  live: null as null | { onSetCompleted: (s: unknown) => void },
  cal: null as null | { onReadyToStart: (f: 'user') => void },
}));
vi.mock('./LiveMirrorView', () => ({
  LiveMirrorView: (props: { onSetCompleted: (s: unknown) => void }) => {
    h.live = props;
    return <div />;
  },
}));
vi.mock('./PreWorkoutCalibration', () => ({
  PreWorkoutCalibration: (props: { onReadyToStart: (f: 'user') => void }) => {
    h.cal = props;
    return <div />;
  },
}));
vi.mock('../../services/camera', () => ({ CameraController: class { stop = () => {}; } }));
vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({ mirrorPoseService: { dispose: () => {} } }));

const set = (over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  setNumber: 1, detectedReps: 2, userAdjustedReps: 0, finalReps: 2, activeDurationSec: 20, averageFormScore: 90, reps: [],
  observationsSummary: {}, ...over,
});
const session = (id: string, sets: MirrorSetData[], exerciseId: WorkoutMirrorExerciseId = 'squat'): WorkoutMirrorSession => ({
  id, userId: 'u', exerciseId, exerciseName: EXERCISE_CATALOG[exerciseId].name, startedAt: new Date().toISOString(),
  totalDurationSec: 20, overallConsistencyScore: 90, primaryObservations: [], feedbackNotes: [], sets,
});
const mixed = () => [
  completedAttempt('squat', { extremeDeg: 90 }),
  completedAttempt('squat', { extremeDeg: 95 }),
  uncertainRangeAttempt('squat', { extremeDeg: 100 }),
  incompleteRangeAttempt('squat', { extremeDeg: 118 }),
  abandonedAttempt(),
];

describe('Mirror attempt assessments: saved with the set, shown again from storage', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    host.remove();
  });

  const text = () => host.textContent ?? '';
  const blocks = () => Array.from(host.querySelectorAll('[data-testid="report-set"]'));
  const q = (id: string, block = 0) => blocks()[block]?.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  /** Renders the newest record exactly as it comes back from storage. */
  async function showSaved() {
    const [saved] = getMirrorSessions();
    await act(async () => {
      root.render(
        <MirrorSetReviewList exerciseId={saved.exerciseId} exerciseName={saved.exerciseName}
          isHold={Boolean(EXERCISE_CATALOG[saved.exerciseId].isStaticHold)} sets={saved.sets} />
      );
    });
    return saved;
  }
  /** Writes a record the way an older or damaged store would hold it. */
  const storeRaw = (sets: unknown[]) =>
    expect(saveMirrorSessionChecked(session('raw', sets as MirrorSetData[])).ok).toBe(true);

  it('keeps every attempt of every set, unchanged and independent, and displays them after reload', async () => {
    const sets = [
      set({ attemptAssessments: mixed() }),
      set({ setNumber: 2, attemptAssessments: [incompleteRangeAttempt('squat', { extremeDeg: 130 })], userAdjustedReps: 1, finalReps: 3 }),
    ];
    expect(saveMirrorSessionChecked(session('a', sets)).ok).toBe(true);
    const saved = await showSaved();
    expect(saved.sets).toEqual(sets);
    expect(q('set-rom-summary', 0)).toBe('Range of motion: Sufficient 2 · Limited 1 · Uncertain 1 · Unavailable 1');
    expect(q('set-attempt-summary', 0)).toBe(
      'Movement attempts: Completed 2 · Uncertain range 1 · Incomplete range 1 · Abandoned (tracking interrupted) 1'
    );
    expect(q('set-details', 0)).toContain('Measured knee angle: 118° (target 98° or less).');
    expect(q('set-details', 0)).toContain('Range could not be assessed: tracking was interrupted.');
    expect(q('set-rom-summary', 1)).toBe('Range of motion: Limited 1');
    expect(q('set-details', 1)).toContain('130°');
    expect(q('set-camera-count', 1)).toBe('2');
    expect(q('set-adjustment', 1)).toBe('+1');
    expect(q('set-final-count', 1)).toBe('3');
    expect(q('set-unreadable', 0)).toBeNull();
  });

  it('keeps the Jumping Jack combined-position shortfall', async () => {
    const combined = incompleteRangeAttempt('jumping_jack', { maxFeetRatio: 1.9, armsOverheadSeen: true, openPositionSeen: false });
    saveMirrorSessionChecked(session('j', [set({ attemptAssessments: [combined] })], 'jumping_jack'));
    const saved = await showSaved();
    expect(saved.sets[0].attemptAssessments?.[0].rom?.shortfall).toBe('combined_position');
    expect(q('set-details')).toContain('Arms and feet did not reach the open position together.');
    expect(q('set-details')).not.toContain('shoulder widths');
  });

  it('a saved Plank stays a timed hold with no assessment list', async () => {
    saveMirrorSessionChecked(session('p', [set({ detectedReps: 0, finalReps: 0, holdSeconds: 40 })], 'plank'));
    const saved = await showSaved();
    expect(saved.sets[0]).not.toHaveProperty('attemptAssessments');
    expect(q('set-hold')).toBe('40s');
    expect(text()).not.toMatch(/Sufficient|Limited|Uncertain|Movement attempts/);
  });

  it('loads a legacy record without the field and invents nothing for it', async () => {
    storeRaw([{ setNumber: 1, detectedReps: 30, userAdjustedReps: 12, activeDurationSec: 30, averageFormScore: 90, reps: [], observationsSummary: {} }]);
    const saved = await showSaved();
    expect(saved.sets[0]).not.toHaveProperty('attemptAssessments');
    expect(q('set-camera-count')).toBe('Not recorded');
    expect(q('set-adjustment')).toBe('Not recorded');
    expect(q('set-final-count')).toBe('12');
    expect(q('set-rom-summary')).toContain('Not assessed. This legacy record');
    expect(q('set-unreadable')).toBeNull();
  });

  it('tells a missing list (not recorded) apart from an empty one (nothing assessed)', async () => {
    saveMirrorSessionChecked(session('m', [set(), set({ setNumber: 2, attemptAssessments: [] })]));
    await showSaved();
    expect(q('set-rom-summary', 0)).toContain('Unavailable. No assessment was recorded');
    expect(q('set-attempt-summary', 0)).toContain('No attempt history was recorded');
    expect(q('set-rom-summary', 1)).toContain('Not assessed. No movement attempt');
    expect(q('set-attempt-summary', 1)).toContain('None recorded.');
  });

  it.each([
    ['null', null],
    ['a string', 'completed'],
    ['a number', 7],
    ['an object', { outcome: 'completed' }],
    ['a list of junk', [null, 5, 'x', [], {}, { outcome: 'great' }]],
  ])('history does not crash when the field is %s, and says it could not be read', async (_name, bad) => {
    storeRaw([set({ attemptAssessments: bad as never })]);
    await showSaved();
    expect(q('set-final-count')).toBe('2');
    expect(q('set-unreadable')).toContain('could not be read');
    expect(q('set-rom-summary')).toContain('Unavailable');
    expect(text()).not.toContain('Sufficient');
  });

  it('keeps the readable attempts and shows a damaged range part as unavailable', async () => {
    const good = completedAttempt('squat', { extremeDeg: 90 });
    storeRaw([
      set({
        attemptAssessments: [
          good,
          { ...good, rom: { classification: 'superb', message: 'x' } },
          { ...good, rom: { classification: 'limited', message: { nested: true } } },
          { ...good, rom: null },
          { ...good, rom: unavailableRom('no_measurement', 'squat') },
          null,
        ] as never,
      }),
    ]);
    const before = JSON.stringify(getMirrorSessions());
    await showSaved();
    expect(q('set-rom-summary')).toBe('Range of motion: Sufficient 1 · Unavailable 4');
    expect(q('set-attempt-summary')).toBe('Movement attempts: Completed 5');
    expect(q('set-unreadable')).not.toBeNull();
    expect(JSON.stringify(getMirrorSessions())).toBe(before); // reading never rewrites the stored record
  });

  it('keeps the 50-session cap, newest first, with assessments intact', () => {
    for (let i = 0; i < 55; i += 1) saveMirrorSessionChecked(session(`s${i}`, [set({ attemptAssessments: mixed() })]));
    const all = getMirrorSessions();
    expect(all).toHaveLength(50);
    expect([all[0].id, all[49].id]).toEqual(['s54', 's5']);
    expect(all.every((s) => s.sets[0].attemptAssessments?.length === 5)).toBe(true);
  });

  it('does not change the figures the Coach reads', () => {
    saveMirrorSessionChecked(session('c', [set()]));
    const without = getFormInsights().map(({ lastSessionDate, ...rest }) => rest);
    localStorage.clear();
    saveMirrorSessionChecked(session('c', [set({ attemptAssessments: mixed() })]));
    expect(getFormInsights().map(({ lastSessionDate, ...rest }) => rest)).toEqual(without);
  });

  describe('through the container', () => {
    const click = (label: string) =>
      act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)?.click());
    const toReport = async (onExit: () => void) => {
      await act(async () => root.render(<WorkoutMirrorContainer initialExerciseId="squat" onExit={onExit} />));
      await act(async () => h.cal?.onReadyToStart('user'));
      await act(async () => h.live?.onSetCompleted(set({ attemptAssessments: mixed() })));
    };

    it('a failed save keeps the assessments for the retry, which stores them once', async () => {
      const onExit = vi.fn();
      await toReport(onExit);
      const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
      await click('Save form report');
      expect(text()).toContain('could not be stored');
      expect(q('set-rom-summary')).toContain('Sufficient 2');
      expect(onExit).not.toHaveBeenCalled();
      spy.mockRestore();
      await click('Save form report');
      const all = getMirrorSessions();
      expect(all).toHaveLength(1);
      expect(all[0].sets[0].attemptAssessments).toEqual(mixed());
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('repeated save actions store one record', async () => {
      await toReport(() => {});
      const save = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save form report')!;
      await act(async () => {
        save.click();
        save.click();
        save.click();
      });
      expect(getMirrorSessions()).toHaveLength(1);
      expect(getMirrorSessions()[0].sets[0].attemptAssessments).toHaveLength(5);
    });
  });
});
