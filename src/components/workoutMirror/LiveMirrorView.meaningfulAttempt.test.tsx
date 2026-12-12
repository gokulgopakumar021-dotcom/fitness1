/**
 * U6-D Phase 3 Stage 2, Correction 1: the live \"Not counted\" tally and meaningful-attempt validation.
 *
 * A fidget (a movement that never crossed the engine's existing meaningful-attempt line) that is interrupted by Pause, tracking loss
 * or a camera switch must not raise the tally. A meaningful partial that is interrupted raises it exactly once. Plank stays
 * duration-based. Real engines and the real TrackingGate; the pose service, voice and camera controller are stubbed.
 *
 * (Original header of the Stage 2 file this harness was copied from:) U6-D Phase 3 Stage 2: partial attempts in the live view. Real engines and the real TrackingGate; only the pose service, voice and the
 * camera controller are stubbed. Synthetic frames only: nothing here proves camera or MediaPipe accuracy.
 *
 * Proves the data-integrity rules: an attempt that was not counted never reaches detectedReps, finalReps or a saved set, the tally is
 * live-only, the notice appears once per attempt (not per frame), and Phase 2 behaviour (manual correction, zero-rep protection,
 * completion lock) is unchanged.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveMirrorView } from './LiveMirrorView';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import type { CameraController, CameraState } from '../../services/camera';
import type { MirrorPoint, MirrorSetData } from '../../types/workoutMirror';
import * as F from '../../services/workoutMirror/poseFixtures.testutil';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => {
  const state = { next: null as unknown };
  return Object.assign(state, { detect: vi.fn(() => state.next), speak: vi.fn() });
});

vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({
  mirrorPoseService: { detectForVideo: h.detect, drawSkeleton: () => {} },
}));
vi.mock('../../services/workoutMirror/voiceCoach', () => ({
  globalVoiceCoach: { getEnabled: () => false, setEnabled: () => {}, speakRepCount: () => {}, speakCorrection: h.speak, stop: () => {} },
}));

/** A camera whose state can change: switchCamera() lands a new stream on the other facing and notifies subscribers, like the real one. */
function makeCamera() {
  let state = { status: 'granted', stream: { id: 'cam-1' }, failure: null, notice: null, facing: 'user', canSwitch: true } as unknown as CameraState;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    switchCamera: vi.fn(async () => {
      state = { ...state, stream: { id: 'cam-2' } as unknown as MediaStream, facing: 'environment' } as CameraState;
      listeners.forEach((fn) => fn());
    }),
    stop: () => {},
  } as unknown as CameraController;
}

type RepId = 'squat' | 'pushup' | 'forward_lunge' | 'reverse_lunge' | 'bicep_curl' | 'shoulder_press' | 'jumping_jack';
const IDS: RepId[] = ['squat', 'pushup', 'forward_lunge', 'reverse_lunge', 'bicep_curl', 'shoulder_press', 'jumping_jack'];
/** Same extremes as trackingGate.meaningfulAttempt.test.ts: fidget = in the movement phase, short of the meaningful line. */
const FIDGET: Record<RepId, F.Descriptor> = {
  squat: 140, pushup: 135, forward_lunge: 140, reverse_lunge: 140, bicep_curl: 125, shoulder_press: 110, jumping_jack: { feetRatio: 1.42, arms: 0 },
};
const PARTIAL: Record<RepId, F.Descriptor> = {
  squat: 120, pushup: 115, forward_lunge: 120, reverse_lunge: 120, bicep_curl: 90, shoulder_press: 140, jumping_jack: { feetRatio: 1.9, arms: 0 },
};

describe('LiveMirrorView: only a meaningful attempt is tallied when interrupted', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafQueue: FrameRequestCallback[];
  let clock: number;

  beforeEach(() => {
    h.next = null;
    h.speak.mockClear();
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

  async function mount(exerciseId: RepId | 'plank', onSetCompleted = vi.fn()) {
    await act(async () => {
      root.render(
        <LiveMirrorView exercise={EXERCISE_CATALOG[exerciseId]} cameraController={makeCamera()} onSetCompleted={onSetCompleted} onCancelSession={() => {}} />
      );
    });
    return onSetCompleted;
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
  const click = async (label: string) =>
    act(async () => {
      Array.from(host.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label)?.click();
    });
  const shown = () => host.querySelector('[data-testid="mirror-final-count"]')?.textContent;
  const tally = () => host.querySelector('[data-testid="mirror-not-counted"]')?.textContent ?? null;
  const notice = () => host.querySelector('[data-testid="mirror-attempt-notice"]')?.textContent ?? null;

  const px = (id: RepId, d: F.Descriptor[]) => F.renderFrames(id, d).map((f) => f.landmarks);
  const restN = (id: RepId, n: number) => px(id, F.holdDescriptor(F.PROFILES[id].rest, n));
  /** Rest, out to `extreme`, a short dwell: the movement is held mid-attempt (the exercise stays in its movement phase). */
  const underway = (id: RepId, extreme: F.Descriptor) => {
    const r = F.PROFILES[id].rest;
    return px(id, [...F.holdDescriptor(r, 3), r, ...F.ramp(r, extreme, 8), ...F.holdDescriptor(extreme, 3)]);
  };
  const fullRep = (id: RepId) => px(id, [...F.holdDescriptor(F.PROFILES[id].rest, 8), ...F.cycleDescriptors(id, { dwell: 2 }), ...F.holdDescriptor(F.PROFILES[id].rest, 4)]);

  describe.each(IDS)('%s', (id) => {
    it('a fidget interrupted by Pause does not raise the tally; the next full repetition counts once', async () => {
      await mount(id);
      await feed(underway(id, FIDGET[id]));
      await click('Pause');
      expect(tally()).toBeNull();
      await click('Resume');
      await click('Pause');
      await click('Resume');
      expect(tally()).toBeNull();
      expect(notice()).toBeNull();
      await feed(fullRep(id));
      expect(shown()).toBe('1');
      expect(tally()).toBeNull();
    });

    it('a meaningful partial interrupted by Pause raises the tally exactly once, however often Pause/Resume repeat; the next full repetition counts once', async () => {
      await mount(id);
      await feed(underway(id, PARTIAL[id]));
      expect(tally()).toBeNull(); // nothing has ended yet
      await click('Pause');
      expect(tally()).toBe('Not counted: 1');
      await click('Resume');
      await click('Pause');
      await click('Resume');
      expect(tally()).toBe('Not counted: 1');
      expect(shown()).toBe('0');
      await feed(fullRep(id));
      expect(shown()).toBe('1');
      expect(tally()).toBe('Not counted: 1');
    });
  });

  describe('tracking loss (squat)', () => {
    it('a fidget followed by lost tracking does not raise the tally', async () => {
      await mount('squat');
      await feed(underway('squat', FIDGET.squat));
      await feed([null, null, null, null]);
      expect(tally()).toBeNull();
      expect(notice()).toBeNull();
      await feed(fullRep('squat'));
      expect(shown()).toBe('1');
      expect(tally()).toBeNull();
    });

    it('a meaningful partial followed by lost tracking raises it exactly once, even over a long loss', async () => {
      await mount('squat');
      await feed(underway('squat', PARTIAL.squat));
      await feed(Array.from({ length: 12 }, () => null));
      expect(tally()).toBe('Not counted: 1');
      expect(shown()).toBe('0');
      await feed(fullRep('squat'));
      expect(shown()).toBe('1');
      expect(tally()).toBe('Not counted: 1');
    });
  });

  describe('camera switch (squat)', () => {
    it('a fidget interrupted by a camera switch does not raise the tally (button handler and stream change both interrupt)', async () => {
      await mount('squat');
      await feed(underway('squat', FIDGET.squat));
      await click('Switch Camera');
      expect(tally()).toBeNull();
      await feed(fullRep('squat'));
      expect(shown()).toBe('1');
      expect(tally()).toBeNull();
    });

    it('a meaningful partial interrupted by a camera switch raises it exactly once, not once for the handler and once for the new stream', async () => {
      await mount('squat');
      await feed(underway('squat', PARTIAL.squat));
      await click('Switch Camera');
      expect(tally()).toBe('Not counted: 1');
      expect(notice()).toBeNull();
      await feed(fullRep('squat'));
      expect(shown()).toBe('1');
      expect(tally()).toBe('Not counted: 1');
    });
  });

  describe('consistency between engine outcomes, the gate and the view', () => {
    it('an attempt that ends with an engine outcome and a later interruption of an unrelated fidget tally separately: one each, never twice for one attempt', async () => {
      await mount('squat');
      // 1) a partial that finishes normally: engine outcome, tally 1, one notice.
      await feed([...restN('squat', 3), ...px('squat', F.cycleDescriptors('squat', { extreme: 120 })), ...restN('squat', 3)]);
      expect(tally()).toBe('Not counted: 1');
      expect(notice()).toMatch(/^Rep not counted — go a little lower/);
      // 2) a fidget interrupted: nothing added.
      await feed(underway('squat', FIDGET.squat));
      await click('Pause');
      await click('Resume');
      expect(tally()).toBe('Not counted: 1');
      // 3) a meaningful partial interrupted: +1, and no movement notice is added for it (the tracking banner explains it).
      await feed(underway('squat', PARTIAL.squat));
      await click('Pause');
      expect(tally()).toBe('Not counted: 2');
      expect(shown()).toBe('0');
    });
  });

  describe('plank', () => {
    it('stays duration-based: Pause, loss and a camera switch never show a tally or notice, and the hold already earned is saved', async () => {
      const onSet = await mount('plank');
      await feed(Array.from({ length: 91 }, () => F.buildPose('plank', 180)));
      await click('Pause');
      await click('Resume');
      await click('Switch Camera');
      await feed([null, null, null]);
      expect(tally()).toBeNull();
      expect(notice()).toBeNull();
      await click('Complete Set');
      const set = onSet.mock.calls[0][0] as MirrorSetData;
      expect(set.detectedReps).toBe(0);
      expect(set.holdSeconds).toBeGreaterThanOrEqual(2);
    });
  });
});
