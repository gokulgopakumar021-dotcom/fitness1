import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoggedExercise, LoggedSet, PlannedExercise, SetType, UserProfile, WorkoutPlan, WorkoutSession } from '../../types';
import { DEFAULT_PROFILE } from '../../storage/db';
import { addDays } from '../localDate';
import { calculateReadiness } from '../readiness';
import { calculateLocalRecoveryInsights } from '../recoveryAnalytics';
import { buildCoachingContext } from './context';
import { generateAdaptiveReview } from './engine';
import { validateCoachingContext } from './validate';

/**
 * U6-C R2 Phase 2: Adaptive Coach consumes the U6-C R1 readiness model (`calculateReadiness`) and nothing else.
 *
 * This file replaces the earlier "characterization" tests, which pinned the LEGACY behaviour that Phase 1 found to be
 * wrong and that this phase intentionally changes:
 *  - `recovery.available` was true for any completed session in the 42-day history (demo, old, warm-up-only...);
 *    it now follows R1's own qualifying-session and 28-day rules.
 *  - Rule 2 read the legacy `restRecommendedToday`, fatigue level / percentage and hours-since-muscle-recovery
 *    ("Chest" fallback); it now reads R1 signals. The old evidence string "readiness 62%" is gone.
 * Still pinned here: no history means no readiness, and sessions outside the 42-day lookback do not count.
 * Nothing is mocked except time zone; the real R1 model runs.
 */
const ORIGINAL_TZ = process.env.TZ;
const ZONES = ['UTC', 'Asia/Kolkata', 'America/Los_Angeles'] as const;
let tick = 0;

const TODAY = '2026-12-07';
const day = (offset: number): string => addDays(TODAY, offset);
const localInstant = (d: string, hour = 10): Date => new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)), hour, 0, 0, 0);
const NOW = (): Date => localInstant(TODAY, 12);
const profile: UserProfile = { ...DEFAULT_PROFILE, name: 'Test Athlete' };

const set = (over: Partial<LoggedSet> = {}): LoggedSet => ({ id: `s${tick++}`, setNumber: 1, type: 'working' as SetType, weight: 60, reps: 10, completed: true, timestamp: '', ...over });
const sets = (n: number, over: Partial<LoggedSet> = {}): LoggedSet[] => Array.from({ length: n }, () => set(over));
const lex = (name: string, muscleGroup: string, s: LoggedSet[]): LoggedExercise => ({ id: `l${tick++}`, name, muscleGroup, equipment: 'barbell', repRange: '8-12', targetRir: 2, restSeconds: 90, sets: s });
const chest = (n: number, over: Partial<LoggedSet> = {}) => lex('Barbell Bench Press', 'Chest', sets(n, over));
const back = (n: number) => lex('Barbell Row', 'Back', sets(n));
const mystery = (n: number) => lex('Zzqx Mystery Move', 'General', sets(n));

/** A completed session of plan-1 on the Pull day (so the next target day is Push), started 10:00 local. */
const sess = (offset: number, exs: LoggedExercise[], over: Partial<WorkoutSession> = {}): WorkoutSession => {
  const start = localInstant(day(offset));
  return { id: `w${tick++}`, planId: 'plan-1', dayId: 'd2', dayName: 'Pull', date: start.toISOString().slice(0, 10), startTime: start.toISOString(), status: 'completed', exercises: exs, ...over };
};

const planned = (id: string, name: string, over: Partial<PlannedExercise> = {}): PlannedExercise => ({ id, name, muscleGroup: 'Chest', equipment: 'barbell', workingSets: 3, repRange: '8-12', targetRir: 2, restSeconds: 90, ...over });
const plan: WorkoutPlan = {
  id: 'plan-1', name: 'Push Pull', trainingSplit: 'PP', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', isActive: true,
  days: [
    { id: 'd1', dayName: 'Push', dayOrder: 1, exercises: [planned('e1', 'Barbell Bench Press'), planned('e2', 'Incline Dumbbell Press', { equipment: 'dumbbell' }), planned('e3', 'Cable Fly', { equipment: 'cable' })] },
    { id: 'd2', dayName: 'Pull', dayOrder: 2, exercises: [planned('e4', 'Barbell Row', { muscleGroup: 'Back' })] }
  ]
};
const build = (sessions: WorkoutSession[], over: Partial<Parameters<typeof buildCoachingContext>[0]> = {}) =>
  buildCoachingContext({ profile, plans: [plan], activePlanId: 'plan-1', sessions, activeSession: null, sleepLogs: [], now: NOW(), ...over });
const lowSleep = () => [1, 2, 3, 4].map((n) => ({ id: `sl${n}`, date: day(-n), hoursSlept: 5, quality: 40 }));

/** Four baseline weeks of `chestSets` chest sets (and optional back sets), exactly as the R1 regional tests build them. */
const baseline = (chestSets: number, backSets = 0): WorkoutSession[] => [-35, -28, -21, -14].map((o) => sess(o, [chest(chestSets), ...(backSets ? [back(backSets)] : [])]));

const LEGACY_WORDING = /readiness \d+%|Systemic fatigue|recovery model recommends|still fatigued/i;
const evidenceText = (r: ReturnType<typeof generateAdaptiveReview>) => r.evidence.map((e) => `${e.label} ${e.detail}`).join(' | ');

describe.each(ZONES)('Adaptive Coach consumes R1 (%s)', (zone) => {
  beforeEach(() => { process.env.TZ = zone; });
  afterEach(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

  describe('context: R1 is the single source and availability follows R1', () => {
    it('is the R1 result, projected: no numeric score, no legacy fields', () => {
      const sessions = [...baseline(8), sess(-2, [chest(7)]), sess(-1, [chest(7)]), sess(0, [chest(4)])];
      const r1 = calculateReadiness(sessions, NOW());
      const { recovery } = build(sessions);
      expect(recovery).toMatchObject({ available: true, status: r1.status, label: r1.label, provisional: r1.provisional, consecutiveTrainingDays: 3, basis: 'estimate_from_logs' });
      expect(recovery.signals.map((s) => [s.id, s.detail])).toEqual(r1.signals.map((s) => [s.id, s.detail]));
      expect(recovery.explanation).toBe(r1.explanation);
      expect(recovery.limitations).toEqual(r1.limitations);
      for (const legacy of ['overallReadiness', 'fatigueLevel', 'restRecommendedToday', 'fatiguedMuscleGroups']) expect(recovery).not.toHaveProperty(legacy);
    });

    it('no history: unavailable and never a positive status', () => {
      const { recovery } = build([]);
      expect(recovery).toMatchObject({ available: false, status: 'insufficient_data', provisional: true, signals: [] });
    });

    it('valid recent real qualifying sessions: available', () => {
      const { recovery, dataQuality } = build([sess(-1, [chest(4)]), sess(0, [chest(4)])]);
      expect(recovery.available).toBe(true);
      expect(recovery.status).toBe('no_strain_signals');
      expect(recovery.provisional).toBe(true); // no earlier training to compare with: provisional, not "recovered"
      expect(dataQuality.completedSessions).toBe(2);
    });

    it('old-only history (outside R1\'s 28 days, inside the 42-day history): not available, history kept', () => {
      const sessions = [sess(-28, [chest(4)]), sess(-30, [chest(4)])];
      const ctx = build(sessions);
      expect(ctx.recovery.available).toBe(false);
      expect(ctx.dataQuality.completedSessions).toBe(2);
      expect(ctx.exerciseHistory['Barbell Bench Press'].sessions).toHaveLength(2);
    });

    it('a session beyond the 42-day lookback contributes to neither', () => {
      const ctx = build([sess(-50, [chest(4)])]);
      expect(ctx.dataQuality.completedSessions).toBe(0);
      expect(ctx.recovery.available).toBe(false);
    });

    it('demo-only history does not establish readiness (the history count is unchanged)', () => {
      const ctx = build([sess(-1, [chest(4)], { isDemo: true }), sess(0, [chest(4)], { isDemo: true })]);
      expect(ctx.recovery.available).toBe(false);
      expect(ctx.recovery.status).toBe('insufficient_data');
      expect(ctx.dataQuality.usesDemoData).toBe(true);
    });

    it.each([
      ['warm-up-only', () => chest(3, { type: 'warmup' })],
      ['skipped-only', () => chest(3, { skipped: true })],
      ['not-completed-sets', () => chest(3, { completed: false })],
      ['empty', () => lex('Barbell Bench Press', 'Chest', [])]
    ])('%s sessions do not establish readiness, even on three consecutive days', (_n, make) => {
      const ctx = build([sess(-2, [make()]), sess(-1, [make()]), sess(0, [make()])]);
      expect(ctx.recovery.available).toBe(false);
      expect(ctx.recovery.signals).toEqual([]);
      expect(ctx.recovery.consecutiveTrainingDays).toBe(0);
    });

    it('incomplete (in-progress / abandoned) sessions do not establish readiness', () => {
      const ctx = build([sess(-1, [chest(4)], { status: 'in_progress' }), sess(0, [chest(4)], { status: 'abandoned' })]);
      expect(ctx.recovery.available).toBe(false);
    });
  });

  describe('engine: Rule 2 reads R1 signals only', () => {
    it('legacy rest heuristic disagrees with R1: R1 (no strain signals) wins and no legacy wording appears', () => {
      // Two heavy consecutive days: the legacy heuristic fires (fatigue >= 70 with 2+ days against a 2-day target), R1 has no signal.
      const sessions = [sess(-1, [chest(30)]), sess(0, [chest(30)])];
      vi.useFakeTimers(); // the legacy function reads the real clock
      vi.setSystemTime(NOW());
      const legacy = calculateLocalRecoveryInsights(sessions, { ...profile, trainingDaysPerWeek: 2 }, plan);
      vi.useRealTimers();
      expect(legacy.optimalRestDays.isRestRecommendedToday).toBe(true);
      const ctx = build(sessions, { profile: { ...profile, trainingDaysPerWeek: 2 } });
      expect(ctx.recovery.status).toBe('no_strain_signals');
      const review = generateAdaptiveReview(ctx);
      expect(review.verdict).toBe('follow_plan');
      expect(review.adjustments).toHaveLength(0);
      expect(evidenceText(review)).not.toMatch(LEGACY_WORDING);
    });

    it('consecutive-training-days signal reaches Coach as evidence, with the R1 detail and disclaimer', () => {
      const sessions = [sess(-2, [back(4)]), sess(-1, [back(4)]), sess(0, [back(4)])];
      const review = generateAdaptiveReview(build(sessions));
      expect(review.status).toBe('ok');
      const ev = review.evidence.find((e) => e.label === 'Several training days in a row');
      expect(ev?.detail).toContain('3 consecutive training days ending today.');
      expect(ev?.detail).toContain('not a measurement of recovery');
      expect(review.verdict).toBe('follow_plan'); // one signal alone changes nothing
      expect(review.caveats).toContain('One recovery signal alone is not enough to change your session, so the plan stays as written.');
    });

    it('confirmed heavier regional signal reaches Coach when this day trains that region', () => {
      const sessions = [...baseline(4), sess(-3, [chest(10)])];
      const ctx = build(sessions);
      expect(ctx.recovery.heavierRegions.map((h) => [h.regionId, h.currentSets, h.baselineWeeklyAverage])).toEqual([['chest', 10, 4]]);
      const review = generateAdaptiveReview(ctx);
      const ev = review.evidence.find((e) => e.label === 'Muscles for this day');
      expect(ev?.detail).toContain('Chest: 10 working sets in the last 7 days against a usual weekly average of 4');
      expect(review.verdict).toBe('follow_plan'); // still one signal
    });

    it('two R1 signals (three consecutive days plus a heavier region) suggest a lighter session', () => {
      const sessions = [...baseline(8), sess(-2, [chest(7)]), sess(-1, [chest(7)]), sess(0, [chest(4)])];
      const ctx = build(sessions);
      expect(ctx.recovery.signals.map((s) => s.id)).toEqual(['consecutive_training_days', 'heavier_than_usual_load']);
      const review = generateAdaptiveReview(ctx);
      expect(review.verdict).toBe('lighter_session');
      expect(review.adjustments.every((a) => a.kind === 'reduce_sets' && a.to >= 2)).toBe(true);
      expect(review.adjustments.some((a) => a.exerciseId === 'e1')).toBe(false); // main lift untouched
      expect(evidenceText(review)).not.toMatch(LEGACY_WORDING);
    });

    it('a heavier region this day does not train is mentioned but not used', () => {
      const sessions = [...baseline(4, 4), sess(-3, [chest(4), back(12)])];
      const ctx = build(sessions);
      expect(ctx.recovery.heavierRegions.map((h) => h.regionId)).toEqual(['back']);
      const review = generateAdaptiveReview(ctx);
      expect(review.evidence.find((e) => e.label === 'Muscles for this day')).toBeUndefined();
      expect(review.caveats.join(' ')).toContain('Back / Lats, which this day does not train, so it was not used');
    });

    it('provisional result with a confirmed heavier regional signal: the signal counts and the limitation is communicated', () => {
      // Chest heavier (has a baseline); back has recent work but no baseline (uncomparable, never "heavier").
      const sessions = [...baseline(4), sess(-3, [chest(10), back(6)]), sess(-2, [chest(4)]), sess(-1, [chest(4)]), sess(0, [chest(4)])];
      const ctx = build(sessions, { sleepLogs: lowSleep() });
      expect(ctx.recovery.provisional).toBe(true);
      expect(ctx.recovery.heavierRegions.map((h) => h.regionId)).toEqual(['chest']);
      expect(ctx.recovery.regionsWithoutBaseline).toEqual(['back']);
      const review = generateAdaptiveReview(ctx);
      expect(review.verdict).toBe('lighter_session');
      const ev = review.evidence.find((e) => e.label === 'Muscles for this day');
      expect(ev?.detail).toContain('provisional');
      expect(ev?.detail).toContain('Back / Lats');
      expect(review.adjustments[0].reason).toContain('provisional');
      expect(review.caveats.join(' ')).toContain('provisional');
    });

    it('provisional due to a missing baseline: no heavier signal is invented and Coach says so', () => {
      const sessions = [...baseline(4), sess(-3, [chest(4), back(9)])];
      const ctx = build(sessions);
      expect(ctx.recovery.heavierRegions).toEqual([]);
      expect(ctx.recovery.regionsWithoutBaseline).toEqual(['back']);
      expect(ctx.recovery.provisional).toBe(true);
      const review = generateAdaptiveReview(ctx);
      expect(review.verdict).toBe('follow_plan');
      expect(review.evidence).toHaveLength(0);
      expect(review.caveats.join(' ')).toContain('provisional');
      expect(review.caveats.join(' ')).toContain('absence of a signal is not conclusive');
    });

    it('unmapped exercise evidence does not create a false signal and is disclosed', () => {
      const sessions = [...baseline(4), sess(-3, [chest(4), mystery(30)])];
      const ctx = build(sessions);
      expect(ctx.recovery.unmappedSets).toBe(30);
      expect(ctx.recovery.signals).toEqual([]);
      const review = generateAdaptiveReview(ctx);
      expect(review.verdict).toBe('follow_plan');
      expect(review.evidence).toHaveLength(0);
      expect(review.caveats.join(' ')).toContain('30 logged sets in exercises that could not be matched to a muscle group were left out');
    });

    it('an unmatched PLANNED exercise is not defaulted to Chest (no local signal from the old fallback)', () => {
      const odd: WorkoutPlan = { ...plan, days: [{ id: 'd1', dayName: 'Push', dayOrder: 1, exercises: [planned('e1', 'Zzqx Mystery Move', { muscleGroup: 'General' })] }, plan.days[1]] };
      const sessions = [...baseline(4), sess(-3, [chest(10)])];
      const review = generateAdaptiveReview(build(sessions, { plans: [odd] }));
      expect(review.evidence.find((e) => e.label === 'Muscles for this day')).toBeUndefined();
      expect(review.caveats.join(' ')).toContain('does not train');
    });

    it('insufficient readiness: not used, never read as recovery, history still reviewed', () => {
      const sessions = [sess(-28, [chest(4)]), sess(-30, [chest(4)])];
      const review = generateAdaptiveReview(build(sessions));
      expect(review.status).toBe('ok');
      expect(review.verdict).toBe('follow_plan');
      expect(review.caveats.join(' ')).toContain('No current readiness estimate was available');
      expect(review.caveats.join(' ')).toContain('earlier workout history is still used for progression');
      expect(review.evidence.find((e) => /training days|Muscles for this day/.test(e.label))).toBeUndefined();
    });

    it('demo-only history: no readiness signal even with three consecutive days', () => {
      const sessions = [sess(-2, [chest(4)], { isDemo: true }), sess(-1, [chest(4)], { isDemo: true }), sess(0, [chest(4)], { isDemo: true })];
      const review = generateAdaptiveReview(build(sessions, { sleepLogs: lowSleep() }));
      expect(review.verdict).toBe('follow_plan');
      expect(review.caveats.join(' ')).toContain('No current readiness estimate');
    });

    it('a malformed or legacy-shaped recovery object is treated as no readiness, never as recovered or as a signal', () => {
      const ctx = build([sess(-2, [back(4)]), sess(-1, [back(4)]), sess(0, [back(4)])]);
      const legacy = { ...ctx, recovery: { available: true, overallReadiness: 40, fatigueLevel: 'High', restRecommendedToday: true, fatiguedMuscleGroups: ['Chest'] } } as never;
      const review = generateAdaptiveReview(legacy);
      expect(review.verdict).toBe('follow_plan');
      expect(review.evidence).toHaveLength(0);
      expect(validateCoachingContext(legacy)).toMatchObject({ ok: false, errors: expect.arrayContaining(['recovery invalid']) });
    });

    it('is deterministic and the validator accepts what the context builder produces', () => {
      const ctx = build([...baseline(8), sess(-2, [chest(7)]), sess(-1, [chest(7)]), sess(0, [chest(4)])]);
      expect(validateCoachingContext(JSON.parse(JSON.stringify(ctx)))).toEqual({ ok: true, errors: [] });
      expect(generateAdaptiveReview(ctx)).toEqual(generateAdaptiveReview(ctx));
    });
  });

  describe('historical workout context is preserved and progression still works', () => {
    it('exercise history, progression and completed-session counts are available while current readiness is insufficient', () => {
      const sessions = [sess(-28, [lex('Barbell Bench Press', 'Chest', [set({ weight: 80, reps: 10 }), set({ weight: 80, reps: 10 }), set({ weight: 80, reps: 10 })])]), sess(-30, [chest(3)])];
      const ctx = build(sessions);
      expect(ctx.recovery.available).toBe(false);
      expect(ctx.dataQuality).toMatchObject({ completedSessions: 2, daysSinceLastSession: 28 });
      expect(ctx.exerciseHistory['Barbell Bench Press'].sessions.map((s) => s.topWeight)).toEqual([60, 80]);
      expect(ctx.progression['Barbell Bench Press']).toBeDefined();
    });

    it('the 42-day history is identical whether or not R1 has current evidence', () => {
      const recent = build([sess(-6, [chest(4)]), sess(-3, [chest(4)])]);
      const stale = build([sess(-34, [chest(4)]), sess(-31, [chest(4)])]);
      expect(Object.keys(recent.exerciseHistory)).toEqual(Object.keys(stale.exerciseHistory));
      expect(recent.recovery.available).toBe(true);
      expect(stale.recovery.available).toBe(false);
    });
  });
});
