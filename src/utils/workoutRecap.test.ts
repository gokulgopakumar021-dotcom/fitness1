import { describe, expect, it } from 'vitest';
import { buildWorkoutRecap, formatDuration, sessionDurationSeconds } from './workoutRecap';
import type { LoggedSet, WorkoutPlan, WorkoutSession } from '../types';

const set = (id: string, weight: number, reps: number, completed = true, type: LoggedSet['type'] = 'working'): LoggedSet => ({
  id, setNumber: 1, type, weight, reps, completed, timestamp: '2026-01-01T00:00:00.000Z'
});
const session = (id: string, date: string, sets: LoggedSet[], extra: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id, dayName: 'Push', date, startTime: `${date}T10:00:00.000Z`, endTime: `${date}T11:05:00.000Z`, status: 'completed',
  planId: 'p', dayId: 'd1',
  exercises: [{ id: 'e', name: 'Bench Press', muscleGroup: 'chest', equipment: 'barbell', repRange: '6-8', targetRir: 2, restSeconds: 90, sets }],
  ...extra
});
const plan: WorkoutPlan = {
  id: 'p', name: 'Routine', trainingSplit: 'x', createdAt: '', updatedAt: '', isActive: true,
  days: [{ id: 'd1', dayName: 'Push', dayOrder: 1, exercises: [] }, { id: 'd2', dayName: 'Pull', dayOrder: 2, exercises: [] }]
};

describe('buildWorkoutRecap', () => {
  const current = session('now', '2026-03-10', [
    set('w', 40, 10, true, 'warmup'), set('a', 80, 8), set('b', 80, 6), set('c', 100, 5, false)
  ]);

  it('summarises completed sets only, with the same volume rule as the finish dialog', () => {
    const r = buildWorkoutRecap(current, [current], [plan])!;
    expect(r).toMatchObject({
      dayName: 'Push', routineName: 'Routine', durationSeconds: 3900, completedSets: 3, completedWarmupSets: 1,
      totalSets: 4, totalExercises: 1, volume: 80 * 8 + 80 * 6, nextUpDayName: 'Pull'
    });
    expect(r.exercises[0].completedWorkingSets).toEqual([{ weight: 80, reps: 8 }, { weight: 80, reps: 6 }]);
    expect(r.records).toEqual([]);
  });

  it('does not count a skipped set, even when it is marked completed', () => {
    const skipped = session('s', '2026-03-10', [set('a', 80, 8), { ...set('b', 100, 5), skipped: true }]);
    const r = buildWorkoutRecap(skipped, [skipped], [plan])!;
    expect(r).toMatchObject({ completedSets: 1, totalSets: 2, volume: 640 });
    expect(r.exercises[0].completedWorkingSets).toEqual([{ weight: 80, reps: 8 }]);
  });

  describe('records and units', () => {
    const before = session('old', '2026-03-01', [set('a', 77.5, 8)]);
    const units = (byId: Record<string, 'kg' | 'lbs'>) => (s: WorkoutSession) => byId[s.id];
    const records = (history: WorkoutSession[], unitOf?: ReturnType<typeof units>) =>
      buildWorkoutRecap(current, history, [plan], unitOf)!.records;

    it('compares weights logged in the same known unit, ignoring unchecked sets', () => {
      expect(records([before], units({ now: 'kg', old: 'kg' }))).toEqual([
        { exerciseName: 'Bench Press', weight: 80, previousBest: 77.5 }
      ]);
      expect(records([session('old', '2026-03-01', [set('a', 80, 8)])], units({ now: 'kg', old: 'kg' }))).toEqual([]);
    });

    it('converts between known units before comparing', () => {
      const pounds = (w: number) => [session('old', '2026-03-01', [set('a', w, 8)])];
      expect(records(pounds(170), units({ now: 'kg', old: 'lbs' }))).toEqual([
        { exerciseName: 'Bench Press', weight: 80, previousBest: 77.1 }
      ]);
      expect(records(pounds(185), units({ now: 'kg', old: 'lbs' }))).toEqual([]); // 83.9 kg beats 80
    });

    it('announces nothing when any unit is unknown', () => {
      const other = session('other', '2026-02-01', [set('a', 60, 8)]);
      expect(records([before])).toEqual([]); // the app's case: sessions store no unit
      expect(records([before], units({ old: 'kg' }))).toEqual([]);
      expect(records([before], units({ now: 'kg' }))).toEqual([]);
      expect(records([before, other], units({ now: 'kg', old: 'kg' }))).toEqual([]);
    });
  });

  it('ignores abandoned and demo sessions as history, and refuses a non-completed session', () => {
    const abandoned = session('x', '2026-03-01', [set('a', 60, 8)], { status: 'abandoned' });
    const demo = session('y', '2026-03-02', [set('a', 60, 8)], { isDemo: true });
    const r = buildWorkoutRecap(current, [abandoned, demo], [plan], () => 'kg')!;
    expect(r.records).toEqual([]);
    expect(r.exercises[0].previous).toBeNull();
    expect(buildWorkoutRecap({ ...current, status: 'abandoned' }, [], [plan])).toBeNull();
    expect(buildWorkoutRecap({ ...current, status: 'in_progress' }, [], [plan])).toBeNull();
  });

  it('survives missing historical fields', () => {
    const broken = { id: 'b', status: 'completed', date: '2026-01-01' } as unknown as WorkoutSession;
    const partial = { ...current, endTime: undefined, planId: undefined, dayName: '', exercises: undefined } as unknown as WorkoutSession;
    const r = buildWorkoutRecap(partial, [broken], [])!;
    expect(r).toMatchObject({ dayName: 'Workout', routineName: null, finishedAt: null, durationSeconds: null, completedSets: 0, volume: 0, nextUpDayName: null });
  });

  it('uses the frozen clock when finished while paused', () => {
    expect(sessionDurationSeconds({ ...current, isPaused: true, pausedElapsedSeconds: 600 })).toBe(600);
    expect(formatDuration(45)).toBe('45 sec');
    expect(formatDuration(3900)).toBe('1 h 05 min');
  });
});
