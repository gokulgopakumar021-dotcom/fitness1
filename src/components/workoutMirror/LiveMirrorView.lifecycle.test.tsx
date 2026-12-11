/**
 * U6-D Phase 3 Stage 1 Correction 1: Pause, Resume and camera switch explicitly interrupt tracking in LiveMirrorView.
 *
 * Real engines and the real TrackingGate; only the pose service (landmarks handed over frame by frame), voice and the camera
 * controller are stubbed. Every break here is SHORTER than maxFrameGapMs (500 ms), so the Stage 1 timestamp-gap rule cannot be what
 * abandons the repetition. Synthetic frames only: this proves the wiring and the Phase 2 count model, not camera or MediaPipe accuracy.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveMirrorView } from './LiveMirrorView';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import type { CameraController, CameraState } from '../../services/camera';
import type { MirrorPoint, MirrorSetData } from '../../types/workoutMirror';
import * as F from '../../services/workoutMirror/poseFixtures.testutil';
import { TRACKING_CONFIG } from '../../services/workoutMirror/poseQuality';
import { TrackingGate } from '../../services/workoutMirror/trackingGate';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({ next: null as unknown }));

vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({
  mirrorPoseService: { detectForVideo: () => h.next, drawSkeleton: () => {} },
}));
vi.mock('../../services/workoutMirror/voiceCoach', () => ({
  globalVoiceCoach: { getEnabled: () => false, setEnabled: () => {}, speakRepCount: () => {}, speakCorrection: () => {}, stop: () => {} },
}));

const QUICK_GAP = 200;
const NEED = TRACKING_CONFIG.reacquireFrames;

/** A camera controller whose state the test can change, like the real one notifying its subscribers. */
function makeCamera() {
  let state = { status: 'granted', stream: { id: 'cam-1' }, failure: null, notice: null, facing: 'user', canSwitch: true } as unknown as CameraState;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<CameraState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  /** When true, switchCamera() lands the new stream at once; when false it stays pending (devices still being listed). */
  let switchLands = true;
  const switchCamera = vi.fn(async () => {
    if (switchLands) set({ stream: { id: `cam-${Math.random()}` } as unknown as MediaStream, facing: 'environment' });
  });
  const controller = {
    getState: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    switchCamera,
    stop: () => {},
  } as unknown as CameraController;
  return { controller, set, switchCamera, setSwitchLands: (v: boolean) => (switchLands = v) };
}

describe('LiveMirrorView: explicit lifecycle interruption', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafQueue: FrameRequestCallback[];
  let clock: number;
  let cam: ReturnType<typeof makeCamera>;
  let interruptSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    h.next = null;
    rafQueue = [];
    clock = 1000;
    cam = makeCamera();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 4, configurable: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    interruptSpy = vi.spyOn(TrackingGate.prototype, 'interrupt');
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

  async function mount(exerciseId: 'squat' | 'plank', onSetCompleted = vi.fn()) {
    await act(async () => {
      root.render(
        <LiveMirrorView exercise={EXERCISE_CATALOG[exerciseId]} cameraController={cam.controller} onSetCompleted={onSetCompleted} onCancelSession={() => {}} />
      );
    });
    return onSetCompleted;
  }

  /** One camera frame through the view's loop, `gapMs` after the previous one (plus the normal 33 ms). */
  async function frame(landmarks: MirrorPoint[] | null, gapMs = 0) {
    h.next = landmarks;
    const cbs = rafQueue;
    rafQueue = [];
    clock += 33 + gapMs;
    await act(async () => {
      cbs.forEach((cb) => cb(clock));
    });
  }
  const feed = async (frames: Array<MirrorPoint[] | null>, gapBeforeMs = 0) => {
    for (let i = 0; i < frames.length; i++) await frame(frames[i], i === 0 ? gapBeforeMs : 0);
  };

  const buttons = (label: string) =>
    Array.from(host.querySelectorAll('button')).filter((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label);
  const click = async (label: string, nth = 0) => act(async () => buttons(label)[nth]?.click());
  const shown = () => host.querySelector('[data-testid="mirror-final-count"]')?.textContent;
  const banner = () => host.querySelector('[data-testid="mirror-tracking-banner"]');
  const bannerStatus = () => banner()?.getAttribute('data-tracking-status') ?? null;
  const lastSet = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[fn.mock.calls.length - 1][0] as MirrorSetData;

  const sq = F.PROFILES.squat;
  const standing = (n: number) => Array.from({ length: n }, () => F.buildPose('squat', sq.rest));
  const down = () => F.renderFrames('squat', [sq.rest, ...F.ramp(sq.rest, sq.full, 8), sq.full]).map((f) => f.landmarks);
  const up = () => F.renderFrames('squat', [...F.ramp(sq.full, sq.rest, 8), sq.rest, sq.rest]).map((f) => f.landmarks);
  const fullRep = () => F.repetitionFrames('squat', 1).map((f) => f.landmarks);

  it('mounting does not interrupt: ordinary tracking counts from the first frame, as before', async () => {
    await mount('squat');
    await feed(fullRep());
    await feed(fullRep());
    expect(shown()).toBe('2');
    expect(banner()).toBeNull();
    expect(interruptSpy).not.toHaveBeenCalled();
  });

  describe('quick pause', () => {
    it('pause mid-repetition, resume within 500 ms: the repetition is abandoned, the count is unchanged, reacquisition is required, the next repetition counts once', async () => {
      await mount('squat');
      await feed(down());
      expect(shown()).toBe('0');

      await click('Pause');
      expect(host.textContent).toMatch(/Workout Paused/);
      await click('Resume'); // the dimmer's Resume
      expect(host.textContent).not.toMatch(/Workout Paused/);

      await feed(up().slice(0, 1), QUICK_GAP);
      expect(bannerStatus()).toBe('unstable');
      expect(banner()?.textContent).toMatch(/Hold your position/);
      await feed(up().slice(1));
      expect(shown()).toBe('0');

      await feed(fullRep());
      expect(shown()).toBe('1');
    });

    it('the bottom-bar Resume button interrupts too', async () => {
      await mount('squat');
      await feed(down());
      await click('Pause');
      await click('Resume', 1); // the bottom bar's toggle
      await feed(up(), QUICK_GAP);
      expect(shown()).toBe('0');
    });
  });

  describe('quick camera switch', () => {
    it('the switch abandons the open cycle; new-camera frames within 500 ms credit nothing; completed repetitions stay', async () => {
      await mount('squat');
      await feed(fullRep());
      expect(shown()).toBe('1');
      await feed(down());

      await click('Switch Camera');
      expect(cam.switchCamera).toHaveBeenCalledTimes(1);
      await feed(standing(1), QUICK_GAP);
      expect(bannerStatus()).toBe('unstable');
      await feed(standing(15));
      expect(shown()).toBe('1');

      await feed(fullRep());
      expect(shown()).toBe('2');
    });

    it('while the switch is still pending, old-camera frames cannot finish the cycle either; the new stream interrupts again when it lands', async () => {
      await mount('squat');
      await feed(down());
      cam.setSwitchLands(false);
      await click('Switch Camera');
      await feed(up(), QUICK_GAP); // old camera still delivering
      expect(shown()).toBe('0');

      const calls = interruptSpy.mock.calls.length;
      await act(async () => cam.set({ stream: { id: 'cam-2' } as unknown as MediaStream, facing: 'environment' }));
      expect(interruptSpy.mock.calls.length).toBeGreaterThan(calls);
      await feed(standing(NEED - 1));
      expect(bannerStatus()).toBe('unstable'); // reacquiring on the new camera
    });

    it('a stream change not started from this view (controller restart) also abandons the open cycle', async () => {
      await mount('squat');
      await feed(down());
      await act(async () => cam.set({ stream: { id: 'cam-restarted' } as unknown as MediaStream }));
      await feed(up(), QUICK_GAP);
      expect(shown()).toBe('0');
      await feed(fullRep());
      expect(shown()).toBe('1');
    });
  });

  describe('plank', () => {
    const plankFrames = (n: number) => Array.from({ length: n }, () => F.buildPose('plank', 180));

    it('pause mid-hold, resume within 500 ms: earned time kept, the pause not credited, the first resumed frame adds nothing', async () => {
      const done = await mount('plank');
      // 91 frames at 33 ms = 90 steps = 2.97 s of good form -> 2 s.
      await feed(plankFrames(91));
      await click('Pause');
      await click('Resume');
      // NEED frames back: the first NEED-1 are the reacquisition window; the NEED-th is the first the engine sees, and adds 0.
      // Without the interruption the first frame back would add a capped 200 ms step (3.17 s -> 3 s).
      await feed(plankFrames(NEED), 400);
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 2 });
    });
  });

  describe('regression', () => {
    it('manual corrections and completed reps survive repeated pauses and a camera switch, and are not applied twice', async () => {
      const done = await mount('squat');
      await feed(fullRep());
      await feed(fullRep());
      await click('Add 1 rep');
      expect(shown()).toBe('3');
      for (let i = 0; i < 3; i++) {
        await click('Pause');
        await click('Resume');
      }
      await click('Switch Camera');
      await feed(standing(NEED + 3), QUICK_GAP);
      expect(shown()).toBe('3');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 2, userAdjustedReps: 1, finalReps: 3 });
      expect(done).toHaveBeenCalledTimes(1);
    });

    it('an unrelated UI change mid-repetition (skeleton toggle) does not interrupt: the repetition still counts', async () => {
      await mount('squat');
      await feed(down());
      await click('Toggle skeleton');
      await feed(up());
      expect(shown()).toBe('1');
      expect(interruptSpy).not.toHaveBeenCalled();
    });
  });
});
