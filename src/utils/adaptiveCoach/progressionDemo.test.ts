import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROFILE } from '../../storage/db';
import type { LoggedExercise, UserProfile, WorkoutPlan, WorkoutSession } from '../../types';
import { buildCoachingContext } from './context';

/** U6-A: demo sessions must not influence the progression the Coach context derives. */

const NOW = new Date('2026-10-25T10:00:00.000Z');
const profile: UserProfile = { ...DEFAULT_PROFILE };
const dayAgo = (n: number) => new Date(NOW.getTime() - n * 86400000).toISOString().slice(0, 10);

const plan: WorkoutPlan = {
  id: 'plan-1',
  name: 'Single Day',
  trainingSplit: 'Full',
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
  isActive: true,
  days: [
    {
      id: 'd1',
      dayName: 'Push',
      dayOrder: 1,
      exercises: [
        { id: 'e1', name: 'Barbell Bench Press', muscleGroup: 'Chest', equipment: 'barbell', workingSets: 3, repRange: '8-12', targetRir: 2, restSeconds: 90 }
      ]
    }
  ]
};

const logged = (weight: number, reps: number[]): LoggedExercise => ({
  id: 'l1',
  name: 'Barbell Bench Press',
  muscleGroup: 'Chest',
  equipment: 'barbell',
  repRange: '8-12',
  targetRir: 2,
  restSeconds: 90,
  sets: reps.map((r, i) => ({ id: `s${i}`, setNumber: i + 1, type: 'working' as const, weight, reps: r, completed: true, timestamp: '' }))
});

const session = (id: string, daysAgo: number, ex: LoggedExercise, over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id,
  planId: 'plan-1',
  dayId: 'd1',
  dayName: 'Push',
  date: dayAgo(daysAgo),
  startTime: '',
  status: 'completed',
  exercises: [ex],
  ...over
});

const build = (sessions: WorkoutSession[]) =>
  buildCoachingContext({ profile, plans: [plan], activePlanId: 'plan-1', sessions, activeSession: null, sleepLogs: [], now: NOW });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Coach context progression and demo data', () => {
  it('a demo-only history produces no progression evidence', () => {
    const ctx = build([session('demo', 3, logged(80, [12, 12, 12]), { isDemo: true })]);
    expect(ctx.progression['Barbell Bench Press']).toBeUndefined();
  });

  it('demo sessions do not change the progression derived from real sessions', () => {
    const real = session('real', 5, logged(80, [9, 9, 9]));
    const demo = session('demo', 2, logged(100, [12, 12, 12]), { isDemo: true });
    const withDemo = build([real, demo]).progression['Barbell Bench Press'];
    const without = build([real]).progression['Barbell Bench Press'];
    expect(withDemo).toBeDefined();
    expect(withDemo).toEqual(without);
    expect(withDemo.currentWeight).toBe(80);
    expect(withDemo.recommendedWeight).toBe(80);
  });

  it('real sessions still produce a recommendation (the filter keeps flagless records)', () => {
    const p = build([session('real', 5, logged(80, [12, 12, 12]))]).progression['Barbell Bench Press'];
    expect(p.ruleApplied).toBe('A_TOP_REPS_ACHIEVED');
    expect(p.recommendedWeight).toBe(82.5);
  });

  it('only a strict isDemo === true flag marks a session as demo', () => {
    const odd = session('odd', 5, logged(80, [12, 12, 12]), { isDemo: 'yes' as unknown as boolean });
    expect(build([odd]).progression['Barbell Bench Press']?.recommendedWeight).toBe(82.5);
  });
});
