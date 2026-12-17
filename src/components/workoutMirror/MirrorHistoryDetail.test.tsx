/**
 * U6-D Phase 4 Stage 5B: saved-session detail. Real reader, real storage, real detail and set-review components.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MirrorHistoryDetail } from './MirrorHistoryDetail';
import { formatSessionDate, readMirrorHistory } from '../../services/workoutMirror/mirrorHistory';
import type { AttemptAssessment, RomAssessment } from '../../services/workoutMirror/exerciseEngines/types';
import type { MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'ironlog_mirror_sessions_v1';
const set = (over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  setNumber: 1, detectedReps: 8, userAdjustedReps: 2, finalReps: 10, activeDurationSec: 30, averageFormScore: 90, reps: [], observationsSummary: {}, ...over,
});
const session = (id: string, over: Partial<WorkoutMirrorSession> = {}): WorkoutMirrorSession => ({
  id, userId: 'u', exerciseId: 'squat', exerciseName: 'Bodyweight Squat',
  startedAt: '2026-03-05T10:00:00.000Z', endedAt: '2026-03-05T10:05:00.000Z', totalDurationSec: 205,
  sets: [set()], overallConsistencyScore: 90, primaryObservations: [], feedbackNotes: [], ...over,
});
const attempt = (outcome: AttemptAssessment['outcome'], rom?: Partial<RomAssessment>): AttemptAssessment =>
  ({
    outcome,
    rangeOfMotion: 'met',
    movementSequence: 'met',
    tracking: 'met',
    rom: rom ? { classification: 'sufficient', message: 'Squat depth target reached.', ...rom } : undefined,
  }) as AttemptAssessment;
const seed = (entries: unknown[]) => localStorage.setItem(KEY, JSON.stringify(entries));

describe('MirrorHistoryDetail', () => {
  let host: HTMLDivElement;
  let root: Root;
  const onBack = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    onBack.mockClear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    host.remove();
  });

  /** Stores the entries, reads them through the real history reader and renders the first readable session. */
  const render = async (...entries: unknown[]) => {
    seed(entries);
    const [item] = readMirrorHistory().items;
    await act(async () => root.render(<MirrorHistoryDetail item={item} onBack={onBack} />));
  };
  const t = (id: string) => Array.from(host.querySelectorAll(`[data-testid="${id}"]`)).map((n) => n.textContent ?? '');
  const text = () => host.textContent ?? '';
  const sets = () => Array.from(host.querySelectorAll('[data-testid="report-set"]'));
  const within = (el: Element, id: string) => el.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  it('2. shows the stored name, session date, active time, set count, total and the device-local notice', async () => {
    await render(session('a', { sets: [set(), set({ setNumber: 2, detectedReps: 5, userAdjustedReps: 0, finalReps: 5 })] }));
    expect(host.querySelector('h1,h2')?.textContent).toBe('Bodyweight Squat');
    expect(t('mirror-detail-date')).toEqual([`Session date: ${formatSessionDate('2026-03-05T10:05:00.000Z')}`]);
    expect(t('mirror-detail-date')[0]).not.toMatch(/saved/i);
    expect(t('mirror-detail-active')).toEqual(['3m 25s']);
    expect(text()).toContain('not the full length of the session');
    expect(t('mirror-detail-sets')).toEqual(['2']);
    expect(text()).toContain('Confirmed reps');
    expect(t('mirror-detail-total')).toEqual(['15']);
    expect(t('mirror-detail-notice')).toEqual(['Your Workout Mirror history is stored on this device and is not synced across devices.']);
  });

  it('3-4. several sets keep independent review data; camera count, adjustment and final count are separate', async () => {
    const first = set({ detectedReps: 8, userAdjustedReps: 2, finalReps: 10, attemptAssessments: [attempt('completed', { classification: 'sufficient' })] });
    const second = set({ setNumber: 2, detectedReps: 5, userAdjustedReps: -1, finalReps: 4 });
    await render(session('a', { sets: [first, second] }));
    const [one, two] = sets();
    expect(within(one, 'set-camera-count')).toBe('8');
    expect(within(one, 'set-adjustment')).toBe('+2');
    expect(within(one, 'set-final-count')).toBe('10');
    expect(within(one, 'set-count-explanation')).toBe('8 from camera + 2 added by you = 10 final.');
    expect(within(one, 'set-rom-summary')).toContain('Sufficient 1');
    expect(within(two, 'set-camera-count')).toBe('5');
    expect(within(two, 'set-adjustment')).toBe('-1');
    expect(within(two, 'set-final-count')).toBe('4');
    // The second set has no stored assessment of its own and must not borrow the first set's.
    expect(within(two, 'set-rom-summary')).toContain('Unavailable. No assessment was recorded for this set.');
    expect(within(two, 'set-rom-summary')).not.toContain('Sufficient');
  });

  it('5-6. ROM classifications, stored criteria and every attempt outcome are shown', async () => {
    const attempts = [
      attempt('completed', { classification: 'sufficient', measure: 'knee_angle', measuredValue: 90, criterionValue: 98 }),
      attempt('uncertain_range', { classification: 'uncertain', measure: 'knee_angle', measuredValue: 100, criterionValue: 98, message: 'Squat depth could not be confirmed; the measurement was borderline.' }),
      attempt('incomplete_range', { classification: 'limited', measure: 'knee_angle', measuredValue: 120, criterionValue: 98, message: 'Measured squat depth was limited.' }),
      attempt('abandoned_tracking', { classification: 'unavailable', reason: 'tracking_interrupted', message: 'Range could not be assessed: tracking was interrupted.' }),
    ];
    await render(session('a', { sets: [set({ attemptAssessments: attempts })] }));
    const [one] = sets();
    expect(within(one, 'set-rom-summary')).toBe('Range of motion: Sufficient 1 · Limited 1 · Uncertain 1 · Unavailable 1');
    expect(within(one, 'set-attempt-summary')).toBe(
      'Movement attempts: Completed 1 · Uncertain range 1 · Incomplete range 1 · Abandoned (tracking interrupted) 1'
    );
    const details = within(one, 'set-details') ?? '';
    expect(details).toContain('Assessed, as recorded: knee angle.');
    expect(details).toContain('Measured knee angle: 120° (recorded target 98° or less).');
    expect(details).toContain('Measured knee angle: 100° (recorded target 98° or less).');
    expect(details).toContain('Range could not be assessed: tracking was interrupted.');
  });

  it('5b. a historical jumping-jack criterion is the stored one, not the current threshold', async () => {
    const jack = attempt('incomplete_range', {
      classification: 'limited', measure: 'foot_spread_and_arm_height', shortfall: 'feet', measuredValue: 1.2, criterionValue: 1.8,
      message: 'Measured foot spread was limited.',
    });
    await render(session('j', { exerciseId: 'jumping_jack', exerciseName: 'Jumping Jacks', sets: [set({ attemptAssessments: [jack] })] }));
    const details = within(sets()[0], 'set-details') ?? '';
    expect(details).toContain('Widest foot spread measured: 1.2 shoulder widths (recorded target 1.8 or more).');
    expect(details).not.toContain('1.6');
  });

  it('7. a legacy record shows no invented camera count, adjustment, ROM or attempts', async () => {
    const legacy = { ...set(), finalReps: undefined, userAdjustedReps: 12, detectedReps: 20 } as unknown as MirrorSetData;
    await render(session('old', { sets: [legacy] }));
    const [one] = sets();
    expect(within(one, 'set-camera-count')).toBe('Not recorded');
    expect(within(one, 'set-adjustment')).toBe('Not recorded');
    expect(within(one, 'set-final-count')).toBe('12');
    expect(one.textContent).toContain('Legacy record');
    expect(within(one, 'set-rom-summary')).toContain('Not assessed. This legacy record has no range data.');
    expect(within(one, 'set-attempt-summary')).toContain('Legacy record, no attempt history.');
    expect(t('mirror-detail-legacy')[0]).toMatch(/1 of 1 set was saved by an earlier version.*no camera-verified count or range assessment/);
    expect(text()).not.toMatch(/camera-verified count: \d/);
  });

  it('8. malformed assessment data does not crash and is explained', async () => {
    const goodAttemptBadRom = { ...attempt('completed'), rom: { classification: 'bogus', message: 5 } };
    await render(session('a', { sets: [set({ attemptAssessments: 'nope' as never }), set({ setNumber: 2, attemptAssessments: [null, 7, goodAttemptBadRom] as never })] }));
    const [one, two] = sets();
    expect(within(one, 'set-rom-summary')).toContain('Unavailable. The stored assessment data could not be read.');
    expect(within(one, 'set-attempt-summary')).toContain('The stored attempt history could not be read.');
    expect(one.querySelector('[data-testid="set-unreadable"]')).not.toBeNull();
    // The attempt outcome that could be read is kept; its unreadable range part shows as unavailable.
    expect(within(two, 'set-attempt-summary')).toContain('Completed 1');
    expect(within(two, 'set-rom-summary')).toContain('Unavailable 1');
    expect(two.querySelector('[data-testid="set-unreadable"]')).not.toBeNull();
    expect(within(one, 'set-final-count')).toBe('10');
  });

  it('9. a Plank shows the hold duration and no repetition ROM', async () => {
    const holds = [set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 45 }), set({ setNumber: 2, detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 30 })];
    await render(session('p', { exerciseId: 'plank', exerciseName: 'Forearm Plank', sets: holds }));
    expect(text()).toContain('Total hold');
    expect(t('mirror-detail-total')).toEqual(['75s']);
    expect(sets().map((s) => within(s, 'set-hold'))).toEqual(['45s', '30s']);
    expect(text()).not.toContain('Confirmed reps');
    expect(text()).not.toContain('Camera counted');
    expect(within(sets()[0], 'set-rom-summary')).toMatch(/range of motion are not assessed/);
  });

  it('9b. a legacy Plank is labelled unverified', async () => {
    await render(session('p', { exerciseId: 'plank', exerciseName: 'Forearm Plank', sets: [{ ...set({ detectedReps: 40, userAdjustedReps: 0 }), finalReps: undefined, holdSeconds: undefined } as MirrorSetData] }));
    expect(within(sets()[0], 'set-hold')).toBe('40s');
    expect(sets()[0].textContent).toContain('Recorded hold (legacy, unverified)');
  });

  it('10. an unknown exercise id uses the stored name and shows no invented counts', async () => {
    const rom = attempt('completed', { classification: 'sufficient', measure: 'knee_angle', measuredValue: 90, criterionValue: 98 });
    await render(session('u', { exerciseId: 'mystery_move' as never, exerciseName: 'Mystery Move', sets: [set({ attemptAssessments: [rom] })] }));
    expect(host.querySelector('h1,h2')?.textContent).toBe('Mystery Move');
    expect(sets()[0].textContent).toContain('Mystery Move · Set 1');
    expect(within(sets()[0], 'set-camera-count')).toBe('Not recorded');
    expect(within(sets()[0], 'set-final-count')).toBe('Not recorded');
    expect(within(sets()[0], 'set-count-explanation')).toContain('no longer in the exercise list');
    expect(t('mirror-detail-total')).toEqual(['Not recorded']);
    expect(t('mirror-detail-total-note')[0]).toContain('no longer in the exercise list');
    // What was stored about the attempts is still honest to show.
    expect(within(sets()[0], 'set-rom-summary')).toContain('Sufficient 1');
  });

  it('11. an unavailable aggregate shows Not recorded with a reason, and the bad set never shows a clamped zero', async () => {
    await render(session('a', { sets: [set(), set({ setNumber: 2, finalReps: -2 })] }));
    expect(t('mirror-detail-total')).toEqual(['Not recorded']);
    expect(t('mirror-detail-total-note')[0]).toMatch(/missing or unreadable count/);
    expect(within(sets()[0], 'set-final-count')).toBe('10');
    expect(within(sets()[1], 'set-final-count')).toBe('Not recorded');
    expect(within(sets()[1], 'set-count-explanation')).toMatch(/missing or could not be read/);
  });

  it('11b. a real zero is shown as 0, not as unavailable', async () => {
    await render(session('z', { sets: [set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0 })] }));
    expect(t('mirror-detail-total')).toEqual(['0']);
    expect(within(sets()[0], 'set-final-count')).toBe('0');
    expect(t('mirror-detail-total-note')).toHaveLength(0);
  });

  it('12. the back button calls onBack', async () => {
    await render(session('a'));
    const back = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Back to history'));
    await act(async () => back?.click());
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('read-only: there is no edit, correct, delete or save control', async () => {
    await render(session('a'));
    const labels = Array.from(host.querySelectorAll('button')).map((b) => b.textContent?.trim());
    expect(labels).toEqual(['Back to history']);
    expect(text()).not.toMatch(/delete|discard|save report|log another|adjust reps/i);
  });

  it('13. viewing never writes: raw storage is identical and setItem/removeItem/clear are never called', async () => {
    seed([null, session('a', { sets: [set({ attemptAssessments: 'nope' as never }), set({ setNumber: 2, finalReps: -1 })] })]);
    const raw = localStorage.getItem(KEY);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const [item] = readMirrorHistory().items;
    await act(async () => root.render(<MirrorHistoryDetail item={item} onBack={onBack} />));
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(localStorage.getItem(KEY)).toBe(raw);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});
