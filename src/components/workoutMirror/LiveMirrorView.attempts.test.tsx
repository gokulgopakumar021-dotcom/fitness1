/**
 * U6-D Phase 3 Stage 2: partial attempts in the live view. Real engines and the real TrackingGate; only the pose service, voice and the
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

function makeCamera() {
  const state = { status: 'granted', stream: { id: 'cam-1' }, failure: null, notice: null, facing: 'user', canSwitch: false } as unknown as CameraState;
  return {
    getState: () => state,
    subscribe: () => () => {},
    switchCamera: vi.fn(),
    stop: () => {},
  } as unknown as CameraController;
}

describe('LiveMirrorView: attempts that are not counted', () => {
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
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (HTMLMediaElement.prototype as unknown as Record<string, unknown>).readyState;
  });

  async function mount(exerciseId: 'squat' | 'plank', onSetCompleted = vi.fn()) {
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

  const sq = (descriptors: F.Descriptor[]) => F.renderFrames('squat', descriptors).map((f) => f.landmarks);
  const rest = (n: number) => sq(F.holdDescriptor(175, n));
  const partial = () => sq(F.cycleDescriptors('squat', { extreme: 120 }));
  const full = () => sq(F.cycleDescriptors('squat', { dwell: 2 }));

  it('a partial squat adds no rep, raises the live tally and shows one not-counted notice', async () => {
    await mount('squat');
    await feed([...rest(3), ...partial(), ...rest(2)]);
    expect(shown()).toBe('0');
    expect(tally()).toBe('Not counted: 1');
    expect(notice()).toMatch(/^Rep not counted — go a little lower to complete the squat\.$/);
    expect(h.speak).toHaveBeenCalledTimes(1);
  });

  it('no tally and no notice appear for normal tracking or for a full repetition', async () => {
    await mount('squat');
    await feed([...rest(3), ...full(), ...rest(3)]);
    expect(shown()).toBe('1');
    expect(tally()).toBeNull();
    expect(notice()).toBeNull();
  });

  it('the notice is not repeated for the same shortfall within a few seconds, while the tally still counts each attempt; a full rep then counts once', async () => {
    await mount('squat');
    await feed([...rest(3), ...partial(), ...partial(), ...rest(2)]);
    expect(tally()).toBe('Not counted: 2');
    expect(h.speak).toHaveBeenCalledTimes(1);
    await feed(full());
    expect(shown()).toBe('1');
    expect(tally()).toBe('Not counted: 2');
  });

  it('the notice clears itself after a few seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await mount('squat');
    await feed([...rest(3), ...partial(), ...rest(2)]);
    expect(notice()).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(3300);
    });
    expect(notice()).toBeNull();
    expect(tally()).toBe('Not counted: 1');
  });

  it('a saved set holds only completed repetitions: partial attempts are in no count and in no stored field', async () => {
    const onSet = await mount('squat');
    await feed([...rest(3), ...partial(), ...full(), ...partial(), ...rest(2)]);
    expect(shown()).toBe('1');
    expect(tally()).toBe('Not counted: 2');
    await click('Complete Set');
    expect(onSet).toHaveBeenCalledTimes(1);
    const set = onSet.mock.calls[0][0] as MirrorSetData;
    expect(set).toMatchObject({ detectedReps: 1, userAdjustedReps: 0, finalReps: 1 });
    expect(set.reps).toHaveLength(1);
    // Attempts that were not counted are kept only in their own field (Phase 4 Stage 3 Correction 1), never among the reps or cues.
    const { attemptAssessments, ...countsAndCues } = set;
    expect(attemptAssessments?.map((a) => a.outcome)).toEqual(['incomplete_range', 'completed', 'incomplete_range']);
    expect(JSON.stringify(countsAndCues)).not.toMatch(/not counted|incomplete|partial|uncertain|abandoned/i);
    expect(Object.keys(set.observationsSummary ?? {}).some((k) => /not counted/i.test(k))).toBe(false);
  });

  it('a set with only partial attempts cannot be completed as a working set (zero-rep protection unchanged)', async () => {
    const onSet = await mount('squat');
    await feed([...rest(3), ...partial(), ...partial(), ...rest(2)]);
    expect(shown()).toBe('0');
    await click('Complete Set');
    await click('Complete Set');
    expect(onSet).not.toHaveBeenCalled();
    expect(host.textContent).toMatch(/zero|0 reps|no reps|at least/i);
  });

  it('manual correction behaves exactly as in Phase 2 and ignores the tally', async () => {
    const onSet = await mount('squat');
    await feed([...rest(3), ...partial(), ...rest(2)]);
    await click('Add 1 rep');
    expect(shown()).toBe('1');
    expect(tally()).toBe('Not counted: 1');
    await click('Complete Set');
    expect(onSet.mock.calls[0][0]).toMatchObject({ detectedReps: 0, userAdjustedReps: 1, finalReps: 1 });
  });

  it('Pause in the middle of an attempt adds exactly one to the tally (handler and lifecycle backstop do not double count), with no second notice', async () => {
    await mount('squat');
    await feed([...rest(3), ...sq([...F.holdDescriptor(175, 1), ...F.ramp(175, 120, 5)])]);
    expect(tally()).toBeNull();
    await click('Pause');
    expect(tally()).toBe('Not counted: 1');
    await click('Resume');
    await click('Pause');
    await click('Resume');
    expect(tally()).toBe('Not counted: 1');
    expect(notice()).toBeNull();
    expect(shown()).toBe('0');
  });

  it('losing tracking in the middle of an attempt tallies it once and shows the tracking banner, not a movement notice', async () => {
    await mount('squat');
    await feed([...rest(3), ...sq([...F.holdDescriptor(175, 1), ...F.ramp(175, 120, 5)])]);
    await feed([null, null, null, null]);
    expect(tally()).toBe('Not counted: 1');
    expect(notice()).toBeNull();
    expect(host.querySelector('[data-testid="mirror-tracking-banner"]')).not.toBeNull();
    expect(shown()).toBe('0');
  });

  it('plank never shows a tally or a not-counted notice, and still records hold seconds with zero reps', async () => {
    const onSet = await mount('plank');
    await feed(Array.from({ length: 91 }, () => F.buildPose('plank', 180)));
    await feed([null, null, null]);
    expect(tally()).toBeNull();
    expect(notice()).toBeNull();
    await click('Complete Set');
    expect(onSet).toHaveBeenCalledTimes(1);
    const set = onSet.mock.calls[0][0] as MirrorSetData;
    expect(set.detectedReps).toBe(0);
    expect(set.holdSeconds).toBeGreaterThanOrEqual(2);
  });
});
