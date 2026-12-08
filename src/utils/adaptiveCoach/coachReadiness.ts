import {
  CONSECUTIVE_DAYS_SIGNAL,
  READINESS_STATUS_LABELS,
  RECENT_HISTORY_DAYS,
  type ReadinessResult,
  type ReadinessSignalId,
  type ReadinessStatusId
} from '../readiness';
import { BASELINE_WEEKS, HEAVIER_ABOVE_RATIO, MIN_USABLE_BASELINE_WEEKS } from '../muscleMap/trainingLoad';
import { MUSCLE_REGION_IDS, getRegionLabel, isMuscleRegionId, type MuscleRegionId } from '../muscleMap/regions';

/**
 * Coach's view of the U6-C R1 readiness result (`calculateReadiness`). R1 stays the single source: this module
 * only projects its output into a compact, serialisable shape that Coach (context, rules engine) and Coach Iron
 * chat share. It adds no formula, no threshold and no numeric readiness score.
 *
 * Pure: no storage, no clock, no network. Safe to import from the server.
 */

/** Fixed labels for the R1 signal ids (kept equal to the labels `readiness.ts` produces; a test pins that). */
export const COACH_SIGNAL_LABELS: Readonly<Record<ReadinessSignalId, string>> = {
  consecutive_training_days: 'Several training days in a row',
  heavier_than_usual_load: 'Heavier training than usual'
};
const SIGNAL_IDS = Object.keys(COACH_SIGNAL_LABELS) as ReadinessSignalId[];
const STATUS_IDS = Object.keys(READINESS_STATUS_LABELS) as ReadinessStatusId[];

export const READINESS_DISCLAIMER = 'This is an estimate from your logs, not a measurement of recovery.';

const MAX_TEXT = { detail: 600, explanation: 1500, limitation: 500 } as const;
const MAX_LIMITATIONS = 10;
const MAX_STREAK = 60;
const MAX_COUNT = 100_000;

export interface CoachReadinessSignal {
  id: ReadinessSignalId;
  label: string;
  /** R1's own evidence sentence for the signal. */
  detail: string;
  regions?: MuscleRegionId[];
}

export interface CoachReadiness {
  /**
   * True only when R1 found current evidence to evaluate: at least one real, completed session with a qualifying
   * working set in the last 28 local days. Never set by demo, old, empty, warm-up-only, skipped-only or
   * incomplete sessions.
   */
  available: boolean;
  status: ReadinessStatusId;
  label: string;
  /** R1's provisional flag: some evidence could not be evaluated. Also true whenever `available` is false. */
  provisional: boolean;
  signals: CoachReadinessSignal[];
  consecutiveTrainingDays: number;
  /** True when the streak ends today (otherwise it ended yesterday). */
  consecutiveEndsToday: boolean;
  /** Per-region evidence behind a `heavier_than_usual_load` signal. */
  heavierRegions: { regionId: MuscleRegionId; label: string; currentSets: number; baselineWeeklyAverage: number }[];
  regionsWithoutBaseline: MuscleRegionId[];
  /** Working sets (last 7 days plus earlier baseline weeks) in exercises that could not be matched to a muscle region. */
  unmappedSets: number;
  /** Not enough earlier training to compare this week with. */
  baselineInsufficient: boolean;
  explanation: string;
  limitations: string[];
  basis: 'estimate_from_logs';
}

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
// eslint-disable-next-line no-control-regex
const cleanText = (s: string, max: number): string => clip(s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), max);

/** Projects an R1 result. Reads only fields R1 already computed. */
export function toCoachReadiness(r: ReadinessResult): CoachReadiness {
  return {
    available: r.status !== 'insufficient_data',
    status: r.status,
    label: r.label,
    provisional: r.provisional,
    signals: r.signals.map((s) => ({
      id: s.id,
      label: s.label,
      detail: clip(s.detail, MAX_TEXT.detail),
      ...(s.regions ? { regions: [...s.regions] } : {})
    })),
    consecutiveTrainingDays: r.training.consecutiveTrainingDays,
    consecutiveEndsToday: r.training.lastTrainingDay !== null && r.training.lastTrainingDay === r.today,
    heavierRegions: r.load.heavierRegionEvidence.map((e) => ({
      regionId: e.regionId,
      label: e.label,
      currentSets: e.currentSets,
      baselineWeeklyAverage: e.baselineWeeklyAverage
    })),
    regionsWithoutBaseline: [...r.load.regionsWithoutBaseline],
    unmappedSets: r.load.unmappedCurrentSets + r.load.unmappedBaselineSets,
    baselineInsufficient: r.load.state === 'insufficient_baseline',
    explanation: clip(r.explanation, MAX_TEXT.explanation),
    limitations: r.limitations.slice(0, MAX_LIMITATIONS).map((l) => clip(l, MAX_TEXT.limitation)),
    basis: 'estimate_from_logs'
  };
}

/** The "no current readiness" value. Never a positive status. */
export function unavailableCoachReadiness(): CoachReadiness {
  return {
    available: false,
    status: 'insufficient_data',
    label: READINESS_STATUS_LABELS.insufficient_data,
    provisional: true,
    signals: [],
    consecutiveTrainingDays: 0,
    consecutiveEndsToday: false,
    heavierRegions: [],
    regionsWithoutBaseline: [],
    unmappedSets: 0,
    baselineInsufficient: false,
    explanation: `No completed workout with logged working sets was found in the last ${RECENT_HISTORY_DAYS} days, so there is nothing to base an estimate on.`,
    limitations: [],
    basis: 'estimate_from_logs'
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isCount = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_COUNT;

/**
 * Exact R1 rule for one region (muscleMap/trainingLoad `classify`): with `weeks` usable baseline weeks (2 to 4) and
 * an integer baseline total, a region is heavier only when currentSets > 0, baselineSum > 0 and
 * (currentSets * weeks) / baselineSum > HEAVIER_ABOVE_RATIO. The client sends the average (baselineSum / weeks), so
 * the evidence is valid only if some legal week count turns it back into an integer total that satisfies that rule.
 */
const AVERAGE_EPSILON = 1e-6;
function satisfiesR1HeavierRule(currentSets: number, baselineWeeklyAverage: number): boolean {
  if (!Number.isInteger(currentSets) || currentSets <= 0 || !(baselineWeeklyAverage > 0)) return false;
  for (let weeks = MIN_USABLE_BASELINE_WEEKS; weeks <= BASELINE_WEEKS; weeks++) {
    const sum = Math.round(baselineWeeklyAverage * weeks);
    if (sum <= 0 || Math.abs(sum / weeks - baselineWeeklyAverage) > AVERAGE_EPSILON) continue;
    if ((currentSets * weeks) / sum > HEAVIER_ABOVE_RATIO) return true;
  }
  return false;
}

/** Signal sentences rebuilt from validated structured fields; they are what R1 itself writes. Never client text. */
function consecutiveDetail(days: number, endsToday: boolean): string {
  return `${days} consecutive training days ending ${endsToday ? 'today' : 'yesterday'}.`;
}
function heavierDetail(regions: CoachReadiness['heavierRegions']): string {
  return `${regions.map(heavierRegionSentence).join('; ')}.`;
}

function parseRegionIds(v: unknown): MuscleRegionId[] | null {
  if (!Array.isArray(v) || v.length > MUSCLE_REGION_IDS.length) return null;
  const out: MuscleRegionId[] = [];
  for (const id of v) {
    if (!isMuscleRegionId(id) || out.includes(id)) return null;
    out.push(id);
  }
  return out;
}

/**
 * Strict parse of an untrusted readiness object (request body, stored context). Returns a sanitised value or null
 * when the structure is not valid or is internally inconsistent. Nothing the client says about the status label,
 * signal labels or region labels is trusted: they are re-derived from the ids. Free text is control-stripped and
 * clipped. A result that lists gaps is always provisional, whatever the client claims.
 */
export function parseCoachReadiness(raw: unknown): CoachReadiness | null {
  if (!isObj(raw)) return null;
  const status = raw.status;
  if (typeof status !== 'string' || !(STATUS_IDS as string[]).includes(status)) return null;
  const st = status as ReadinessStatusId;
  if (typeof raw.available !== 'boolean' || raw.available !== (st !== 'insufficient_data')) return null;
  if (typeof raw.provisional !== 'boolean' || typeof raw.consecutiveEndsToday !== 'boolean' || typeof raw.baselineInsufficient !== 'boolean') return null;
  if (!isCount(raw.consecutiveTrainingDays, MAX_STREAK) || !isCount(raw.unmappedSets, MAX_COUNT)) return null;

  if (!Array.isArray(raw.signals) || raw.signals.length > SIGNAL_IDS.length) return null;
  const signals: CoachReadinessSignal[] = [];
  for (const s of raw.signals) {
    if (!isObj(s) || typeof s.id !== 'string' || !(SIGNAL_IDS as string[]).includes(s.id)) return null;
    const id = s.id as ReadinessSignalId;
    if (signals.some((x) => x.id === id)) return null;
    let regions: MuscleRegionId[] | undefined;
    if (id === 'heavier_than_usual_load') {
      const parsed = parseRegionIds(s.regions);
      if (!parsed || parsed.length === 0) return null;
      regions = parsed;
    } else if (s.regions !== undefined) {
      return null;
    }
    // `detail` is rebuilt below from validated fields; whatever the client sent as detail is ignored.
    signals.push({ id, label: COACH_SIGNAL_LABELS[id], detail: '', ...(regions ? { regions } : {}) });
  }

  if (!Array.isArray(raw.heavierRegions) || raw.heavierRegions.length > MUSCLE_REGION_IDS.length) return null;
  const heavierRegions: CoachReadiness['heavierRegions'] = [];
  for (const h of raw.heavierRegions) {
    if (!isObj(h) || !isMuscleRegionId(h.regionId) || heavierRegions.some((x) => x.regionId === h.regionId)) return null;
    if (!isAmount(h.currentSets) || !isAmount(h.baselineWeeklyAverage)) return null;
    heavierRegions.push({ regionId: h.regionId, label: getRegionLabel(h.regionId), currentSets: h.currentSets, baselineWeeklyAverage: h.baselineWeeklyAverage });
  }
  const regionsWithoutBaseline = parseRegionIds(raw.regionsWithoutBaseline);
  if (!regionsWithoutBaseline) return null;

  const explanation = typeof raw.explanation === 'string' ? cleanText(raw.explanation, MAX_TEXT.explanation) : '';
  const limitations = Array.isArray(raw.limitations)
    ? raw.limitations.filter((l): l is string => typeof l === 'string').slice(0, MAX_LIMITATIONS).map((l) => cleanText(l, MAX_TEXT.limitation)).filter(Boolean)
    : [];

  // Consistency: what the status says must match the evidence it rests on (R1 rules, reused not re-derived).
  const hasConsecutive = signals.some((s) => s.id === 'consecutive_training_days');
  const hasHeavier = signals.some((s) => s.id === 'heavier_than_usual_load');
  if (!raw.available) {
    if (signals.length > 0 || heavierRegions.length > 0 || raw.consecutiveTrainingDays !== 0) return null;
  } else {
    const expected: ReadinessStatusId = signals.length >= 2 ? 'consider_lighter_session' : signals.length === 1 ? 'one_thing_to_watch' : 'no_strain_signals';
    if (st !== expected) return null;
    // Streak: the signal exists exactly when the streak reaches R1's threshold.
    if (hasConsecutive !== raw.consecutiveTrainingDays >= CONSECUTIVE_DAYS_SIGNAL) return null;
    if (raw.consecutiveEndsToday && raw.consecutiveTrainingDays === 0) return null;
    // Heavier regions: each one must satisfy R1's actual rule, on a sufficient baseline, and match the signal exactly.
    if (hasHeavier !== heavierRegions.length > 0) return null;
    if (raw.baselineInsufficient && (heavierRegions.length > 0 || regionsWithoutBaseline.length > 0)) return null;
    for (const h of heavierRegions) {
      if (regionsWithoutBaseline.includes(h.regionId)) return null;
      if (!satisfiesR1HeavierRule(h.currentSets, h.baselineWeeklyAverage)) return null;
    }
    const heavierSignal = signals.find((s) => s.id === 'heavier_than_usual_load');
    if (heavierSignal && heavierSignal.regions!.join() !== heavierRegions.map((h) => h.regionId).join()) return null;
  }
  for (const sig of signals) {
    sig.detail = sig.id === 'consecutive_training_days' ? consecutiveDetail(raw.consecutiveTrainingDays, raw.consecutiveEndsToday) : heavierDetail(heavierRegions);
  }

  const hasGaps = raw.baselineInsufficient || raw.unmappedSets > 0 || regionsWithoutBaseline.length > 0;
  return {
    available: raw.available,
    status: st,
    label: READINESS_STATUS_LABELS[st],
    provisional: !raw.available || raw.provisional || hasGaps,
    signals,
    consecutiveTrainingDays: raw.consecutiveTrainingDays,
    consecutiveEndsToday: raw.consecutiveEndsToday,
    heavierRegions,
    regionsWithoutBaseline,
    unmappedSets: raw.unmappedSets,
    baselineInsufficient: raw.baselineInsufficient,
    explanation,
    limitations,
    basis: 'estimate_from_logs'
  };
}

const num = (n: number): string => String(Number(n.toFixed(1)));
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Why a result is provisional, from structured fields only (no client free text). Empty when nothing is missing. */
export function provisionalReasons(r: CoachReadiness): string[] {
  const reasons: string[] = [];
  if (r.baselineInsufficient) reasons.push('there is not yet enough earlier training to compare this week with');
  if (r.unmappedSets > 0) reasons.push(`${plural(r.unmappedSets, 'logged set', 'logged sets')} in exercises that could not be matched to a muscle group ${r.unmappedSets === 1 ? 'was' : 'were'} left out`);
  if (r.regionsWithoutBaseline.length > 0) reasons.push(`some muscle regions cannot yet be compared with earlier training (${r.regionsWithoutBaseline.map(getRegionLabel).join(', ')})`);
  return reasons;
}

/** One sentence for evidence/caveats. Empty when the result is complete. Missing data is never read as recovery. */
export function provisionalSentence(r: CoachReadiness): string {
  if (!r.available || !r.provisional) return '';
  const reasons = provisionalReasons(r);
  return `This readiness estimate is provisional${reasons.length ? `: ${reasons.join('; ')}` : ''}. Signals that were found still count; the absence of a signal is not conclusive.`;
}

export function heavierRegionSentence(h: CoachReadiness['heavierRegions'][number]): string {
  return `${h.label}: ${plural(h.currentSets, 'working set', 'working sets')} in the last 7 days against a usual weekly average of ${num(h.baselineWeeklyAverage)}`;
}

/**
 * Prompt lines for the Coach Iron chat. Built only from validated ids and numbers, never from client text. A
 * missing or invalid result is represented as "not evaluated", never as a positive state.
 */
export function coachReadinessPromptLines(r: CoachReadiness | null): string[] {
  if (!r || !r.available) {
    return [
      `- Training readiness: NOT EVALUATED (no usable estimate: no completed workout with logged working sets in the last ${RECENT_HISTORY_DAYS} days, or none was provided). Do not call the athlete recovered or ready to train; say you do not have a current estimate.`
    ];
  }
  const lines = [`- Training readiness (an estimate from logged workouts only, not a measurement of recovery): ${r.label}${r.provisional ? ' (provisional)' : ''}`];
  for (const s of r.signals) {
    if (s.id === 'consecutive_training_days') {
      lines.push(`- Signal: ${s.label}: ${plural(r.consecutiveTrainingDays, 'consecutive training day', 'consecutive training days')} ending ${r.consecutiveEndsToday ? 'today' : 'yesterday'}`);
    } else {
      lines.push(`- Signal: ${s.label}: ${r.heavierRegions.map(heavierRegionSentence).join('; ')}`);
    }
  }
  if (r.signals.length === 0) lines.push('- No strain signals were found in the logged work that could be compared. This is not proof of recovery.');
  const reasons = provisionalReasons(r);
  if (r.provisional) lines.push(`- Provisional because: ${reasons.length ? reasons.join('; ') : 'some evidence could not be evaluated'}`);
  lines.push('- Not part of the estimate: sleep, heart rate, HRV, soreness, injuries.');
  return lines;
}
