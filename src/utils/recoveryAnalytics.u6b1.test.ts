import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoggedExercise, LoggedSet, WorkoutSession } from '../types';
import { calculateLocalRecoveryInsights } from './recoveryAnalytics';
import { sessionDayKey } from './localDate';

// U6-B correction 1: elapsed recovery time comes from the real start instant, never from a date-only value read as
// UTC midnight. Asia/Kolkata (UTC+5:30) is used so the UTC date and the local date differ for part of the day.
const ORIGINAL_TZ = process.env.TZ;
const profile = { trainingDaysPerWeek: 4, dailyProteinTarget: 165 } as Parameters<typeof calculateLocalRecoveryInsights>[1];

const sets = (n: number): LoggedSet[] =>
  Array.from({ length: n }, (_, i) => ({ id: `s${i}`, setNumber: i + 1, type: 'working', weight: 100, reps: 10, completed: true, timestamp: '' }));
const bench = (n = 4): LoggedExercise => ({
  id: 'e', name: 'Barbell Bench Press', muscleGroup: 'Chest', equipment: 'barbell', repRange: '8-12', targetRir: 2, restSeconds: 90, sets: sets(n)
});
const session = (over: Partial<WorkoutSession>): WorkoutSession => ({
  id: 'a', dayName: 'Push', date: '2026-12-06', startTime: '', status: 'completed', exercises: [bench()], ...over
});
const chest = (nowIso: string, sessions: WorkoutSession[]) => {
  vi.setSystemTime(new Date(nowIso));
  return calculateLocalRecoveryInsights(sessions, profile, null).muscleRecovery.find((m) => m.muscleGroup === 'Chest')!;
};

beforeEach(() => { process.env.TZ = 'Asia/Kolkata'; vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;
});

describe('exact elapsed hours from the start instant', () => {
  // 02:00 IST on 7 Dec = 20:30 UTC on 6 Dec. The legacy stamp says 6 Dec; the local day is 7 Dec.
  const s = () => session({ date: '2026-12-06', startTime: '2026-12-06T20:30:00.000Z' });

  it('counts hours from the real start, not from UTC midnight of the stored date', () => {
    // 10 h after the start. The old code measured from 6 Dec 00:00 UTC and reported 34 h.
    const r = chest('2026-12-07T06:30:00.000Z', [s()]);
    expect(r).toMatchObject({ hoursSinceLastTrained: 10, timingPrecision: 'exact', recoveryPercentage: 21, status: 'fatigued', recoveryHoursRemaining: 38 });
  });
  it('shows the local session day, not the UTC stamp', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [s()]);
    expect(r.lastTrainedDate).toBe('2026-12-07');
    expect(sessionDayKey(s())).toBe('2026-12-07');
  });
  it('uses the original start when the clock was reset after midnight', () => {
    const reset = session({ date: '2026-12-06', startTime: '2026-12-06T20:30:00.000Z', originalStartTime: '2026-12-06T18:20:00.000Z' });
    const r = chest('2026-12-07T06:30:00.000Z', [reset]);
    expect(r.hoursSinceLastTrained).toBe(12); // from 23:50 IST, not from the reset moment
    expect(r.lastTrainedDate).toBe('2026-12-06');
  });
  it('keeps the formula: 41 h on a 48 h window is exactly 85% and fresh', () => {
    const r = chest('2026-12-08T13:30:00.000Z', [session({ startTime: '2026-12-06T20:30:00.000Z' })]);
    expect(r).toMatchObject({ hoursSinceLastTrained: 41, recoveryPercentage: 85, status: 'fresh' });
  });
});

describe('legacy sessions with no usable start time', () => {
  it('does not claim exact hours and says the timing is date-only', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [session({ date: '2026-12-06', startTime: '' })]); // 12:00 IST on the 7th
    expect(r.hoursSinceLastTrained).toBeUndefined();
    expect(r.timingPrecision).toBe('date-only');
    expect(r.lastTrainedDate).toBe('2026-12-06');
  });
  it('assumes the workout ended at the end of its day, so recovery is never overstated', () => {
    // Dated 6 Dec; now is 12:00 IST on the 7th, which is 12 h after the end of the 6th.
    const r = chest('2026-12-07T06:30:00.000Z', [session({ date: '2026-12-06', startTime: '' })]);
    expect(r).toMatchObject({ recoveryPercentage: 25, status: 'fatigued', recoveryHoursRemaining: 36 });
  });
  it('a legacy session dated today counts as just trained (minimum 1 h), not as negative time', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [session({ date: '2026-12-07', startTime: '' })]);
    expect(r.recoveryPercentage).toBe(2);
    expect(r.hoursSinceLastTrained).toBeUndefined();
  });
  it('treats garbage start times like missing ones', () => {
    for (const startTime of ['not a date', '2026-12-06', 'NaN']) {
      const r = chest('2026-12-07T06:30:00.000Z', [session({ date: '2026-12-06', startTime })]);
      expect(r.timingPrecision, startTime).toBe('date-only');
      expect(r.hoursSinceLastTrained).toBeUndefined();
    }
  });
});

describe('malformed and future-dated sessions', () => {
  it('ignores a session that cannot be placed in time (no usable start or date)', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [session({ date: 'garbage', startTime: 'garbage' })]);
    expect(r).toMatchObject({ recoveryPercentage: 100, status: 'fresh', totalSetsLast7Days: 0 });
    expect(r.hoursSinceLastTrained).toBeUndefined();
  });
  it('ignores a future start instant: no negative hours and no false fatigue', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [session({ startTime: '2026-12-09T06:30:00.000Z', date: '2026-12-09' })]);
    expect(r).toMatchObject({ recoveryPercentage: 100, status: 'fresh', totalSetsLast7Days: 0 });
  });
  it('ignores a future-dated legacy session', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [session({ startTime: '', date: '2026-12-09' })]);
    expect(r).toMatchObject({ recoveryPercentage: 100, status: 'fresh', totalSetsLast7Days: 0 });
  });
  it('falls back to the older real session when a newer one is in the future', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [
      session({ id: 'old', startTime: '2026-12-05T06:30:00.000Z', date: '2026-12-05' }),
      session({ id: 'future', startTime: '2026-12-10T06:30:00.000Z', date: '2026-12-10' })
    ]);
    expect(r.hoursSinceLastTrained).toBe(48);
  });
  it('tolerates a few minutes of clock difference for a workout that just finished', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [session({ startTime: '2026-12-07T06:33:00.000Z' })]);
    expect(r).toMatchObject({ hoursSinceLastTrained: 1, timingPrecision: 'exact' });
  });
  it('still skips abandoned and in-progress sessions', () => {
    const r = chest('2026-12-07T06:30:00.000Z', [session({ status: 'abandoned', startTime: '2026-12-06T20:30:00.000Z' }), session({ status: 'in_progress', startTime: '2026-12-06T20:30:00.000Z' })]);
    expect(r.recoveryPercentage).toBe(100);
  });
});

describe('stored sessions are never modified', () => {
  it('does not mutate the input for exact, legacy or malformed records', () => {
    const input = [
      session({ id: 'a', startTime: '2026-12-06T20:30:00.000Z' }),
      session({ id: 'b', startTime: '', date: '2026-12-05' }),
      session({ id: 'c', startTime: 'x', date: 'y' }),
      session({ id: 'd', startTime: '2026-12-20T00:00:00.000Z', date: '2026-12-20' })
    ];
    const snapshot = JSON.stringify(input);
    chest('2026-12-07T06:30:00.000Z', input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});
