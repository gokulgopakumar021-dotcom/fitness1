/**
 * U6-D Phase 4 Stage 3: the set-by-set review. The real report is rendered from stored-shape set records, and attempt details are
 * built with the engines' own assessment builders. No camera: nothing here says how a real person is measured.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { PostWorkoutMirrorReport } from './PostWorkoutMirrorReport';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import {
  abandonedAttempt,
  completedAttempt,
  incompleteRangeAttempt,
  uncertainRangeAttempt,
} from '../../services/workoutMirror/exerciseEngines/attemptAssessment';
import type { AttemptAssessment } from '../../services/workoutMirror/exerciseEngines/types';
import type { MirrorSetData, WorkoutMirrorExerciseId, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { activeDurationSec: 30, averageFormScore: 91, reps: [], observationsSummary: {} as Record<string, number> };
const fresh = (detected: number, adj: number, over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  ...base, setNumber: 1, detectedReps: detected, userAdjustedReps: adj, finalReps: Math.max(0, detected + adj), ...over,
});
const legacy = (detected: number, total: number): MirrorSetData =>
  ({ ...base, setNumber: 1, detectedReps: detected, userAdjustedReps: total }) as MirrorSetData;

/** Scores, grades and claims the data cannot support. */
const UNSUPPORTED = /form score|quality (score|grade)|safety|injur|medical|excellent|great job|perfect|full body|all joints/i;

describe('PostWorkoutMirrorReport: set-by-set review', () => {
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

  async function render(
    exerciseId: WorkoutMirrorExerciseId,
    sets: MirrorSetData[],
    reviews?: ({ attempts: AttemptAssessment[] } | undefined)[],
    saveError?: string
  ) {
    const session: WorkoutMirrorSession = {
      id: 's', userId: 'u', exerciseId, exerciseName: EXERCISE_CATALOG[exerciseId].name, startedAt: new Date().toISOString(),
      totalDurationSec: 60, overallConsistencyScore: 91, primaryObservations: [], feedbackNotes: [],
      sets: sets.map((s, i) => (reviews?.[i] ? { ...s, attemptAssessments: reviews[i]!.attempts } : s)),
    };
    await act(async () => {
      root.render(
        <PostWorkoutMirrorReport exercise={EXERCISE_CATALOG[exerciseId]} session={session} saveError={saveError}
          onLogAnotherSet={() => {}} onSaveAndExit={() => {}} onDiscard={() => {}} />
      );
    });
  }
  const text = () => host.textContent ?? '';
  const blocks = () => Array.from(host.querySelectorAll('[data-testid="report-set"]'));
  const q = (id: string, block = 0) => blocks()[block]?.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  it.each([
    [10, 0, 'None', '10', '10 from camera, no adjustment = 10 final.'],
    [10, 2, '+2', '12', '10 from camera + 2 added by you = 12 final.'],
    [10, -1, '-1', '9', '10 from camera − 1 removed by you = 9 final.'],
  ])('camera %s with adjustment %s stays three separate figures', async (camera, adj, shownAdj, final, sentence) => {
    await render('squat', [fresh(camera, adj)]);
    expect(q('set-camera-count')).toBe(String(camera));
    expect(q('set-adjustment')).toBe(shownAdj);
    expect(q('set-final-count')).toBe(final);
    expect(q('set-count-explanation')).toBe(sentence);
    expect(blocks()[0].querySelector('h4')?.textContent).toBe('Bodyweight Squat · Set 1');
    expect(text().includes('Reps you added have no camera range')).toBe(adj > 0);
  });

  it('a legacy record shows only its total: no camera count, adjustment, range or history is made up', async () => {
    await render('squat', [legacy(30, 12)]);
    expect(q('set-camera-count')).toBe('Not recorded');
    expect(q('set-adjustment')).toBe('Not recorded');
    expect(q('set-final-count')).toBe('12');
    expect(q('set-count-explanation')).toMatch(/Legacy record.*unverified/);
    expect(q('set-rom-summary')).toContain('Not assessed');
    expect(q('set-attempt-summary')).toContain('no attempt history');
    expect(blocks()[0].textContent).toContain('Legacy record');
    expect(blocks()[0].textContent).not.toContain('30');
    expect(blocks()[0].querySelector('[data-testid="set-details"]')).toBeNull();
  });

  it('shows all four range classes and all four outcomes, with the recorded measurement and criterion', async () => {
    const attempts = [
      completedAttempt('squat', { extremeDeg: 90 }),
      completedAttempt('squat', { extremeDeg: 95 }),
      uncertainRangeAttempt('squat', { extremeDeg: 100 }),
      incompleteRangeAttempt('squat', { extremeDeg: 115 }),
      incompleteRangeAttempt('squat', { extremeDeg: 120 }),
      abandonedAttempt(),
    ];
    await render('squat', [fresh(2, 0)], [{ attempts }]);
    expect(q('set-rom-summary')).toBe('Range of motion: Sufficient 2 · Limited 2 · Uncertain 1 · Unavailable 1');
    expect(q('set-attempt-summary')).toBe(
      'Movement attempts: Completed 2 · Uncertain range 1 · Incomplete range 2 · Abandoned (tracking interrupted) 1'
    );
    expect(q('set-final-count')).toBe('2'); // attempts that were not counted add nothing
    const details = q('set-details')!;
    expect(details).toContain('knee angle only, one side, in the 2D camera image');
    expect(details).toContain('Measured squat depth was limited.');
    expect(details).toContain('Measured knee angle: 115° to 120° (target 98° or less).');
    expect(details).toContain('Measured knee angle: 100° (target 98° or less).');
    expect(details).toContain('Range could not be assessed: tracking was interrupted.');
    expect(details.match(/Not counted by the camera/g)).toHaveLength(3);
    expect(text()).not.toMatch(UNSUPPORTED);
  });

  it('states the direction of the shoulder press criterion', async () => {
    await render('shoulder_press', [fresh(1, 0)], [{ attempts: [incompleteRangeAttempt('shoulder_press', { extremeDeg: 140 })] }]);
    expect(q('set-details')).toContain('Measured elbow angle: 140° (target 162° or more).');
  });

  it('keeps the Jumping Jack combined-position explanation without calling either range short', async () => {
    const combined = incompleteRangeAttempt('jumping_jack', { maxFeetRatio: 1.9, armsOverheadSeen: true, openPositionSeen: false });
    await render('jumping_jack', [fresh(0, 1)], [{ attempts: [combined] }]);
    const details = q('set-details')!;
    expect(details).toContain('Arms and feet did not reach the open position together.');
    expect(details).not.toMatch(/foot spread was limited|arm height was limited|shoulder widths/i);
  });

  it('shows the foot spread number only when the feet fell short', async () => {
    const feet = incompleteRangeAttempt('jumping_jack', { maxFeetRatio: 1.3, armsOverheadSeen: true, openPositionSeen: false }, 'feet');
    await render('jumping_jack', [fresh(0, 1)], [{ attempts: [feet] }]);
    expect(q('set-details')).toContain('Widest foot spread measured: 1.3 shoulder widths (target 1.6 or more).');
  });

  it('Plank is a timed hold: no rep counts, no range class', async () => {
    await render('plank', [fresh(0, 0, { holdSeconds: 40 })], [{ attempts: [] }]);
    expect(q('set-hold')).toBe('40s');
    expect(q('set-rom-summary')).toMatch(/range of motion are not assessed/);
    expect(q('set-camera-count')).toBeNull();
    expect(blocks()[0].textContent).not.toMatch(/Sufficient|Limited|Uncertain|Unavailable/);
  });

  it('says so when assessment data is missing or no attempt was assessed', async () => {
    await render('squat', [fresh(3, 0), fresh(0, 2, { setNumber: 2 })], [undefined, { attempts: [] }]);
    expect(q('set-rom-summary', 0)).toContain('Unavailable. No assessment was recorded');
    expect(q('set-attempt-summary', 0)).toContain('No attempt history was recorded');
    expect(q('set-rom-summary', 1)).toContain('Not assessed. No movement attempt');
    expect(text()).not.toMatch(/Sufficient|Measured/);
  });

  it('keeps each of several sets with its own data, including a legacy one', async () => {
    await render(
      'bicep_curl',
      [fresh(1, 0), fresh(0, 3, { setNumber: 2 }), { ...legacy(8, 7), setNumber: 3 }],
      [{ attempts: [completedAttempt('bicep_curl', { extremeDeg: 40 })] }, { attempts: [abandonedAttempt()] }]
    );
    expect(blocks()).toHaveLength(3);
    expect([0, 1, 2].map((i) => q('set-final-count', i))).toEqual(['1', '3', '7']);
    expect(q('set-rom-summary', 0)).toBe('Range of motion: Sufficient 1');
    expect(q('set-rom-summary', 1)).toBe('Range of motion: Unavailable 1');
    expect(blocks()[2].querySelector('h4')?.textContent).toContain('Set 3');
  });

  it.each(Object.keys(EXERCISE_CATALOG) as WorkoutMirrorExerciseId[])('%s: reviews under its own name with no score or grade', async (id) => {
    await render(id, [fresh(2, 0, id === 'plank' ? { holdSeconds: 20 } : {})]);
    expect(blocks()[0].querySelector('h4')?.textContent).toBe(`${EXERCISE_CATALOG[id].name} · Set 1`);
    expect(blocks()[0].textContent).not.toMatch(UNSUPPORTED);
    expect(blocks()[0].textContent).not.toContain('91');
  });

  it('explains the limits of the data and stays marked unsaved after a failed save', async () => {
    await render('squat', [fresh(2, 0)], [{ attempts: [] }], 'The report could not be stored');
    const limits = host.querySelector('[data-testid="report-data-limitations"]')!.textContent!;
    expect(limits).toContain('not a complete biomechanical analysis');
    expect(limits).toContain('Available range and attempt details are saved with each set.');
    expect(limits).toContain('earlier versions may not contain them');
    expect(text()).not.toMatch(/unsaved report only|does not keep/i);
    expect(host.querySelector('[data-testid="report-save-status"]')?.textContent).toContain('Not saved yet');
    expect(host.querySelector('[data-testid="report-save-error"]')?.textContent).toContain('could not be stored');
  });
});
