/**
 * U6-D Phase 3 Stage 1 Correction 2: no camera frame received while the workout is paused may reach the TrackingGate or the engine.
 *
 * What the source does (verified, unchanged by this correction):
 * - The frame loop only runs pose detection, the gate and the engine when `!isPaused` (LiveMirrorView frame-loop effect).
 * - `isPaused` is in that effect's dependencies, so Pause tears the running loop down (cleanup: `isRunning = false` and
 *   `cancelAnimationFrame`) and starts a new loop that skips every frame. The click's state update, commit and effects all complete
 *   within the click handling (React flushes the effects of a discrete user event synchronously), so no pre-pause loop iteration can run
 *   after Pause.
 * - Pause and Resume each call `TrackingGate.interrupt()` once (handler, plus the lifecycle-effect backstop on the state change).
 *
 * Real engines and the real TrackingGate; only the pose service, voice and the camera controller are stubbed. The test harness does
 * NOT honour cancelAnimationFrame, so the callback queued by the pre-pause loop is still invoked after Pause: these tests therefore also
 * prove that a stale pre-pause iteration does nothing. Synthetic frames only; nothing here proves camera or MediaPipe accuracy.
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
import { PlankEngine, SquatEngine } from '../../services/workoutMirror/exerciseEngines';
import type { EngineFrameResult } from '../../services/workoutMirror/exerciseEngines/types';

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

const NEED = TRACKING_CONFIG.reacquireFrames;
const PAUSED_FRAMES = 30;

function makeCamera() {
  let state = { status: 'granted', stream: { id: 'cam-1' }, failure: null, notice: null, facing: 'user', canSwitch: true } as unknown as CameraState;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<CameraState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const controller = {
    getState: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    switchCamera: vi.fn(async () => set({ stream: { id: `cam-${Math.random()}` } as unknown as MediaStream, facing: 'environment' })),
    stop: () => {},
  } as unknown as CameraController;
  return { controller, set };
}

describe('LiveMirrorView: no processing while paused', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafQueue: FrameRequestCallback[];
  let clock: number;
  let cam: ReturnType<typeof makeCamera>;
  let gateSpy: ReturnType<typeof vi.spyOn>;
  let interruptSpy: ReturnType<typeof vi.spyOn>;
  let squatSpy: ReturnType<typeof vi.spyOn>;
  let plankSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    h.next = null;
    h.detect.mockClear();
    rafQueue = [];
    clock = 1000;
    cam = makeCamera();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {}); // deliberately NOT honoured: stale callbacks still run
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 4, configurable: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    gateSpy = vi.spyOn(TrackingGate.prototype, 'processFrame');
    interruptSpy = vi.spyOn(TrackingGate.prototype, 'interrupt');
    squatSpy = vi.spyOn(SquatEngine.prototype, 'processFrame');
    plankSpy = vi.spyOn(PlankEngine.prototype, 'processFrame');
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

  async function frame(landmarks: MirrorPoint[] | null, gapMs = 0) {
    h.next = landmarks;
    const cbs = rafQueue;
    rafQueue = [];
    clock += 33 + gapMs;
    await act(async () => {
      cbs.forEach((cb) => cb(clock));
    });
  }
  const feed = async (frames: Array<MirrorPoint[] | null>) => {
    for (const f of frames) await frame(f);
  };

  const buttons = (label: string) =>
    Array.from(host.querySelectorAll('button')).filter((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label);
  const click = async (label: string, nth = 0) => act(async () => buttons(label)[nth]?.click());
  const shown = () => host.querySelector('[data-testid="mirror-final-count"]')?.textContent;
  const banner = () => host.querySelector('[data-testid="mirror-tracking-banner"]');
  const bannerStatus = () => banner()?.getAttribute('data-tracking-status') ?? null;
  const paused = () => /Workout Paused/.test(host.textContent ?? '');

  const sq = F.PROFILES.squat;
  const standing = (n: number) => Array.from({ length: n }, () => F.buildPose('squat', sq.rest));
  const down = () => F.renderFrames('squat', [sq.rest, ...F.ramp(sq.rest, sq.full, 8), sq.full]).map((f) => f.landmarks);
  const up = () => F.renderFrames('squat', [...F.ramp(sq.full, sq.rest, 8), sq.rest, sq.rest]).map((f) => f.landmarks);
  const fullRep = () => F.repetitionFrames('squat', 1).map((f) => f.landmarks);
  /** Valid frames that WOULD complete repetitions if they were analysed: the paused user finishing the rep and doing more. */
  const pausedSquatFrames = () => [...up(), ...fullRep(), ...fullRep()].slice(0, PAUSED_FRAMES);
  const plankFrames = (n: number) => Array.from({ length: n }, () => F.buildPose('plank', 180));
  const calls = () => ({ detect: h.detect.mock.calls.length, gate: gateSpy.mock.calls.length, squat: squatSpy.mock.calls.length, plank: plankSpy.mock.calls.length, interrupt: interruptSpy.mock.calls.length });

  describe('A. squat: frames received while paused', () => {
    it('reach neither detection, the gate nor the engine; nothing is credited; resume needs the full window; the next repetition counts once', async () => {
      await mount('squat');
      await feed(down());
      expect(shown()).toBe('0');
      const engineFramesBefore = squatSpy.mock.calls.length;
      expect(engineFramesBefore).toBe(down().length); // the open repetition was being analysed

      await click('Pause');
      expect(paused()).toBe(true);
      const atPause = calls();
      await feed(pausedSquatFrames());
      expect(pausedSquatFrames().length).toBeGreaterThanOrEqual(20);

      // nothing ran: no inference, no gate call (so no reacquisition progress), no engine call, no interruption churn
      expect(calls()).toEqual(atPause);
      expect(shown()).toBe('0');
      expect(paused()).toBe(true);

      await click('Resume');
      expect(paused()).toBe(false);
      const atResume = calls();
      const window = standing(NEED);
      for (let i = 0; i < NEED - 1; i++) {
        await frame(window[i]);
        expect(bannerStatus()).toBe('unstable');
        expect(banner()?.textContent).toMatch(/Hold your position/);
      }
      expect(squatSpy.mock.calls.length).toBe(atResume.squat); // the window is not analysed
      await frame(window[NEED - 1]);
      expect(squatSpy.mock.calls.length).toBe(atResume.squat + 1); // the NEED-th valid frame is the first the engine sees
      expect(bannerStatus()).toBe('recovered');
      expect(shown()).toBe('0'); // the pre-pause repetition stays abandoned

      await feed(fullRep());
      expect(shown()).toBe('1');
    });

    it('the loop iteration queued before Pause does nothing when it fires afterwards (cancelAnimationFrame is not honoured here)', async () => {
      await mount('squat');
      await feed(down());
      const staleCallbacks = [...rafQueue];
      expect(staleCallbacks.length).toBeGreaterThan(0);
      await click('Pause');
      const before = calls();
      h.next = F.buildPose('squat', sq.rest);
      await act(async () => staleCallbacks.forEach((cb) => cb(clock + 33)));
      expect(calls()).toEqual(before);
    });

    it('frames with no pose while paused change nothing either, and show no tracking warning', async () => {
      await mount('squat');
      await feed(down());
      await click('Pause');
      const before = calls();
      await feed(Array.from({ length: 25 }, () => null));
      expect(calls()).toEqual(before);
      expect(banner()).toBeNull(); // no "tracking lost" while the user is simply paused
    });
  });

  describe('B. plank: no duration while paused', () => {
    const lastPlank = () => plankSpy.mock.results.at(-1)!.value as EngineFrameResult;

    it('earned time is frozen during pause, the first analysed frame after resume adds nothing, later frames accrue normally', async () => {
      const done = await mount('plank');
      await feed(plankFrames(91)); // 90 steps x 33 ms = 2.97 s good form
      expect(shown()).toBe('2');
      const earned = lastPlank();
      expect(earned.goodFormDurationSec).toBe(2);

      await click('Pause');
      const atPause = calls();
      await feed(plankFrames(PAUSED_FRAMES)); // ~1 s of valid frames
      expect(calls()).toEqual(atPause);
      expect(shown()).toBe('2');

      await click('Resume');
      await feed(plankFrames(NEED - 1));
      expect(plankSpy.mock.calls.length).toBe(atPause.plank);
      await frame(plankFrames(1)[0]);
      const first = lastPlank();
      expect(plankSpy.mock.calls.length).toBe(atPause.plank + 1);
      expect(first.goodFormDurationSec).toBe(earned.goodFormDurationSec);
      expect(first.activeDurationSec).toBe(earned.activeDurationSec);

      // 31 more frames: 2.97 s + 31 x 33 ms = 3.99 s -> 3 s. Crediting the pause or a capped 200 ms step would give 4 s.
      await feed(plankFrames(31));
      expect(lastPlank().goodFormDurationSec).toBe(3);
      expect(shown()).toBe('3');

      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(1);
      expect(done.mock.calls[0][0]).toMatchObject({ detectedReps: 0, finalReps: 0, holdSeconds: 3 });
    });

    it('repeated pause/resume cycles with frames during each pause never add or remove hold time', async () => {
      await mount('plank');
      await feed(plankFrames(91));
      for (let i = 0; i < 4; i++) {
        await click('Pause');
        await feed(plankFrames(25));
        expect(shown()).toBe('2');
        await click('Resume');
        await feed(plankFrames(NEED)); // window + one zero-time frame
        expect(shown()).toBe('2');
      }
      expect(lastPlank().goodFormDurationSec).toBe(2);
    });
  });

  describe('C. manual corrections and completed sets', () => {
    it('completed reps and a manual +1 are unchanged by paused frames and survive resume; the set is saved once', async () => {
      const done = await mount('squat');
      await feed(fullRep());
      await feed(fullRep());
      await click('Add 1 rep');
      expect(shown()).toBe('3');

      await click('Pause');
      await feed([...fullRep(), ...fullRep()]);
      expect(shown()).toBe('3');
      await click('Resume');
      await feed(standing(NEED + 2));
      expect(shown()).toBe('3');

      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(1);
      expect(done.mock.calls[0][0]).toMatchObject({ detectedReps: 2, userAdjustedReps: 1, finalReps: 3 });
    });

    it('a set ended from the paused screen cannot be changed by frames that arrive afterwards', async () => {
      const done = await mount('squat');
      await feed(fullRep());
      await click('Add 1 rep');
      await click('Pause');
      await click('End Set');
      expect(done).toHaveBeenCalledTimes(1);
      const saved = JSON.parse(JSON.stringify(done.mock.calls[0][0])) as MirrorSetData;
      expect(saved).toMatchObject({ detectedReps: 1, userAdjustedReps: 1, finalReps: 2 });

      await feed([...fullRep(), ...fullRep()]);
      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(1);
      expect(JSON.parse(JSON.stringify(done.mock.calls[0][0]))).toEqual(saved);
    });
  });

  describe('D. regression', () => {
    it('ordinary unpaused tracking: every frame is analysed and two repetitions count two, with no interruption', async () => {
      await mount('squat');
      const frames = [...fullRep(), ...fullRep()];
      await feed(frames);
      expect(shown()).toBe('2');
      expect(squatSpy.mock.calls.length).toBe(frames.length);
      expect(interruptSpy).not.toHaveBeenCalled();
    });

    it('pause and resume each interrupt a bounded number of times, not once per paused frame', async () => {
      await mount('squat');
      await click('Pause');
      const afterPause = interruptSpy.mock.calls.length;
      expect(afterPause).toBeGreaterThan(0);
      expect(afterPause).toBeLessThanOrEqual(2); // handler + lifecycle backstop
      await feed(standing(PAUSED_FRAMES));
      expect(interruptSpy.mock.calls.length).toBe(afterPause);
      await click('Resume');
      expect(interruptSpy.mock.calls.length - afterPause).toBeLessThanOrEqual(2);
      const afterResume = interruptSpy.mock.calls.length;
      await feed(standing(NEED + 5));
      expect(interruptSpy.mock.calls.length).toBe(afterResume); // reacquisition is not reset by ordinary rendering
      expect(bannerStatus()).toBe('recovered');
    });

    it('camera switch still abandons the open repetition', async () => {
      await mount('squat');
      await feed(down());
      await click('Switch Camera');
      await feed(up());
      expect(shown()).toBe('0');
    });

    it('an external stream restart still interrupts, including one that happens while paused', async () => {
      await mount('squat');
      await feed(down());
      await act(async () => cam.set({ stream: { id: 'cam-restarted' } as unknown as MediaStream }));
      await feed(up());
      expect(shown()).toBe('0');

      await feed(standing(3));
      await click('Pause');
      const before = calls();
      await act(async () => cam.set({ stream: { id: 'cam-restarted-2' } as unknown as MediaStream }));
      await feed(standing(10));
      expect(calls().gate).toBe(before.gate); // still paused: nothing analysed
      await click('Resume');
      await feed(standing(NEED - 1));
      expect(bannerStatus()).toBe('unstable');
    });

    it('toggling the skeleton mid-repetition does not interrupt', async () => {
      await mount('squat');
      await feed(down());
      await click('Toggle skeleton');
      await feed(up());
      expect(shown()).toBe('1');
      expect(interruptSpy).not.toHaveBeenCalled();
    });

    it('repeated pause/resume cycles with frames during each pause do not corrupt the count', async () => {
      await mount('squat');
      await feed(fullRep());
      for (let i = 0; i < 4; i++) {
        await feed(down());
        await click('Pause');
        await feed(up());
        await click('Resume');
        await feed(standing(NEED + 2));
        expect(shown()).toBe('1');
      }
      await feed(fullRep());
      expect(shown()).toBe('2');
    });
  });
});
