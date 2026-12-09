import { describe, it, expect, beforeEach } from 'vitest';
import { getFormInsights, getMirrorSessions, saveMirrorSession } from './mirrorStorage';
import { MirrorSetData, WorkoutMirrorExerciseId, WorkoutMirrorSession } from '../../types/workoutMirror';
import { scopedKey } from '../../storage/storageScope';

const baseSet = (over: Partial<MirrorSetData>): MirrorSetData => ({
  setNumber: 1,
  detectedReps: 0,
  userAdjustedReps: 0,
  activeDurationSec: 30,
  averageFormScore: 90,
  reps: [],
  observationsSummary: {},
  ...over,
});

const session = (id: string, exerciseId: WorkoutMirrorExerciseId, sets: MirrorSetData[]): WorkoutMirrorSession => ({
  id,
  userId: 'local-user',
  exerciseId,
  exerciseName: exerciseId === 'plank' ? 'Plank' : 'Bodyweight Squat',
  startedAt: new Date().toISOString(),
  totalDurationSec: 60,
  sets,
  overallConsistencyScore: 90,
  primaryObservations: [],
  feedbackNotes: [],
});

beforeEach(() => localStorage.clear());

describe('Mirror storage keeps the final count', () => {
  it('a final count of zero survives save and reload', () => {
    saveMirrorSession(session('a', 'squat', [baseSet({ detectedReps: 3, userAdjustedReps: -3, finalReps: 0 })]));
    const [loaded] = getMirrorSessions();
    expect(loaded.sets[0]).toMatchObject({ detectedReps: 3, userAdjustedReps: -3, finalReps: 0 });
    expect(getFormInsights()[0].totalReps).toBe(0); // not replaced by the detected 3
  });

  it('insights use the final count, not the raw one', () => {
    saveMirrorSession(
      session('a', 'squat', [
        baseSet({ detectedReps: 10, userAdjustedReps: 2, finalReps: 12 }),
        baseSet({ setNumber: 2, detectedReps: 8, userAdjustedReps: -3, finalReps: 5 }),
      ])
    );
    expect(getFormInsights()[0].totalReps).toBe(17);
  });

  it('legacy records without finalReps still load and count safely', () => {
    localStorage.setItem(
      scopedKey('ironlog_mirror_sessions_v1'),
      JSON.stringify([session('old', 'squat', [baseSet({ detectedReps: 12, userAdjustedReps: 12 })])])
    );
    expect(getMirrorSessions()[0].sets[0].finalReps).toBeUndefined();
    expect(getFormInsights()[0].totalReps).toBe(12);
  });

  it('a corrupt record without sets does not break insights', () => {
    const broken = { ...session('x', 'squat', []), sets: undefined } as unknown as WorkoutMirrorSession;
    localStorage.setItem(scopedKey('ironlog_mirror_sessions_v1'), JSON.stringify([broken]));
    expect(getFormInsights()[0].totalReps).toBe(0);
  });

  it('Plank is reported as hold time, not repetitions', () => {
    saveMirrorSession(session('p', 'plank', [baseSet({ finalReps: 0, holdSeconds: 45 })]));
    const [insight] = getFormInsights();
    expect(insight.totalReps).toBe(0);
    expect(insight.totalHoldSeconds).toBe(45);
  });

  it('legacy Plank seconds are not reported as repetitions', () => {
    saveMirrorSession(session('p', 'plank', [baseSet({ detectedReps: 30, userAdjustedReps: 30 })]));
    const [insight] = getFormInsights();
    expect(insight.totalReps).toBe(0);
    expect(insight.totalHoldSeconds).toBe(30);
  });
});
