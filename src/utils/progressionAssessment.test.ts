import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../storage/db';
import type { EquipmentType, LoggedExercise, LoggedSet, UserProfile, WorkoutSession } from '../types';
import { pickDataset } from './dataset';
import {
  assessProgression,
  EFFORT_NOT_USED_NOTE,
  isQualifyingSet,
  PROGRESSION_STATE_LABEL,
  resolveIncrement
} from './progressionAssessment';
import { extractExerciseHistory, generateProgressionRecommendation, OverloadAnalyticsConfig } from './progressionEngine';

const kgProfile: UserProfile = { ...DEFAULT_PROFILE, preferredUnit: 'kg' };
const lbsProfile: UserProfile = { ...DEFAULT_PROFILE, preferredUnit: 'lbs', minBarbellIncrement: 5, minDumbbellIncrement: 5, minMachineIncrement: 10 };

type SetSpec = number | { reps: number; weight?: number; rir?: number; completed?: boolean; skipped?: boolean; type?: LoggedSet['type'] };

const mkSets = (weight: number, specs: SetSpec[], tag: string): LoggedSet[] =>
  specs.map((spec, i) => {
    const o = typeof spec === 'number' ? { reps: spec } : spec;
    return {
      id: `${tag}-s${i}`,
      setNumber: i + 1,
      type: o.type ?? 'working',
      weight: o.weight ?? weight,
      reps: o.reps,
      rir: o.rir,
      completed: o.completed ?? true,
      skipped: o.skipped,
      timestamp: ''
    };
  });

const NAME = 'Test Lift';
const mkSession = (
  id: string,
  date: string,
  weight: number,
  specs: SetSpec[],
  over: Partial<WorkoutSession> & { equipment?: EquipmentType; repRange?: string } = {}
): WorkoutSession => {
  const { equipment = 'barbell', repRange = '8-12', ...rest } = over;
  const ex: LoggedExercise = {
    id: `ex-${id}`,
    name: NAME,
    muscleGroup: 'Chest',
    equipment,
    repRange,
    targetRir: 2,
    restSeconds: 90,
    sets: mkSets(weight, specs, id)
  };
  return { id, dayName: 'Day', date, startTime: `${date}T10:00:00Z`, status: 'completed', exercises: [ex], ...rest };
};

const assess = (
  sessions: WorkoutSession[],
  opts: { equipment?: EquipmentType; profile?: UserProfile; range?: string; config?: OverloadAnalyticsConfig } = {}
) => {
  const equipment = opts.equipment ?? 'barbell';
  const history = extractExerciseHistory(sessions, NAME);
  return assessProgression(history, opts.profile ?? kgProfile, NAME, equipment, opts.range ?? '8-12', 2, {
    prescribedSets: 3,
    ...opts.config
  });
};

describe('U6-A progression assessment', () => {
  describe('rep-range progression', () => {
    it('below the programmed range: maintains the load and never raises weight', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [5, 5, 5])]);
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(80);
      expect(a.recommendation.explanation).toContain('fell below');
      expect(a.recommendation.explanation).toContain('Maintain 80 kg');
    });

    it('below the range in two consecutive sessions at the same weight: review load, with no invented lower weight', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [6, 5, 5]), mkSession('b', '2026-10-08', 80, [6, 6, 5])]);
      expect(a.state).toBe('review_load');
      expect(a.recommendation.recommendedWeight).toBe(80);
      expect(a.recommendation.ruleApplied).toBe('C_REPS_DECLINED');
    });

    it('within the range: keeps the weight and aims for one more rep on the lowest set', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [10, 9, 10])]);
      expect(a.state).toBe('increase_reps');
      expect(a.recommendation.recommendedWeight).toBe(80);
      expect(a.recommendation.recommendedRepTarget).toBe('10 reps');
      expect(a.recommendation.ruleApplied).toBe('B_REPS_IMPROVED');
    });

    it('3 × 8–12: 12/12/12 at one weight qualifies for an increase', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [12, 12, 12])]);
      expect(a.state).toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(82.5);
      expect(a.recommendation.ruleApplied).toBe('A_TOP_REPS_ACHIEVED');
      expect(a.recommendation.recommendedRepTarget).toBe('8 reps');
    });

    it('3 × 8–12: 12/12/10 does not qualify for a weight increase', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [12, 12, 10])]);
      expect(a.state).toBe('increase_reps');
      expect(a.recommendation.recommendedWeight).toBe(80);
      expect(a.recommendation.recommendedRepTarget).toBe('11 reps');
    });

    it('3 prescribed sets but only one completed set of 12 does not qualify', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [12])]);
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(80);
      expect(a.blockers.join(' ')).toContain('Only 1 of 3 prescribed working sets');
    });

    it('unknown prescribed set count needs at least two completed working sets', () => {
      const history = extractExerciseHistory([mkSession('a', '2026-10-01', 80, [12])], NAME);
      const one = assessProgression(history, kgProfile, NAME, 'barbell', '8-12', 2);
      expect(one.state).toBe('maintain');
      const two = assessProgression(extractExerciseHistory([mkSession('a', '2026-10-01', 80, [12, 12])], NAME), kgProfile, NAME, 'barbell', '8-12', 2);
      expect(two.state).toBe('increase_weight');
    });

    it('sets at different weights do not qualify; zero weight does not qualify', () => {
      const mixed = assess([mkSession('a', '2026-10-01', 80, [12, { reps: 12, weight: 82.5 }, 12])]);
      expect(mixed.state).toBe('maintain');
      expect(mixed.blockers.join(' ')).toContain('different weights');
      const zero = assess([mkSession('a', '2026-10-01', 0, [12, 12, 12])]);
      expect(zero.state).not.toBe('increase_weight');
    });

    it('uses the whole set list: extra sets above the prescription also have to reach the top', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [12, 12, 12, 9])]);
      expect(a.state).toBe('increase_reps');
    });

    it('a single-rep-target range (e.g. 5) counts the target as the top', () => {
      const a = assess([mkSession('a', '2026-10-01', 100, [5, 5, 5])], { range: '5' });
      expect(a.state).toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(102.5);
    });
  });

  describe('RIR is not used', () => {
    const same = (rir: number | undefined) => assess([mkSession('a', '2026-10-01', 80, [12, 12, 12].map((reps) => ({ reps, rir })))]);

    it('stored RIR below, at or missing makes no difference to the decision', () => {
      const missing = same(undefined);
      const atTarget = same(2);
      const belowTarget = same(0);
      for (const a of [atTarget, belowTarget]) {
        expect(a.state).toBe(missing.state);
        expect(a.recommendation.recommendedWeight).toBe(missing.recommendation.recommendedWeight);
        expect(a.recommendation.ruleApplied).toBe(missing.recommendation.ruleApplied);
      }
      expect(missing.state).toBe('increase_weight');
    });

    it('RIR at the target cannot turn a below-range session into an increase', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [9, 9, 9].map((reps) => ({ reps, rir: 2 })))]);
      expect(a.state).toBe('increase_reps');
      expect(a.recommendation.recommendedWeight).toBe(80);
    });

    it('never describes RIR as logged, actual or reported, and always carries the caveat', () => {
      const a = same(2);
      const text = `${a.recommendation.explanation} ${a.recommendation.ruleTitle}`.toLowerCase();
      expect(text).not.toContain('logged rir');
      expect(text).not.toContain('actual rir');
      expect(text).not.toContain('target effort');
      expect(text).not.toContain('rir');
      expect(a.notes).toContain(EFFORT_NOT_USED_NOTE);
      expect(EFFORT_NOT_USED_NOTE).toContain('not available');
    });
  });

  describe('evidence selection', () => {
    it('incomplete working sets do not count', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [12, 12, { reps: 12, completed: false }])]);
      expect(a.state).toBe('maintain'); // 2 of 3 prescribed
      expect(a.blockers.join(' ')).toContain('Only 2 of 3');
    });

    it('skipped working sets do not count', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [12, 12, { reps: 12, skipped: true }])]);
      expect(a.state).toBe('maintain');
      expect(a.blockers.join(' ')).toContain('Only 2 of 3');
    });

    it('sets with no reps do not count', () => {
      expect(isQualifyingSet(mkSets(80, [{ reps: 0 }], 'x')[0])).toBe(false);
      expect(isQualifyingSet(mkSets(80, [10], 'x')[0])).toBe(true);
    });

    it('the evidence guard itself rejects warm-up, skipped and incomplete sets', () => {
      expect(isQualifyingSet(mkSets(40, [{ reps: 12, type: 'warmup' }], 'w')[0])).toBe(false);
      expect(isQualifyingSet(mkSets(80, [{ reps: 12, skipped: true }], 'k')[0])).toBe(false);
      expect(isQualifyingSet(mkSets(80, [{ reps: 12, completed: false }], 'i')[0])).toBe(false);
    });

    it('warm-up sets are not progression evidence', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [12, 12, 10, { reps: 15, weight: 40, type: 'warmup' }])]);
      expect(a.state).toBe('increase_reps'); // the 15-rep warm-up must not lift the lowest rep count
      expect(a.recommendation.recommendedRepTarget).toBe('11 reps');
      const onlyWarmups = assess([mkSession('b', '2026-10-01', 40, [{ reps: 12, type: 'warmup' }, { reps: 12, type: 'warmup' }])]);
      expect(onlyWarmups.state).toBe('insufficient_data');
    });

    it('abandoned and in-progress sessions never influence the decision', () => {
      const real = mkSession('a', '2026-10-01', 80, [9, 9, 9]);
      const abandoned = mkSession('b', '2026-10-08', 80, [12, 12, 12], { status: 'abandoned' });
      const inProgress = mkSession('c', '2026-10-09', 80, [12, 12, 12], { status: 'in_progress' });
      const a = assess([real, abandoned, inProgress]);
      expect(a.state).toBe('increase_reps');
      expect(assess([abandoned, inProgress]).state).toBe('insufficient_data');
    });

    it('demo sessions are removed by the shared dataset rule before real-user progression', () => {
      const real = mkSession('a', '2026-10-01', 80, [9, 9, 9]);
      const demo = mkSession('d', '2026-10-08', 80, [12, 12, 12], { isDemo: true });
      expect(assess(pickDataset([real, demo], false)).state).toBe('increase_reps');
      expect(assess(pickDataset([demo], false)).state).toBe('insufficient_data');
      // demo mode shows demo data only, as everywhere else
      expect(assess(pickDataset([real, demo], true)).state).toBe('increase_weight');
    });
  });

  describe('insufficient data', () => {
    it.each<EquipmentType>(['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'other'])(
      'no history for %s: no invented weight and no fabricated baseline',
      (equipment) => {
        const a = assessProgression(null, kgProfile, NAME, equipment, '8-12', 2);
        expect(a.state).toBe('insufficient_data');
        expect(a.recommendation.recommendedWeight).toBe(0);
        expect(a.recommendation.currentWeight).toBe(0);
        expect(a.recommendation.flags.isProvisional).toBe(true);
        expect(a.recommendation.ruleApplied).toBe('E_NEW_BASELINE');
        expect(a.recommendation.explanation).toBe(
          'Not enough completed workout data to recommend a change. Complete at least one working set of this exercise and a recommendation will appear.'
        );
        expect([20, 10, 25]).not.toContain(a.recommendation.recommendedWeight);
      }
    );

    it('a session whose only working sets were not completed is insufficient, not a baseline', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [{ reps: 10, completed: false }])]);
      expect(a.state).toBe('insufficient_data');
    });

    it('labels all five states', () => {
      expect(Object.values(PROGRESSION_STATE_LABEL)).toEqual([
        'Increase weight',
        'Increase reps',
        'Maintain weight',
        'Review load',
        'Not enough data'
      ]);
    });
  });

  describe('equipment increments', () => {
    const top = (equipment: EquipmentType, profile: UserProfile = kgProfile, config?: OverloadAnalyticsConfig) =>
      assess([mkSession('a', '2026-10-01', 60, [12, 12, 12], { equipment })], { equipment, profile, config });

    it('uses each equipment type’s own Settings minimum', () => {
      const p = { ...kgProfile, minBarbellIncrement: 2.5, minDumbbellIncrement: 1, minMachineIncrement: 5 };
      expect(top('barbell', p).recommendation.recommendedWeight).toBe(62.5);
      expect(top('dumbbell', p).recommendation.recommendedWeight).toBe(61);
      expect(top('machine', p).recommendation.recommendedWeight).toBe(65);
      expect(top('cable', p).recommendation.recommendedWeight).toBe(65); // cable has no setting of its own
    });

    it('names where the increment came from', () => {
      expect(top('barbell').recommendation.explanation).toContain('barbell minimum jump from Settings');
      expect(top('dumbbell').recommendation.explanation).toContain('dumbbell minimum jump from Settings');
      expect(top('machine').recommendation.explanation).toContain('machine minimum jump from Settings');
      expect(top('barbell', kgProfile, { customIncrement: 1.25 }).recommendation.explanation).toContain('custom 1.25 kg jump for this exercise');
    });

    it('an explicit custom increment wins, and 1.25 does not lose precision', () => {
      expect(top('barbell', kgProfile, { customIncrement: 1.25 }).recommendation.recommendedWeight).toBe(61.25);
      expect(top('machine', kgProfile, { customIncrement: 5 }).recommendation.recommendedWeight).toBe(65);
    });

    it('an invalid custom increment is ignored, not trusted', () => {
      expect(top('barbell', kgProfile, { customIncrement: 0 }).recommendation.recommendedWeight).toBe(62.5);
      expect(top('barbell', kgProfile, { customIncrement: -2 }).recommendation.recommendedWeight).toBe(62.5);
      expect(top('barbell', kgProfile, { customIncrement: Number.NaN }).recommendation.recommendedWeight).toBe(62.5);
    });

    it('other / assisted equipment is reps-only by default and never uses the barbell increment', () => {
      const a = top('other');
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(60);
      expect(a.recommendation.explanation).toContain('No weight jump is set for this equipment');
      expect(a.incrementSource).toBe('unknown');
      expect(a.blockers).toContain('No weight jump is known for this equipment.');
    });

    it('other / assisted equipment may use an explicit valid custom increment', () => {
      const a = top('other', kgProfile, { customIncrement: 2 });
      expect(a.state).toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(62);
      expect(a.incrementSource).toBe('exercise');
    });

    it('bodyweight never gets barbell logic: no weight without an explicit jump', () => {
      const reps = [mkSession('a', '2026-10-01', 0, [15, 15, 15], { equipment: 'bodyweight', repRange: '10-15' })];
      const none = assess(reps, { equipment: 'bodyweight', range: '10-15' });
      expect(none.state).toBe('maintain');
      expect(none.recommendation.recommendedWeight).toBe(0);
      expect(none.recommendation.ruleApplied).toBe('F_BODYWEIGHT');
      const withJump = assess(reps, { equipment: 'bodyweight', range: '10-15', config: { customIncrement: 2.5 } });
      expect(withJump.state).toBe('increase_weight');
      expect(withJump.recommendation.recommendedWeight).toBe(2.5);
      const notTop = assess([mkSession('b', '2026-10-01', 0, [10, 11, 12], { equipment: 'bodyweight', repRange: '10-15' })], {
        equipment: 'bodyweight',
        range: '10-15'
      });
      expect(notTop.state).toBe('increase_reps');
    });

    it('an unknown increment (missing or zero Settings value) gives a reps-based result, not a guessed 2.5', () => {
      const broken = { ...kgProfile, minBarbellIncrement: 0 };
      const a = top('barbell', broken);
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(60);
      expect(a.recommendation.explanation).toContain('set a minimum jump');
    });

    it('resolveIncrement reports the source', () => {
      expect(resolveIncrement('barbell', kgProfile)).toEqual({ value: 2.5, source: 'settings_barbell' });
      expect(resolveIncrement('dumbbell', kgProfile)).toEqual({ value: 2, source: 'settings_dumbbell' });
      expect(resolveIncrement('machine', kgProfile)).toEqual({ value: 2.5, source: 'settings_machine' });
      expect(resolveIncrement('other', kgProfile)).toEqual({ value: null, source: 'unknown' });
      expect(resolveIncrement('other', kgProfile, 3)).toEqual({ value: 3, source: 'exercise' });
    });
  });

  describe('kg and lbs', () => {
    it('lbs users see lbs in the explanation and summaries, never kg, and nothing is converted', () => {
      const a = assess([mkSession('a', '2026-10-01', 135, [12, 12, 12])], { profile: lbsProfile });
      expect(a.state).toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(140); // 135 + the 5 lbs Settings jump
      expect(a.recommendation.explanation).toContain('lbs');
      expect(a.recommendation.explanation).not.toContain('kg');
      expect(a.recommendation.currentRepsSummary).toBe('135 lbs × [12, 12, 12] reps');
    });

    it('kg users keep kg wording', () => {
      const a = assess([mkSession('a', '2026-10-01', 80, [12, 12, 12])]);
      expect(a.recommendation.currentRepsSummary).toBe('80 kg × [12, 12, 12] reps');
      expect(a.recommendation.explanation).toContain('kg');
      expect(a.recommendation.explanation).not.toContain('lbs');
    });

    it('phase guardrail wording also follows the preferred unit', () => {
      const deload = assess([mkSession('a', '2026-10-01', 200, [8, 8, 8])], { profile: lbsProfile, config: { trainingPhase: 'deload' } });
      expect(deload.recommendation.explanation).toContain('150 lbs');
      expect(deload.recommendation.explanation).not.toContain('kg');
      const reentry = assess([mkSession('a', '2026-10-01', 200, [8, 8, 8])], { profile: lbsProfile, config: { trainingPhase: 're_entry' } });
      expect(reentry.recommendation.explanation).toContain('200 lbs');
    });
  });

  describe('strategies keep their meaning and share the safety gates', () => {
    it('top_set_only: the lead set decides', () => {
      const a = assess([mkSession('a', '2026-10-01', 120, [10, 8, 7], { repRange: '6-10' })], {
        range: '6-10',
        config: { progressionStrategy: 'top_set_only', customIncrement: 5 }
      });
      expect(a.state).toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(125);
      expect(a.recommendation.ruleApplied).toBe('A_TOP_REPS_ACHIEVED');
    });

    it('top_set_only without a known increment does not guess one', () => {
      const a = assess([mkSession('a', '2026-10-01', 40, [10, 8, 7], { equipment: 'other', repRange: '6-10' })], {
        equipment: 'other',
        range: '6-10',
        config: { progressionStrategy: 'top_set_only' }
      });
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(40);
    });

    it('consecutive_sessions: one session at the top asks for a repeat, two at the same weight qualify', () => {
      const config: OverloadAnalyticsConfig = { progressionStrategy: 'consecutive_sessions' };
      const first = assess([mkSession('a', '2026-10-01', 80, [10, 10, 9]), mkSession('b', '2026-10-08', 80, [12, 12, 12])], { config });
      expect(first.state).toBe('maintain');
      expect(first.recommendation.ruleTitle).toBe('Consolidate Form (Dual-Session Rule)');
      const two = assess([mkSession('a', '2026-10-01', 80, [12, 12, 12]), mkSession('b', '2026-10-08', 80, [12, 12, 12])], { config });
      expect(two.state).toBe('increase_weight');
      expect(two.recommendation.recommendedWeight).toBe(82.5);
    });

    it('consecutive_sessions: top reps at two different weights is not a confirmation at the current weight', () => {
      const a = assess([mkSession('a', '2026-10-01', 77.5, [12, 12, 12]), mkSession('b', '2026-10-08', 80, [12, 12, 12])], {
        config: { progressionStrategy: 'consecutive_sessions' }
      });
      expect(a.state).toBe('maintain');
    });

    it('linear_load still needs every prescribed set and one consistent weight', () => {
      const config: OverloadAnalyticsConfig = { progressionStrategy: 'linear_load' };
      expect(assess([mkSession('a', '2026-10-01', 80, [8, 9, 10])], { config }).state).toBe('increase_weight');
      expect(assess([mkSession('a', '2026-10-01', 80, [8])], { config }).state).not.toBe('increase_weight');
      expect(assess([mkSession('a', '2026-10-01', 80, [8, { reps: 8, weight: 85 }, 8])], { config }).state).not.toBe('increase_weight');
    });
  });

  describe('existing behaviour that must not change', () => {
    it('Rule D keeps its thresholds, code and recovery flag', () => {
      const a = assess([
        mkSession('a', '2026-10-01', 80, [10, 10, 10]),
        mkSession('b', '2026-10-08', 80, [9, 9, 9]),
        mkSession('c', '2026-10-15', 80, [7, 7, 7])
      ]);
      expect(a.recommendation.ruleApplied).toBe('D_MULTI_SESSION_DECLINE');
      expect(a.recommendation.flags).toEqual({ recoveryAlert: true, volumeWarning: true });
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(80);
    });

    it('Rule C keeps its threshold (more than 2 reps lost at the same weight)', () => {
      const dip = assess([mkSession('a', '2026-10-01', 50, [10, 9, 9]), mkSession('b', '2026-10-08', 50, [8, 8, 8])], { range: '8-10' });
      expect(dip.recommendation.ruleApplied).toBe('C_REPS_DECLINED');
      expect(dip.state).toBe('maintain');
      const small = assess([mkSession('a', '2026-10-01', 50, [10, 9, 9]), mkSession('b', '2026-10-08', 50, [9, 9, 8])], { range: '8-10' });
      expect(small.recommendation.ruleApplied).toBe('B_REPS_IMPROVED');
    });

    it('rule codes stay inside the existing set', () => {
      const allowed = new Set(['A_TOP_REPS_ACHIEVED', 'B_REPS_IMPROVED', 'C_REPS_DECLINED', 'D_MULTI_SESSION_DECLINE', 'E_NEW_BASELINE', 'F_BODYWEIGHT', 'G_INCREMENT_CONSTRAINT']);
      const cases = [
        assess([mkSession('a', '2026-10-01', 80, [12, 12, 12])]),
        assess([mkSession('a', '2026-10-01', 80, [5, 5, 5])]),
        assess([]),
        assess([mkSession('a', '2026-10-01', 80, [8, 8, 8])], { config: { trainingPhase: 'deload' } })
      ];
      for (const c of cases) expect(allowed.has(c.recommendation.ruleApplied)).toBe(true);
    });

    it('generateProgressionRecommendation still returns the same recommendation as the assessment', () => {
      const history = extractExerciseHistory([mkSession('a', '2026-10-01', 80, [12, 12, 12])], NAME);
      const direct = generateProgressionRecommendation(history, kgProfile, NAME, 'barbell', '8-12', 2, { prescribedSets: 3 });
      const viaAssess = assessProgression(history, kgProfile, NAME, 'barbell', '8-12', 2, { prescribedSets: 3 }).recommendation;
      expect({ ...direct, id: '', timestamp: '' }).toEqual({ ...viaAssess, id: '', timestamp: '' });
    });

    it('does not mutate the sessions it is given', () => {
      const sessions = [mkSession('a', '2026-10-01', 80, [12, 12, 12])];
      const before = JSON.stringify(sessions);
      assess(sessions);
      expect(JSON.stringify(sessions)).toBe(before);
    });
  });

  describe('U6-A Correction 1: top_set_only evidence gates', () => {
    const topSet = (inc?: number): OverloadAnalyticsConfig => ({
      progressionStrategy: 'top_set_only',
      customIncrement: inc,
      prescribedSets: 3
    });
    const opts = (config: OverloadAnalyticsConfig, equipment: EquipmentType = 'barbell') => ({
      equipment,
      range: '6-10',
      config
    });

    it('lead set at the maximum but only one of three prescribed sets completed: no increase', () => {
      const a = assess(
        [mkSession('a', '2026-10-01', 120, [10, { reps: 10, completed: false }, { reps: 10, skipped: true }], { repRange: '6-10' })],
        opts(topSet(5))
      );
      expect(a.state).toBe('maintain');
      expect(a.state).not.toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(120);
      expect(a.recommendation.explanation).toContain('Only 1 of 3 prescribed working sets');
      expect(a.blockers.join(' ')).toContain('Only 1 of 3');
    });

    it('lead set at the maximum but other sets use inconsistent weights: no increase', () => {
      const a = assess(
        [mkSession('a', '2026-10-01', 120, [10, { reps: 8, weight: 110 }, { reps: 7, weight: 100 }], { repRange: '6-10' })],
        opts(topSet(5))
      );
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(120);
      expect(a.recommendation.explanation).toContain('different weights');
    });

    it('lead set at the maximum with a zero load: no increase', () => {
      const a = assess([mkSession('a', '2026-10-01', 0, [10, 8, 7], { repRange: '6-10' })], opts(topSet(5)));
      expect(a.state).not.toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(0);
    });

    it('lead set at the maximum, enough sets, one consistent weight and a valid increment: increases', () => {
      const a = assess([mkSession('a', '2026-10-01', 120, [10, 8, 7], { repRange: '6-10' })], opts(topSet(5)));
      expect(a.state).toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(125);
      expect(a.recommendation.ruleApplied).toBe('A_TOP_REPS_ACHIEVED');
      expect(a.recommendation.strategyUsed).toBe('top_set_only');
    });

    it('lead set at the maximum but no equipment increment: maintains and invents nothing', () => {
      const a = assess(
        [mkSession('a', '2026-10-01', 40, [10, 8, 7], { equipment: 'other', repRange: '6-10' })],
        opts(topSet(), 'other')
      );
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(40);
      expect(a.incrementSource).toBe('unknown');
      expect(a.blockers.join(' ')).toContain('No weight jump is known');
    });

    it('uses the Settings increment when no custom increment is set', () => {
      const a = assess([mkSession('a', '2026-10-01', 120, [10, 8, 7], { repRange: '6-10' })], opts(topSet()));
      expect(a.state).toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(122.5);
    });

    it('lead set does not reach the maximum: no increase', () => {
      const a = assess([mkSession('a', '2026-10-01', 120, [9, 9, 9], { repRange: '6-10' })], opts(topSet(5)));
      expect(a.state).not.toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(120);
    });

    it('lead set below the maximum while later sets reach it ([9, 10, 10] at 6–10): maintains, no fall-through', () => {
      const a = assess([mkSession('a', '2026-10-01', 120, [9, 10, 10], { repRange: '6-10' })], opts(topSet(5)));
      expect(a.state).toBe('maintain');
      expect(a.state).not.toBe('increase_weight');
      expect(a.recommendation.recommendedWeight).toBe(120);
      expect(a.recommendation.strategyUsed).toBe('top_set_only');
      expect(a.recommendation.explanation).toContain('lead working set has not yet reached');
      expect(a.recommendation.explanation).toContain('9 of 10 reps');
    });

    it('lead set below the maximum ([9, 9, 9] at 6–10): maintains with the top-set explanation', () => {
      const a = assess([mkSession('a', '2026-10-01', 120, [9, 9, 9], { repRange: '6-10' })], opts(topSet(5)));
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(120);
      expect(a.recommendation.strategyUsed).toBe('top_set_only');
      expect(a.recommendation.explanation).toContain('lead working set has not yet reached');
    });

    it('lead set below the maximum is not overridden by generic rep or review-load logic across two sessions', () => {
      const a = assess(
        [
          mkSession('a', '2026-10-01', 120, [5, 5, 5], { repRange: '6-10' }),
          mkSession('b', '2026-10-08', 120, [5, 10, 10], { repRange: '6-10' })
        ],
        opts(topSet(5))
      );
      expect(a.state).toBe('maintain');
      expect(a.recommendation.recommendedWeight).toBe(120);
      expect(a.recommendation.strategyUsed).toBe('top_set_only');
    });

    it('other strategies keep their generic behaviour for the same sets', () => {
      const a = assess([mkSession('a', '2026-10-01', 120, [9, 10, 10], { repRange: '6-10' })], {
        range: '6-10',
        config: { progressionStrategy: 'double_progression', customIncrement: 5, prescribedSets: 3 }
      });
      expect(a.state).toBe('increase_reps');
    });

    it('the strategy is not silently switched', () => {
      const a = assess(
        [mkSession('a', '2026-10-01', 120, [10, { reps: 10, completed: false }, { reps: 10, completed: false }], { repRange: '6-10' })],
        opts(topSet(5))
      );
      expect(a.recommendation.strategyUsed).toBe('top_set_only');
    });
  });

  describe('U6-A Correction 1: warm-up-only sessions and Rule D', () => {
    const warmupOnly = (id: string, date: string, weight = 40) =>
      mkSession(id, date, weight, [
        { reps: 10, type: 'warmup' },
        { reps: 8, type: 'warmup' }
      ]);

    it('a warm-up-only session is kept in extracted history but has zero working volume', () => {
      const h = extractExerciseHistory([warmupOnly('w', '2026-10-08')], NAME);
      expect(h?.sessions).toHaveLength(1);
      expect(h?.sessions[0].warmupSets).toHaveLength(2);
      expect(h?.sessions[0].totalVolume).toBe(0);
    });

    it('a warm-up-only session does not enter the three-session volume comparison', () => {
      const a = assess([
        mkSession('a', '2026-10-01', 80, [10, 10, 10]),
        mkSession('b', '2026-10-08', 80, [9, 9, 9]),
        warmupOnly('w', '2026-10-15')
      ]);
      // Only two genuine sessions: Rule D must not fire.
      expect(a.recommendation.ruleApplied).not.toBe('D_MULTI_SESSION_DECLINE');
      expect(a.recommendation.flags.recoveryAlert).toBeFalsy();
      expect(a.recommendation.currentWeight).toBe(80);
    });

    it('a warm-up-only session between genuine sessions cannot create a false fatigue alert', () => {
      const a = assess([
        mkSession('a', '2026-10-01', 80, [10, 10, 10]),
        mkSession('w', '2026-10-08', 80, [10, 10, 10], {}),
        mkSession('b', '2026-10-15', 80, [10, 10, 10])
      ].map((s) => (s.id === 'w' ? warmupOnly('w', '2026-10-08') : s)));
      expect(a.recommendation.ruleApplied).not.toBe('D_MULTI_SESSION_DECLINE');
      expect(a.recommendation.flags.recoveryAlert).toBeFalsy();
    });

    it('a warm-up-only session as the newest entry cannot trigger Rule D on top of two genuine declines', () => {
      const a = assess([
        mkSession('a', '2026-10-01', 80, [12, 12, 12]),
        mkSession('b', '2026-10-08', 80, [10, 10, 10]),
        warmupOnly('w', '2026-10-15')
      ]);
      expect(a.recommendation.ruleApplied).not.toBe('D_MULTI_SESSION_DECLINE');
      expect(a.recommendation.flags.recoveryAlert).toBeFalsy();
    });

    it('sessions with completed working sets still contribute normally', () => {
      const a = assess([
        mkSession('a', '2026-10-01', 80, [10, 10, 10]),
        mkSession('b', '2026-10-08', 80, [9, 9, 9]),
        mkSession('c', '2026-10-15', 80, [10, 9, 9])
      ]);
      expect(a.recommendation.currentRepsSummary).toContain('[10, 9, 9]');
      expect(a.recommendation.previousRepsSummary).toContain('[9, 9, 9]');
    });

    it('skipped or incomplete working sets do not contribute to volume evidence', () => {
      const emptySession = (id: string, date: string) =>
        mkSession(id, date, 80, [
          { reps: 10, completed: false },
          { reps: 10, skipped: true }
        ]);
      const a = assess([
        mkSession('a', '2026-10-01', 80, [10, 10, 10]),
        mkSession('b', '2026-10-08', 80, [9, 9, 9]),
        emptySession('x', '2026-10-15')
      ]);
      expect(a.recommendation.ruleApplied).not.toBe('D_MULTI_SESSION_DECLINE');
      expect(a.recommendation.flags.recoveryAlert).toBeFalsy();
    });

    it('three genuine sessions with declining volume still trigger Rule D', () => {
      const a = assess([
        mkSession('a', '2026-10-01', 80, [10, 10, 10]),
        mkSession('b', '2026-10-08', 80, [9, 9, 9]),
        mkSession('c', '2026-10-15', 80, [7, 7, 7])
      ]);
      expect(a.recommendation.ruleApplied).toBe('D_MULTI_SESSION_DECLINE');
      expect(a.recommendation.flags).toEqual({ recoveryAlert: true, volumeWarning: true });
    });

    it('genuine declining sessions still trigger Rule D with a warm-up-only session between them', () => {
      const a = assess([
        mkSession('a', '2026-10-01', 80, [10, 10, 10]),
        warmupOnly('w', '2026-10-04'),
        mkSession('b', '2026-10-08', 80, [9, 9, 9]),
        mkSession('c', '2026-10-15', 80, [7, 7, 7])
      ]);
      expect(a.recommendation.ruleApplied).toBe('D_MULTI_SESSION_DECLINE');
    });

    it('abandoned and demo sessions do not feed the Rule D comparison', () => {
      const real = [
        mkSession('a', '2026-10-01', 80, [10, 10, 10]),
        mkSession('b', '2026-10-08', 80, [9, 9, 9])
      ];
      const abandoned = mkSession('c', '2026-10-15', 80, [3, 3, 3], { status: 'abandoned' });
      const demo = mkSession('d', '2026-10-16', 80, [3, 3, 3], { isDemo: true });
      const a = assess(pickDataset([...real, abandoned, demo], false));
      expect(a.recommendation.ruleApplied).not.toBe('D_MULTI_SESSION_DECLINE');
    });

    it('does not modify the input history or its warm-up sets', () => {
      const sessions = [warmupOnly('w', '2026-10-08'), mkSession('a', '2026-10-01', 80, [10, 10, 10])];
      const before = JSON.stringify(sessions);
      assess(sessions);
      expect(JSON.stringify(sessions)).toBe(before);
    });
  });
});
