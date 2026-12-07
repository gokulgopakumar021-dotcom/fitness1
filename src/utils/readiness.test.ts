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

// ---- U6-C R1 Correction 1 and 2 ---------------------------------------------------------------------------------
const exSession = (offset: number, exs: LoggedExercise[], over: Partial<WorkoutSession> = {}): WorkoutSession => {
  const start = localInstant(day(offset), 10);
  return {
    id: `w${tick++}`, dayName: 'Mixed', date: start.toISOString().slice(0, 10), startTime: start.toISOString(), status: 'completed',
    exercises: exs, ...over
  };
};
const chestEx = (n: number, over: Partial<LoggedSet> = {}) => exercise('Barbell Bench Press', 'Chest', sets(n, over));
const backEx = (n: number, over: Partial<LoggedSet> = {}) => exercise('Barbell Row', 'Back', sets(n, over));
const unmappedEx = (n: number, name = 'Burpees') => exercise(name, 'General', sets(n));
/** Four baseline weeks with chest and back work, `perRegion` sets of each in every week. */
const regionBaseline = (chestSets: number, backSets: number): WorkoutSession[] =>
  [-35, -28, -21, -14].map((o) => exSession(o, [chestEx(chestSets), ...(backSets > 0 ? [backEx(backSets)] : [])]));

describe.each(ZONES)('regional load and unmapped work in %s', (zone) => {
  beforeEach(() => { process.env.TZ = zone; });
  afterEach(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

  describe('Correction 1: a heavy region cannot be hidden by lighter training elsewhere', () => {
    it('chest 4 -> 10 with back 4 -> 0: the all-regions total looks typical (1.25) but chest is flagged', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(10)])], NOW());
      expect(r.load.currentSets).toBe(10);
      expect(r.load.baselineWeeklyAverage).toBe(8);
      expect(r.load.ratio).toBe(1.25); // the aggregate on its own would be "typical" (exactly 125%)
      expect(r.load.state).toBe('heavier');
      expect(r.load.heavierRegions).toEqual(['chest']);
      expect(r.load.heavierRegionEvidence).toEqual([
        { regionId: 'chest', label: 'Chest', currentSets: 10, baselineWeeklyAverage: 4, ratio: 2.5 }
      ]);
      expect(r.signals.map((x) => x.id)).toEqual(['heavier_than_usual_load']);
      expect(r.signals[0].regions).toEqual(['chest']);
      expect(r.signals[0].detail).toContain('Chest');
      expect(r.signals[0].detail).toContain('10 working sets');
      expect(r.status).toBe('one_thing_to_watch');
    });
    it('names every affected region when more than one is heavier', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(10), backEx(9)])], NOW());
      expect(r.load.heavierRegions.sort()).toEqual(['back', 'chest']);
      expect(r.signals[0].regions?.slice().sort()).toEqual(['back', 'chest']);
      expect(r.signals[0].detail).toContain('Chest');
      expect(r.signals[0].detail).toContain('Back');
    });
    it('uses the existing per-region threshold: exactly 125% in a region is typical, above it is heavier', () => {
      expect(calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(5), backEx(4)])], NOW()).load.heavierRegions).toEqual([]);
      expect(calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(6), backEx(4)])], NOW()).load.heavierRegions).toEqual(['chest']);
    });
    it('a lighter region does not turn a typical region into a signal, and a typical total with no heavy region is not a signal', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(4), backEx(4)])], NOW());
      expect(r.load.state).toBe('typical');
      expect(r.signals).toEqual([]);
      expect(r.status).toBe('no_strain_signals');
    });
    it('a heavy region plus three consecutive days gives two signals: consider a lighter session', () => {
      const sessions = [...regionBaseline(4, 4), exSession(-3, [chestEx(10)]), exSession(-2, [chestEx(2)]), exSession(-1, [chestEx(2)])];
      const r = calculateReadiness(sessions, NOW());
      expect(r.signals.map((x) => x.id).sort()).toEqual(['consecutive_training_days', 'heavier_than_usual_load']);
      expect(r.status).toBe('consider_lighter_session');
    });
    it('compares set counts only, so kilograms and pounds cannot be mixed in the regional comparison', () => {
      const lb = (n: number) => exercise('Barbell Bench Press', 'Chest', sets(n, { weight: 225, unit: 'lb' } as Partial<LoggedSet>));
      const kg = (n: number) => exercise('Barbell Bench Press', 'Chest', sets(n, { weight: 100, unit: 'kg' } as Partial<LoggedSet>));
      const withUnits = [-35, -28, -21, -14].map((o) => exSession(o, [lb(4)]));
      const r = calculateReadiness([...withUnits, exSession(-3, [kg(10)])], NOW());
      expect(r.load.heavierRegions).toEqual(['chest']);
      expect(r.load.heavierRegionEvidence[0].ratio).toBe(2.5);
    });
    it('regions with recent work but no earlier work are listed as having no baseline, not flagged heavier', () => {
      const r = calculateReadiness([...regionBaseline(4, 0), exSession(-3, [chestEx(4), backEx(9)])], NOW());
      expect(r.load.regionsWithoutBaseline).toEqual(['back']);
      expect(r.load.heavierRegions).toEqual([]);
      expect(r.limitations.join(' ')).toContain('No earlier training to compare against for: Back / Lats');
    });
    it('does not claim measured recovery', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(10)])], NOW());
      expect(`${r.label} ${r.explanation} ${r.signals.map((x) => x.detail).join(' ')}`).not.toMatch(/\d+\s*%|fresh|recovered|diagnos|injur|primed/i);
      expect(r.basis).toBe('estimate_from_logs');
    });
  });

  describe('Correction 2: unmapped work is exposed, never guessed or treated as zero', () => {
    it('current-period unmapped work makes the load result incomplete and provisional, not a confident conclusion', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(4), backEx(4), unmappedEx(12, 'Burpees')])], NOW());
      expect(r.load.state).toBe('incomplete_mapping');
      expect(r.load.unmappedCurrentSets).toBe(12);
      expect(r.load.unmappedBaselineSets).toBe(0);
      expect(r.load.unmappedExerciseNames).toEqual(['Burpees']);
      expect(r.provisional).toBe(true);
      expect(r.dataAvailability.load).toBe('incomplete_mapping');
      expect(r.status).toBe('no_strain_signals');
      expect(r.explanation).toContain('provisional');
      expect(r.limitations.join(' ')).toContain('12 sets in the last 7 days');
      expect(r.limitations.join(' ')).toContain('Burpees');
      expect(r.limitations.join(' ')).toContain('not counted as zero');
    });
    it('baseline-period unmapped work is reported too', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-20, [unmappedEx(6, 'Sled Push')]), exSession(-3, [chestEx(4), backEx(4)])], NOW());
      expect(r.load.state).toBe('incomplete_mapping');
      expect(r.load.unmappedBaselineSets).toBe(6);
      expect(r.load.unmappedCurrentSets).toBe(0);
      expect(r.load.unmappedExerciseNames).toEqual(['Sled Push']);
      expect(r.provisional).toBe(true);
      expect(r.limitations.join(' ')).toContain('6 sets in the earlier weeks');
      expect(r.limitations.join(' ')).toContain('Sled Push');
    });
    it('both periods are reported together, with every distinct name', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-20, [unmappedEx(2, 'Sled Push')]), exSession(-3, [chestEx(4), unmappedEx(3, 'Burpees')])], NOW());
      expect(r.load.unmappedCurrentSets).toBe(3);
      expect(r.load.unmappedBaselineSets).toBe(2);
      expect(r.load.unmappedExerciseNames).toEqual(['Burpees', 'Sled Push']);
      expect(r.limitations.join(' ')).toMatch(/3 sets in the last 7 days and 2 sets in the earlier weeks/);
    });
    it('a week of only unmapped work is not reported as "no recent work" or "lighter"', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [unmappedEx(15)])], NOW());
      expect(r.load.currentSets).toBe(0);
      expect(r.load.state).toBe('incomplete_mapping');
      expect(r.load.state).not.toBe('no_recent_work');
      expect(r.load.state).not.toBe('lighter');
      expect(r.provisional).toBe(true);
    });
    it('an apparently lighter week is not called lighter when unmapped work was excluded', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(1), unmappedEx(8)])], NOW());
      expect(r.load.state).toBe('incomplete_mapping');
    });
    it('a heavier mapped region is still reported (it cannot be caused by excluded work), but the result stays provisional', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(10), unmappedEx(5)])], NOW());
      expect(r.load.state).toBe('heavier');
      expect(r.signals.map((x) => x.id)).toEqual(['heavier_than_usual_load']);
      expect(r.provisional).toBe(true);
      expect(r.limitations.join(' ')).toContain('5 sets in the last 7 days');
    });
    it('long name lists are shortened in the limitation text but complete in the data', () => {
      const names = ['A1', 'B2', 'C3', 'D4', 'E5', 'F6', 'G7'].map((n) => unmappedEx(1, `Zzz ${n}`));
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(4), backEx(4), ...names])], NOW());
      expect(r.load.unmappedExerciseNames).toHaveLength(7);
      expect(r.limitations.join(' ')).toContain('and 2 more');
    });
    it('skipped, warm-up and demo unmapped sets are not reported as unmapped work', () => {
      const warm = exercise('Burpees', 'General', sets(5, { type: 'warmup' }));
      const skipped = exercise('Burpees', 'General', sets(5, { skipped: true }));
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(4), backEx(4), warm, skipped]), exSession(-2, [unmappedEx(9)], { isDemo: true })], NOW());
      expect(r.load.unmappedCurrentSets).toBe(0);
      expect(r.load.state).toBe('typical');
      expect(r.provisional).toBe(false);
    });
    it('no unmapped work leaves a confident, non-provisional result', () => {
      const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(4), backEx(4)])], NOW());
      expect(r.provisional).toBe(false);
      expect(r.limitations).toEqual(['Sleep is not part of this estimate yet.']);
    });
  });

  describe('Correction 3 reaches readiness: an old empty session cannot make the baseline sufficient', () => {
    it('an old warm-up-only session plus a recent genuine workout leaves the baseline insufficient', () => {
      const oldEmpty = exSession(-60, [chestEx(2, { type: 'warmup' })]);
      const r = calculateReadiness([oldEmpty, exSession(-3, [chestEx(10)])], NOW());
      expect(r.load.state).toBe('insufficient_baseline');
      expect(r.signals).toEqual([]);
      expect(r.provisional).toBe(true);
    });
    it('the same workout with a genuine old session has a sufficient baseline', () => {
      const r = calculateReadiness([exSession(-60, [chestEx(1)]), exSession(-3, [chestEx(10)])], NOW());
      expect(r.load.state).not.toBe('insufficient_baseline');
    });
  });
});

// ---- U6-C R1 Correction 2: uncomparable regions make the result provisional -------------------------------------
describe.each(ZONES)('regions without a baseline in %s', (zone) => {
  beforeEach(() => { process.env.TZ = zone; });
  afterEach(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

  it('a typical region plus a region with recent work but no baseline: provisional, never conclusive', () => {
    const r = calculateReadiness([...regionBaseline(4, 0), exSession(-3, [chestEx(4), backEx(9)])], NOW());
    expect(r.load.regionsWithoutBaseline).toEqual(['back']);
    expect(r.load.heavierRegions).toEqual([]); // a region with no baseline is never heavier ...
    expect(r.load.state).toBe('partial_baseline'); // ... nor lighter / typical overall
    expect(r.signals).toEqual([]);
    expect(r.status).toBe('no_strain_signals');
    expect(r.provisional).toBe(true);
    expect(r.dataAvailability.load).toBe('partial_baseline');
    expect(r.explanation).toContain('provisional');
    expect(r.explanation).toContain('cannot yet be compared with your historical training');
    expect(r.explanation).toContain('not conclusive');
    expect(r.limitations.join(' ')).toContain('Some regions cannot yet be compared with your historical training');
    expect(r.limitations.join(' ')).toContain('Back / Lats');
  });

  it('keeps a valid heavier-region signal and stays provisional when another region has no baseline', () => {
    const r = calculateReadiness([...regionBaseline(4, 0), exSession(-3, [chestEx(10), backEx(3)])], NOW());
    expect(r.load.state).toBe('heavier');
    expect(r.load.heavierRegions).toEqual(['chest']);
    expect(r.load.regionsWithoutBaseline).toEqual(['back']);
    expect(r.signals.map((x) => x.id)).toEqual(['heavier_than_usual_load']);
    expect(r.signals[0].regions).toEqual(['chest']);
    expect(r.status).toBe('one_thing_to_watch');
    expect(r.provisional).toBe(true);
    expect(r.explanation).toContain('cannot yet be compared with your historical training');
  });

  it('two signals plus an uncomparable region still gives "consider a lighter session", provisionally', () => {
    const sessions = [...regionBaseline(4, 0), exSession(-3, [chestEx(10)]), exSession(-2, [chestEx(2), backEx(2)]), exSession(-1, [chestEx(2)])];
    const r = calculateReadiness(sessions, NOW());
    expect(r.status).toBe('consider_lighter_session');
    expect(r.provisional).toBe(true);
  });

  it('all regions comparable and no unmapped work stays non-provisional and conclusive', () => {
    const r = calculateReadiness([...regionBaseline(4, 4), exSession(-3, [chestEx(4), backEx(4)])], NOW());
    expect(r.load.regionsWithoutBaseline).toEqual([]);
    expect(r.load.state).toBe('typical');
    expect(r.status).toBe('no_strain_signals');
    expect(r.provisional).toBe(false);
    expect(r.limitations).toEqual(['Sleep is not part of this estimate yet.']);
    expect(r.explanation).not.toContain('provisional');
  });

  it('no recent work and no baseline keeps the existing insufficient-data behaviour', () => {
    for (const sessions of [[], [exSession(-40, [chestEx(4)])]]) {
      const r = calculateReadiness(sessions, NOW());
      expect(r.status).toBe('insufficient_data');
      expect(r.label).toBe('Not enough data');
      expect(r.signals).toEqual([]);
      expect(r.provisional).toBe(true);
      expect(r.load.regionsWithoutBaseline).toEqual([]);
      expect(r.dataAvailability.load).toBe('not_evaluated');
    }
  });

  it('no baseline anywhere (all recent work is new) is provisional, not a conclusive "no strain"', () => {
    const r = calculateReadiness([exSession(-60, [unmappedEx(1)]), exSession(-3, [chestEx(5)])], NOW());
    expect(r.load.state).toBe('no_baseline');
    expect(r.provisional).toBe(true);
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
