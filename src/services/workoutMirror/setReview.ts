/**
 * Workout Mirror: what the set-by-set review can say about the movement attempts of one set, read from that set's
 * optional `attemptAssessments`.
 *
 * It only groups the assessments the engines and the TrackingGate already produced (Phase 3). No threshold, classification,
 * measurement or grade is created here.
 */
import { MirrorSetData, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import type {
  AttemptAssessment,
  AttemptOutcomeKind,
  QualityStatus,
  RomAssessment,
  RomClassification,
  RomMeasureId,
  RomUnavailableReason,
} from './exerciseEngines/types';
import { ANGLE_ROM_RULES, JACK_ROM_RULE } from './exerciseEngines/romAssessment';

export interface StoredAttempts {
  /** null: this set has no assessment list (older record, or nothing usable was stored). */
  attempts: AttemptAssessment[] | null;
  /** True when some stored assessment data was malformed and is not shown. */
  unreadable: boolean;
}

export const OUTCOME_ORDER: readonly AttemptOutcomeKind[] = ['completed', 'uncertain_range', 'incomplete_range', 'abandoned_tracking'];

export const OUTCOME_COPY: Record<AttemptOutcomeKind, { label: string; explanation: string }> = {
  completed: {
    label: 'Completed',
    explanation: 'The movement went from the start position to the target position and back. These are the camera-counted repetitions.',
  },
  uncertain_range: {
    label: 'Uncertain range',
    explanation: 'The range was too close to the target for the camera to confirm. Not counted by the camera.',
  },
  incomplete_range: {
    label: 'Incomplete range',
    explanation: 'The movement did not reach the target position. Not counted by the camera.',
  },
  abandoned_tracking: {
    label: 'Abandoned (tracking interrupted)',
    explanation: 'Tracking was interrupted during the movement (for example by a pause or lost view). Not counted by the camera.',
  },
};

export const ROM_ORDER: readonly RomClassification[] = ['sufficient', 'limited', 'uncertain', 'unavailable'];

export const ROM_LABELS: Record<RomClassification, string> = {
  sufficient: 'Sufficient',
  limited: 'Limited',
  uncertain: 'Uncertain',
  unavailable: 'Unavailable',
};

/*
 * Stored assessments are untrusted: localStorage can be hand-edited, damaged or written by another build. The checks below follow
 * the AttemptAssessment and RomAssessment types field by field, so nothing reaches the report without the type it claims to have.
 */
const QUALITY_STATUSES: readonly QualityStatus[] = ['met', 'not_met', 'unavailable'];
const ROM_MEASURES: readonly RomMeasureId[] = ['knee_angle', 'elbow_angle', 'foot_spread_and_arm_height'];
const ROM_REASONS: readonly RomUnavailableReason[] = ['tracking_interrupted', 'no_measurement', 'not_applicable'];
const ROM_SHORTFALLS: readonly NonNullable<RomAssessment['shortfall']>[] = ['arms', 'feet', 'arms_and_feet', 'combined_position'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.includes(v as T);
/** An absent optional field is fine; a present one must pass. `null` is not absent. */
const optional = (v: unknown, valid: (value: unknown) => boolean) => v === undefined || valid(v);
const isText = (v: unknown) => typeof v === 'string';
const isFiniteNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Everything about an attempt except its range part. */
function hasValidAttemptFields(v: unknown): v is Record<string, unknown> {
  return (
    isObject(v) &&
    oneOf(OUTCOME_ORDER, v.outcome) &&
    oneOf(QUALITY_STATUSES, v.rangeOfMotion) &&
    oneOf(QUALITY_STATUSES, v.movementSequence) &&
    oneOf(QUALITY_STATUSES, v.tracking) &&
    optional(v.message, isText)
  );
}

function isValidRom(v: unknown): v is RomAssessment {
  return (
    isObject(v) &&
    oneOf(ROM_ORDER, v.classification) &&
    isText(v.message) &&
    optional(v.measure, (x) => oneOf(ROM_MEASURES, x)) &&
    optional(v.measuredValue, isFiniteNumber) &&
    optional(v.criterionValue, isFiniteNumber) &&
    optional(v.reason, (x) => oneOf(ROM_REASONS, x)) &&
    optional(v.shortfall, (x) => oneOf(ROM_SHORTFALLS, x))
  );
}

/**
 * Reads a set's stored assessments for display. It never writes, repairs or invents. An entry whose own fields are malformed is
 * skipped. An entry with only a malformed range part keeps its outcome and loses that part, so its range shows as unavailable.
 * Either case marks the set as unreadable. The stored record is not touched.
 */
export function readAttempts(set: Pick<MirrorSetData, 'attemptAssessments'>): StoredAttempts {
  const stored: unknown = set.attemptAssessments;
  if (stored === undefined) return { attempts: null, unreadable: false };
  if (!Array.isArray(stored)) return { attempts: null, unreadable: true };
  let unreadable = false;
  const attempts: AttemptAssessment[] = [];
  for (const entry of stored as unknown[]) {
    if (!hasValidAttemptFields(entry)) {
      unreadable = true;
      continue;
    }
    const attempt = entry as unknown as AttemptAssessment;
    if (optional(entry.rom, isValidRom)) {
      attempts.push(attempt);
    } else {
      unreadable = true;
      attempts.push({ ...attempt, rom: undefined });
    }
  }
  // Nothing usable in a non-empty list is not the same as "no attempt was assessed".
  return { attempts: attempts.length === 0 && unreadable ? null : attempts, unreadable };
}

export function countOutcomes(attempts: AttemptAssessment[]): { outcome: AttemptOutcomeKind; count: number }[] {
  return OUTCOME_ORDER.map((outcome) => ({ outcome, count: attempts.filter((a) => a.outcome === outcome).length })).filter(
    (o) => o.count > 0
  );
}

export function countRom(attempts: AttemptAssessment[]): { classification: RomClassification; count: number }[] {
  return ROM_ORDER.map((classification) => ({
    classification,
    count: attempts.filter((a) => (a.rom?.classification ?? 'unavailable') === classification).length,
  })).filter((c) => c.count > 0);
}

/** Exactly which measurement the range classification is about, so nothing else is implied to have been assessed. */
export function describeRomMeasure(exerciseId: WorkoutMirrorExerciseId): string | null {
  if (exerciseId === 'jumping_jack') return 'Assessed: foot spread and wrist height only.';
  const rule = ANGLE_ROM_RULES[exerciseId];
  if (!rule) return null;
  return `Assessed: ${rule.measure === 'knee_angle' ? 'knee' : 'elbow'} angle only, one side, in the 2D camera image.`;
}

/**
 * The recorded measurement next to the existing criterion, for a result that fell short or could not be confirmed. For the jumping
 * jack only the foot spread is a number, so nothing is shown when the shortfall was the arms or the combined position.
 */
function measuredText(exerciseId: WorkoutMirrorExerciseId, roms: RomAssessment[]): string | null {
  const first = roms[0];
  if (first.classification !== 'limited' && first.classification !== 'uncertain') return null;
  if (first.shortfall === 'arms' || first.shortfall === 'combined_position') return null;
  const values = roms.map((r) => r.measuredValue).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const target = first.criterionValue;
  if (values.length === 0 || typeof target !== 'number') return null;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const range = (unit: string) => (low === high ? `${low}${unit}` : `${low}${unit} to ${high}${unit}`);
  if (exerciseId === 'jumping_jack') {
    return `Widest foot spread measured: ${range('')} shoulder widths (target ${JACK_ROM_RULE.sufficientFeetRatio} or more).`;
  }
  const rule = ANGLE_ROM_RULES[exerciseId];
  if (!rule) return null;
  const joint = rule.measure === 'knee_angle' ? 'knee' : 'elbow';
  return `Measured ${joint} angle: ${range('°')} (target ${target}° or ${rule.direction === 'min' ? 'less' : 'more'}).`;
}

export interface RomFinding {
  classification: RomClassification;
  count: number;
  /** The recorded assessment's own wording. */
  message: string;
  measured: string | null;
}

/** Attempts with the same recorded explanation, grouped. */
function groupRomAssessments(attempts: AttemptAssessment[]): RomAssessment[][] {
  const groups = new Map<string, RomAssessment[]>();
  for (const { rom } of attempts) {
    if (!rom) continue;
    const key = `${rom.classification}|${rom.message}`;
    groups.set(key, [...(groups.get(key) ?? []), rom]);
  }
  return Array.from(groups.values());
}

const byRomOrder = (a: RomFinding, b: RomFinding) => ROM_ORDER.indexOf(a.classification) - ROM_ORDER.indexOf(b.classification);

export function groupRomFindings(exerciseId: WorkoutMirrorExerciseId, attempts: AttemptAssessment[]): RomFinding[] {
  return groupRomAssessments(attempts)
    .map((roms) => ({
      classification: roms[0].classification,
      count: roms.length,
      message: roms[0].message,
      measured: measuredText(exerciseId, roms),
    }))
    .sort(byRomOrder);
}

/*
 * SAVED SESSIONS (Stage 5B). Everything below is worded from the stored assessment alone: its own measure, measured value,
 * criterion and message. Nothing is looked up in the CURRENT ROM rules, so a later threshold change can never rewrite what an
 * old session says. What a record does not contain is labelled as not recorded. The live report keeps using the functions above.
 */

const MEASURE_NAMES: Record<RomMeasureId, string> = {
  knee_angle: 'knee angle',
  elbow_angle: 'elbow angle',
  foot_spread_and_arm_height: 'foot spread and wrist height',
};

/** The measurement the stored classifications are about, taken from the stored records. null when they do not say. */
export function describeSavedRomMeasure(attempts: AttemptAssessment[]): string | null {
  const measures = new Set(attempts.map((a) => a.rom?.measure).filter((m): m is RomMeasureId => m !== undefined));
  if (measures.size !== 1) return null;
  const [measure] = Array.from(measures);
  return `Assessed, as recorded: ${MEASURE_NAMES[measure]}.`;
}

function savedMeasuredText(roms: RomAssessment[]): string | null {
  const first = roms[0];
  if (first.classification !== 'limited' && first.classification !== 'uncertain') return null;
  if (first.shortfall === 'arms' || first.shortfall === 'combined_position') return null; // not a number
  const values = roms.map((r) => r.measuredValue).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (values.length === 0) return 'Measured value not recorded.';
  const measure = first.measure;
  if (!measure) return 'The measurement type was not recorded, so the measured value is not shown.';
  const feet = measure === 'foot_spread_and_arm_height';
  const unit = feet ? '' : '°';
  const low = Math.min(...values);
  const high = Math.max(...values);
  const range = low === high ? `${low}${unit}` : `${low}${unit} to ${high}${unit}`;
  const label = feet ? 'Widest foot spread measured' : `Measured ${measure === 'knee_angle' ? 'knee' : 'elbow'} angle`;
  const suffix = feet ? ' shoulder widths' : '';
  const target = first.criterionValue;
  if (typeof target !== 'number' || !Number.isFinite(target)) return `${label}: ${range}${suffix} (the original target was not recorded).`;
  // The rule's direction is not stored, but a result that fell short lies on the far side of its own stored target.
  const direction = values.every((v) => v > target) ? ' or less' : values.every((v) => v < target) ? ' or more' : '';
  return `${label}: ${range}${suffix} (recorded target ${target}${unit}${direction}).`;
}

/** Same grouping as `groupRomFindings`, with the measured line built from the stored record only. */
export function groupSavedRomFindings(attempts: AttemptAssessment[]): RomFinding[] {
  return groupRomAssessments(attempts)
    .map((roms) => ({
      classification: roms[0].classification,
      count: roms.length,
      message: roms[0].message,
      measured: savedMeasuredText(roms),
    }))
    .sort(byRomOrder);
}
