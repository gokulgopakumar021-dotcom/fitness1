/**
 * U6-D Phase 4 Stage 3: attempt details reach the report from a live set and are saved with that set.
 * Real container, LiveMirrorView, engines, TrackingGate, report and storage. Calibration, camera, pose service and voice are stubbed.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WorkoutMirrorContainer } from './WorkoutMirrorContainer';
import { getMirrorSessions } from '../../services/workoutMirror/mirrorStorage';
import type { MirrorPoint } from '../../types/workoutMirror';
import * as F from '../../services/workoutMirror/poseFixtures.testutil';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => {
  const state = { next: null as unknown, ready: null as null | ((f: 'user') => void) };
  return Object.assign(state, { detect: vi.fn(() => state.next) });
});

vi.mock('./PreWorkoutCalibration', () => ({
  PreWorkoutCalibration: (props: { onReadyToStart: (f: 'user') => void }) => {
    h.ready = props.onReadyToStart;
    return <div />;
  },
}));
vi.mock('../../services/camera', () => ({
  CameraController: class {
    state = { status: 'granted', stream: { id: 'cam-1' }, failure: null, notice: null, facing: 'user', canSwitch: false };
    getState = () => this.state;
    subscribe = () => () => {};
    stop = () => {};
  },
}));
vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({
  mirrorPoseService: { detectForVideo: h.detect, drawSkeleton: () => {}, dispose: () => {} },
}));
vi.mock('../../services/workoutMirror/voiceCoach', () => ({
  globalVoiceCoach: { getEnabled: () => false, setEnabled: () => {}, speakRepCount: () => {}, speakCorrection: () => {}, stop: () => {} },
}));

describe('WorkoutMirrorContainer: the post-workout review of a live set', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafQueue: FrameRequestCallback[];
  let clock: number;

  beforeEach(async () => {
    localStorage.clear();
    h.next = null;
    rafQueue = [];
    clock = 1000;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => rafQueue.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 4, configurable: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<WorkoutMirrorContainer initialExerciseId="squat" onExit={() => {}} />));
    await act(async () => h.ready?.('user'));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (HTMLMediaElement.prototype as unknown as Record<string, unknown>).readyState;
  });

  async function feed(frames: (MirrorPoint[] | null)[]) {
    for (const f of frames) {
      h.next = f;
      const cbs = rafQueue;
      rafQueue = [];
      clock += 33;
      await act(async () => cbs.forEach((cb) => cb(clock)));
    }
  }
  const px = (d: F.Descriptor[]) => F.renderFrames('squat', d).map((f) => f.landmarks);
  const rest = F.PROFILES.squat.rest;
  const attempt = (extreme?: F.Descriptor) =>
    px([...F.holdDescriptor(rest, 8), ...F.cycleDescriptors('squat', { extreme, dwell: 2 }), ...F.holdDescriptor(rest, 4)]);
  const underway = () => px([...F.holdDescriptor(rest, 8), ...F.ramp(rest, 120, 8), ...F.holdDescriptor(120, 3)]);
  const click = (label: string) =>
    act(async () => {
      Array.from(host.querySelectorAll('button'))
        .find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label)
        ?.click();
    });
  const blocks = () => Array.from(host.querySelectorAll('[data-testid="report-set"]'));
  const q = (id: string, block = 0) => blocks()[block]?.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  it('shows each set its own attempts and correction, and saves each list with its own set', async () => {
    await feed(attempt());
    await feed(attempt(120));
    await feed(attempt(99));
    await feed(underway());
    await click('Pause');
    await click('Add 1 rep');
    await click('Complete Set');

    expect(q('set-camera-count')).toBe('1');
    expect(q('set-adjustment')).toBe('+1');
    expect(q('set-final-count')).toBe('2');
    expect(q('set-rom-summary')).toBe('Range of motion: Sufficient 1 · Limited 1 · Uncertain 1 · Unavailable 1');
    expect(q('set-attempt-summary')).toBe(
      'Movement attempts: Completed 1 · Uncertain range 1 · Incomplete range 1 · Abandoned (tracking interrupted) 1'
    );
    expect(host.querySelector('[data-testid="report-save-status"]')?.textContent).toContain('Not saved yet');
    expect(getMirrorSessions()).toHaveLength(0);

    await click('Another set');
    await act(async () => h.ready?.('user'));
    await feed(attempt());
    await click('Complete Set');
    expect(blocks()).toHaveLength(2);
    expect(q('set-attempt-summary', 1)).toBe('Movement attempts: Completed 1');
    expect(q('set-rom-summary', 0)).toContain('Limited 1'); // the first set keeps its own

    await click('Save form report');
    const [saved] = getMirrorSessions();
    expect(saved.sets.map((s) => [s.detectedReps, s.userAdjustedReps, s.finalReps])).toEqual([[1, 1, 2], [1, 0, 1]]);
    expect(saved.sets.map((s) => s.attemptAssessments?.map((a) => a.outcome))).toEqual([
      ['completed', 'incomplete_range', 'uncertain_range', 'abandoned_tracking'],
      ['completed'],
    ]);
    expect(saved.sets[0].attemptAssessments?.map((a) => a.rom?.classification)).toEqual(['sufficient', 'limited', 'uncertain', 'unavailable']);
  });
});
