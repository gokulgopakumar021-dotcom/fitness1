/**
 * Workout Mirror: what the set-by-set review can say about the movement attempts of one set, read from that set's
 * optional `attemptAssessments`.
 *
 * It only groups the assessments the engines and the TrackingGate already produced (Phase 3). No threshold, classification,
 * measurement or grade is created here.
 */
import { MirrorSetData, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import type { AttemptAssessment, AttemptOutcomeKind, RomAssessment, RomClassification } from './exerciseEngines/types';
import { ANGLE_ROM_RULES, JACK_ROM_RULE } from './exerciseEngines/romAssessment';

export interface StoredAttempts {
  /** null: this set has no assessment list (older record, or nothing usable was stored). */
  attempts: AttemptAssessment[] | null;
  /** True when some stored assessment data was malformed and is not shown. */
  unreadable: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.includes(v as T);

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

/**
 * Reads a set's stored assessments for display. It never writes, repairs or invents: an entry without a known outcome is
 * skipped, and an unreadable range part is left out (so it shows as unavailable). The stored record is not touched.
 */
export function readAttempts(set: Pick<MirrorSetData, 'attemptAssessments'>): StoredAttempts {
  const stored: unknown = set.attemptAssessments;
  if (stored === undefined) return { attempts: null, unreadable: false };
  if (!Array.isArray(stored)) return { attempts: null, unreadable: true };
  let unreadable = false;
  const attempts: AttemptAssessment[] = [];
  for (const entry of stored as unknown[]) {
    if (!isObject(entry) || !oneOf(OUTCOME_ORDER, entry.outcome)) {
      unreadable = true;
      continue;
    }
    const attempt = entry as unknown as AttemptAssessment;
    const rom: unknown = entry.rom;
    if (rom === undefined || (isObject(rom) && oneOf(ROM_ORDER, rom.classification) && typeof rom.message === 'string')) {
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
export function groupRomFindings(exerciseId: WorkoutMirrorExerciseId, attempts: AttemptAssessment[]): RomFinding[] {
  const groups = new Map<string, RomAssessment[]>();
  for (const { rom } of attempts) {
    if (!rom) continue;
    const key = `${rom.classification}|${rom.message}`;
    groups.set(key, [...(groups.get(key) ?? []), rom]);
  }
  return Array.from(groups.values())
    .map((roms) => ({
      classification: roms[0].classification,
      count: roms.length,
      message: roms[0].message,
      measured: measuredText(exerciseId, roms),
    }))
    .sort((a, b) => ROM_ORDER.indexOf(a.classification) - ROM_ORDER.indexOf(b.classification));
}
