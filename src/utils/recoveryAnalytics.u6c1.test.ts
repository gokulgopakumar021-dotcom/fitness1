import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoggedExercise, LoggedSet, SetType, WorkoutSession } from '../types';
import { calculateLocalRecoveryInsights } from './recoveryAnalytics';
import { calculateReadiness } from './readiness';
import { addDays } from './localDate';

// U6-C R1 corrections to calculateLocalRecoveryInsights, checked in four simulated timezones.
const ORIGINAL_TZ = process.env.TZ;
const ZONES = ['UTC', 'Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Kiritimati'] as const;
const TODAY = '2026-12-07';
const day = (offset: number): string => addDays(TODAY, offset);
let tick = 0;

const localInstant = (d: string, hour = 10, minute = 0): Date =>
  new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)), hour, minute, 0, 0);
const set = (over: Partial<LoggedSet> = {}): LoggedSet => ({
  id: `s${tick++}`, setNumber: 1, type: 'working' as SetType, weight: 100, reps: 10, completed: true, timestamp: '', ...over
});
const sets = (n: number, over: Partial<LoggedSet> = {}): LoggedSet[] => Array.from({ length: n }, () => set(over));
const exercise = (s: LoggedSet[], name = 'Barbell Bench Press', group = 'Chest'): LoggedExercise => ({
  id: `e${tick++}`, name, muscleGroup: group, equipment: 'barbell', repRange: '8-12', targetRir: 2, restSeconds: 90, sets: s
});
const train = (d: string, n = 4, over: Partial<WorkoutSession> = {}, hour = 10): WorkoutSession => {
  const start = localInstant(d, hour);
  return {
    id: `w${tick++}`, dayName: 'Push', date: start.toISOString().slice(0, 10), startTime: start.toISOString(), status: 'completed',
    exercises: [exercise(sets(n))], ...over
  };
};

const profile4 = { trainingDaysPerWeek: 4, dailyProteinTarget: 165 } as Parameters<typeof calculateLocalRecoveryInsights>[1];
const profile2 = { trainingDaysPerWeek: 2, dailyProteinTarget: 165 } as Parameters<typeof calculateLocalRecoveryInsights>[1];
const run = (sessions: WorkoutSession[], hour = 12, profile = profile4, options?: Parameters<typeof calculateLocalRecoveryInsights>[3]) => {
  vi.setSystemTime(localInstant(TODAY, hour));
  return calculateLocalRecoveryInsights(sessions, profile, null, options);
};

describe.each(ZONES)('recoveryAnalytics U6-C R1 in %s', (zone) => {
  beforeEach(() => { process.env.TZ = zone; vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;
  });

  describe('consecutive training days', () => {
    it('three consecutive days ending today still add the same fatigue as before (20 + 35)', () => {
      const r = run([train(day(-2)), train(day(-1)), train(day(0))]);
      expect(r.systemicFatigueScore).toBe(55);
      expect(r.optimalRestDays.isRestRecommendedToday).toBe(true);
      expect(r.optimalRestDays.rationale).toContain('3 consecutive training days');
    });

    it('three consecutive days are still detected when today is a rest day', () => {
      const r = run([train(day(-3)), train(day(-2)), train(day(-1))]);
      expect(r.systemicFatigueScore).toBe(55);
      expect(r.optimalRestDays.isRestRecommendedToday).toBe(true);
      expect(r.optimalRestDays.rationale).toContain('3 consecutive training days');
    });

    it('two consecutive days ending yesterday count as two (+20)', () => {
      const r = run([train(day(-2)), train(day(-1))]);
      expect(r.systemicFatigueScore).toBe(40);
      expect(r.optimalRestDays.isRestRecommendedToday).toBe(false);
    });

    it('a run that ended two days ago no longer counts', () => {
      const r = run([train(day(-4)), train(day(-3)), train(day(-2))]);
      expect(r.systemicFatigueScore).toBe(20);
      expect(r.optimalRestDays.rationale).toContain('0 consecutive training days');
    });

    it('agrees with the readiness model', () => {
      const sessions = [train(day(-3)), train(day(-2)), train(day(-1))];
      const n = calculateReadiness(sessions, localInstant(TODAY, 12)).training.consecutiveTrainingDays;
      expect(run(sessions).optimalRestDays.rationale).toContain(`${n} consecutive training days`);
    });

    it('a reset or resumed session keeps the day of its originalStartTime', () => {
      const reset = train(day(-2), 4, { startTime: localInstant(day(-1), 0, 30).toISOString(), originalStartTime: localInstant(day(-2), 23, 30).toISOString() });
      // Days -3, -2 (by original start), -1: three consecutive days, not a gap at -2.
      const r = run([train(day(-3)), reset, train(day(-1))]);
      expect(r.optimalRestDays.rationale).toContain('3 consecutive training days');
    });

    it('legacy sessions without a start time are placed by their stored day', () => {
      const legacy = (o: number) => train(day(o), 4, { startTime: '', date: day(o) });
      expect(run([legacy(-3), legacy(-2), legacy(-1)]).optimalRestDays.rationale).toContain('3 consecutive training days');
    });

    it('does not count a completed session whose sets were all skipped, warm-ups or not done', () => {
      const empty = (o: number) => train(day(o), 0, { exercises: [exercise([...sets(2, { type: 'warmup' }), ...sets(2, { skipped: true }), ...sets(2, { completed: false })])] });
      const r = run([empty(-3), empty(-2), empty(-1)]);
      expect(r.optimalRestDays.rationale).toContain('No completed workout was found');
      expect(r.optimalRestDays.todayAdvice).toMatch(/^Not enough recent training data/);
      expect(r.systemicFatigueScore).toBe(20);
    });
  });

  describe('sessions are not training days', () => {
    it('two sessions on one day are one training day against a weekly day target', () => {
      // Target 2 days/week. Two workouts on the same day used to count as 2 and add +25 fatigue.
      const r = run([train(day(0), 4, {}, 7), train(day(0), 4, {}, 9)], 12, profile2);
      expect(r.systemicFatigueScore).toBe(20);
      expect(r.optimalRestDays.rationale).toContain('2 sessions completed');
    });

    it('two different training days still reach a 2-day target (+25)', () => {
      const r = run([train(day(-3)), train(day(-1))], 12, profile2);
      expect(r.systemicFatigueScore).toBe(45);
    });
  });

  describe('weekday is not a recovery signal', () => {
    it('no weekday recommends rest on its own', () => {
      for (let i = 0; i < 7; i++) {
        vi.setSystemTime(localInstant(addDays(TODAY, i), 12));
        for (const perWeek of [3, 4, 5, 6]) {
          const p = { trainingDaysPerWeek: perWeek, dailyProteinTarget: 165 } as typeof profile4;
          expect(calculateLocalRecoveryInsights([], p, null).optimalRestDays.isRestRecommendedToday).toBe(false);
        }
      }
    });

    it('keeps the recommendedRestDays schedule suggestion for existing consumers', () => {
      expect(run([]).optimalRestDays.recommendedRestDays).toEqual(['Wednesday', 'Saturday', 'Sunday']);
    });
  });

  describe('sets that qualify as load', () => {
    it('warm-up and skipped sets do not count toward volume (22,000 with them, 12,000 without)', () => {
      const s = train(day(-1), 0, { exercises: [exercise([...sets(12), ...sets(10, { type: 'warmup' }), ...sets(4, { skipped: true })])] });
      const r = run([s]);
      expect(r.systemicFatigueScore).toBe(20); // 12,000 is below the 15,000 threshold; it would have been 30
    });

    it('warm-up and skipped sets do not count toward muscle sets', () => {
      const s = train(day(-1), 0, { exercises: [exercise([...sets(3), ...sets(5, { type: 'warmup' }), ...sets(2, { skipped: true })])] });
      expect(run([s]).muscleRecovery.find((m) => m.muscleGroup === 'Chest')?.totalSetsLast7Days).toBe(3);
    });

    it('a session with only warm-up sets does not make the muscle "recently trained"', () => {
      const s = train(day(-1), 0, { exercises: [exercise(sets(4, { type: 'warmup' }))] });
      const chest = run([s]).muscleRecovery.find((m) => m.muscleGroup === 'Chest')!;
      expect(chest.totalSetsLast7Days).toBe(0);
      expect(chest.hoursSinceLastTrained).toBeUndefined();
    });
  });

  describe('demo sessions', () => {
    it('are excluded by default, from sets, fatigue and streaks', () => {
      const demo = [train(day(-2), 4, { isDemo: true }), train(day(-1), 4, { isDemo: true }), train(day(0), 4, { isDemo: true })];
      const r = run(demo);
      expect(r.systemicFatigueScore).toBe(20);
      expect(r.muscleRecovery.find((m) => m.muscleGroup === 'Chest')?.totalSetsLast7Days).toBe(0);
    });

    it('are used alone, never mixed with real sessions, with dataset "demo"', () => {
      const mixed = [train(day(-1), 4, { isDemo: true }), train(day(-2), 9)];
      const asDemo = run(mixed, 12, profile4, { dataset: 'demo' }).muscleRecovery.find((m) => m.muscleGroup === 'Chest')!;
      const asReal = run(mixed).muscleRecovery.find((m) => m.muscleGroup === 'Chest')!;
      expect(asDemo.totalSetsLast7Days).toBe(4);
      expect(asReal.totalSetsLast7Days).toBe(9);
    });
  });

  describe('U6-B behaviour is preserved', () => {
    it('measures elapsed hours from the real start instant and shows the local day', () => {
      const s = train(day(-1), 4, {}, 2); // 02:00 local; the stored UTC date may be a day earlier
      vi.setSystemTime(localInstant(day(-1), 12));
      const chest = calculateLocalRecoveryInsights([s], profile4, null).muscleRecovery.find((m) => m.muscleGroup === 'Chest')!;
      expect(chest).toMatchObject({ hoursSinceLastTrained: 10, timingPrecision: 'exact', lastTrainedDate: day(-1) });
    });

    it('uses originalStartTime for elapsed hours and day after a reset', () => {
      const reset = train(day(-1), 4, { startTime: localInstant(day(0), 0, 30).toISOString(), originalStartTime: localInstant(day(-1), 22, 0).toISOString() });
      vi.setSystemTime(localInstant(day(0), 10));
      const chest = calculateLocalRecoveryInsights([reset], profile4, null).muscleRecovery.find((m) => m.muscleGroup === 'Chest')!;
      expect(chest).toMatchObject({ hoursSinceLastTrained: 12, lastTrainedDate: day(-1), timingPrecision: 'exact' });
    });

    it('still excludes in-progress, abandoned and future-dated sessions', () => {
      const r = run([train(day(-1), 4, { status: 'in_progress' }), train(day(-1), 4, { status: 'abandoned' }), train(day(3))]);
      expect(r.muscleRecovery.every((m) => m.totalSetsLast7Days === 0 && m.recoveryPercentage === 100)).toBe(true);
      expect(r.systemicFatigueScore).toBe(20);
    });
  });

  describe('backward compatibility', () => {
    it('keeps every existing field of the result and the muscle entries', () => {
      const r = run([train(day(-1))]);
      expect(Object.keys(r).sort()).toEqual([
        'headline', 'lastCalculated', 'muscleRecovery', 'optimalRestDays', 'overallReadiness', 'recoveryTips',
        'suggestedNextWorkout', 'systemicFatigueLevel', 'systemicFatigueScore'
      ]);
      expect(Object.keys(r.optimalRestDays).sort()).toEqual(['isRestRecommendedToday', 'rationale', 'recommendedRestDays', 'todayAdvice']);
      // Existing muscle fields are all still present (U6-B added the optional lastTrainedDate / timingPrecision).
      expect(Object.keys(r.muscleRecovery[0])).toEqual(expect.arrayContaining([
        'exercisesTrained', 'muscleGroup', 'recoveryHoursRemaining', 'recoveryPercentage', 'recoveryTrend', 'status', 'totalSetsLast7Days', 'hoursSinceLastTrained'
      ]));
      expect(typeof r.overallReadiness).toBe('number');
      expect(r.overallReadiness).toBe(Math.round(100 - r.systemicFatigueScore * 0.7));
    });

    it('does not mutate its input', () => {
      const input = [train(day(-3)), train(day(-2)), train(day(-1), 4, { isDemo: true })];
      const before = JSON.stringify(input);
      run(input);
      expect(JSON.stringify(input)).toBe(before);
    });
  });
});

// ---- Correction 4 and 5 -----------------------------------------------------------------------------------------
describe.each(ZONES)('recoveryAnalytics U6-C R1 Correction 4 and 5 in %s', (zone) => {
  beforeEach(() => { process.env.TZ = zone; vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;
  });
  const PRIMED = /primed|fully recovered|ready for|high-intensity|progressive overload/i;
  const textOf = (r: ReturnType<typeof run>): string => `${r.headline} ${r.optimalRestDays.todayAdvice} ${r.optimalRestDays.rationale}`;

  describe('Correction 4: insufficient history is never described as primed', () => {
    it('empty history gives an insufficient-data message and keeps the legacy numeric fields', () => {
      const r = run([]);
      expect(r.headline).toBe('Not enough data to estimate readiness');
      expect(r.optimalRestDays.todayAdvice).toMatch(/^Not enough recent training data/);
      expect(textOf(r)).not.toMatch(PRIMED);
      expect(r.overallReadiness).toBe(86);
      expect(r.systemicFatigueLevel).toBe('Low');
      expect(r.optimalRestDays.isRestRecommendedToday).toBe(false);
    });
    it('demo-only history is insufficient for real data', () => {
      const r = run([train(day(-1), 4, { isDemo: true })]);
      expect(r.optimalRestDays.todayAdvice).toMatch(/^Not enough recent training data/);
    });
    it('a real workout only outside the 28-day window is insufficient', () => {
      const r = run([train(day(-28))]);
      expect(r.headline).toBe('Not enough data to estimate readiness');
      expect(textOf(r)).not.toMatch(PRIMED);
    });
    it('a workout inside the 28-day window is not insufficient and the text is neutral, not "primed"', () => {
      const r = run([train(day(-27))]);
      expect(r.headline).not.toBe('Not enough data to estimate readiness');
      expect(textOf(r)).not.toMatch(PRIMED);
    });
    it('agrees with the status-based model for the same sessions', () => {
      const cases: WorkoutSession[][] = [
        [],
        [train(day(-1), 4, { isDemo: true })],
        [train(day(-40))],
        [train(day(-2))],
        [train(day(-3)), train(day(-2)), train(day(-1))]
      ];
      for (const sessions of cases) {
        const readiness = calculateReadiness(sessions, localInstant(TODAY, 12));
        const r = run(sessions);
        const legacyInsufficient = r.headline === 'Not enough data to estimate readiness';
        expect(legacyInsufficient).toBe(readiness.status === 'insufficient_data');
        if (readiness.status !== 'insufficient_data') expect(textOf(r)).not.toMatch(PRIMED);
      }
    });
    it('when the status model has signals, the advice names the same signals instead of saying all is well', () => {
      // 3 consecutive days ending yesterday: legacy rest rule fires; readiness has the consecutive-days signal.
      const sessions = [train(day(-3)), train(day(-2)), train(day(-1))];
      const readiness = calculateReadiness(sessions, localInstant(TODAY, 12));
      expect(readiness.signals.map((x) => x.id)).toContain('consecutive_training_days');
      const r = run(sessions);
      expect(r.optimalRestDays.isRestRecommendedToday).toBe(true);
      expect(textOf(r)).not.toMatch(PRIMED);
    });
    it('a regional heavy week is not described as primed even when the legacy rest rule is silent', () => {
      const earlier = [-35, -28, -21, -14].map((o) => train(day(o), 4));
      const heavy = [train(day(-5), 10)];
      const sessions = [...earlier, ...heavy];
      const readiness = calculateReadiness(sessions, localInstant(TODAY, 12));
      expect(readiness.status).toBe('one_thing_to_watch');
      const r = run(sessions);
      expect(r.optimalRestDays.isRestRecommendedToday).toBe(false);
      expect(r.optimalRestDays.todayAdvice).toContain('One thing to watch');
      expect(r.optimalRestDays.todayAdvice).toContain('Chest');
      expect(textOf(r)).not.toMatch(PRIMED);
    });
    it('demo dataset with demo history gets a neutral demo message, never a readiness claim', () => {
      const r = run([train(day(-1), 4, { isDemo: true })], 12, profile4, { dataset: 'demo' });
      expect(textOf(r)).not.toMatch(PRIMED);
    });
  });

  describe('Correction 5: exercisesTrained only lists exercises with qualifying work', () => {
    const chestOf = (r: ReturnType<typeof run>) => r.muscleRecovery.find((m) => m.muscleGroup === 'Chest')!;
    const session = (exs: LoggedExercise[]): WorkoutSession => train(day(-1), 4, { exercises: exs });

    it('lists an exercise with a qualifying working set', () => {
      expect(chestOf(run([session([exercise(sets(3), 'Barbell Bench Press')])])).exercisesTrained).toEqual(['Barbell Bench Press']);
    });
    it('does not list a warm-up-only exercise', () => {
      const r = run([session([exercise(sets(3), 'Barbell Bench Press'), exercise(sets(2, { type: 'warmup' }), 'Incline Dumbbell Press')])]);
      expect(chestOf(r).exercisesTrained).toEqual(['Barbell Bench Press']);
    });
    it('does not list a skipped-only exercise', () => {
      const r = run([session([exercise(sets(3), 'Barbell Bench Press'), exercise(sets(2, { skipped: true }), 'Cable Fly')])]);
      expect(chestOf(r).exercisesTrained).toEqual(['Barbell Bench Press']);
    });
    it('does not list an incomplete-only exercise', () => {
      const r = run([session([exercise(sets(3), 'Barbell Bench Press'), exercise(sets(2, { completed: false }), 'Machine Chest Press')])]);
      expect(chestOf(r).exercisesTrained).toEqual(['Barbell Bench Press']);
    });
    it('an exercise with only non-qualifying work leaves the muscle untrained: fresh, no last-trained date, no exercises', () => {
      const r = run([session([exercise([...sets(1, { type: 'warmup' }), ...sets(1, { skipped: true }), ...sets(1, { completed: false })], 'Barbell Bench Press')])]);
      const c = chestOf(r);
      expect(c.exercisesTrained).toEqual([]);
      expect(c.lastTrainedDate).toBeUndefined();
      expect(c.totalSetsLast7Days).toBe(0);
    });
    it('an exercise qualifying in an older session is listed once even if a newer session only warmed up', () => {
      const newer = train(day(-1), 4, { exercises: [exercise(sets(2, { type: 'warmup' }), 'Cable Fly')] });
      const older = train(day(-4), 4, { exercises: [exercise(sets(3), 'Cable Fly')] });
      expect(chestOf(run([newer, older])).exercisesTrained).toEqual(['Cable Fly']);
    });
  });
});

// ---- Correction 2 (final): readiness wording is driven only by the status-based model -----------------------------
describe.each(ZONES)('recoveryAnalytics readiness consistency in %s', (zone) => {
  beforeEach(() => { process.env.TZ = zone; vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;
  });
  const text = (r: ReturnType<typeof run>): string => `${r.headline} ${r.optimalRestDays.todayAdvice} ${r.optimalRestDays.rationale}`;
  const NO_PRIMED = /primed|fully recovered|ready for|high-intensity|progressive overload/i;
  const NO_REST_FINDING = /optimal rest day|strategic rest day|recovery in progress/i;
  const NO_PHYSIOLOGY = /protein synthesis|CNS|joint deloading|growth hormone|muscle tissue|consolidate/i;
  const earlier = (): WorkoutSession[] => [-35, -28, -21, -14].map((o) => train(day(o), 4));

  it('1. the legacy rest heuristic fires, but the readiness model has no strain signals: wording follows the model', () => {
    // Two consecutive heavy days against a 2-day target: legacy fatigue = 20 + 20 + 25 + 20 = 85 and rest "recommended".
    const heavyDay = (o: number) => train(day(o), 15);
    const sessions = [heavyDay(-2), heavyDay(-1)];
    const r = run(sessions, 12, profile2);
    expect(r.systemicFatigueScore).toBe(85);
    expect(r.optimalRestDays.isRestRecommendedToday).toBe(true); // legacy field kept for compatibility
    const readiness = calculateReadiness(sessions, localInstant(TODAY, 12));
    expect(readiness.status).toBe('no_strain_signals');
    expect(r.headline).toContain('No strain signals in your logs');
    expect(r.optimalRestDays.todayAdvice).toContain('No strain signals in your logs');
    expect(r.optimalRestDays.rationale).toContain('No strain signals were found');
    expect(text(r)).not.toMatch(NO_REST_FINDING);
    expect(text(r)).not.toMatch(NO_PRIMED);
    expect(text(r)).not.toMatch(NO_PHYSIOLOGY);
    // The schedule suggestion is kept but labelled as a schedule suggestion, not a recovery result.
    expect(r.optimalRestDays.recommendedRestDays.length).toBeGreaterThan(0);
    expect(r.optimalRestDays.rationale).toContain('Schedule suggestion (based on your 2-day target, not a recovery result)');
  });

  it('2. a heavier regional load is reported even though the legacy rest heuristic does not fire', () => {
    const sessions = [...earlier(), train(day(-5), 10)];
    const readiness = calculateReadiness(sessions, localInstant(TODAY, 12));
    expect(readiness.status).toBe('one_thing_to_watch');
    const r = run(sessions);
    expect(r.optimalRestDays.isRestRecommendedToday).toBe(false);
    expect(r.headline).toContain('One thing to watch');
    expect(r.optimalRestDays.todayAdvice).toContain('One thing to watch');
    expect(r.optimalRestDays.todayAdvice).toContain('Chest');
    expect(r.optimalRestDays.rationale).toContain('heavier training than usual');
    expect(text(r)).not.toMatch(NO_PRIMED);
    expect(text(r)).not.toMatch(NO_PHYSIOLOGY);
  });

  it('3. multiple signals: headline, advice and rationale all name the lighter-session status and both signals', () => {
    const sessions = [...earlier(), train(day(-5), 10), train(day(-3), 2), train(day(-2), 2), train(day(-1), 2)];
    const readiness = calculateReadiness(sessions, localInstant(TODAY, 12));
    expect(readiness.status).toBe('consider_lighter_session');
    expect(readiness.signals.map((x) => x.id).sort()).toEqual(['consecutive_training_days', 'heavier_than_usual_load']);
    const r = run(sessions);
    expect(r.optimalRestDays.isRestRecommendedToday).toBe(true);
    expect(r.headline).toContain('Consider a lighter session');
    expect(r.optimalRestDays.todayAdvice).toContain('Consider a lighter session');
    expect(r.optimalRestDays.todayAdvice).toContain('3 consecutive training days');
    expect(r.optimalRestDays.todayAdvice).toContain('Chest');
    expect(r.optimalRestDays.rationale).toContain('several training days in a row');
    expect(r.optimalRestDays.rationale).toContain('heavier training than usual');
    expect(text(r)).not.toMatch(NO_REST_FINDING);
    expect(text(r)).not.toMatch(NO_PRIMED);
    expect(text(r)).not.toMatch(NO_PHYSIOLOGY);
  });

  it('4. insufficient data stays an insufficient-data result in every field, whatever the legacy heuristic says', () => {
    for (const sessions of [[], [train(day(-40))], [train(day(-1), 4, { isDemo: true })]]) {
      const r = run(sessions);
      expect(r.headline).toBe('Not enough data to estimate readiness');
      expect(r.optimalRestDays.todayAdvice).toMatch(/^Not enough recent training data to estimate readiness/);
      expect(r.optimalRestDays.rationale).toContain('No completed workout was found');
      expect(r.optimalRestDays.isRestRecommendedToday).toBe(false);
      expect(text(r)).not.toMatch(NO_PRIMED);
      expect(text(r)).not.toMatch(NO_REST_FINDING);
      expect(text(r)).not.toMatch(NO_PHYSIOLOGY);
    }
  });

  it('5. demo data is never described as a real readiness assessment', () => {
    const demo = (o: number) => train(day(o), 15, { isDemo: true });
    const demoSessions = [demo(-3), demo(-2), demo(-1)]; // would trigger the legacy rest heuristic
    for (const sessions of [demoSessions, []]) {
      const r = run(sessions, 12, profile4, { dataset: 'demo' });
      expect(r.headline).toBe('Demo data — not a readiness assessment');
      expect(r.optimalRestDays.todayAdvice).toContain('sample demo data');
      expect(r.optimalRestDays.todayAdvice).toContain('not an assessment of your readiness');
      expect(r.optimalRestDays.rationale).toContain('no readiness estimate is made');
      expect(text(r)).not.toMatch(/consider a lighter|one thing to watch|no strain signals|training estimate/i);
      expect(text(r)).not.toMatch(NO_REST_FINDING);
      expect(text(r)).not.toMatch(NO_PRIMED);
    }
    // Demo sessions never reach the real readiness wording either.
    const real = run(demoSessions);
    expect(real.headline).toBe('Not enough data to estimate readiness');
  });

  it('keeps every legacy field and its type for existing consumers', () => {
    const r = run([train(day(-2)), train(day(-1))]);
    expect(typeof r.overallReadiness).toBe('number');
    expect(typeof r.systemicFatigueScore).toBe('number');
    expect(['Low', 'Optimal', 'Elevated', 'High']).toContain(r.systemicFatigueLevel);
    expect(typeof r.optimalRestDays.isRestRecommendedToday).toBe('boolean');
    expect(Array.isArray(r.optimalRestDays.recommendedRestDays)).toBe(true);
    expect(r.muscleRecovery).toHaveLength(7);
    expect(r.recoveryTips).toHaveLength(3);
  });
});
