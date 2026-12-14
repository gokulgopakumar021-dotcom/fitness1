/**
 * U6-D Phase 4 Stage 3 Correction 1, defensive validation: stored assessments are untrusted. Every field is checked before the
 * report uses it. Real storage module, real reader and real review component.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MirrorSetReviewList } from './MirrorSetReviewList';
import { getMirrorSessions, saveMirrorSessionChecked } from '../../services/workoutMirror/mirrorStorage';
import { readAttempts } from '../../services/workoutMirror/setReview';
import {
  abandonedAttempt,
  completedAttempt,
  incompleteRangeAttempt,
  uncertainRangeAttempt,
} from '../../services/workoutMirror/exerciseEngines/attemptAssessment';
import { unavailableRom } from '../../services/workoutMirror/exerciseEngines/romAssessment';
import type { MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const set = (attemptAssessments?: unknown): MirrorSetData => ({
  setNumber: 1, detectedReps: 2, userAdjustedReps: 0, finalReps: 2, activeDurationSec: 20, averageFormScore: 90, reps: [],
  observationsSummary: {},
  ...(attemptAssessments === undefined ? {} : { attemptAssessments: attemptAssessments as MirrorSetData['attemptAssessments'] }),
});
const good = () => incompleteRangeAttempt('squat', { extremeDeg: 118 });
const withRom = (over: Record<string, unknown>) => ({ ...good(), rom: { ...good().rom, ...over } });
/** Values that would crash React, or print nonsense, if they reached the page. */
const BAD_VALUES: unknown[] = [null, 7, true, 'sometimes', {}, { nested: true }, []];

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) {
    Object.values(v).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
}

describe('readAttempts: every consumed field is validated', () => {
  it.each(['outcome', 'rangeOfMotion', 'movementSequence', 'tracking'])('skips an entry whose %s is malformed or missing', (field) => {
    for (const bad of [...BAD_VALUES, undefined]) {
      expect(readAttempts(set([{ ...good(), [field]: bad }]))).toEqual({ attempts: null, unreadable: true });
    }
  });

  it('skips an entry whose message is not text, and accepts one with no message', () => {
    for (const bad of [null, 7, true, {}, { nested: true }, ['x']]) {
      expect(readAttempts(set([{ ...good(), message: bad }]))).toEqual({ attempts: null, unreadable: true });
    }
    expect(readAttempts(set([completedAttempt('squat', { extremeDeg: 90 })])).unreadable).toBe(false);
  });

  it.each(['classification', 'message', 'measure', 'measuredValue', 'criterionValue', 'reason', 'shortfall'])(
    'keeps the outcome but drops the range part when rom.%s is malformed',
    (field) => {
      const bad = field === 'message' ? [null, 7, {}, undefined] : field === 'measuredValue' || field === 'criterionValue'
        ? [null, '98', NaN, Infinity, {}, [98]] : [null, 7, 'sometimes', {}];
      for (const value of bad) {
        const result = readAttempts(set([withRom({ [field]: value })]));
        expect(result.unreadable).toBe(true);
        expect(result.attempts).toHaveLength(1);
        expect(result.attempts![0].outcome).toBe('incomplete_range');
        expect(result.attempts![0].rom).toBeUndefined();
      }
    }
  );

  it('accepts every assessment the existing builders produce, unchanged', () => {
    const valid = [
      completedAttempt('squat', { extremeDeg: 90 }),
      uncertainRangeAttempt('squat', { extremeDeg: 100 }),
      good(),
      abandonedAttempt(),
      completedAttempt('shoulder_press', { extremeDeg: 170 }),
      incompleteRangeAttempt('jumping_jack', { maxFeetRatio: 1.9, armsOverheadSeen: true, openPositionSeen: false }),
      incompleteRangeAttempt('jumping_jack', { maxFeetRatio: 1.2, armsOverheadSeen: true, openPositionSeen: false }, 'feet'),
      { ...good(), rom: unavailableRom('no_measurement', 'squat') },
      { ...good(), rom: undefined },
    ];
    const throughStorage = JSON.parse(JSON.stringify(valid));
    expect(readAttempts(set(throughStorage))).toEqual({ attempts: throughStorage, unreadable: false });
    expect(readAttempts(set())).toEqual({ attempts: null, unreadable: false });
    expect(readAttempts(set([]))).toEqual({ attempts: [], unreadable: false });
  });

  it('does not mutate what it reads, including damaged entries', () => {
    const input = deepFreeze(set([good(), withRom({ measuredValue: 'x' }), { ...good(), tracking: 1 }, null]));
    const before = JSON.stringify(input);
    const result = readAttempts(input);
    expect(result.attempts).toHaveLength(2);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('malformed stored assessments cannot crash the report', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  async function storeAndShow(sets: MirrorSetData[]) {
    const session: WorkoutMirrorSession = {
      id: 'v', userId: 'u', exerciseId: 'squat', exerciseName: 'Bodyweight Squat', startedAt: new Date().toISOString(),
      totalDurationSec: 20, overallConsistencyScore: 90, primaryObservations: [], feedbackNotes: [], sets,
    };
    expect(saveMirrorSessionChecked(session).ok).toBe(true);
    const before = JSON.stringify(getMirrorSessions());
    await act(async () => {
      root.render(<MirrorSetReviewList exerciseId="squat" exerciseName="Bodyweight Squat" isHold={false} sets={getMirrorSessions()[0].sets} />);
    });
    expect(JSON.stringify(getMirrorSessions())).toBe(before); // showing the record never rewrites it
  }
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  it('shows the valid assessment beside malformed ones', async () => {
    await storeAndShow([
      set([
        good(),
        { ...good(), message: { nested: true } },
        { ...good(), movementSequence: 'maybe' },
        withRom({ criterionValue: { nested: true } }),
        withRom({ measuredValue: '118', shortfall: 'legs' }),
      ]),
    ]);
    expect(q('set-attempt-summary')).toBe('Movement attempts: Incomplete range 3');
    expect(q('set-rom-summary')).toBe('Range of motion: Limited 1 · Unavailable 2');
    expect(q('set-details')).toContain('Measured knee angle: 118° (target 98° or less).');
    expect(q('set-unreadable')).toContain('could not be read');
    expect(host.textContent).not.toMatch(/object Object|NaN|undefined|null/);
  });

  it('when nothing is readable, says so instead of saying nothing was recorded', async () => {
    await storeAndShow([set([{ ...good(), tracking: {} }])]);
    expect(q('set-rom-summary')).toContain('could not be read');
    expect(q('set-attempt-summary')).toContain('could not be read');
    expect(host.textContent).not.toContain('was recorded');
    expect(q('set-final-count')).toBe('2');
  });

  it('every bad value in every field renders without crashing', async () => {
    const fields = ['outcome', 'rangeOfMotion', 'movementSequence', 'tracking', 'message', 'rom'];
    const romFields = ['classification', 'message', 'measure', 'measuredValue', 'criterionValue', 'reason', 'shortfall'];
    const entries = BAD_VALUES.flatMap((bad) => [
      ...fields.map((f) => ({ ...good(), [f]: bad })),
      ...romFields.map((f) => withRom({ [f]: bad })),
    ]);
    await storeAndShow([set(entries)]);
    expect(q('set-final-count')).toBe('2');
    expect(q('set-unreadable')).not.toBeNull();
  });

  it('leaves legacy and valid records as before, with no unreadable note', async () => {
    const legacy = { setNumber: 1, detectedReps: 9, userAdjustedReps: 8, activeDurationSec: 9, averageFormScore: 90, reps: [], observationsSummary: {} } as MirrorSetData;
    await storeAndShow([legacy, set([good()])]);
    expect(host.querySelectorAll('[data-testid="report-set"]')).toHaveLength(2);
    expect(q('set-rom-summary')).toContain('This legacy record has no range data.');
    expect(q('set-unreadable')).toBeNull();
    expect(host.textContent).toContain('Limited 1');
  });
});
