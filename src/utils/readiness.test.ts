import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LoggedExercise, LoggedSet, SetType, WorkoutSession } from '../types';
import { addDays } from './localDate';
import {
  CONSECUTIVE_DAYS_SIGNAL,
  READINESS_STATUS_LABELS,
  RECENT_HISTORY_DAYS,
  calculateReadiness,
  collectTrainingDays,
  countConsecutiveTrainingDays,
  isQualifyingSet,
  sessionHasQualifyingSet
} from './readiness';

// U6-C R1. Timezones are simulated by setting process.env.TZ for each test and restoring it afterwards, like localDate.test.ts.
const ORIGINAL_TZ = process.env.TZ;
const ZONES = ['UTC', 'Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Kiritimati'] as const;
let tick = 0;

/** An instant at a LOCAL wall-clock time on a local day key, in the zone currently set. */
const localInstant = (day: string, hour = 10, minute = 0): Date =>
  new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), hour, minute, 0, 0);

const set = (over: Partial<LoggedSet> = {}): LoggedSet => ({
  id: `s${tick++}`, setNumber: 1, type: 'working' as SetType, weight: 100, reps: 10, completed: true, timestamp: '', ...over
});
const sets = (n: number, over: Partial<LoggedSet> = {}): LoggedSet[] => Array.from({ length: n }, () => set(over));
const exercise = (name: string, muscleGroup: string, s: LoggedSet[]): LoggedExercise => ({
  id: `e${tick++}`, name, muscleGroup, equipment: 'barbell', repRange: '8-12', targetRir: 2, restSeconds: 90, sets: s
});

/** A completed session started at 10:00 local on `day`, stamped like pre-U6-B data (the UTC date of the instant). */
const train = (day: string, n = 4, over: Partial<WorkoutSession> = {}, hour = 10): WorkoutSession => {
  const start = localInstant(day, hour);
  return {
    id: `w${tick++}`, dayName: 'Push', date: start.toISOString().slice(0, 10), startTime: start.toISOString(), status: 'completed',
    exercises: [exercise('Barbell Bench Press', 'Chest', sets(n))], ...over
  };
};

const TODAY = '2026-12-07';
const day = (offset: number): string => addDays(TODAY, offset);
const NOW = (): Date => localInstant(TODAY, 12);

/** Baseline weeks of `weekly` sets each (one session per baseline week) so that all four baseline weeks are usable. */
const baseline = (weekly: number): WorkoutSession[] => [-35, -28, -21, -14].map((o) => train(day(o), weekly));

describe.each(ZONES)('calculateReadiness in %s', (zone) => {
  beforeEach(() => { process.env.TZ = zone; });
  afterEach(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

  describe('insufficient data', () => {
    const expectInsufficient = (sessions: WorkoutSession[]) => {
      const r = calculateReadiness(sessions, NOW());
      expect(r.status).toBe('insufficient_data');
      expect(r.label).toBe('Not enough data');
      expect(r.signals).toEqual([]);
      expect(r.provisional).toBe(true);
      expect(r.dataAvailability.training).toBe('none');
      expect(r.basis).toBe('estimate_from_logs');
      return r;
    };

    it('zero workouts', () => { expectInsufficient([]); });
    it('demo-only workouts', () => {
      expectInsufficient([train(day(-1), 4, { isDemo: true }), train(day(0), 4, { isDemo: true })]);
    });
    it('abandoned and in-progress sessions', () => {
      expectInsufficient([train(day(-1), 4, { status: 'abandoned' }), train(day(0), 4, { status: 'in_progress' })]);
    });
    it('a completed session with no qualifying set (warm-up, skipped or not completed only)', () => {
      const only = (s: LoggedSet[]) => train(day(-1), 0, { exercises: [exercise('Barbell Bench Press', 'Chest', s)] });
      expectInsufficient([only(sets(3, { type: 'warmup' })), only(sets(2, { skipped: true })), only(sets(2, { completed: false })), only([])]);
    });
    it('the 28-day window is today and the 27 days before it', () => {
      expect(calculateReadiness([train(day(-(RECENT_HISTORY_DAYS - 1)))], NOW()).status).not.toBe('insufficient_data');
      expectInsufficient([train(day(-RECENT_HISTORY_DAYS))]);
    });
    it('never produces a positive status without data, even with a real but old history', () => {
      const r = expectInsufficient([...baseline(8)].filter((s) => s.date < '2026-11-08'));
      expect(r.status).not.toBe('no_strain_signals');
    });
    it('keeps the exact labels', () => {
      expect(READINESS_STATUS_LABELS).toEqual({
        insufficient_data: 'Not enough data',
        no_strain_signals: 'No strain signals in your logs',
        one_thing_to_watch: 'One thing to watch',
        consider_lighter_session: 'Consider a lighter session'
      });
    });
  });

  describe('consecutive training days', () => {
    it('three consecutive days ending today is one signal (history too short for a load comparison)', () => {
      const r = calculateReadiness([train(day(-2)), train(day(-1)), train(day(0))], NOW());
      expect(r.training.consecutiveTrainingDays).toBe(3);
      expect(r.signals.map((s) => s.id)).toEqual(['consecutive_training_days']);
      expect(r.signals[0].detail).toContain('ending today');
      expect(r.status).toBe('one_thing_to_watch');
    });

    it('three consecutive days stay detectable on the following rest day', () => {
      const r = calculateReadiness([train(day(-3)), train(day(-2)), train(day(-1))], NOW());
      expect(r.training.consecutiveTrainingDays).toBe(3);
      expect(r.signals[0].detail).toContain('ending yesterday');
      expect(r.status).toBe('one_thing_to_watch');
    });

    it('a rest day today does not erase the run, but a second rest day does', () => {
      expect(calculateReadiness([train(day(-2)), train(day(-1))], NOW()).training.consecutiveTrainingDays).toBe(2);
      expect(calculateReadiness([train(day(-3)), train(day(-2))], NOW()).training.consecutiveTrainingDays).toBe(0);
    });

    it('two consecutive days are not a signal', () => {
      const r = calculateReadiness([train(day(-1)), train(day(0))], NOW());
      expect(CONSECUTIVE_DAYS_SIGNAL).toBe(3);
      expect(r.signals).toEqual([]);
      expect(r.status).toBe('no_strain_signals');
    });

    it('several sessions on one calendar day are one training day, not a streak', () => {
      const r = calculateReadiness([train(day(0), 4, {}, 7), train(day(0), 4, {}, 12), train(day(0), 4, {}, 19)], localInstant(TODAY, 21));
      expect(r.training).toMatchObject({ trainingDaysLast28: 1, trainingDaysLast7: 1, consecutiveTrainingDays: 1 });
      expect(r.signals).toEqual([]);
    });

    it('counts distinct days across a month and year boundary', () => {
      const days = new Set(['2026-12-30', '2026-12-31', '2027-01-01']);
      expect(countConsecutiveTrainingDays(days, '2027-01-02')).toBe(3);
      expect(countConsecutiveTrainingDays(days, '2027-01-01')).toBe(3);
      expect(countConsecutiveTrainingDays(days, '2027-01-03')).toBe(0);
    });
  });

  describe('training load against the personal baseline', () => {
    const withCurrent = (n: number, extra: WorkoutSession[] = []) => [...baseline(8), train(day(-4), n), ...extra];

    it('reuses the muscle-map methodology: 7 days vs the average of 4 earlier weeks', () => {
      const r = calculateReadiness(withCurrent(8), NOW());
      expect(r.load).toMatchObject({ state: 'typical', currentSets: 8, baselineWeeklyAverage: 8, baselineWeeksUsed: 4, ratio: 1 });
      expect(r.provisional).toBe(false);
      expect(r.status).toBe('no_strain_signals');
    });

    it('uses the existing thresholds: exactly 125% is typical, above it is heavier', () => {
      expect(calculateReadiness(withCurrent(10), NOW()).load).toMatchObject({ state: 'typical', ratio: 1.25 });
      const heavy = calculateReadiness(withCurrent(11), NOW());
      expect(heavy.load.state).toBe('heavier');
      expect(heavy.signals.map((s) => s.id)).toEqual(['heavier_than_usual_load']);
      expect(heavy.status).toBe('one_thing_to_watch');
      expect(heavy.signals[0].detail).toContain('11 working sets');
    });

    it('a lighter week is context only, never a strain signal', () => {
      const r = calculateReadiness(withCurrent(4), NOW());
      expect(r.load.state).toBe('lighter');
      expect(r.signals).toEqual([]);
      expect(r.status).toBe('no_strain_signals');
    });

    it('two signals (heavy week and three consecutive days) suggest a lighter session', () => {
      const r = calculateReadiness([...baseline(8), train(day(-2), 7), train(day(-1), 7), train(day(0), 4)], NOW());
      expect(r.signals.map((s) => s.id)).toEqual(['consecutive_training_days', 'heavier_than_usual_load']);
      expect(r.status).toBe('consider_lighter_session');
      expect(r.label).toBe('Consider a lighter session');
      expect(r.explanation).toMatch(/not a measurement of recovery/);
    });

    it('today is not part of the load window (a partial day)', () => {
      const r = calculateReadiness([...baseline(8), train(day(0), 30)], NOW());
      expect(r.load.currentSets).toBe(0);
      expect(r.load.state).toBe('no_recent_work');
      expect(r.signals).toEqual([]);
    });

    it('excludes warm-up, skipped and not-completed sets from the load', () => {
      const mixed = train(day(-4), 0, {
        exercises: [exercise('Barbell Bench Press', 'Chest', [...sets(6), ...sets(6, { type: 'warmup' }), ...sets(6, { skipped: true }), ...sets(6, { completed: false })])]
      });
      const r = calculateReadiness([...baseline(8), mixed], NOW());
      expect(r.load.currentSets).toBe(6);
      expect(r.load.state).toBe('typical');
    });

    it('excludes demo sessions from both the current week and the baseline', () => {
      const r = calculateReadiness([...baseline(8), train(day(-4), 8), train(day(-3), 40, { isDemo: true })], NOW());
      expect(r.load.currentSets).toBe(8);
      expect(r.load.state).toBe('typical');
    });

    it('compares set counts only, so kilograms, pounds and unknown units cannot be mixed', () => {
      const scale = (sessions: WorkoutSession[], factor: number): WorkoutSession[] =>
        sessions.map((s) => ({ ...s, exercises: s.exercises.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, weight: x.weight * factor })) })) }));
      const kg = [...baseline(8), train(day(-4), 12)];
      const lbForSome = [...scale(kg.slice(0, 2), 2.2046), ...kg.slice(2)]; // some sessions in lb, some in kg
      const zeroWeights = scale(kg, 0); // unknown / bodyweight
      const a = calculateReadiness(kg, NOW());
      expect(calculateReadiness(lbForSome, NOW())).toEqual(a);
      expect(calculateReadiness(zeroWeights, NOW()).load).toEqual(a.load);
      expect(a.load.state).toBe('heavier');
    });

    it('insufficient baseline history returns an explicit state instead of a load signal', () => {
      // Only about two weeks of history: even a big current week must not create a signal.
      const r = calculateReadiness([train(day(-14), 4), train(day(-4), 40)], NOW());
      expect(r.load).toMatchObject({ state: 'insufficient_baseline', ratio: null, baselineWeeklyAverage: null, baselineWeeksUsed: 0 });
      expect(r.signals).toEqual([]);
      expect(r.provisional).toBe(true);
      expect(r.dataAvailability.load).toBe('insufficient_baseline');
      expect(r.limitations.join(' ')).toMatch(/earlier training history/);
    });

    it('sets in exercises that cannot be mapped to a muscle group are reported, not guessed', () => {
      const odd = train(day(-4), 0, { exercises: [exercise('Zzqx Mystery Move', 'General', sets(5))] });
      const r = calculateReadiness([...baseline(8), odd], NOW());
      expect(r.load.unmappedCurrentSets).toBe(5);
      expect(r.limitations.join(' ')).toMatch(/could not be matched/);
    });
  });

  describe('session days and legacy data (U6-B)', () => {
    it('a 02:00 local workout belongs to its local day even when its stored UTC date differs', () => {
      const early = train(day(-1), 4, {}, 2);
      const r = calculateReadiness([early], NOW());
      expect(r.training.lastTrainingDay).toBe(day(-1));
    });

    it('legacy sessions without a usable start time use their stored day', () => {
      const legacy = (offset: number): WorkoutSession => train(day(offset), 4, { startTime: '', date: day(offset) });
      const r = calculateReadiness([legacy(-3), legacy(-2), legacy(-1)], NOW());
      expect(r.training).toMatchObject({ consecutiveTrainingDays: 3, lastTrainingDay: day(-1) });
    });

    it('legacy sessions without originalStartTime resolve by startTime', () => {
      const s = train(day(-1), 4);
      expect('originalStartTime' in s).toBe(false);
      expect(calculateReadiness([s], NOW()).training.lastTrainingDay).toBe(day(-1));
    });

    it('a reset or resumed session keeps the day of its originalStartTime', () => {
      // Started 23:30 on day -2; the clock anchor was moved to 00:30 on day -1 by Reset / Resume.
      const reset = train(day(-2), 4, {
        startTime: localInstant(day(-1), 0, 30).toISOString(),
        originalStartTime: localInstant(day(-2), 23, 30).toISOString()
      });
      const r = calculateReadiness([reset], NOW());
      expect(r.training.lastTrainingDay).toBe(day(-2));
      expect(collectTrainingDays([reset], TODAY)).toEqual(new Set([day(-2)]));
    });

    it('an unusable originalStartTime is ignored', () => {
      const s = train(day(-1), 4, { originalStartTime: 'garbage' });
      expect(calculateReadiness([s], NOW()).training.lastTrainingDay).toBe(day(-1));
    });

    it('ignores future-dated and unplaceable sessions without throwing', () => {
      const broken = [
        train(day(3)),
        train(day(-1), 4, { startTime: 'nope', date: 'nope' }),
        { id: 'x', status: 'completed' } as unknown as WorkoutSession,
        train(day(-1), 4, { exercises: undefined as unknown as LoggedExercise[] })
      ];
      expect(() => calculateReadiness(broken, NOW())).not.toThrow();
      expect(calculateReadiness(broken, NOW()).status).toBe('insufficient_data');
    });
  });

  describe('contract', () => {
    it('is pure and deterministic and never mutates its input', () => {
      const input = [...baseline(8), train(day(-2), 7), train(day(-1), 7), train(day(0), 4)];
      const before = JSON.stringify(input);
      const a = calculateReadiness(input, NOW());
      expect(JSON.stringify(input)).toBe(before);
      expect(calculateReadiness(input, NOW())).toEqual(a);
    });

    it('reports sleep as not evaluated and never reads it', () => {
      const r = calculateReadiness([train(day(-1))], NOW());
      expect(r.dataAvailability.sleep).toBe('not_evaluated');
      expect(r.limitations).toContain('Sleep is not part of this estimate yet.');
    });

    it('does not describe itself as a score, a medical assessment or measured recovery, and labels untrained muscles nowhere', () => {
      const r = calculateReadiness([train(day(-1))], NOW());
      const text = [r.label, r.explanation, ...r.limitations].join(' ');
      expect(text).not.toMatch(/\d+\s*%|fresh|recovered|diagnos|injur|primed/i);
      expect(r).not.toHaveProperty('score');
      expect(r.basis).toBe('estimate_from_logs');
    });

    it('rejects an invalid clock value', () => {
      expect(() => calculateReadiness([], new Date('x'))).toThrow(RangeError);
    });
  });
});

describe('set and session predicates', () => {
  it('qualifying sets are completed, not skipped and not warm-ups', () => {
    expect(isQualifyingSet(set())).toBe(true);
    expect(isQualifyingSet(set({ type: 'drop' }))).toBe(true);
    expect(isQualifyingSet(set({ type: 'failure', weight: 0 }))).toBe(true);
    expect(isQualifyingSet(set({ type: 'warmup' }))).toBe(false);
    expect(isQualifyingSet(set({ skipped: true }))).toBe(false);
    expect(isQualifyingSet(set({ completed: false }))).toBe(false);
    expect(isQualifyingSet(null)).toBe(false);
    expect(sessionHasQualifyingSet({ exercises: [] })).toBe(false);
  });
});
