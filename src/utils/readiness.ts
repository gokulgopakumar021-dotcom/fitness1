import type { LoggedSet, WorkoutSession } from '../types';
import { addDays, dayNumber, sessionDayKey, todayKey } from './localDate';
import { isDemoRecord } from './demoRecord';
import type { MuscleRegionId } from './muscleMap/regions';
import { HEAVIER_ABOVE_RATIO, LIGHTER_BELOW_RATIO, buildMuscleMapSummary } from './muscleMap/trainingLoad';

/**
 * Training readiness: an explainable STATUS estimated from the workouts the person has logged.
 *
 * What this is not: it is not a 0-100 score, not a measurement of physiological recovery, and not a medical
 * assessment. It lists named signals found in the logs and says what it could and could not evaluate.
 *
 * Pure and deterministic: `now` is an argument, nothing is read from storage or the clock, nothing is mutated.
 * Only the established U6-B day utilities decide which local day a session belongs to.
 *
 * Inputs and windows (all LOCAL calendar days):
 *  - Training history:  a "training day" is a distinct local day with at least one completed, real (non-demo)
 *    session that has at least one qualifying set. Several sessions on one day are one training day.
 *  - Insufficient data: no training day in the last RECENT_HISTORY_DAYS days (today and the 27 days before it).
 *  - Consecutive days:  the run of training days that ends today OR yesterday, so a rest day today does not erase
 *    the streak.
 *  - Load context:      the existing muscle-map model (src/utils/muscleMap/trainingLoad.ts) reused as is: logged
 *    working-set COUNTS over the last 7 full days (excluding today) against the average of the usable earlier
 *    weeks of a 4-week baseline. Counting sets means kilograms and pounds are never compared. The existing
 *    "heavier than usual" ratio is applied to the total across muscle regions.
 *  - Sleep:             deliberately not evaluated in R1 (see `dataAvailability.sleep`).
 */

// ---- Named constants (no invented weights; both values come from existing logic) -----------------------------
/** A training day counts when it falls in today and the 27 days before it. */
export const RECENT_HISTORY_DAYS = 28;
/** Three or more consecutive training days is a signal (the threshold recoveryAnalytics already used). */
export const CONSECUTIVE_DAYS_SIGNAL = 3;
/** Safety cap while walking back through a streak. */
const MAX_STREAK_DAYS = 60;

// ---- Types ---------------------------------------------------------------------------------------------------
export type ReadinessStatusId = 'insufficient_data' | 'no_strain_signals' | 'one_thing_to_watch' | 'consider_lighter_session';

export const READINESS_STATUS_LABELS: Readonly<Record<ReadinessStatusId, string>> = {
  insufficient_data: 'Not enough data',
  no_strain_signals: 'No strain signals in your logs',
  one_thing_to_watch: 'One thing to watch',
  consider_lighter_session: 'Consider a lighter session'
};

export type ReadinessSignalId = 'consecutive_training_days' | 'heavier_than_usual_load';

export interface ReadinessSignal {
  id: ReadinessSignalId;
  label: string;
  detail: string;
}

export type ReadinessLoadState =
  | 'insufficient_baseline'
  | 'no_recent_work'
  | 'no_baseline'
  | 'lighter'
  | 'typical'
  | 'heavier';

export interface ReadinessLoadContext {
  state: ReadinessLoadState;
  /** Qualifying working sets over the last 7 full days (today excluded), across mapped muscle regions. */
  currentSets: number;
  /** Total of the per-region weekly averages over the usable baseline weeks; null when history is insufficient. */
  baselineWeeklyAverage: number | null;
  baselineWeeksUsed: number;
  /** currentSets / baselineWeeklyAverage; null when not computable. */
  ratio: number | null;
  /** Regions that the muscle-map model itself calls "heavier than usual". Context only. */
  heavierRegions: MuscleRegionId[];
  /** Sets in exercises that could not be mapped to a muscle region; they are left out of the comparison. */
  unmappedCurrentSets: number;
}

export interface ReadinessResult {
  status: ReadinessStatusId;
  label: string;
  explanation: string;
  /** Qualifying strain signals (empty when there is none or when the data is insufficient). */
  signals: ReadinessSignal[];
  /** True when the result could not evaluate every signal it normally can (no data, or too little baseline history). */
  provisional: boolean;
  /** Always an estimate from logs; never a measured physiological value. */
  basis: 'estimate_from_logs';
  /** Local day (YYYY-MM-DD) the result was evaluated for. */
  today: string;
  training: {
    trainingDaysLast28: number;
    trainingDaysLast7: number;
    consecutiveTrainingDays: number;
    lastTrainingDay: string | null;
  };
  load: ReadinessLoadContext;
  dataAvailability: {
    training: 'available' | 'none';
    load: 'available' | 'insufficient_baseline' | 'no_recent_work' | 'no_baseline' | 'not_evaluated';
    /** Sleep is not read or scored in R1, so absence is never inferred from stored (possibly pre-filled) logs. */
    sleep: 'not_evaluated';
  };
  limitations: string[];
}

// ---- Helpers -------------------------------------------------------------------------------------------------
/** A set that counts as training: completed, not skipped, not a warm-up. Matches the muscle-map eligibility. */
export function isQualifyingSet(set: Pick<LoggedSet, 'completed' | 'skipped' | 'type'> | null | undefined): boolean {
  return !!set && Boolean(set.completed) && !set.skipped && set.type !== 'warmup';
}

/** True when the session has at least one qualifying set. */
export function sessionHasQualifyingSet(session: Pick<WorkoutSession, 'exercises'> | null | undefined): boolean {
  const exercises = Array.isArray(session?.exercises) ? session!.exercises : [];
  return exercises.some((ex) => Array.isArray(ex?.sets) && ex.sets.some((s) => isQualifyingSet(s)));
}

/**
 * Distinct local training days (as day keys) from real, completed sessions that have at least one qualifying set.
 * Abandoned / in-progress sessions, demo sessions, sessions with no placeable day and sessions dated after `today`
 * are left out. Several sessions on one day yield one day.
 */
export function collectTrainingDays(sessions: readonly WorkoutSession[], today: string): Set<string> {
  const days = new Set<string>();
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s || typeof s !== 'object' || isDemoRecord(s) || s.status !== 'completed') continue;
    const day = sessionDayKey(s);
    if (!day || dayNumber(day) > dayNumber(today)) continue;
    if (!sessionHasQualifyingSet(s)) continue;
    days.add(day);
  }
  return days;
}

/**
 * Length of the run of consecutive training days that ends today or, when today is not a training day, yesterday.
 * A rest day today therefore does not erase the previous streak. Returns 0 when neither today nor yesterday is a
 * training day.
 */
export function countConsecutiveTrainingDays(trainingDays: ReadonlySet<string>, today: string, maxDays: number = MAX_STREAK_DAYS): number {
  const anchor = trainingDays.has(today) ? today : addDays(today, -1);
  let count = 0;
  while (count < maxDays && trainingDays.has(addDays(anchor, -count))) count++;
  return count;
}

function evaluateLoad(sessions: readonly WorkoutSession[], now: Date): ReadinessLoadContext {
  const summary = buildMuscleMapSummary(sessions, now, { dataset: 'real' });
  const regions = Object.values(summary.regions);
  const currentSets = regions.reduce((sum, r) => sum + r.currentPeriodSets, 0);
  const heavierRegions = regions.filter((r) => r.status === 'heavier').map((r) => r.regionId);
  const base = {
    currentSets,
    heavierRegions,
    unmappedCurrentSets: summary.unmapped.currentPeriodSets
  };

  if (!summary.history.sufficient) {
    return { ...base, state: 'insufficient_baseline', baselineWeeklyAverage: null, baselineWeeksUsed: 0, ratio: null };
  }

  const weeks = summary.history.usableBaselineWeeks;
  // Each region's average is an exact integer sum divided by `weeks`; recover the integer so the ratio is exact.
  const baselineSum = regions.reduce((sum, r) => sum + Math.round((r.baselineWeeklyAverage ?? 0) * weeks), 0);
  const baselineWeeklyAverage = baselineSum / weeks;

  if (currentSets === 0) {
    return { ...base, state: 'no_recent_work', baselineWeeklyAverage, baselineWeeksUsed: weeks, ratio: baselineSum > 0 ? 0 : null };
  }
  if (baselineSum === 0) {
    return { ...base, state: 'no_baseline', baselineWeeklyAverage, baselineWeeksUsed: weeks, ratio: null };
  }
  const ratio = (currentSets * weeks) / baselineSum;
  const state: ReadinessLoadState = ratio < LIGHTER_BELOW_RATIO ? 'lighter' : ratio > HEAVIER_ABOVE_RATIO ? 'heavier' : 'typical';
  return { ...base, state, baselineWeeklyAverage, baselineWeeksUsed: weeks, ratio };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// ---- Public API ----------------------------------------------------------------------------------------------
export function calculateReadiness(sessions: readonly WorkoutSession[], now: Date = new Date()): ReadinessResult {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new RangeError('calculateReadiness: `now` must be a valid Date');
  }
  const list = Array.isArray(sessions) ? sessions : [];
  const today = todayKey(now);
  const windowStart = addDays(today, -(RECENT_HISTORY_DAYS - 1));
  const sevenStart = addDays(today, -6);

  const allDays = collectTrainingDays(list, today);
  const recentDays = [...allDays].filter((d) => d >= windowStart).sort();
  const trainingDaysLast7 = recentDays.filter((d) => d >= sevenStart).length;
  const consecutive = countConsecutiveTrainingDays(allDays, today);
  const lastTrainingDay = recentDays.length ? recentDays[recentDays.length - 1] : null;
  const load = evaluateLoad(list, now);

  const training = {
    trainingDaysLast28: recentDays.length,
    trainingDaysLast7,
    consecutiveTrainingDays: consecutive,
    lastTrainingDay
  };

  const limitations: string[] = ['Sleep is not part of this estimate yet.'];
  if (load.unmappedCurrentSets > 0) {
    limitations.push(`${plural(load.unmappedCurrentSets, 'logged set', 'logged sets')} in exercises that could not be matched to a muscle group are not in the load comparison.`);
  }

  // Insufficient data: nothing to base an estimate on. Never a positive status.
  if (recentDays.length === 0) {
    return {
      status: 'insufficient_data',
      label: READINESS_STATUS_LABELS.insufficient_data,
      explanation: `No completed workout was found in the last ${RECENT_HISTORY_DAYS} days, so there is nothing to base an estimate on. Log a workout to get one.`,
      signals: [],
      provisional: true,
      basis: 'estimate_from_logs',
      today,
      training,
      load,
      dataAvailability: { training: 'none', load: 'not_evaluated', sleep: 'not_evaluated' },
      limitations
    };
  }

  const signals: ReadinessSignal[] = [];
  if (consecutive >= CONSECUTIVE_DAYS_SIGNAL) {
    const endsToday = allDays.has(today);
    signals.push({
      id: 'consecutive_training_days',
      label: 'Several training days in a row',
      detail: `${consecutive} consecutive training days ending ${endsToday ? 'today' : 'yesterday'}.`
    });
  }
  if (load.state === 'heavier') {
    signals.push({
      id: 'heavier_than_usual_load',
      label: 'Heavier training than usual',
      detail: `${plural(load.currentSets, 'working set', 'working sets')} in the last 7 days, against a usual weekly average of ${Number((load.baselineWeeklyAverage ?? 0).toFixed(1))}.`
    });
  }

  const provisional = load.state === 'insufficient_baseline';
  if (provisional) {
    limitations.push('Not enough earlier training history yet to compare this week with your usual load, so only your recent training days are checked.');
  }

  const status: ReadinessStatusId =
    signals.length >= 2 ? 'consider_lighter_session' : signals.length === 1 ? 'one_thing_to_watch' : 'no_strain_signals';

  const explanation =
    status === 'consider_lighter_session'
      ? `${signals.map((s) => s.detail).join(' ')} Consider a lighter session or a rest day if you feel run down. This is an estimate from your logs, not a measurement of recovery.`
      : status === 'one_thing_to_watch'
        ? `${signals[0].detail} This is an estimate from your logs, not a measurement of recovery.`
        : 'Your logged training shows no signs of unusually heavy recent work. This is an estimate from your logs, not a measurement of recovery.';

  return {
    status,
    label: READINESS_STATUS_LABELS[status],
    explanation,
    signals,
    provisional,
    basis: 'estimate_from_logs',
    today,
    training,
    load,
    dataAvailability: { training: 'available', load: load.state === 'lighter' || load.state === 'typical' || load.state === 'heavier' ? 'available' : load.state, sleep: 'not_evaluated' },
    limitations
  };
}
