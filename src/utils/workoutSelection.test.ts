import { describe, expect, it } from 'vitest';
import type { WorkoutPlan, WorkoutSession } from '../types';
import {
  completedInPlan,
  formatSessionDate,
  lastCompletedInPlan,
  lastSessionByDay,
  orderedDays,
  suggestNextUp
} from './workoutSelection';

const plan: WorkoutPlan = {
  id: 'plan-a',
  name: 'PPL',
  trainingSplit: 'PPL',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  isActive: true,
  // Stored out of order on purpose: the routine's own dayOrder decides.
  days: [
    { id: 'd-legs', dayName: 'Legs', dayOrder: 3, exercises: [] },
    { id: 'd-push', dayName: 'Push', dayOrder: 1, exercises: [] },
    { id: 'd-pull', dayName: 'Pull', dayOrder: 2, exercises: [] }
  ]
};

const session = (id: string, dayId: string | undefined, endIso: string, over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id,
  planId: 'plan-a',
  dayId,
  dayName: 'x',
  date: endIso.slice(0, 10),
  startTime: endIso,
  endTime: endIso,
  status: 'completed',
  exercises: [],
  ...over
});

describe('suggestNextUp', () => {
  it('suggests the first day when nothing is completed', () => {
    const r = suggestNextUp([], plan)!;
    expect(r.day.id).toBe('d-push');
    expect(r.reason).toBe('first');
    expect(r.basedOn).toBeNull();
  });

  it('suggests the second day after a completed first day (routine order, not stored order)', () => {
    const r = suggestNextUp([session('s1', 'd-push', '2026-12-01T10:00:00Z')], plan)!;
    expect(r.day.id).toBe('d-pull');
    expect(r.reason).toBe('next');
    expect(r.basedOn?.id).toBe('s1');
  });

  it('cycles to the first day after the final day', () => {
    const r = suggestNextUp([session('s1', 'd-legs', '2026-12-01T10:00:00Z')], plan)!;
    expect(r.day.id).toBe('d-push');
    expect(r.reason).toBe('cycled');
  });

  it('uses the most recent valid session when there are several', () => {
    const r = suggestNextUp(
      [
        session('old', 'd-legs', '2026-11-20T10:00:00Z'),
        session('new', 'd-pull', '2026-12-03T10:00:00Z'),
        session('mid', 'd-push', '2026-11-28T10:00:00Z')
      ],
      plan
    )!;
    expect(r.basedOn?.id).toBe('new');
    expect(r.day.id).toBe('d-legs');
  });

  it('ignores abandoned and in-progress sessions', () => {
    const r = suggestNextUp(
      [
        session('done', 'd-push', '2026-12-01T10:00:00Z'),
        session('gone', 'd-pull', '2026-12-04T10:00:00Z', { status: 'abandoned' }),
        session('live', 'd-legs', '2026-12-05T10:00:00Z', { status: 'in_progress' })
      ],
      plan
    )!;
    expect(r.basedOn?.id).toBe('done');
    expect(r.day.id).toBe('d-pull');
  });

  it('ignores sessions from another routine, freestyle sessions and days that no longer exist', () => {
    const r = suggestNextUp(
      [
        session('other', 'd-legs', '2026-12-04T10:00:00Z', { planId: 'plan-b' }),
        session('free', undefined, '2026-12-04T11:00:00Z', { planId: undefined }),
        session('nodayid', undefined, '2026-12-04T12:00:00Z'),
        session('deleted', 'd-removed', '2026-12-04T13:00:00Z'),
        session('mine', 'd-push', '2026-12-01T10:00:00Z')
      ],
      plan
    )!;
    expect(r.basedOn?.id).toBe('mine');
    expect(r.day.id).toBe('d-pull');
  });

  it('falls back to the first day, never another routine, when no session matches', () => {
    const r = suggestNextUp([session('other', 'd-pull', '2026-12-04T10:00:00Z', { planId: 'plan-b' })], plan)!;
    expect(r.day.id).toBe('d-push');
    expect(r.reason).toBe('first');
  });

  it('returns null without a routine or without days', () => {
    expect(suggestNextUp([], null)).toBeNull();
    expect(suggestNextUp([], { ...plan, days: [] })).toBeNull();
  });

  it('does not modify its inputs', () => {
    const sessions = [session('s1', 'd-push', '2026-12-01T10:00:00Z')];
    const before = JSON.stringify({ sessions, plan });
    suggestNextUp(sessions, plan);
    lastSessionByDay(sessions, plan);
    orderedDays(plan);
    expect(JSON.stringify({ sessions, plan })).toBe(before);
  });
});

describe('last completed and per-day lookups', () => {
  it('finds the latest completed session per day and overall', () => {
    const list = [
      session('a', 'd-push', '2026-11-01T10:00:00Z'),
      session('b', 'd-push', '2026-12-01T10:00:00Z'),
      session('c', 'd-pull', '2026-11-15T10:00:00Z'),
      session('x', 'd-legs', '2026-12-04T10:00:00Z', { status: 'abandoned' })
    ];
    const byDay = lastSessionByDay(list, plan);
    expect(byDay['d-push'].id).toBe('b');
    expect(byDay['d-pull'].id).toBe('c');
    expect(byDay['d-legs']).toBeUndefined();
    expect(lastCompletedInPlan(list, plan)?.id).toBe('b');
    expect(completedInPlan(list, plan).map((s) => s.id)).toEqual(['b', 'c', 'a']);
  });

  it('returns null when there is no history', () => {
    expect(lastCompletedInPlan([], plan)).toBeNull();
  });
});

describe('formatSessionDate', () => {
  it('uses the real finish time in local time', () => {
    const iso = '2026-12-03T10:00:00Z';
    const expected = new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    expect(formatSessionDate(session('s', 'd-push', iso), 'en-GB')).toBe(expected);
  });

  it('falls back to the stored calendar day without a usable time', () => {
    const s = session('s', 'd-push', '2026-12-03T10:00:00Z', { startTime: '', endTime: undefined, date: '2026-12-03' });
    expect(formatSessionDate(s, 'en-GB')).toBe('3 Dec 2026');
  });
});
