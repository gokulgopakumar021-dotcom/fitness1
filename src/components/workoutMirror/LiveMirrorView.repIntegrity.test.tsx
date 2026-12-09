import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LiveMirrorView } from './LiveMirrorView';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import type { CameraController } from '../../services/camera';
import type { MirrorSetData } from '../../types/workoutMirror';
import { MirrorSetRejectedError } from '../../services/workoutMirror/repCount';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The engine is replaced by a fake whose count the test controls; the real count/adjust logic lives in the view.
const h = vi.hoisted(() => ({
  engineCount: 0,
  landmarks: true as boolean,
  setRepCount: (() => {}) as unknown as import('vitest').Mock<(n: number) => void>,
}));

vi.mock('../../services/workoutMirror/exerciseEngines', () => ({
  createExerciseEngine: () => ({
    processFrame: () => ({
      movementPhase: 'idle',
      repCompletedThisFrame: false,
      repCount: h.engineCount,
      formScoreThisFrame: 90,
      observations: [],
      progressPercent: 0,
    }),
    setRepCount: (n: number) => h.setRepCount(n),
    getRepCount: () => h.engineCount,
    reset: () => {},
  }),
}));

vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({
  mirrorPoseService: {
    detectForVideo: () =>
      h.landmarks ? Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 })) : null,
    drawSkeleton: () => {},
  },
}));

vi.mock('../../services/workoutMirror/voiceCoach', () => ({
  globalVoiceCoach: {
    getEnabled: () => false,
    setEnabled: () => {},
    speakRepCount: () => {},
    speakCorrection: () => {},
    stop: () => {},
  },
}));

const camera = {
  getState: () => ({ status: 'granted', stream: null, failure: null, notice: null, facing: 'user', canSwitch: false }),
  subscribe: () => () => {},
  switchCamera: () => {},
  stop: () => {},
} as unknown as CameraController;

describe('LiveMirrorView: counting and completion integrity', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafQueue: FrameRequestCallback[];
  let clock: number;

  beforeEach(() => {
    h.engineCount = 0;
    h.landmarks = true;
    h.setRepCount = vi.fn<(n: number) => void>();
    rafQueue = [];
    clock = 0;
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

  /** Run one camera frame through the view's loop. */
  async function frame() {
    const cbs = rafQueue;
    rafQueue = [];
    clock += 100;
    await act(async () => {
      cbs.forEach((cb) => cb(clock));
    });
  }

  const btn = (label: string) =>
    Array.from(host.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === label || b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  const click = async (label: string) => act(async () => btn(label)?.click());
  const shown = () => host.querySelector('[data-testid="mirror-final-count"]')?.textContent;
  const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? '';
  const lastSet = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[fn.mock.calls.length - 1][0] as MirrorSetData;

  describe('manual adjustment', () => {
    it('detect 3, +1 shows 4 and does not change the engine count', async () => {
      await mount('squat');
      h.engineCount = 3;
      await frame();
      expect(shown()).toBe('3');
      await click('Add 1 rep');
      expect(shown()).toBe('4');
      expect(h.setRepCount).not.toHaveBeenCalled();
    });

    it('detect 3, +1, then another camera frame: the adjustment is not applied twice', async () => {
      const done = await mount('squat');
      h.engineCount = 3;
      await frame();
      await click('Add 1 rep');
      await frame();
      await frame();
      expect(shown()).toBe('4');
      h.engineCount = 4; // one more real camera rep
      await frame();
      expect(shown()).toBe('5');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 4, userAdjustedReps: 1, finalReps: 5 });
    });

    it('-1 gives 2, -3 gives 0, -4 stays 0', async () => {
      await mount('squat');
      h.engineCount = 3;
      await frame();
      await click('Subtract 1 rep');
      expect(shown()).toBe('2');
      await click('Subtract 1 rep');
      await click('Subtract 1 rep');
      expect(shown()).toBe('0');
      await click('Subtract 1 rep');
      expect(shown()).toBe('0');
      await click('Add 1 rep');
      expect(shown()).toBe('1');
    });

    it('detect 0: +1 gives 1, -1 stays 0', async () => {
      await mount('squat');
      await frame();
      await click('Subtract 1 rep');
      expect(shown()).toBe('0');
      await click('Add 1 rep');
      expect(shown()).toBe('1');
    });

    it('pause, adjust, resume keeps the adjustment and the raw count', async () => {
      const done = await mount('squat');
      h.engineCount = 3;
      await frame();
      await click('Pause');
      await click('Add 1 rep');
      await click('Add 1 rep');
      expect(shown()).toBe('5');
      await click('Resume');
      await frame();
      await frame();
      expect(shown()).toBe('5');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 3, userAdjustedReps: 2, finalReps: 5 });
    });

    it('the saved set keeps raw detected, delta and final separately', async () => {
      const done = await mount('squat');
      h.engineCount = 6;
      await frame();
      await click('Subtract 1 rep');
      await click('Subtract 1 rep');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 6, userAdjustedReps: -2, finalReps: 4 });
    });

    it('correcting a count down to zero cannot be completed: nothing is recorded', async () => {
      const done = await mount('squat');
      h.engineCount = 3;
      await frame();
      for (let i = 0; i < 3; i++) await click('Subtract 1 rep');
      expect(shown()).toBe('0');
      await click('Complete Set');
      expect(done).not.toHaveBeenCalled();
      expect(alertText()).toContain('At least one repetition is required');
    });
  });

  describe('duplicate completion', () => {
    it('two taps in the same tick produce one set', async () => {
      const done = await mount('squat');
      h.engineCount = 2;
      await frame();
      await act(async () => {
        const b = btn('Complete Set');
        b?.click();
        b?.click();
      });
      expect(done).toHaveBeenCalledTimes(1);
    });

    it('a failed completion releases the guard so the user can try again', async () => {
      const done = vi.fn().mockImplementationOnce(() => {
        throw new Error('boom');
      });
      await mount('squat', done);
      h.engineCount = 2;
      await frame();
      await click('Complete Set');
      expect(alertText()).toContain('could not be recorded');
      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(2);
    });

    it('a set refused by the container shows its message and releases the guard', async () => {
      const done = vi.fn().mockImplementationOnce(() => {
        throw new MirrorSetRejectedError('At least one repetition is required to complete a set.');
      });
      await mount('squat', done);
      h.engineCount = 2;
      await frame();
      await click('Complete Set');
      expect(alertText()).toContain('At least one repetition is required');
      expect(alertText()).not.toContain('could not be recorded');
      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(2);
    });

    it('a fresh view (the next set) can be completed after the previous one', async () => {
      const first = await mount('squat');
      h.engineCount = 2;
      await frame();
      await click('Complete Set');
      expect(first).toHaveBeenCalledTimes(1);
      await act(async () => root.unmount());
      root = createRoot(host);
      h.engineCount = 1;
      const second = await mount('squat');
      await frame();
      await click('Complete Set');
      expect(second).toHaveBeenCalledTimes(1);
      expect(first).toHaveBeenCalledTimes(1);
    });
  });

  describe('empty sets', () => {
    it('completing with no tracked frame records nothing and invents no score', async () => {
      h.landmarks = false;
      const done = await mount('squat');
      await frame();
      await click('Complete Set');
      expect(done).not.toHaveBeenCalled();
      expect(alertText()).toContain('No movement has been tracked');
    });

    it('zero counted reps is blocked with a clear message and records nothing', async () => {
      const done = await mount('squat');
      await frame();
      await click('Complete Set');
      expect(done).not.toHaveBeenCalled();
      expect(alertText()).toContain('At least one repetition is required');
    });

    it('repeated taps cannot bypass the zero-rep restriction', async () => {
      const done = await mount('squat');
      await frame();
      for (let i = 0; i < 5; i++) await click('Complete Set');
      await act(async () => {
        const b = btn('Complete Set');
        b?.click();
        b?.click();
      });
      expect(done).not.toHaveBeenCalled();
      expect(alertText()).toContain('At least one repetition is required');
    });

    it('a blocked set can be corrected with + and then completes with a real score', async () => {
      const done = await mount('squat');
      await frame();
      await click('Complete Set');
      expect(done).not.toHaveBeenCalled();
      await click('Add 1 rep');
      expect(alertText()).toBe('');
      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(1);
      expect(lastSet(done)).toMatchObject({ detectedReps: 0, userAdjustedReps: 1, finalReps: 1, averageFormScore: 90 });
    });

    it('a count corrected to zero stays blocked until it is raised again, and the user is never locked out', async () => {
      const done = await mount('squat');
      h.engineCount = 2;
      await frame();
      await click('Subtract 1 rep');
      await click('Subtract 1 rep');
      await click('Complete Set');
      await click('Complete Set');
      expect(done).not.toHaveBeenCalled();
      await click('Add 1 rep');
      await click('Complete Set');
      expect(done).toHaveBeenCalledTimes(1);
      expect(lastSet(done)).toMatchObject({ detectedReps: 2, userAdjustedReps: -1, finalReps: 1 });
    });
  });

  describe('Plank', () => {
    it('has no +/- repetition buttons and keeps the hold time out of the rep fields', async () => {
      const done = await mount('plank');
      h.engineCount = 37; // the Plank engine reports good-form seconds
      await frame();
      expect(btn('Add 1 rep')).toBeUndefined();
      expect(btn('Subtract 1 rep')).toBeUndefined();
      expect(shown()).toBe('37');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 37 });
      expect(h.setRepCount).not.toHaveBeenCalled();
    });

    it('the repetition restriction does not apply to a hold: it keeps its own hold-time behaviour', async () => {
      const done = await mount('plank');
      await frame();
      await click('Complete Set');
      expect(done).not.toHaveBeenCalled();
      expect(alertText()).toContain('hold time');
      await click('Complete Set');
      expect(lastSet(done)).toMatchObject({ holdSeconds: 0 });
    });
  });
});
