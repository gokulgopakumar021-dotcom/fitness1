import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addDays, compareDayKeys, compareSessionsChronologically, dayKeyFromInstant, dayKeyToLocalDate, dayRange, diffDays,
  formatDayKey, getSessionDay, isValidDayKey, localDayKey, safeAddDays, sessionDayKey, sessionStartInstantMs, todayKey, weekStartKey
} from './localDate';
import { completedThisWeek, todayWorkoutStatus, lastDoneByDay } from './homeSummary';
import { getFilteredCompletedWorkouts, getPreviousComparisonRange, resolveDateRange } from './timelineEngine';
import { calculateHydrationStreak } from './hydrationStreak';
import { daysSince } from './bodyPresentation';
import { filterSessionsByRange } from './progressionPresentation';
import { extractExerciseHistory } from './progressionEngine';
import { calculateWeeklyAverageWeight } from './calculations';
import { formatSessionDate, suggestNextUp } from './workoutSelection';
import type { WorkoutSession } from '../types';

// Timezones are simulated by setting process.env.TZ for each test and restoring it afterwards.
const ORIGINAL_TZ = process.env.TZ;
const withTz = (tz: string) => { process.env.TZ = tz; };
beforeEach(() => withTz('Asia/Kolkata'));
afterEach(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

const session = (id: string, startTime: string, date: string, extra: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id, dayName: 'Push', date, startTime, status: 'completed', exercises: [], ...extra
} as WorkoutSession);

describe('day keys and calendar arithmetic', () => {
  it('validates real dates only, including leap days', () => {
    expect(isValidDayKey('2028-02-29')).toBe(true);
    expect(isValidDayKey('2026-02-29')).toBe(false);
    expect(isValidDayKey('2026-12-06T10:00:00Z')).toBe(false);
    expect(isValidDayKey(undefined)).toBe(false);
  });
  it('adds and subtracts days across month, year and leap boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(safeAddDays('nope', 1)).toBeNull();
    expect(() => addDays('nope', 1)).toThrow(RangeError);
  });
  it('diffs, orders and ranges by calendar days', () => {
    expect(diffDays('2026-12-06', '2026-12-09')).toBe(3);
    expect(diffDays('2026-12-06', 'bad')).toBeNull();
    expect(compareDayKeys('2026-01-02', '2026-01-10')).toBeLessThan(0);
    expect(compareDayKeys('bad', '2026-01-10')).toBeGreaterThan(0);
    expect(dayRange('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(dayRange('2026-12-06', '2026-12-01')).toEqual([]);
  });
  it('weeks start on Monday', () => {
    expect(weekStartKey('2026-12-06')).toBe('2026-11-30'); // Sunday
    expect(weekStartKey('2026-12-07')).toBe('2026-12-07'); // Monday
    expect(weekStartKey('x')).toBeNull();
  });
  it('arithmetic is not shifted by daylight saving (US spring forward and fall back)', () => {
    withTz('America/Los_Angeles');
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08');
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(diffDays('2026-03-01', '2026-03-31')).toBe(30);
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02');
    expect(diffDays('2026-10-31', '2026-11-02')).toBe(2);
    expect(dayKeyToLocalDate('2026-03-08')!.getDate()).toBe(8);
  });
});

describe('date-only strings are never read as UTC midnight', () => {
  it('formats a day key as the same calendar day in zones on both sides of UTC', () => {
    for (const tz of ['Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Kiritimati', 'UTC']) {
      withTz(tz);
      expect(formatDayKey('2026-12-06', 'en-GB')).toBe('6 Dec 2026');
      expect(localDayKey(dayKeyToLocalDate('2026-12-06')!)).toBe('2026-12-06');
    }
  });
  it('rejects a bare date as an instant and invalid input safely', () => {
    expect(dayKeyFromInstant('2026-12-06')).toBeNull();
    expect(dayKeyFromInstant('garbage')).toBeNull();
    expect(dayKeyFromInstant('')).toBeNull();
    expect(dayKeyFromInstant(undefined)).toBeNull();
    expect(dayKeyFromInstant(NaN)).toBeNull();
    expect(localDayKey(new Date('x'))).toBeNull();
    expect(formatDayKey('bad')).toBe('bad');
    expect(formatDayKey(undefined)).toBe('');
  });
});

describe('local midnight and UTC-versus-local boundaries (Asia/Kolkata, UTC+5:30)', () => {
  it('local midnight starts a new day', () => {
    expect(todayKey(new Date('2026-12-06T18:29:59Z'))).toBe('2026-12-06'); // 23:59:59 IST
    expect(todayKey(new Date('2026-12-06T18:30:00Z'))).toBe('2026-12-07'); // 00:00:00 IST
  });
  it('UTC date differs from the local date between 00:00 and 05:30 IST', () => {
    const now = new Date('2026-12-06T20:00:00Z'); // 01:30 IST on the 7th
    expect(now.toISOString().slice(0, 10)).toBe('2026-12-06');
    expect(todayKey(now)).toBe('2026-12-07');
  });
  it('behind-UTC zone: late evening local is already the next UTC day', () => {
    withTz('America/Los_Angeles');
    const now = new Date('2026-12-07T03:00:00Z'); // 19:00 PST on the 6th
    expect(todayKey(now)).toBe('2026-12-06');
  });
  it('invalid Date falls back to a usable key', () => {
    expect(isValidDayKey(todayKey(new Date('x')))).toBe(true);
  });
});

describe('workouts across midnight', () => {
  const before = session('a', '2026-12-06T18:20:00Z', '2026-12-06'); // 23:50 IST on the 6th
  const after = session('b', '2026-12-06T18:40:00Z', '2026-12-06'); // 00:10 IST on the 7th, legacy UTC stamp says the 6th
  it('assigns each session to its local day, not the UTC stamp', () => {
    expect(sessionDayKey(before)).toBe('2026-12-06');
    expect(sessionDayKey(after)).toBe('2026-12-07');
    expect(getSessionDay(after)).toEqual({ day: '2026-12-07', precision: 'start-time' });
  });
  it('falls back to the stored date without a usable start time, and to null with neither', () => {
    expect(getSessionDay({ startTime: '', date: '2026-12-06' })).toEqual({ day: '2026-12-06', precision: 'date-only' });
    expect(sessionDayKey({ startTime: 'bad', date: 'bad' })).toBeNull();
  });
  it('keeps chronological order within and across days', () => {
    const sorted = [after, before].sort(compareSessionsChronologically);
    expect(sorted.map((s) => s.id)).toEqual(['a', 'b']);
    const sameDay = [session('late', '2026-12-06T10:00:00Z', '2026-12-06'), session('early', '2026-12-06T04:00:00Z', '2026-12-06')];
    expect(sameDay.sort(compareSessionsChronologically).map((s) => s.id)).toEqual(['early', 'late']);
  });
  it('Home, History (timeline) and Next Up agree on the same day', () => {
    const completed = [before, after];
    expect(todayWorkoutStatus(null, completed, '2026-12-07')).toBe('completed');
    expect(completedThisWeek(completed, '2026-12-07').map((s) => s.id)).toEqual(['b']); // Monday 7th starts a new week
    expect(completedThisWeek(completed, '2026-12-06').map((s) => s.id)).toEqual(['a']);
    const range = { startDate: '2026-12-07', endDate: '2026-12-07' };
    expect(getFilteredCompletedWorkouts(completed, range).map((s) => s.id)).toEqual(['b']);
    expect(formatSessionDate(after, 'en-GB')).toBe('7 Dec 2026');
  });
  it('lastDoneByDay uses the local day', () => {
    const s = session('x', '2026-12-06T20:00:00Z', '2026-12-06', { planId: 'p', dayId: 'd1' });
    expect(lastDoneByDay([s], 'p')).toEqual({ d1: '2026-12-07' });
  });
  it('Next Up still follows the most recent completed day', () => {
    const plan = {
      id: 'p', name: 'P', trainingSplit: '', createdAt: '', updatedAt: '', isActive: true,
      days: [{ id: 'd1', dayName: 'A', dayOrder: 1, exercises: [] }, { id: 'd2', dayName: 'B', dayOrder: 2, exercises: [] }]
    } as never;
    const s = session('x', '2026-12-06T20:00:00Z', '2026-12-06', { planId: 'p', dayId: 'd1' });
    expect(suggestNextUp([s], plan)?.day.id).toBe('d2');
  });
  it('malformed sessions do not crash grouping', () => {
    const bad = [session('m', 'bad', 'bad'), session('n', '', '')];
    expect(() => getFilteredCompletedWorkouts(bad, { startDate: '2026-01-01', endDate: '2026-12-31' })).not.toThrow();
    expect(completedThisWeek(bad, '2026-12-06')).toEqual([]);
    expect([...bad].sort(compareSessionsChronologically)).toHaveLength(2);
  });
  it('does not mutate or rewrite stored records', () => {
    const copy = JSON.parse(JSON.stringify(after));
    sessionDayKey(after); getSessionDay(after);
    expect(after).toEqual(copy);
  });
});

describe('analytics grouping stays attached to the intended date', () => {
  it('exercise history reports the local day of the session', () => {
    const s = session('h', '2026-12-06T20:00:00Z', '2026-12-06', {
      exercises: [{
        id: 'e', name: 'Bench', muscleGroup: 'chest', equipment: 'barbell', repRange: '8-12', targetRir: 2, restSeconds: 90,
        sets: [{ id: 's', setNumber: 1, type: 'working', weight: 60, reps: 8, completed: true, timestamp: '' }]
      }] as never
    });
    expect(extractExerciseHistory([s], 'Bench')!.sessions[0].date).toBe('2026-12-07');
  });
  it('nutrition-style keys stay attached: stored day keys are never shifted', () => {
    const logs = [{ date: '2026-12-06', waterMl: 3000 }, { date: '2026-12-05', waterMl: 3000 }] as never;
    const r = calculateHydrationStreak(logs, '2026-12-07', 0, 2500);
    expect(r.recent7Days.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']);
    expect(r.currentStreak).toBe(2);
    expect(r.recent7Days[6].isToday).toBe(true);
  });
  it('hydration streak crosses month and year ends', () => {
    const logs = [{ date: '2026-12-31', waterMl: 3000 }, { date: '2027-01-01', waterMl: 3000 }] as never;
    expect(calculateHydrationStreak(logs, '2027-01-02', 0, 2500).currentStreak).toBe(2);
  });
  it('range presets and previous-period comparison use calendar days', () => {
    const ref = new Date('2026-12-06T20:00:00Z'); // 7th in IST
    expect(resolveDateRange('7d', undefined, undefined, ref)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-07' });
    expect(getPreviousComparisonRange({ startDate: '2026-12-01', endDate: '2026-12-07' })).toEqual({ startDate: '2026-11-24', endDate: '2026-11-30' });
  });
  it('previous-period comparison is unaffected by a DST change inside the range', () => {
    withTz('America/Los_Angeles');
    expect(getPreviousComparisonRange({ startDate: '2026-03-09', endDate: '2026-03-15' })).toEqual({ startDate: '2026-03-02', endDate: '2026-03-08' });
    expect(getPreviousComparisonRange({ startDate: '2026-03-08', endDate: '2026-03-14' })).toEqual({ startDate: '2026-03-01', endDate: '2026-03-07' });
  });
  it('daysSince and range filters count whole local days', () => {
    const now = new Date('2026-12-06T20:00:00Z'); // 2026-12-07 IST
    expect(daysSince('2026-12-07', now)).toBe(0);
    expect(daysSince('2026-12-06', now)).toBe(1);
    expect(daysSince('bad', now)).toBe(0);
    const hs = [{ date: '2026-11-07' }, { date: '2026-11-06' }, { date: 'bad' }] as never;
    expect(filterSessionsByRange(hs, '30d', now)).toHaveLength(1);
  });
  it('weekly average window uses day keys', () => {
    const entries = [{ date: '2026-11-30', weightKg: 80 }, { date: '2026-12-06', weightKg: 82 }, { date: '2026-11-20', weightKg: 90 }] as never;
    expect(calculateWeeklyAverageWeight(entries, '2026-12-07')).toBe(81);
    expect(calculateWeeklyAverageWeight(entries, 'bad-date-ignored')).not.toBeNull();
  });
});

describe('historical records are preserved', () => {
  it('stored date values are read, never written', () => {
    const s = session('old', '2026-10-01T22:00:00Z', '2026-10-01');
    const before = JSON.stringify(s);
    expect(sessionDayKey(s)).toBe('2026-10-02'); // viewed in IST; stored value untouched
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('sessions without originalStartTime (backward compatibility)', () => {
  const base = session('old', '2026-12-06T20:00:00Z', '2026-12-06'); // 01:30 IST on the 7th, no originalStartTime
  it('resolve exactly as before: the local day of startTime', () => {
    expect('originalStartTime' in base).toBe(false);
    expect(sessionDayKey(base)).toBe('2026-12-07');
    expect(getSessionDay(base)).toEqual({ day: '2026-12-07', precision: 'start-time' });
  });
  it('an unusable originalStartTime is ignored rather than trusted', () => {
    for (const bad of ['', 'garbage', '2026-12-06']) {
      expect(sessionDayKey({ ...base, originalStartTime: bad })).toBe('2026-12-07');
    }
  });
  it('a usable originalStartTime decides the day and the start instant', () => {
    const moved = { ...base, startTime: '2026-12-06T19:30:00Z', originalStartTime: '2026-12-06T18:00:00Z' };
    expect(sessionDayKey(moved)).toBe('2026-12-06');
    expect(sessionStartInstantMs(moved)).toBe(Date.parse('2026-12-06T18:00:00Z'));
    expect(sessionStartInstantMs(base)).toBe(Date.parse('2026-12-06T20:00:00Z'));
  });
});
