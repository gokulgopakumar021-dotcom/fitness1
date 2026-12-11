/**
 * U6-D Phase 3 Stage 1: LiveMirrorView with the REAL engines and the real TrackingGate. Only the pose service (landmarks the test hands
 * over frame by frame), voice and the camera are stubbed. Frames are the Stage 0 synthetic fixtures: this proves the wiring and the
 * Phase 2 count model, not real-camera or MediaPipe accuracy.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveMirrorView } from './LiveMirrorView';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import type { CameraController } from '../../services/camera';
import type { MirrorPoint, MirrorSetData } from '../../types/workoutMirror';
import * as F from '../../services/workoutMirror/poseFixtures.testutil';
import { TRACKING_CONFIG } from '../../services/workoutMirror/poseQuality';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({ next: null as unknown }));

vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({
  mirrorPoseService: { detectForVideo: () => h.next, drawSkeleton: () => {} },
}));
vi.mock('../../services/workoutMirror/voiceCoach', () => ({
  globalVoiceCoach: { getEnabled: () => false, setEnabled: () => {}, speakRepCount: () => {}, speakCorrection: () => {}, stop: () => {} },
}));

const camera = {
  getState: () => ({ status: 'granted', stream: null, failure: null, notice: null, facing: 'user', canSwitch: false }),
  subscribe: () => () => {},
  switchCamera: () => {},
  stop: () => {},
} as unknown as CameraController;

describe('LiveMirrorView: tracking reliability (real engines)', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafQueue: FrameRequestCallback[];
  let clock: number;

  beforeEach(() => {
    h.next = null;
    rafQueue = [];
    clock = 1000;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 4, configurable: true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    delete (HTMLMediaElement.prototype as unknown as Record<string, unknown>).readyState;
  });

  async function mount(exerciseId: 'squat' | 'plank', onSetCompleted = vi.fn()) {
    await act(async () => {
      root.render(
        <LiveMirrorView exercise={EXERCISE_CATALOG[exerciseId]} cameraController={camera} onSetCompleted={onSetCompleted} onCancelSession={() => {}} />
      );
    });
    return onSetCompleted;
  }

  /** One camera frame through the view's loop. `gapMs` > 0 stalls the clock first (Pause, a backgrounded tab, a camera switch). */
  async function frame(landmarks: MirrorPoint[] | null, gapMs = 0) {
    h.next = landmarks;
    const cbs = rafQueue;
    rafQueue = [];
    clock += 33 + gapMs;
    await act(async () => {
      cbs.forEach((cb) => cb(clock));
    });
  }
  const feed = async (frames: F.Frame[]) => {
    for (const f of frames) await frame(f.landmarks);
  };

  const btn = (label: string) =>
    Array.from(host.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === label || b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  const click = async (label: string) => act(async () => btn(label)?.click());
  const shown = () => host.querySelector('[data-testid="mirror-final-count"]')?.textContent;
  const banner = () => host.querySelector('[data-testid="mirror-tracking-banner"]');
  const bannerStatus = () => banner()?.getAttribute('data-tracking-status') ?? null;
  const lastSet = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[fn.mock.calls.length - 1][0] as MirrorSetData;

  const sq = F.PROFILES.squat;
  const standing = () => F.buildPose('squat', sq.rest);
  const bottom = () => F.buildPose('squat', sq.full);
  const standingFrames = (n: number): F.Frame[] => Array.from({ length: n }, () => ({ tMs: 0, landmarks: standing() }));
  const hidden = () => F.buildPose('squat', sq.rest, { visibility: 0.05 });

  describe('banner states', () => {
    it('shows nothing while tracking normally, and the squat count still works', async () => {
      await mount('squat');
      await feed(F.repetitionFrames('squat', 2));
      expect(banner()).toBeNull();
      expect(shown()).toBe('2');
    });

    it('partly hidden pose: warns, names the body part, says counting is paused, and shows no percentage', async () => {
      await mount('squat');
      await feed(F.repetitionFrames('squat', 1).slice(0, 5));
      await frame(hidden());
      expect(bannerStatus()).toBe('unstable');
      expect(banner()?.textContent).toMatch(/Counting is paused/);
      expect(banner()?.textContent).toMatch(/in view/);
      expect(host.textContent).not.toMatch(/\d\s*%/); // the old confidence figure is gone, and so is any other percentage in the live view
    });

    it('no pose for longer than the lost threshold: tracking lost, then reacquiring, then recovered, then back to nothing', async () => {
      await mount('squat');
      await feed(F.repetitionFrames('squat', 1).slice(0, 5));
      for (let i = 0; i < 20; i++) await frame(null);
      expect(bannerStatus()).toBe('lost');
      expect(banner()?.textContent).toMatch(/Tracking lost\. Counting is paused/);

      await frame(standing());
      expect(bannerStatus()).toBe('unstable');
      expect(banner()?.textContent).toMatch(/Hold your position/);

      await feed(standingFrames(TRACKING_CONFIG.reacquireFrames - 1)); // 1 + (need - 1) valid frames in a row
      expect(bannerStatus()).toBe('recovered');
      expect(banner()?.textContent).toMatch(/Tracking recovered\. Counting resumed/);

      // After recoveredDisplayMs the message goes away on its own.
      for (let i = 0; i < Math.ceil(TRACKING_CONFIG.recoveredDisplayMs / 33) + 2; i++) await frame(standing());
      expect(banner()).toBeNull();
    });

    it('the phase chip stops showing a stale phase while counting is paused', async () => {
      await mount('squat');
      await feed(F.repetitionFrames('squat', 1).slice(0, 8));
      await frame(null);
      expect(host.textContent).toMatch(/Tracking paused/);
    });
  });

  describe('counting safety', () => {
    it('pause at the bottom, resume standing: no repetition is credited', async () => {
      await mount('squat');
      const down = F.repetitionFrames('squat', 1).slice(0, 11); // rest -> bottom
      await feed(down);
      expect(shown()).toBe('0');
      await click('Pause');
      await click('Resume');
      await frame(standing(), 5000); // the clock stalled while paused
      await feed(standingFrames(20));
      expect(shown()).toBe('0');
    });

    it('lost at the bottom, back standing: no repetition; the next full repetition counts once', async () => {
      await mount('squat');
      await feed(F.repetitionFrames('squat', 1).slice(0, 11));
      for (let i = 0; i < 150; i++) await frame(null);
      await feed(standingFrames(20));
      expect(shown()).toBe('0');
      await feed(F.repetitionFrames('squat', 1));
      expect(shown()).toBe('1');
    });

    it('a completed repetition survives a later interruption', async () => {
      await mount('squat');
      await feed(F.repetitionFrames('squat', 1));
      expect(shown()).toBe('1');
      for (let i = 0; i < 40; i++) await frame(null);
      await feed(standingFrames(10));
      expect(shown()).toBe('1');
    });

    it('invalid landmarks never reach the engine as movement: frames with required joints hidden do not count even if the coordinates move', async () => {
      await mount('squat');
      const moving = F.repetitionFrames('squat', 3).map((f) => ({ ...f, landmarks: f.landmarks!.map((p) => ({ ...p, visibility: 0.1 })) }));
      await feed(moving);
      expect(shown()).toBe('0');
    });
  });

  describe('Phase 2 data model is untouched by recovery', () => {
    it('a manual +1 given before an interruption is kept through loss and recovery and is not applied twice', async () => {
      const done = await mount('squat');
      await feed(F.repetitionFrames('squat', 2));
      await click('Add 1 rep');
      expect(shown()).toBe('3');
      for (let i = 0; i < 40; i++) await frame(null);
      await feed(standingFrames(10));
      await feed(F.repetitionFrames('squat', 1));
      expect(shown()).toBe('4'); // 3 camera reps + 1 manual
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 3, userAdjustedReps: 1, finalReps: 4 });
    });

    it('adjusting while tracking is lost works and survives recovery', async () => {
      const done = await mount('squat');
      await feed(F.repetitionFrames('squat', 1));
      for (let i = 0; i < 20; i++) await frame(null);
      await click('Subtract 1 rep');
      await click('Add 1 rep');
      await click('Add 1 rep');
      expect(shown()).toBe('2');
      await feed(standingFrames(10));
      expect(shown()).toBe('2');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 1, userAdjustedReps: 1, finalReps: 2 });
    });

    it('a completed set is not changed by interruptions in the next set', async () => {
      const done = await mount('squat');
      await feed(F.repetitionFrames('squat', 2));
      await click('Complete Set');
      const first = JSON.parse(JSON.stringify(lastSet(done)));
      expect(first).toMatchObject({ detectedReps: 2, finalReps: 2 });

      // second set: a fresh view (the container keys it per set), with an interruption in the middle of a repetition
      await act(async () => root.unmount());
      root = createRoot(host);
      const done2 = await mount('squat');
      await feed(F.repetitionFrames('squat', 1).slice(0, 9));
      for (let i = 0; i < 30; i++) await frame(null);
      await feed(standingFrames(12));
      await feed(F.repetitionFrames('squat', 1));
      await click('Complete Set');
      expect(lastSet(done2)).toMatchObject({ detectedReps: 1, finalReps: 1 });
      expect(JSON.parse(JSON.stringify(done.mock.calls[0][0]))).toEqual(first);
      expect(done).toHaveBeenCalledTimes(1);
    });
  });

  describe('plank', () => {
    const plankHold = (n: number) => F.renderFrames('plank', F.holdDescriptor(180, n), { dtMs: 33 });

    it('says that TIMING is paused, not counting, and keeps its hold seconds and zero reps', async () => {
      const done = await mount('plank');
      await feed(plankHold(60));
      await frame(null);
      expect(banner()?.textContent).toMatch(/Timing is paused/);
      expect(banner()?.textContent).not.toMatch(/Counting/);
      await feed(plankHold(40));
      expect(btn('Add 1 rep')).toBeUndefined(); // still no rep controls for a hold
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0 });
      expect(lastSet(done).holdSeconds).toBeGreaterThan(0);
    });
  });
});
