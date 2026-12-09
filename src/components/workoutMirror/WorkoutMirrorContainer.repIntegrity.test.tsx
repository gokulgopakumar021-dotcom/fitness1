import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WorkoutMirrorContainer } from './WorkoutMirrorContainer';
import { PostWorkoutMirrorReport } from './PostWorkoutMirrorReport';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import { getFormInsights, getMirrorSessions } from '../../services/workoutMirror/mirrorStorage';
import type { MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  live: null as null | { onSetCompleted: (s: unknown) => void },
  ready: null as null | (() => void),
}));

vi.mock('./LiveMirrorView', () => ({
  LiveMirrorView: (props: { onSetCompleted: (s: unknown) => void }) => {
    h.live = props;
    return <div data-testid="live" />;
  },
}));
vi.mock('./PreWorkoutCalibration', () => ({
  PreWorkoutCalibration: (props: { onReadyToStart: (f: 'user') => void }) => {
    h.ready = () => props.onReadyToStart('user');
    return <div data-testid="calibration" />;
  },
}));

const set = (over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  setNumber: 1,
  detectedReps: 3,
  userAdjustedReps: 1,
  finalReps: 4,
  activeDurationSec: 20,
  averageFormScore: 90,
  reps: [],
  observationsSummary: {},
  ...over,
});

describe('WorkoutMirrorContainer: set collection and final counts', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    h.live = null;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  async function startLive(exerciseId: 'squat' | 'plank', onSetLoggedToWorkout?: (n: string, r: number) => void) {
    await act(async () => {
      root.render(<WorkoutMirrorContainer initialExerciseId={exerciseId} onSetLoggedToWorkout={onSetLoggedToWorkout} />);
    });
    await act(async () => h.ready?.());
  }
  const complete = (s: MirrorSetData) => act(async () => h.live?.onSetCompleted(s));
  const text = () => host.textContent ?? '';
  const click = (label: string) => act(async () => (Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined)?.click());

  it('passes the final count on, and a final count of zero stays zero through the container and the report', async () => {
    const logged = vi.fn();
    await startLive('squat', logged);
    await complete(set({ detectedReps: 3, userAdjustedReps: -3, finalReps: 0 }));
    expect(logged).toHaveBeenCalledWith('Bodyweight Squat', 0);
    expect(text()).toContain('1 Set Completed');
    expect(text()).toContain('Total Reps');
    expect(host.querySelector('.text-2xl.font-bold')?.textContent).toBe('0');
    expect(text()).toContain('3 counted by camera');
  });

  it('repeated callback execution produces exactly one set', async () => {
    const logged = vi.fn();
    await startLive('squat', logged);
    await act(async () => {
      h.live?.onSetCompleted(set());
      h.live?.onSetCompleted(set());
      h.live?.onSetCompleted(set());
    });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(text()).toContain('1 Set Completed');
    await click('Save form report');
    expect(getMirrorSessions()[0].sets).toHaveLength(1);
  });

  it('a new set can be collected after the previous one', async () => {
    await startLive('squat');
    await complete(set());
    await click('another set');
    await act(async () => h.ready?.());
    await complete(set({ setNumber: 2, detectedReps: 5, userAdjustedReps: 0, finalReps: 5 }));
    expect(text()).toContain('2 Sets Completed');
    expect(text()).toContain('9'); // 4 + 5 final reps
  });

  it('a failing completion collects nothing and does not lock the container', async () => {
    const logged = vi.fn().mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await startLive('squat', logged);
    await act(async () => {
      expect(() => h.live?.onSetCompleted(set())).toThrow('boom');
    });
    expect(host.querySelector('[data-testid="live"]')).not.toBeNull(); // still on the live view
    await complete(set());
    expect(logged).toHaveBeenCalledTimes(2);
    expect(text()).toContain('1 Set Completed');
  });

  it('a saved zero-final set reloads as zero and Coach insights use the final count', async () => {
    await startLive('squat');
    await complete(set({ detectedReps: 3, userAdjustedReps: -3, finalReps: 0 }));
    await click('Save form report');
    const [stored] = getMirrorSessions();
    expect(stored.sets[0]).toMatchObject({ detectedReps: 3, userAdjustedReps: -3, finalReps: 0 });
    expect(getFormInsights()[0].totalReps).toBe(0);
  });

  it('Plank: hold time is kept as seconds, not passed or shown as repetitions', async () => {
    const logged = vi.fn();
    await startLive('plank', logged);
    await complete(set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 45 }));
    expect(logged).not.toHaveBeenCalled();
    expect(text()).toContain('Good-form Hold');
    expect(text()).toContain('45s');
    expect(text()).not.toContain('Total Reps');
  });
});

describe('PostWorkoutMirrorReport with stored data', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  const render = async (exerciseId: 'squat' | 'plank', sets: MirrorSetData[]) => {
    const session: WorkoutMirrorSession = {
      id: 's',
      userId: 'local-user',
      exerciseId,
      exerciseName: EXERCISE_CATALOG[exerciseId].name,
      startedAt: new Date().toISOString(),
      totalDurationSec: 30,
      overallConsistencyScore: 90,
      primaryObservations: [],
      feedbackNotes: [],
      sets,
    };
    await act(async () => {
      root.render(
        <PostWorkoutMirrorReport exercise={EXERCISE_CATALOG[exerciseId]} session={session} onLogAnotherSet={() => {}} onSaveAndExit={() => {}} onDiscard={() => {}} />
      );
    });
    return host.textContent ?? '';
  };

  it('legacy sets without finalReps still total correctly', async () => {
    const legacy = { setNumber: 1, detectedReps: 12, userAdjustedReps: 12, activeDurationSec: 30, averageFormScore: 90, reps: [], observationsSummary: {} } as MirrorSetData;
    const t = await render('squat', [legacy]);
    expect(host.querySelector('.text-2xl.font-bold')?.textContent).toBe('12');
    // A legacy total is not a camera-verified count: it is labelled as such and no raw camera count is invented.
    expect(t).toContain('Legacy count, not camera-verified');
    expect(t).not.toContain('counted by camera');
  });

  it('a missing count does not become a made-up zero: the detected count is used', async () => {
    const broken = { setNumber: 1, detectedReps: 7, activeDurationSec: 30, averageFormScore: 90, reps: [], observationsSummary: {} } as unknown as MirrorSetData;
    await render('squat', [broken]);
    expect(host.querySelector('.text-2xl.font-bold')?.textContent).toBe('7');
  });

  it('legacy Plank seconds are shown as a hold, not as repetitions', async () => {
    const legacy = { setNumber: 1, detectedReps: 30, userAdjustedReps: 30, activeDurationSec: 30, averageFormScore: 90, reps: [], observationsSummary: {} } as MirrorSetData;
    const t = await render('plank', [legacy]);
    expect(t).toContain('30s');
    expect(t).not.toContain('Total Reps');
  });
});
