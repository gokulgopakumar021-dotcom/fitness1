/**
 * U6-D Phase 4 Stage 4: correction clarity and reset to camera count.
 * Real engines, real TrackingGate, real LiveMirrorView and the real repCount helpers. Only the pose service, voice and camera
 * controller are stubbed, and frames are synthetic: nothing here shows how a real camera measures a person.
 *
 * Proves: camera count, the user's adjustment and the final count are shown separately; Reset returns the adjustment to zero
 * (positive or negative) without touching the camera count, the attempt assessments or the ROM results; Reset is inert at zero;
 * bursts of clicks cannot corrupt the count; the final count never goes below zero; zero-rep protections and the completed-set
 * lock hold; Plank has no correction controls; and a saved set still round-trips through storage.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveMirrorView } from './LiveMirrorView';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import { getMirrorSessions, saveMirrorSessionChecked } from '../../services/workoutMirror/mirrorStorage';
import { applyRepAdjustment, computeFinalReps } from '../../services/workoutMirror/repCount';
import type { CameraController, CameraState } from '../../services/camera';
import type { MirrorPoint, MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';
import * as F from '../../services/workoutMirror/poseFixtures.testutil';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => {
  const state = { next: null as unknown };
  return Object.assign(state, { detect: vi.fn(() => state.next) });
});

vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({
  mirrorPoseService: { detectForVideo: h.detect, drawSkeleton: () => {} },
}));
vi.mock('../../services/workoutMirror/voiceCoach', () => ({
  globalVoiceCoach: { getEnabled: () => false, setEnabled: () => {}, speakRepCount: () => {}, speakCorrection: () => {}, stop: () => {} },
}));

const camera = {
  getState: () => ({ status: 'granted', stream: { id: 'cam-1' }, failure: null, notice: null, facing: 'user', canSwitch: false }) as unknown as CameraState,
  subscribe: () => () => {},
  switchCamera: () => {},
  stop: () => {},
} as unknown as CameraController;

const LIMITED_SQUAT: F.Descriptor = 120; // clearly short of the squat range
const BORDERLINE_SQUAT: F.Descriptor = 99; // inside the borderline margin

describe('LiveMirrorView: correction clarity and reset to camera count', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafQueue: FrameRequestCallback[];
  let clock: number;

  beforeEach(() => {
    h.next = null;
    localStorage.clear();
    rafQueue = [];
    clock = 1000;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 4, configurable: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (HTMLMediaElement.prototype as unknown as Record<string, unknown>).readyState;
  });

  async function mount(exerciseId: 'squat' | 'plank', onSetCompleted: (s: MirrorSetData) => void = vi.fn()) {
    await act(async () => {
      root.render(
        <LiveMirrorView exercise={EXERCISE_CATALOG[exerciseId]} cameraController={camera} onSetCompleted={onSetCompleted} onCancelSession={() => {}} />
      );
    });
    return onSetCompleted as ReturnType<typeof vi.fn>;
  }
  async function frame(landmarks: MirrorPoint[] | null) {
    h.next = landmarks;
    const cbs = rafQueue;
    rafQueue = [];
    clock += 33;
    await act(async () => {
      cbs.forEach((cb) => cb(clock));
    });
  }
  const feed = async (frames: Array<MirrorPoint[] | null>) => {
    for (const f of frames) await frame(f);
  };

  const find = (label: string) =>
    Array.from(host.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const click = async (label: string) => act(async () => find(label)?.click());
  /** Many clicks inside one act(): React batches them, so this is the fastest a user could possibly tap. */
  const burst = async (labels: string[]) =>
    act(async () => {
      const targets = labels.map((l) => find(l));
      targets.forEach((b) => b?.click());
    });
  const text = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
  const final = () => text('mirror-final-count');
  const camTxt = () => text('mirror-camera-count');
  const adjTxt = () => text('mirror-adjustment');
  const lastSet = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[fn.mock.calls.length - 1][0] as MirrorSetData;

  const px = (d: F.Descriptor[]) => F.renderFrames('squat', d).map((f) => f.landmarks);
  const fullRep = () => px([...F.holdDescriptor(F.PROFILES.squat.rest, 8), ...F.cycleDescriptors('squat', { dwell: 2 }), ...F.holdDescriptor(F.PROFILES.squat.rest, 4)]);
  const attempt = (extreme: F.Descriptor) =>
    px([...F.holdDescriptor(F.PROFILES.squat.rest, 8), ...F.cycleDescriptors('squat', { extreme, dwell: 2 }), ...F.holdDescriptor(F.PROFILES.squat.rest, 4)]);
  /** The camera really counts `n` squats. */
  const detect = async (n: number) => {
    for (let i = 0; i < n; i++) await feed(fullRep());
    expect(camTxt()).toBe(String(n));
  };

  describe('display', () => {
    it('shows camera count, your adjustment and the final count as three separate values', async () => {
      await mount('squat');
      await detect(2);
      await click('Add 1 rep');
      await click('Add 1 rep');
      expect(camTxt()).toBe('2');
      expect(adjTxt()).toBe('+2');
      expect(final()).toBe('4');
      expect(text('mirror-count-breakdown')).toMatch(/Camera detected/);
      expect(text('mirror-count-breakdown')).toMatch(/Your adjustment/);
      expect(text('mirror-adjustment-note')).toBe('2 added by you, not detected by the camera');
    });

    it('never describes added reps as camera-detected, and removed reps are described as removed', async () => {
      await mount('squat');
      await detect(3);
      await click('Add 1 rep');
      expect(text('mirror-count-breakdown')).not.toMatch(/verified|camera.*counted.*added/i);
      await click('Reset to camera count');
      await click('Subtract 1 rep');
      await click('Subtract 1 rep');
      expect(adjTxt()).toBe('-2');
      expect(text('mirror-adjustment-note')).toBe('2 removed by you from the camera count');
    });

    it('with no correction the adjustment reads 0 and there is no note', async () => {
      await mount('squat');
      await detect(1);
      expect(adjTxt()).toBe('0');
      expect(text('mirror-adjustment-note')).toBeNull();
      expect(final()).toBe('1');
    });
  });

  describe('corrections and the final count', () => {
    it('positive: detected 3 and +2 gives 5, and that final is what is handed to the completion flow', async () => {
      const done = await mount('squat');
      await detect(3);
      await burst(['Add 1 rep', 'Add 1 rep']);
      expect(final()).toBe('5');
      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(1);
      expect(lastSet(done)).toMatchObject({ detectedReps: 3, userAdjustedReps: 2, finalReps: 5 });
    });

    it('negative: detected 3 and -2 gives 1, and that final is what is handed to the completion flow', async () => {
      const done = await mount('squat');
      await detect(3);
      await burst(['Subtract 1 rep', 'Subtract 1 rep']);
      expect(final()).toBe('1');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 3, userAdjustedReps: -2, finalReps: 1 });
    });

    it('the displayed value and the helpers agree', async () => {
      await mount('squat');
      await detect(3);
      await click('Add 1 rep');
      expect(final()).toBe(String(computeFinalReps(3, applyRepAdjustment(3, 0, 1))));
    });
  });

  describe('reset to camera count', () => {
    it('clears a positive correction: 3 detected, +2, reset gives adjustment 0 and final 3', async () => {
      const done = await mount('squat');
      await detect(3);
      await burst(['Add 1 rep', 'Add 1 rep']);
      expect(final()).toBe('5');
      await click('Reset to camera count');
      expect(camTxt()).toBe('3');
      expect(adjTxt()).toBe('0');
      expect(final()).toBe('3');
      expect(text('mirror-adjustment-note')).toBeNull();
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 3, userAdjustedReps: 0, finalReps: 3 });
    });

    it('clears a negative correction: 3 detected, -2, reset gives adjustment 0 and final 3', async () => {
      const done = await mount('squat');
      await detect(3);
      await burst(['Subtract 1 rep', 'Subtract 1 rep']);
      expect(final()).toBe('1');
      await click('Reset to camera count');
      expect(adjTxt()).toBe('0');
      expect(final()).toBe('3');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 3, userAdjustedReps: 0, finalReps: 3 });
    });

    it('leaves the camera count alone and later camera reps count normally; nothing is fabricated', async () => {
      await mount('squat');
      await detect(2);
      await burst(['Add 1 rep', 'Add 1 rep']);
      await click('Reset to camera count');
      expect(camTxt()).toBe('2');
      await feed(fullRep()); // one more real camera rep after the reset
      expect(camTxt()).toBe('3');
      expect(final()).toBe('3');
    });

    it('does not modify attempt assessments or ROM results (identical to a set that was never corrected)', async () => {
      // Control: the same frames, no correction at all.
      const control = await mount('squat');
      await feed(attempt(LIMITED_SQUAT));
      await feed(attempt(BORDERLINE_SQUAT));
      await feed(fullRep());
      await click('Complete Set');
      const untouched = lastSet(control);
      expect(untouched.attemptAssessments?.length).toBeGreaterThanOrEqual(2);
      expect(untouched.attemptAssessments?.map((a) => a.rom?.classification)).toEqual(expect.arrayContaining(['limited', 'uncertain']));
      await act(async () => root.render(null));
      rafQueue = [];

      // Same frames, with corrections added and then reset.
      const corrected = await mount('squat');
      await feed(attempt(LIMITED_SQUAT));
      await burst(['Add 1 rep', 'Add 1 rep', 'Add 1 rep']);
      await feed(attempt(BORDERLINE_SQUAT));
      await feed(fullRep());
      await click('Reset to camera count');
      await click('Complete Set');
      const afterReset = lastSet(corrected);

      expect(afterReset.userAdjustedReps).toBe(0);
      expect(afterReset.finalReps).toBe(afterReset.detectedReps);
      expect(afterReset.attemptAssessments).toEqual(untouched.attemptAssessments);
      // Rep records carry clock-based observation ids, so compare what is not time-stamped.
      const core = (r: MirrorSetData['reps']) => r.map(({ repNumber, formScore, durationMs, wasCameraVerified }) => ({ repNumber, formScore, durationMs, wasCameraVerified }));
      expect(core(afterReset.reps)).toEqual(core(untouched.reps));
      expect(afterReset.detectedReps).toBe(untouched.detectedReps);
    });

    it('is disabled and inert when the adjustment is already zero', async () => {
      await mount('squat');
      await detect(2);
      expect(find('Reset to camera count')?.disabled).toBe(true);
      await click('Reset to camera count');
      expect(adjTxt()).toBe('0');
      expect(final()).toBe('2');
      await click('Add 1 rep');
      expect(find('Reset to camera count')?.disabled).toBe(false);
      await click('Subtract 1 rep');
      expect(find('Reset to camera count')?.disabled).toBe(true); // +1 then -1 is back to zero
    });
  });

  describe('rapid interaction and the zero floor', () => {
    it('a burst of + and - lands on the exact net adjustment', async () => {
      await mount('squat');
      await detect(3);
      await burst(['Add 1 rep', 'Add 1 rep', 'Add 1 rep', 'Add 1 rep', 'Add 1 rep', 'Subtract 1 rep', 'Subtract 1 rep']);
      expect(adjTxt()).toBe('+3');
      expect(final()).toBe('6');
    });

    it('repeated resets are idempotent and a reset in the middle of a burst is applied exactly once', async () => {
      await mount('squat');
      await detect(3);
      await burst(['Add 1 rep', 'Add 1 rep']);
      await burst(['Reset to camera count', 'Reset to camera count', 'Reset to camera count']);
      expect(adjTxt()).toBe('0');
      expect(final()).toBe('3');
      await click('Add 1 rep'); // a correction exists, so Reset is enabled for the burst
      await burst(['Reset to camera count', 'Add 1 rep', 'Reset to camera count', 'Add 1 rep']);
      expect(adjTxt()).toBe('+1');
      expect(final()).toBe('4');
    });

    it('camera frames after a correction neither duplicate nor erase it', async () => {
      await mount('squat');
      await detect(2);
      await click('Add 1 rep');
      await feed(Array.from({ length: 5 }, () => F.buildPose('squat', F.PROFILES.squat.rest as number)));
      expect(adjTxt()).toBe('+1');
      expect(final()).toBe('3');
    });

    it('the final count can never go below zero, however many times - is pressed', async () => {
      await mount('squat');
      await detect(2);
      await burst(Array.from({ length: 8 }, () => 'Subtract 1 rep'));
      expect(final()).toBe('0');
      expect(adjTxt()).toBe('-2');
      expect(find('Subtract 1 rep')?.disabled).toBe(true);
      await click('Add 1 rep');
      expect(final()).toBe('1'); // one +, not stuck below zero
      expect(adjTxt()).toBe('-1');
    });
  });

  describe('zero-rep completion protections', () => {
    it('a set corrected to zero cannot be completed; reset restores the camera count and it can', async () => {
      const done = await mount('squat');
      await detect(2);
      await burst(['Subtract 1 rep', 'Subtract 1 rep']);
      expect(final()).toBe('0');
      await click('Complete Set');
      await click('Complete Set');
      expect(done).not.toHaveBeenCalled();
      expect(host.textContent).toMatch(/At least one repetition is required/);
      await click('Reset to camera count');
      expect(final()).toBe('2');
      expect(host.textContent).not.toMatch(/At least one repetition is required/);
      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(1);
      expect(lastSet(done)).toMatchObject({ detectedReps: 2, userAdjustedReps: 0, finalReps: 2 });
    });

    it('nothing detected and nothing added still cannot be completed, and Reset does not change that', async () => {
      const done = await mount('squat');
      await feed(Array.from({ length: 6 }, () => F.buildPose('squat', F.PROFILES.squat.rest as number)));
      await click('Reset to camera count');
      await click('Complete Set');
      expect(done).not.toHaveBeenCalled();
    });
  });

  describe('completed sets', () => {
    it('once completed, the counts cannot be changed and the set is handed over exactly once', async () => {
      const done = await mount('squat');
      await detect(3);
      await click('Add 1 rep');
      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(1);
      const snapshot = JSON.parse(JSON.stringify(lastSet(done)));

      expect(find('Add 1 rep')?.disabled).toBe(true);
      expect(find('Subtract 1 rep')?.disabled).toBe(true);
      expect(find('Reset to camera count')?.disabled).toBe(true);
      await burst(['Add 1 rep', 'Subtract 1 rep', 'Subtract 1 rep', 'Reset to camera count']);
      await click('Complete Set');

      expect(final()).toBe('4');
      expect(adjTxt()).toBe('+1');
      expect(camTxt()).toBe('3');
      expect(done).toHaveBeenCalledTimes(1);
      expect(JSON.parse(JSON.stringify(lastSet(done)))).toEqual(snapshot);
    });

    it('if the set is refused by the container, corrections work again', async () => {
      const refuse = vi.fn(() => {
        throw new Error('storage unavailable');
      });
      await mount('squat', refuse);
      await detect(2);
      await click('Add 1 rep');
      await click('Complete Set');
      expect(refuse).toHaveBeenCalledTimes(1);
      expect(find('Reset to camera count')?.disabled).toBe(false);
      await click('Reset to camera count');
      expect(final()).toBe('2');
    });
  });

  describe('plank', () => {
    it('stays duration-based: no repetition correction controls, no count breakdown, the hold is saved as before', async () => {
      const done = await mount('plank');
      await feed(Array.from({ length: 91 }, () => F.buildPose('plank', 180)));
      expect(find('Add 1 rep')).toBeUndefined();
      expect(find('Subtract 1 rep')).toBeUndefined();
      expect(find('Reset to camera count')).toBeUndefined();
      expect(text('mirror-count-breakdown')).toBeNull();
      expect(text('mirror-camera-count')).toBeNull();
      expect(host.textContent).toMatch(/Good Form Hold/);
      await click('Complete Set');
      const set = lastSet(done);
      expect(set).toMatchObject({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0 });
      expect(set.holdSeconds).toBeGreaterThanOrEqual(2);
      expect(set).not.toHaveProperty('attemptAssessments');
    });
  });

  describe('saved assessment persistence', () => {
    it('a reset set, saved and read back, keeps its counts and its assessments exactly', async () => {
      const done = await mount('squat');
      await feed(attempt(LIMITED_SQUAT));
      await feed(fullRep());
      await burst(['Add 1 rep', 'Add 1 rep']);
      await click('Reset to camera count');
      await click('Complete Set');
      const set = lastSet(done);
      expect(set.attemptAssessments?.some((a) => a.rom?.classification === 'limited')).toBe(true);

      const session: WorkoutMirrorSession = {
        id: 'stage4-roundtrip', userId: 'u', exerciseId: 'squat', exerciseName: EXERCISE_CATALOG.squat.name,
        startedAt: new Date().toISOString(), totalDurationSec: 20, overallConsistencyScore: 90,
        primaryObservations: [], feedbackNotes: [], sets: [set],
      };
      expect(saveMirrorSessionChecked(session).ok).toBe(true);
      const back = getMirrorSessions().find((s) => s.id === 'stage4-roundtrip')!.sets[0];
      expect(back.detectedReps).toBe(set.detectedReps);
      expect(back.userAdjustedReps).toBe(0);
      expect(back.finalReps).toBe(set.detectedReps);
      expect(back.attemptAssessments).toEqual(set.attemptAssessments);
    });
  });
});
