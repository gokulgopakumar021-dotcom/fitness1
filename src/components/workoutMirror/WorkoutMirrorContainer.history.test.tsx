/**
 * U6-D Phase 4 Stage 5A: history inside the Workout Mirror container.
 * Real container, real ExerciseSelector, real MirrorHistoryList and real storage. Only the camera views and the
 * camera / pose services are replaced, so any attempt by history to start them is observable.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WorkoutMirrorContainer } from './WorkoutMirrorContainer';
import type { WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  liveMounts: 0,
  calMounts: 0,
  cameraConstructed: 0,
  cameraStart: vi.fn(),
  cameraStop: vi.fn(),
  poseInit: vi.fn(),
  poseDetect: vi.fn(),
  poseDispose: vi.fn(),
}));

vi.mock('./LiveMirrorView', () => ({
  LiveMirrorView: () => {
    h.liveMounts += 1;
    return <div data-testid="live" />;
  },
}));
vi.mock('./PreWorkoutCalibration', () => ({
  PreWorkoutCalibration: () => {
    h.calMounts += 1;
    return <div data-testid="calibration" />;
  },
}));
vi.mock('../../services/camera', () => ({
  CameraController: class {
    constructor() {
      h.cameraConstructed += 1;
    }
    start = h.cameraStart;
    stop = h.cameraStop;
  },
}));
vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({
  mirrorPoseService: { init: h.poseInit, detectForVideo: h.poseDetect, dispose: h.poseDispose, isReady: () => false },
}));

const KEY = 'ironlog_mirror_sessions_v1';
const stored: WorkoutMirrorSession = {
  id: 'a', userId: 'u', exerciseId: 'squat', exerciseName: 'Bodyweight Squat',
  startedAt: '2026-03-05T10:00:00.000Z', endedAt: '2026-03-05T10:05:00.000Z', totalDurationSec: 60,
  sets: [{ setNumber: 1, detectedReps: 8, userAdjustedReps: 2, finalReps: 10, activeDurationSec: 30, averageFormScore: 90, reps: [], observationsSummary: {} }],
  overallConsistencyScore: 90, primaryObservations: [], feedbackNotes: [],
};

describe('WorkoutMirrorContainer: saved history', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    h.liveMounts = 0;
    h.calMounts = 0;
    h.cameraConstructed = 0;
    [h.cameraStart, h.cameraStop, h.poseInit, h.poseDetect, h.poseDispose].forEach((m) => m.mockClear());
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    host.remove();
  });

  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
  const btn = (label: string) =>
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const click = (label: string) => act(async () => btn(label)?.click());
  const open = () => act(async () => root.render(<WorkoutMirrorContainer />));

  it('the landing screen offers saved history; opening shows the list and back returns to the landing screen', async () => {
    localStorage.setItem(KEY, JSON.stringify([stored]));
    await open();
    expect(host.textContent).toContain('AI Workout Mirror');
    expect(btn('Saved history')).toBeTruthy();
    await click('Saved history');
    expect(q('mirror-history')).not.toBeNull();
    expect(host.textContent).toContain('Bodyweight Squat');
    expect(host.textContent).not.toContain('AI Workout Mirror');
    await click('Back to exercises');
    expect(q('mirror-history')).toBeNull();
    expect(host.textContent).toContain('AI Workout Mirror');
    expect(btn('Saved history')).toBeTruthy();
  });

  it('25-27. opening and closing history never mounts the live view or calibration and never touches camera or pose', async () => {
    await open();
    await click('Saved history');
    await click('Back to exercises');
    await click('Saved history');
    expect(h.liveMounts).toBe(0);
    expect(h.calMounts).toBe(0);
    expect(q('live')).toBeNull();
    expect(q('calibration')).toBeNull();
    expect(h.cameraStart).not.toHaveBeenCalled();
    expect(h.poseInit).not.toHaveBeenCalled();
    expect(h.poseDetect).not.toHaveBeenCalled();
  });

  it('28-29. the raw stored string is unchanged and nothing is written while history is opened and closed', async () => {
    localStorage.setItem(KEY, JSON.stringify([null, stored, { id: 'bad', sets: 4 }]));
    const raw = localStorage.getItem(KEY);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    await open();
    await click('Saved history');
    expect(q('mirror-history-skipped')).not.toBeNull();
    await click('Back to exercises');
    expect(localStorage.getItem(KEY)).toBe(raw);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });

  it('launching an exercise from the landing screen still goes to calibration (existing flow preserved)', async () => {
    await open();
    await click('Launch Mirror');
    expect(q('calibration')).not.toBeNull();
    expect(h.calMounts).toBeGreaterThan(0);
  });

  describe('saved-session detail (Stage 5B)', () => {
    const second: WorkoutMirrorSession = { ...stored, id: 'b', exerciseName: 'Push-up', exerciseId: 'pushup', endedAt: '2026-03-04T08:00:00.000Z' };
    const names = () => Array.from(host.querySelectorAll('[data-testid="mirror-history-name"]')).map((n) => n.textContent);
    const viewButtons = () => Array.from(host.querySelectorAll('button')).filter((b) => b.textContent?.trim() === 'View review') as HTMLButtonElement[];

    it('1, 12. opens the chosen session, goes back to the same list, and back again to the landing screen', async () => {
      localStorage.setItem(KEY, JSON.stringify([stored, second]));
      await open();
      await click('Saved history');
      expect(names()).toEqual(['Bodyweight Squat', 'Push-up']);
      await act(async () => viewButtons()[1]?.click());
      expect(q('mirror-history-detail')).not.toBeNull();
      expect(q('mirror-history')).toBeNull();
      expect(host.querySelector('h1,h2')?.textContent).toBe('Push-up');
      expect(host.querySelectorAll('[data-testid="report-set"]')).toHaveLength(1);
      await click('Back to history');
      expect(q('mirror-history-detail')).toBeNull();
      expect(q('mirror-history')).not.toBeNull();
      expect(names()).toEqual(['Bodyweight Squat', 'Push-up']); // same order and contents
      await click('Back to exercises');
      expect(host.textContent).toContain('AI Workout Mirror');
    });

    it('14. opening and closing history and detail never mounts the live view or calibration and never touches camera or pose', async () => {
      localStorage.setItem(KEY, JSON.stringify([stored, second]));
      await open();
      await click('Saved history');
      await act(async () => viewButtons()[0]?.click());
      await click('Back to history');
      await act(async () => viewButtons()[1]?.click());
      await click('Back to history');
      await click('Back to exercises');
      expect(h.liveMounts).toBe(0);
      expect(h.calMounts).toBe(0);
      expect(h.cameraStart).not.toHaveBeenCalled();
      expect(h.poseInit).not.toHaveBeenCalled();
      expect(h.poseDetect).not.toHaveBeenCalled();
    });

    it('13. nothing is written while history and detail are opened, browsed and closed', async () => {
      localStorage.setItem(KEY, JSON.stringify([null, stored, { id: 'bad', sets: 4 }, second]));
      const raw = localStorage.getItem(KEY);
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
      await open();
      await click('Saved history');
      await act(async () => viewButtons()[0]?.click());
      await click('Back to history');
      await click('Back to exercises');
      expect(localStorage.getItem(KEY)).toBe(raw);
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
    });
  });
});
