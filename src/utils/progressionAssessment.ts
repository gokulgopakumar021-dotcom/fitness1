import type {
  EquipmentType,
  LoggedSet,
  ProgressionRuleCode,
  ProgressionStrategy,
  ProgressiveOverloadRecommendation,
  TrainingPhase,
  UserProfile,
  PreferredUnit
} from '../types';
import { parseRepRange } from './calculations';
import type { ExerciseHistorySummary, OverloadAnalyticsConfig } from './progressionEngine';

/**
 * U6-A: the decision logic behind a progression recommendation.
 *
 * Pure and deterministic. It never reads or writes storage and never changes a plan, a session or a weight.
 * `generateProgressionRecommendation` (progressionEngine.ts) delegates here and keeps its signature and return type.
 *
 * Evidence rules
 * - Only the working sets that `extractExerciseHistory` returns (completed sessions, completed, not skipped, type 'working')
 *   are used, and a set also needs reps > 0 to count. Warm-ups, skipped, incomplete and abandoned sessions never reach it.
 * - Demo filtering is the caller's job (pickDataset / isDemoRecord) because this function only sees a history summary.
 * - The stored `rir` is NOT used. The workout tracker prefills every set's `rir` with the programmed target and nothing
 *   marks a value as typed by the user, so it cannot be treated as measured effort. It neither blocks nor supports an increase.
 *
 * Units: weights and the Settings increments are both in the person's preferred unit; nothing is converted.
 */

export type ProgressionState =
  | 'increase_weight'
  | 'increase_reps'
  | 'maintain'
  | 'review_load'
  | 'insufficient_data';

export const PROGRESSION_STATE_LABEL: Record<ProgressionState, string> = {
  increase_weight: 'Increase weight',
  increase_reps: 'Increase reps',
  maintain: 'Maintain weight',
  review_load: 'Review load',
  insufficient_data: 'Not enough data'
};

/** Shown with every recommendation: RIR is not used because it cannot be verified. */
export const EFFORT_NOT_USED_NOTE =
  'Effort (RIR) is not used. RIR values saved with workouts can be the plan’s target rather than what you felt, so reliable RIR data is not available. This suggestion uses reps and weight only.';

export type IncrementSource =
  | 'exercise'
  | 'settings_barbell'
  | 'settings_dumbbell'
  | 'settings_machine'
  | 'unknown';

export interface IncrementResolution {
  /** Smallest weight jump in the preferred unit, or null when it is not known for this equipment. */
  value: number | null;
  source: IncrementSource;
}

const validIncrement = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/**
 * Which minimum jump applies. An explicit, valid exercise-level `customIncrement` always wins.
 * Otherwise barbell, dumbbell and machine use their Settings value (cable has no setting of its own and uses the machine one).
 * Bodyweight and 'other' (which includes assisted) have no known jump, so they are never given a barbell-style increase.
 */
export function resolveIncrement(
  equipment: EquipmentType,
  profile: Pick<UserProfile, 'minBarbellIncrement' | 'minDumbbellIncrement' | 'minMachineIncrement'>,
  customIncrement?: number
): IncrementResolution {
  if (validIncrement(customIncrement)) return { value: customIncrement, source: 'exercise' };
  if (equipment === 'barbell' && validIncrement(profile.minBarbellIncrement)) {
    return { value: profile.minBarbellIncrement, source: 'settings_barbell' };
  }
  if (equipment === 'dumbbell' && validIncrement(profile.minDumbbellIncrement)) {
    return { value: profile.minDumbbellIncrement, source: 'settings_dumbbell' };
  }
  if ((equipment === 'machine' || equipment === 'cable') && validIncrement(profile.minMachineIncrement)) {
    return { value: profile.minMachineIncrement, source: 'settings_machine' };
  }
  return { value: null, source: 'unknown' };
}

/** A set that may count as progression evidence. */
export function isQualifyingSet(s: LoggedSet): boolean {
  return (
    s.completed === true &&
    !s.skipped &&
    s.type === 'working' &&
    Number.isFinite(Number(s.reps)) &&
    Number(s.reps) > 0 &&
    Number.isFinite(Number(s.weight)) &&
    Number(s.weight) >= 0
  );
}

export interface ProgressionAssessment {
  state: ProgressionState;
  recommendation: ProgressiveOverloadRecommendation;
  /** Short reasons a weight increase was not offered (empty when none apply). */
  blockers: string[];
  incrementSource: IncrementSource;
  /** Always lists the RIR caveat; kept separate from the explanation so the UI can show it as a quiet note. */
  notes: string[];
}

const uniformWeight = (sets: LoggedSet[]): number | null => {
  if (sets.length === 0) return null;
  const w = Number(sets[0].weight);
  return sets.every((s) => Math.abs(Number(s.weight) - w) < 1e-9) ? w : null;
};

const fmt = (n: number): string => String(Number(n.toFixed(2)));
const nextWeightOf = (w: number, inc: number): number => Number((w + inc).toFixed(2));

const SOURCE_PHRASE = (inc: number, unit: PreferredUnit, source: IncrementSource): string => {
  switch (source) {
    case 'exercise':
      return `your custom ${fmt(inc)} ${unit} jump for this exercise`;
    case 'settings_barbell':
      return `your ${fmt(inc)} ${unit} barbell minimum jump from Settings`;
    case 'settings_dumbbell':
      return `your ${fmt(inc)} ${unit} dumbbell minimum jump from Settings`;
    case 'settings_machine':
      return `your ${fmt(inc)} ${unit} machine minimum jump from Settings`;
    default:
      return `${fmt(inc)} ${unit}`;
  }
};

const setsSummary = (sets: LoggedSet[], unit: PreferredUnit): string => {
  const w = uniformWeight(sets);
  if (w !== null) return `${fmt(w)} ${unit} × [${sets.map((s) => s.reps).join(', ')}] reps`;
  return `${sets.map((s) => `${fmt(Number(s.weight))} × ${s.reps}`).join(', ')} ${unit}`;
};

export function assessProgression(
  history: ExerciseHistorySummary | null,
  profile: UserProfile,
  exerciseName: string,
  equipment: EquipmentType,
  prescribedRepRange: string = '8-12',
  prescribedRir: number = 2,
  planConfig?: OverloadAnalyticsConfig
): ProgressionAssessment {
  const timestamp = new Date().toISOString();
  const unit: PreferredUnit = profile.preferredUnit === 'lbs' ? 'lbs' : 'kg';
  const effectiveRepRange = planConfig?.prescribedRepRange || prescribedRepRange || '8-12';
  const { min: minReps, max: maxReps } = parseRepRange(effectiveRepRange);
  const phase: TrainingPhase = planConfig?.trainingPhase || profile.trainingPhase || 'hypertrophy';
  const strategy: ProgressionStrategy = planConfig?.progressionStrategy || 'double_progression';
  const planLabel = planConfig?.planName || 'your routine';
  const prescribedSets =
    typeof planConfig?.prescribedSets === 'number' && planConfig.prescribedSets > 0 ? planConfig.prescribedSets : null;
  // Unknown prescription: require at least two completed working sets before a weight increase.
  const requiredSets = prescribedSets ?? 2;
  const inc = resolveIncrement(equipment, profile, planConfig?.customIncrement);
  const rangeText = minReps === maxReps ? `${maxReps}` : `${minReps}–${maxReps}`;

  const blockers: string[] = [];
  const notes = [EFFORT_NOT_USED_NOTE];

  const build = (
    state: ProgressionState,
    p: {
      rule: ProgressionRuleCode;
      title: string;
      currentWeight: number;
      currentRepsSummary: string;
      previousWeight?: number;
      previousRepsSummary?: string;
      recommendedWeight: number;
      recommendedRepTarget: string;
      explanation: string;
      flags?: ProgressiveOverloadRecommendation['flags'];
    }
  ): ProgressionAssessment => ({
    state,
    blockers,
    incrementSource: inc.source,
    notes,
    recommendation: {
      id: `rec-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      exerciseName,
      equipment,
      ruleApplied: p.rule,
      ruleTitle: p.title,
      currentWeight: p.currentWeight,
      currentRepsSummary: p.currentRepsSummary,
      previousWeight: p.previousWeight,
      previousRepsSummary: p.previousRepsSummary,
      recommendedWeight: p.recommendedWeight,
      recommendedRepTarget: p.recommendedRepTarget,
      explanation: p.explanation,
      trainingPhase: phase,
      planId: planConfig?.planId,
      planName: planConfig?.planName,
      strategyUsed: strategy,
      flags: p.flags ?? {},
      userAction: 'pending',
      timestamp
    }
  });

  // Evidence: sessions that still have at least one qualifying working set.
  const evidence = (history?.sessions ?? [])
    .map((s) => ({ session: s, sets: s.workingSets.filter(isQualifyingSet) }))
    .filter((e) => e.sets.length > 0);

  // --- INSUFFICIENT DATA: no weight is invented ---
  if (!history || evidence.length === 0) {
    return build('insufficient_data', {
      rule: 'E_NEW_BASELINE',
      title: 'Not enough data',
      currentWeight: 0,
      currentRepsSummary: 'No completed working sets yet',
      recommendedWeight: 0,
      recommendedRepTarget: 'Not enough data',
      explanation:
        'Not enough completed workout data to recommend a change. Complete at least one working set of this exercise and a recommendation will appear.',
      flags: { isProvisional: true }
    });
  }

  const latest = evidence[evidence.length - 1];
  const previous = evidence.length >= 2 ? evidence[evidence.length - 2] : null;
  const currentSets = latest.sets;
  const currentReps = currentSets.map((s) => s.reps);
  const currentWeight = Number(currentSets[0].weight);
  const currentRepsSummary = setsSummary(currentSets, unit);
  const previousSets = previous?.sets ?? [];
  const previousWeight = previousSets.length > 0 ? Number(previousSets[0].weight) : undefined;
  const previousRepsSummary = previousSets.length > 0 ? setsSummary(previousSets, unit) : undefined;
  const common = { currentWeight, currentRepsSummary, previousWeight, previousRepsSummary };

  // --- Phase guardrails (existing behaviour; wording now uses the preferred unit) ---
  if (phase === 'deload') {
    const deloadWeight = Number((currentWeight * 0.75).toFixed(1));
    return build('review_load', {
      ...common,
      rule: 'C_REPS_DECLINED',
      title: 'Deload Phase Modulation',
      recommendedWeight: deloadWeight,
      recommendedRepTarget: `${minReps} reps`,
      explanation: `Deload phase active for ${planConfig?.planName || 'training plan'}. Reduce intensity to ~75% (${fmt(deloadWeight)} ${unit}) with lower working set volume to dissipate systemic fatigue and facilitate tissue recovery.`,
      flags: { recoveryAlert: false }
    });
  }
  if (phase === 're_entry' || phase === 'adaptation') {
    return build('maintain', {
      ...common,
      rule: 'B_REPS_IMPROVED',
      title: `${phase === 're_entry' ? 'Re-entry' : 'Adaptation'} Phase Guardrail`,
      recommendedWeight: currentWeight,
      recommendedRepTarget: `${Math.min(minReps + 1, maxReps)} reps`,
      explanation: `Prioritizing anatomical adaptation, movement groove, and connective tissue recovery in ${planConfig?.planName || 'this routine'}. Hold ${fmt(currentWeight)} ${unit} steady and accumulate crisp repetitions without aggressive load jumps.`
    });
  }

  // --- Shared evidence gates for any weight increase ---
  const uniform = uniformWeight(currentSets);
  const enoughSets = currentSets.length >= requiredSets;
  const allAtTop = currentReps.every((r) => r >= maxReps);
  const loadOk = uniform !== null && uniform > 0;

  const gateProblems = (): string[] => {
    const out: string[] = [];
    if (!enoughSets) {
      out.push(
        prescribedSets
          ? `Only ${currentSets.length} of ${prescribedSets} prescribed working sets were completed.`
          : `Only ${currentSets.length} completed working set was logged; at least ${requiredSets} are needed.`
      );
    }
    if (uniform === null) out.push('Your working sets used different weights, so one load cannot be judged.');
    else if (uniform <= 0) out.push('No weight was logged for these sets.');
    return out;
  };

  // --- Bodyweight ---
  if (equipment === 'bodyweight') {
    if (allAtTop && enoughSets && uniform !== null) {
      if (inc.value !== null && inc.source === 'exercise') {
        const next = nextWeightOf(currentWeight, inc.value);
        return build('increase_weight', {
          ...common,
          rule: 'F_BODYWEIGHT',
          title: 'Bodyweight Progression (Rule F)',
          recommendedWeight: next,
          recommendedRepTarget: `${minReps} reps`,
          explanation: `All bodyweight sets reached the top of your ${rangeText} rep range. Consider adding ${SOURCE_PHRASE(inc.value, unit, inc.source)} of external load (${fmt(next)} ${unit}) or a harder variation.`
        });
      }
      blockers.push('No weight jump is set for this exercise.');
      return build('maintain', {
        ...common,
        rule: 'F_BODYWEIGHT',
        title: 'Bodyweight Progression (Rule F)',
        recommendedWeight: currentWeight,
        recommendedRepTarget: `${maxReps} reps`,
        explanation: `All bodyweight sets reached the top of your ${rangeText} rep range. Consider a harder variation or external load. Set a custom weight jump for this exercise if you want a weight suggestion.`
      });
    }
    return build('increase_reps', {
      ...common,
      rule: 'B_REPS_IMPROVED',
      title: 'Bodyweight Rep Accumulation',
      recommendedWeight: currentWeight,
      recommendedRepTarget: '+1 rep across sets',
      explanation: `Keep this load and aim to add 1–2 repetitions across your working sets until every prescribed set reaches ${maxReps} reps.`
    });
  }

  // --- Rule D (unchanged thresholds and behaviour) ---
  // Only sessions with at least one qualifying completed working set count. A warm-up-only session has zero working
  // volume and must not look like a volume drop. `evidence` already excludes it; warm-up history itself is untouched.
  if (evidence.length >= 3) {
    const last3 = evidence.slice(-3).map((e) => e.session);
    const vol1 = last3[0].totalVolume;
    const vol2 = last3[1].totalVolume;
    const vol3 = last3[2].totalVolume;
    if (vol3 < vol2 && vol2 < vol1 && vol3 < vol1 * 0.85) {
      return build('maintain', {
        ...common,
        rule: 'D_MULTI_SESSION_DECLINE',
        title: 'Recovery & Fatigue Alert (Rule D)',
        recommendedWeight: currentWeight,
        recommendedRepTarget: `${minReps} reps`,
        explanation: `Performance has fallen across multiple consecutive sessions in ${planLabel}. This pattern flags potential accumulated systemic fatigue or insufficient recovery. Do not increase weight. Review total weekly training volume, sleep duration, and nutrition intake.`,
        flags: { recoveryAlert: true, volumeWarning: true }
      });
    }
  }

  const increaseAssessment = (rule: ProgressionRuleCode, title: string, why: string): ProgressionAssessment => {
    const step = inc.value as number;
    const next = nextWeightOf(currentWeight, step);
    return build('increase_weight', {
      ...common,
      rule,
      title,
      recommendedWeight: next,
      recommendedRepTarget: `${minReps} reps`,
      explanation: `${why} Consider a small increase of ${SOURCE_PHRASE(step, unit, inc.source)}, to ${fmt(next)} ${unit}. Reps will reset toward ${minReps}.`
    });
  };

  const noIncrementAssessment = (rule: ProgressionRuleCode, title: string, why: string): ProgressionAssessment => {
    blockers.push('No weight jump is known for this equipment.');
    return build('maintain', {
      ...common,
      rule,
      title,
      recommendedWeight: currentWeight,
      recommendedRepTarget: `${maxReps} reps`,
      explanation: `${why} No weight jump is set for this equipment, so no weight change is suggested. Keep adding reps or a harder variation, or set a minimum jump (in Settings, or for this exercise) to get a weight suggestion.`
    });
  };

  // --- Strategy: top set only (semantics kept: the lead set decides whether the top-set target was reached) ---
  // The same evidence gates as every other strategy still apply: enough completed prescribed working sets, one
  // consistent positive load, and a known increment. Failing any of them never produces an increase.
  if (strategy === 'top_set_only') {
    const leadAtTop = currentReps.length > 0 && currentReps[0] >= maxReps;
    if (leadAtTop) {
      const leadText = `Your lead working set reached ${currentReps[0]} reps (target ${maxReps}).`;
      if (!enoughSets || !loadOk) {
        const problems = gateProblems();
        blockers.push(...problems);
        return build('maintain', {
          ...common,
          rule: 'B_REPS_IMPROVED',
          title: 'Top set reached, evidence incomplete',
          recommendedWeight: currentWeight,
          recommendedRepTarget: `${maxReps} reps`,
          explanation: `${leadText} Your plan’s top-set rule needs more evidence before suggesting more weight. ${problems.join(' ')} Repeat this weight next session.`
        });
      }
      if (inc.value === null) {
        return noIncrementAssessment('A_TOP_REPS_ACHIEVED', 'Top-Set Progression Satisfied (Plan Overload Rule)', leadText);
      }
      const step = inc.value;
      const next = nextWeightOf(currentWeight, step);
      return build('increase_weight', {
        ...common,
        rule: 'A_TOP_REPS_ACHIEVED',
        title: 'Top-Set Progression Satisfied (Plan Overload Rule)',
        recommendedWeight: next,
        recommendedRepTarget: `${minReps} reps`,
        explanation: `${leadText} Under your plan’s top-set rule, consider ${SOURCE_PHRASE(step, unit, inc.source)}, to ${fmt(next)} ${unit}.`
      });
    }
    // Lead set below the top-set target: hold the load. Do not fall through to the generic double-progression,
    // review-load or rep-dip logic, which judge every set and are not the top-set rule.
    return build('maintain', {
      ...common,
      rule: 'B_REPS_IMPROVED',
      title: 'Top set not yet reached',
      recommendedWeight: currentWeight,
      recommendedRepTarget: `${maxReps} reps`,
      explanation: `Your lead working set has not yet reached the top-set target (${currentReps[0]} of ${maxReps} reps). Under your plan’s top-set rule, keep ${fmt(currentWeight)} ${unit} and work toward ${maxReps} reps on your lead set before adding weight.`
    });
  }

  // --- Strategy: consecutive sessions (stricter, opt-in) ---
  if (strategy === 'consecutive_sessions') {
    if (allAtTop && enoughSets && loadOk) {
      const prevUniform = previous ? uniformWeight(previousSets) : null;
      const prevConfirms =
        previous !== null &&
        previousSets.length >= requiredSets &&
        prevUniform !== null &&
        prevUniform === uniform &&
        previousSets.every((s) => s.reps >= maxReps);
      if (prevConfirms) {
        if (inc.value === null) {
          return noIncrementAssessment('A_TOP_REPS_ACHIEVED', 'Dual-Session Consolidation Complete (Rule A)', `You reached ${maxReps} reps on every set in two consecutive sessions at ${fmt(currentWeight)} ${unit}.`);
        }
        return increaseAssessment('A_TOP_REPS_ACHIEVED', 'Dual-Session Consolidation Complete (Rule A)', `You reached ${maxReps} reps on every set in two consecutive sessions at ${fmt(currentWeight)} ${unit}.`);
      }
      return build('maintain', {
        ...common,
        rule: 'B_REPS_IMPROVED',
        title: 'Consolidate Form (Dual-Session Rule)',
        recommendedWeight: currentWeight,
        recommendedRepTarget: `${maxReps} reps`,
        explanation: `First session with every set at ${maxReps} reps at ${fmt(currentWeight)} ${unit}. Your plan asks for two consecutive sessions, so repeat this weight once more before increasing.`
      });
    }
  }

  // --- Strategy: linear load (every set at the bottom of the range or better) ---
  if (strategy === 'linear_load') {
    const allAboveMin = currentReps.every((r) => r >= minReps);
    if (allAboveMin && enoughSets && loadOk) {
      if (inc.value === null) {
        return noIncrementAssessment('A_TOP_REPS_ACHIEVED', 'Linear Overload Target Met', `Every working set reached at least ${minReps} reps.`);
      }
      return increaseAssessment('A_TOP_REPS_ACHIEVED', 'Linear Overload Target Met', `Every working set reached at least ${minReps} reps.`);
    }
  }

  // --- Default: double progression ---
  if (allAtTop) {
    if (enoughSets && loadOk) {
      if (inc.value === null) {
        return noIncrementAssessment('A_TOP_REPS_ACHIEVED', 'Top of range reached', `You completed all prescribed sets at the top of your ${rangeText} rep range at ${fmt(currentWeight)} ${unit}.`);
      }
      return increaseAssessment(
        'A_TOP_REPS_ACHIEVED',
        'Target Criteria Met — Load Increase (Rule A)',
        `You completed all prescribed sets at the top of your ${rangeText} rep range at ${fmt(currentWeight)} ${unit}.`
      );
    }
    const problems = gateProblems();
    blockers.push(...problems);
    return build('maintain', {
      ...common,
      rule: 'B_REPS_IMPROVED',
      title: 'Top of range, evidence incomplete',
      recommendedWeight: currentWeight,
      recommendedRepTarget: `${maxReps} reps`,
      explanation: `Your sets reached ${maxReps} reps, but there is not yet enough evidence for more weight. ${problems.join(' ')} Repeat this weight next session.`
    });
  }

  // --- Review load: most sets below the range, same weight, two sessions in a row ---
  const belowMin = (sets: LoggedSet[]) => sets.filter((s) => s.reps < minReps).length;
  if (previous && minReps > 0) {
    const prevUniform = uniformWeight(previousSets);
    if (
      uniform !== null &&
      prevUniform !== null &&
      uniform === prevUniform &&
      belowMin(currentSets) > currentSets.length / 2 &&
      belowMin(previousSets) > previousSets.length / 2
    ) {
      return build('review_load', {
        ...common,
        rule: 'C_REPS_DECLINED',
        title: 'Review Load',
        recommendedWeight: currentWeight,
        recommendedRepTarget: `${minReps} reps`,
        explanation: `Most sets fell below your ${rangeText} rep range at ${fmt(currentWeight)} ${unit} in your last two sessions. Review whether this load suits the target range. Use Modify if you want to choose a different weight.`
      });
    }
  }

  // --- Rule C (unchanged threshold): repetitions dipped at the same weight ---
  if (previous && previousWeight === currentWeight) {
    const prevTotal = previousSets.reduce((a, s) => a + s.reps, 0);
    const currTotal = currentSets.reduce((a, s) => a + s.reps, 0);
    if (currTotal < prevTotal - 2) {
      return build('maintain', {
        ...common,
        rule: 'C_REPS_DECLINED',
        title: 'Repetition Dip — Repeat Load (Rule C)',
        recommendedWeight: currentWeight,
        recommendedRepTarget: `Recover previous rep count (${prevTotal} total)`,
        explanation: `Your last session fell below the previous one (${currTotal} reps in total against ${prevTotal}) at ${fmt(currentWeight)} ${unit}. Maintain the load while rebuilding consistency, and rest 2–3 minutes between sets.`
      });
    }
  }

  const lowest = Math.min(...currentReps);
  if (lowest < minReps) {
    return build('maintain', {
      ...common,
      rule: 'B_REPS_IMPROVED',
      title: 'Below target range',
      recommendedWeight: currentWeight,
      recommendedRepTarget: `${minReps} reps`,
      explanation: `Your last session fell below the ${rangeText} rep range on at least one set. Maintain ${fmt(currentWeight)} ${unit} while rebuilding consistency.`
    });
  }

  // --- Reps are inside the range but not all at the top ---
  const target = Math.min(lowest + 1, maxReps);
  return build('increase_reps', {
    ...common,
    rule: 'B_REPS_IMPROVED',
    title: 'Accumulate Repetitions (Rule B)',
    recommendedWeight: currentWeight,
    recommendedRepTarget: `${target} reps`,
    explanation: `Keep ${fmt(currentWeight)} ${unit} and aim for ${target} reps on your lowest set. You have not yet filled the top of your ${rangeText} range on every set.`
  });
}
