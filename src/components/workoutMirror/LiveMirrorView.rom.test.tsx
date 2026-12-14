/**
 * U6-D Phase 3 Stage 3: live ROM feedback in LiveMirrorView. Real engines and the real TrackingGate; the pose service, voice and camera
 * controller are stubbed. Synthetic frames only: nothing here shows how a real camera or MediaPipe measures a person.
 *
 * Proves: the "Not counted" tally is explained by what the range measurement could say (limited / unconfirmed / not assessed because
 * tracking was interrupted), the three are distinguishable, a fidget or a full repetition adds no ROM line, a plank never shows one,
 * and counts, manual corrections and saved sets are untouched.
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

describe('LiveMirrorView: live ROM feedback explains attempts that were not counted', () => {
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
  const breakdown = () => host.querySelector('[data-testid="mirror-rom-breakdown"]')?.textContent ?? null;
  const notice = () => host.querySelector('[data-testid="mirror-attempt-notice"]')?.textContent ?? null;

  const px = (id: RepId, d: F.Descriptor[]) => F.renderFrames(id, d).map((f) => f.landmarks);
  const restN = (id: RepId, n: number) => px(id, F.holdDescriptor(F.PROFILES[id].rest, n));
  /** Rest, out to `extreme`, a short dwell: the movement is held mid-attempt (the exercise stays in its movement phase). */
  const underway = (id: RepId, extreme: F.Descriptor) => {
    const r = F.PROFILES[id].rest;
    return px(id, [...F.holdDescriptor(r, 3), r, ...F.ramp(r, extreme, 8), ...F.holdDescriptor(extreme, 3)]);
  };
  const fullRep = (id: RepId) => px(id, [...F.holdDescriptor(F.PROFILES[id].rest, 8), ...F.cycleDescriptors(id, { dwell: 2 }), ...F.holdDescriptor(F.PROFILES[id].rest, 4)]);


  /** Full-length cycles whose extreme is clearly short of the engine's peak (limited) or inside its borderline margin (uncertain). */
  const LIMITED: Record<RepId, F.Descriptor> = {
    squat: 120, pushup: 115, forward_lunge: 120, reverse_lunge: 120, bicep_curl: 90, shoulder_press: 140, jumping_jack: { feetRatio: 1.9, arms: 0 },
  };
  const BORDERLINE: Record<RepId, F.Descriptor> = {
    squat: 99, pushup: 93, forward_lunge: 99, reverse_lunge: 99, bicep_curl: 61, shoulder_press: 161, jumping_jack: { feetRatio: 1.55, arms: 1 },
  };
  const attempt = (id: RepId, extreme: F.Descriptor) =>
    px(id, [...F.holdDescriptor(F.PROFILES[id].rest, 8), ...F.cycleDescriptors(id, { extreme, dwell: 2 }), ...F.holdDescriptor(F.PROFILES[id].rest, 4)]);

  describe.each(IDS)('%s', (id) => {
    it('a clearly limited range: not counted, tallied, and explained as LIMITED range (not a tracking problem)', async () => {
      await mount(id);
      await feed(attempt(id, LIMITED[id]));
      expect(shown()).toBe('0');
      expect(tally()).toBe('Not counted: 1');
      expect(breakdown()).toBe('Limited range 1');
      expect(notice()).toMatch(/^Rep not counted/);
      expect(notice()).not.toMatch(/could not be confirmed|tracking/i);
    });

    it('a borderline range: not counted, tallied, and explained as UNCONFIRMED (not as limited)', async () => {
      await mount(id);
      await feed(attempt(id, BORDERLINE[id]));
      expect(shown()).toBe('0');
      expect(tally()).toBe('Not counted: 1');
      expect(breakdown()).toBe('Unconfirmed 1');
      expect(notice()).toMatch(/could not be confirmed/);
      expect(breakdown()).not.toMatch(/Limited/);
    });

    it('a meaningful partial dropped by Pause: tallied, and reported as NOT ASSESSED (tracking), never as limited range', async () => {
      await mount(id);
      await feed(underway(id, PARTIAL[id]));
      await click('Pause');
      expect(tally()).toBe('Not counted: 1');
      expect(breakdown()).toBe('Not assessed (tracking) 1');
      expect(breakdown()).not.toMatch(/Limited|Unconfirmed/);
      await click('Resume');
      await click('Pause');
      expect(breakdown()).toBe('Not assessed (tracking) 1'); // repeated interruptions do not tally it again
    });

    it('a fidget that is interrupted, and a full repetition, add no ROM line and no tally', async () => {
      await mount(id);
      await feed(underway(id, FIDGET[id]));
      await click('Pause');
      await click('Resume');
      expect(breakdown()).toBeNull();
      expect(tally()).toBeNull();
      await feed(fullRep(id));
      expect(shown()).toBe('1');
      expect(breakdown()).toBeNull();
      expect(tally()).toBeNull();
      expect(notice()).toBeNull();
    });
  });

  describe('mixed attempts (squat)', () => {
    it('limited, unconfirmed and tracking-dropped attempts are counted separately; the next full repetition still counts once', async () => {
      await mount('squat');
      await feed(attempt('squat', LIMITED.squat));
      await feed(attempt('squat', BORDERLINE.squat));
      await feed(underway('squat', PARTIAL.squat));
      await click('Pause');
      expect(tally()).toBe('Not counted: 3');
      expect(breakdown()).toBe('Limited range 1 · Unconfirmed 1 · Not assessed (tracking) 1');
      expect(shown()).toBe('0');
      await click('Resume');
      await feed(fullRep('squat'));
      expect(shown()).toBe('1');
      expect(tally()).toBe('Not counted: 3');
    });

    it('lost tracking mid-attempt is reported as not assessed, once, however long the loss', async () => {
      await mount('squat');
      await feed(underway('squat', PARTIAL.squat));
      await feed(Array.from({ length: 12 }, () => null));
      expect(breakdown()).toBe('Not assessed (tracking) 1');
      expect(tally()).toBe('Not counted: 1');
    });

    it('the ROM line never touches the count, manual corrections or the saved set', async () => {
      const onSet = await mount('squat');
      await feed(attempt('squat', LIMITED.squat));
      await feed(attempt('squat', BORDERLINE.squat));
      expect(shown()).toBe('0');
      await click('Add 1 rep');
      expect(shown()).toBe('1');
      expect(breakdown()).toBe('Limited range 1 · Unconfirmed 1');
      await click('Complete Set');
      const set = onSet.mock.calls[0][0] as MirrorSetData;
      expect(set.detectedReps).toBe(0);
      expect(set.finalReps).toBe(1);
      // Saved with the set (Phase 4 Stage 3 Correction 1), beside the counts it never changes.
      expect(set.attemptAssessments?.map((a) => a.rom?.classification)).toEqual(['limited', 'uncertain']);
    });
  });

  describe('plank', () => {
    it('shows no ROM line, no tally and no notice, and the hold is saved as before', async () => {
      const onSet = await mount('plank');
      await feed(Array.from({ length: 91 }, () => F.buildPose('plank', 180)));
      await click('Pause');
      await click('Resume');
      await feed([null, null, null]);
      expect(breakdown()).toBeNull();
      expect(tally()).toBeNull();
      expect(notice()).toBeNull();
      await click('Complete Set');
      const set = onSet.mock.calls[0][0] as MirrorSetData;
      expect(set.detectedReps).toBe(0);
      expect(set.holdSeconds).toBeGreaterThanOrEqual(2);
      expect(set).not.toHaveProperty('attemptAssessments'); // a hold gets no repetition assessments
    });
  });
});
