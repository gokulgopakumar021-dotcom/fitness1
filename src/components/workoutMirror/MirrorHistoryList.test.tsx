/**
 * U6-D Phase 4 Stage 5A: saved history list. Real list component, real reader, real storage, real UI components.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MirrorHistoryList } from './MirrorHistoryList';
import { formatActiveTime, formatSessionDate } from '../../services/workoutMirror/mirrorHistory';
import type { MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'ironlog_mirror_sessions_v1';
const set = (over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  setNumber: 1, detectedReps: 8, userAdjustedReps: 2, finalReps: 10, activeDurationSec: 30, averageFormScore: 90, reps: [], observationsSummary: {}, ...over,
});
const session = (id: string, over: Partial<WorkoutMirrorSession> = {}): WorkoutMirrorSession => ({
  id, userId: 'u', exerciseId: 'squat', exerciseName: 'Bodyweight Squat',
  startedAt: '2026-03-05T10:00:00.000Z', endedAt: '2026-03-05T10:05:00.000Z', totalDurationSec: 205,
  sets: [set(), set({ setNumber: 2, detectedReps: 5, userAdjustedReps: 0, finalReps: 5 })], overallConsistencyScore: 90, primaryObservations: [], feedbackNotes: [], ...over,
});
const seed = (entries: unknown[]) => localStorage.setItem(KEY, JSON.stringify(entries));

describe('MirrorHistoryList', () => {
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

  const render = () => act(async () => root.render(<MirrorHistoryList onBack={onBack} />));
  const all = (id: string) => Array.from(host.querySelectorAll(`[data-testid="${id}"]`)).map((n) => n.textContent ?? '');
  const text = () => host.textContent ?? '';

  it('14-19. shows the stored name, honest session date, active time, set count and confirmed rep total', async () => {
    seed([session('a')]);
    await render();
    expect(all('mirror-history-name')).toEqual(['Bodyweight Squat']);
    expect(all('mirror-history-date')).toEqual([`Session date: ${formatSessionDate('2026-03-05T10:05:00.000Z')}`]);
    expect(all('mirror-history-date')[0]).toMatch(/^Session date: 5 Mar 2026/);
    expect(all('mirror-history-active')).toEqual([formatActiveTime(205)]);
    expect(all('mirror-history-active')).toEqual(['3m 25s']);
    expect(all('mirror-history-sets')).toEqual(['2']);
    expect(all('mirror-history-total')).toEqual(['15']);
    expect(text()).toContain('Confirmed reps');
    expect(text()).not.toMatch(/camera-verified/i);
  });

  it('1. labels the date "Session date" and uses a valid endedAt', async () => {
    seed([session('a', { startedAt: '2026-03-05T09:00:00.000Z', endedAt: '2026-03-06T18:30:00.000Z' })]);
    await render();
    expect(all('mirror-history-date')[0]).toMatch(/^Session date: 6 Mar 2026/);
  });

  it('2. falls back to startedAt when endedAt is absent or invalid, with the same label', async () => {
    seed([session('a', { endedAt: undefined }), session('b', { endedAt: 'garbage' })]);
    await render();
    expect(all('mirror-history-date')).toEqual([
      `Session date: ${formatSessionDate('2026-03-05T10:00:00.000Z')}`,
      `Session date: ${formatSessionDate('2026-03-05T10:00:00.000Z')}`,
    ]);
  });

  it('3. never claims the displayed timestamp is the actual save time', async () => {
    seed([session('a'), session('b', { endedAt: undefined })]);
    await render();
    for (const label of all('mirror-history-date')) expect(label).not.toMatch(/saved/i);
    expect(text()).not.toMatch(/saved (on|at)\b/i);
    expect(text()).not.toMatch(/Saved \d/);
  });

  it('8. a real zero shows as 0 and an unavailable total shows as Not recorded', async () => {
    seed([
      session('zero', { exerciseName: 'Zero', sets: [set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0 })] }),
      session('bad', { exerciseName: 'Bad', sets: [set(), set({ finalReps: -2 })] }),
      session('plank', { exerciseId: 'plank', exerciseName: 'Forearm Plank', sets: [set({ finalReps: 0, holdSeconds: -5 })] }),
    ]);
    await render();
    expect(all('mirror-history-total')).toEqual(['0', 'Not recorded', 'Not recorded']);
  });

  it('uses the stored exercise name, not a name inferred from the catalog', async () => {
    seed([session('a', { exerciseName: 'My Old Squat Name' })]);
    await render();
    expect(all('mirror-history-name')).toEqual(['My Old Squat Name']);
  });

  it('19. a static hold shows hold seconds and no repetition count', async () => {
    seed([session('p', { exerciseId: 'plank', exerciseName: 'Forearm Plank', sets: [set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 45 }), set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 30 })] })]);
    await render();
    expect(all('mirror-history-total')).toEqual(['75s']);
    expect(text()).toContain('Total hold');
    expect(text()).not.toContain('Confirmed reps');
  });

  it('20. legacy counts are flagged as not checked against the camera, never as camera-verified', async () => {
    seed([session('old', { sets: [{ ...set(), finalReps: undefined, userAdjustedReps: 12, detectedReps: 20 }] })]);
    await render();
    expect(all('mirror-history-total')).toEqual(['12']);
    const note = all('mirror-history-legacy')[0];
    expect(note).toMatch(/earlier version/i);
    expect(note).toMatch(/not checked against the camera/i);
    expect(text()).not.toMatch(/camera-verified/i);
  });

  it('shows "Not recorded" instead of a number when a count cannot be established', async () => {
    const garbage = { setNumber: 1, detectedReps: 'x', finalReps: 'y', reps: [] } as unknown as MirrorSetData;
    seed([session('a', { sets: [garbage] })]);
    await render();
    expect(all('mirror-history-total')).toEqual(['Not recorded']);
  });

  it('an unknown exercise renders without crashing and without a made-up total', async () => {
    seed([session('u', { exerciseId: 'mystery' as never, exerciseName: 'Mystery Move' })]);
    await render();
    expect(all('mirror-history-name')).toEqual(['Mystery Move']);
    expect(all('mirror-history-total')).toEqual(['Not recorded']);
    expect(all('mirror-history-unknown')).toHaveLength(1);
  });

  it('21. shows an honest empty state that does not claim the person has never exercised', async () => {
    await render();
    expect(host.querySelector('[data-testid="mirror-history-item"]')).toBeNull();
    expect(text()).toContain('No saved Workout Mirror sessions to show');
    expect(text()).toMatch(/Completed Workout Mirror sessions that you save will appear here/);
    expect(text()).toMatch(/does not mean you have never exercised/);
    expect(all('mirror-history-skipped')).toHaveLength(0);
  });

  it('22. warns restrainedly about unreadable records while keeping valid sessions visible', async () => {
    seed([null, session('a'), session('b', { sets: 'x' as never })]);
    await render();
    expect(all('mirror-history-item')).toHaveLength(1);
    expect(all('mirror-history-skipped')).toEqual(['2 saved records could not be displayed. They have not been changed or deleted.']);
  });

  it('22b. singular wording for one unreadable record', async () => {
    seed([null]);
    await render();
    expect(all('mirror-history-skipped')).toEqual(['1 saved record could not be displayed. It has not been changed or deleted.']);
    expect(text()).toContain('No saved Workout Mirror sessions to show');
  });

  it('23. the device-local notice is always visible', async () => {
    await render();
    expect(all('mirror-history-notice')).toEqual(['Your Workout Mirror history is stored on this device and is not synced across devices.']);
    await act(async () => root.unmount());
    root = createRoot(host);
    seed([session('a')]);
    await render();
    expect(all('mirror-history-notice')).toHaveLength(1);
  });

  it('keeps the stored order', async () => {
    seed([session('new', { exerciseName: 'Newest' }), session('old', { exerciseName: 'Oldest' })]);
    await render();
    expect(all('mirror-history-name')).toEqual(['Newest', 'Oldest']);
  });

  it('24. the back button calls onBack', async () => {
    await render();
    const back = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Back to exercises'));
    expect(back).toBeTruthy();
    await act(async () => back?.click());
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('28-29. opening and closing never writes: raw storage is identical and setItem/removeItem are never called', async () => {
    seed([null, session('a'), session('b', { sets: 1 as never })]);
    const raw = localStorage.getItem(KEY);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    await render();
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(localStorage.getItem(KEY)).toBe(raw);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});
