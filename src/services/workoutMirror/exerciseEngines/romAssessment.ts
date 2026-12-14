/**
 * U6-D Phase 3 Stage 3: exercise-specific range-of-motion (ROM) measurement, classification and wording.
 *
 * Pure and free of React. Every number below ALREADY EXISTS in the exercise engines (Stage 2 peak and borderline constants); this file
 * introduces no threshold. It exists so the ROM question is answered in one place, from the measured extremum, and not from whether
 * the repetition counter fired.
 *
 * What is measured (and what is not)
 * - squat ............ knee angle: hip-knee-ankle of ONE side, in the 2D image. NOT hip-below-knee depth, NOT a joint the landmarks omit.
 * - push-up .......... elbow angle: shoulder-elbow-wrist of ONE side, in the 2D image. Chest-to-floor distance is not measured.
 * - forward/reverse lunge: lead knee angle (the more bent knee, kept for the whole repetition).
 * - bicep curl ....... elbow angle (flexion), one side.
 * - shoulder press ... elbow angle (extension / lockout), one side. Wrist-over-shoulder stacking is NOT measured (Stage 0 finding F-06).
 * - jumping jack ..... ankle spread in shoulder widths, and whether the wrists went above the shoulders, reached together in one frame.
 * - plank ............ no repetition ROM. A duration-based hold: classified `unavailable` / `not_applicable`.
 *
 * Classification, per exercise, from the measured extremum:
 * - sufficient: the extremum satisfied the criterion (the engine's own peak line).
 * - uncertain:  the extremum missed the criterion by less than the engine's own existing cue margin. Those engines already refused to
 *               give a depth / flexion / lockout cue inside that margin, i.e. treated the camera as unable to tell. Borderline, not poor.
 * - limited:    the extremum missed the criterion by more than that margin.
 * - unavailable: no usable measurement (tracking dropped the attempt, a missing/non-finite extremum, or a duration-based exercise).
 *               Never a synonym for poor range: a low-visibility frame is evidence about the camera, not about the exercise.
 *
 * Deliberately absent: a numerical form score or percentage, any safety or injury statement, any claim about joints not read,
 * and any "camera angle" classification (no existing landmark rule can tell a poor view from a poor range; see the Stage 3 report).
 */

import { WorkoutMirrorExerciseId } from '../../../types/workoutMirror';
import { RomAssessment, RomClassification, RomMeasureId, RomUnavailableReason } from './types';

/* ----------------------------------------------------------------------------------------------------------------- */
/* Rules (all values reused from the engines; the engine constants stay where they are, a test keeps the two in step)   */
/* ----------------------------------------------------------------------------------------------------------------- */

interface AngleRule {
  measure: Exclude<RomMeasureId, 'foot_spread_and_arm_height'>;
  /** `min`: a smaller angle is more range (flexion exercises). `max`: a larger angle is more range (press lockout). */
  direction: 'min' | 'max';
  /** The engine's own peak line. Reaching it is `sufficient`. */
  sufficient: number;
  /** The far edge of the engine's own cue margin. Between this and `sufficient` is `uncertain`; beyond it, `limited`. */
  borderline: number;
  /** Used only in wording. */
  noun: string;
}

export const ANGLE_ROM_RULES: Readonly<Partial<Record<WorkoutMirrorExerciseId, AngleRule>>> = Object.freeze({
  squat: { measure: 'knee_angle', direction: 'min', sufficient: 98, borderline: 102, noun: 'squat depth' },
  pushup: { measure: 'elbow_angle', direction: 'min', sufficient: 92, borderline: 96, noun: 'push-up elbow range' },
  forward_lunge: { measure: 'knee_angle', direction: 'min', sufficient: 98, borderline: 105, noun: 'lunge depth' },
  reverse_lunge: { measure: 'knee_angle', direction: 'min', sufficient: 98, borderline: 105, noun: 'lunge depth' },
  bicep_curl: { measure: 'elbow_angle', direction: 'min', sufficient: 60, borderline: 70, noun: 'curl range' },
  shoulder_press: { measure: 'elbow_angle', direction: 'max', sufficient: 162, borderline: 155, noun: 'overhead lockout' },
});

/** Jumping jack: feet >= 1.6 shoulder widths AND wrists above the shoulders in the same frame; 1.5..1.6 with the arms up is borderline. */
export const JACK_ROM_RULE = Object.freeze({ sufficientFeetRatio: 1.6, borderlineFeetRatio: 1.5 });

/** Exercises for which repetition ROM is measured. Plank is intentionally absent. */
export function hasRomRule(exerciseId: WorkoutMirrorExerciseId): boolean {
  return exerciseId === 'jumping_jack' || ANGLE_ROM_RULES[exerciseId] !== undefined;
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Measurements                                                                                                        */
/* ----------------------------------------------------------------------------------------------------------------- */

/** For squat, push-up, lunges, curl and press: the extremum of the working angle over the attempt (min for flexion, max for the press). */
export interface AngleMeasurement {
  extremeDeg: number | null | undefined;
}

/** For the jumping jack: what the attempt reached. `openPositionSeen` means arms overhead AND feet wide in the SAME frame. */
export interface JackMeasurement {
  maxFeetRatio: number | null | undefined;
  armsOverheadSeen: boolean;
  openPositionSeen: boolean;
}

export type RomMeasurement = AngleMeasurement | JackMeasurement;

function isJack(m: RomMeasurement): m is JackMeasurement {
  return 'openPositionSeen' in m;
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Classification                                                                                                      */
/* ----------------------------------------------------------------------------------------------------------------- */

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Classifies one attempt's range from its measured extremum. The repetition counter is not an input: a counted repetition whose
 * extremum did not satisfy the criterion would be `limited` here, and an unavailable measurement is never turned into a result.
 */
export function classifyRom(exerciseId: WorkoutMirrorExerciseId, measurement: RomMeasurement): RomAssessment {
  if (isJack(measurement)) {
    if (exerciseId !== 'jumping_jack') return unavailableRom('no_measurement', exerciseId);
    return classifyJack(measurement);
  }
  const rule = ANGLE_ROM_RULES[exerciseId];
  if (!rule) return unavailableRom(exerciseId === 'plank' ? 'not_applicable' : 'no_measurement', exerciseId);
  const value = measurement.extremeDeg;
  if (!finite(value)) return unavailableRom('no_measurement', exerciseId);

  const meets = rule.direction === 'min' ? value <= rule.sufficient : value >= rule.sufficient;
  const inMargin = rule.direction === 'min' ? value <= rule.borderline : value >= rule.borderline;
  const classification: RomClassification = meets ? 'sufficient' : inMargin ? 'uncertain' : 'limited';
  return {
    classification,
    measure: rule.measure,
    measuredValue: Math.round(value * 10) / 10,
    criterionValue: rule.sufficient,
    message: romMessage(exerciseId, classification),
  };
}

function classifyJack(m: JackMeasurement): RomAssessment {
  if (!finite(m.maxFeetRatio)) return unavailableRom('no_measurement', 'jumping_jack');
  const base = {
    measure: 'foot_spread_and_arm_height' as const,
    measuredValue: Math.round(m.maxFeetRatio * 100) / 100,
    criterionValue: JACK_ROM_RULE.sufficientFeetRatio,
  };
  if (m.openPositionSeen) return { ...base, classification: 'sufficient', message: romMessage('jumping_jack', 'sufficient') };

  const feetWide = m.maxFeetRatio >= JACK_ROM_RULE.sufficientFeetRatio;
  if (m.armsOverheadSeen && m.maxFeetRatio >= JACK_ROM_RULE.borderlineFeetRatio && !feetWide) {
    return { ...base, classification: 'uncertain', message: romMessage('jumping_jack', 'uncertain') };
  }
  let shortfall: NonNullable<RomAssessment['shortfall']> = 'arms_and_feet';
  if (feetWide && !m.armsOverheadSeen) shortfall = 'arms';
  else if (m.armsOverheadSeen && m.maxFeetRatio < JACK_ROM_RULE.borderlineFeetRatio) shortfall = 'feet';
  // Both ranges were reached, but never in the same frame (e.g. feet wide, feet closed, THEN arms up). Neither range was limited.
  else if (feetWide && m.armsOverheadSeen) shortfall = 'combined_position';
  return { ...base, classification: 'limited', shortfall, message: romMessage('jumping_jack', 'limited', shortfall) };
}

/** No usable measurement. `tracking_interrupted` is what the tracking gate and Pause / camera switch produce. */
export function unavailableRom(reason: RomUnavailableReason, exerciseId?: WorkoutMirrorExerciseId): RomAssessment {
  return { classification: 'unavailable', reason, message: unavailableMessage(reason, exerciseId) };
}

/** The `rangeOfMotion` status Stage 2 reports, derived from a ROM class so the two can never disagree. */
export function romToRangeStatus(c: RomClassification): 'met' | 'not_met' | 'unavailable' {
  return c === 'sufficient' ? 'met' : c === 'limited' ? 'not_met' : 'unavailable';
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Wording: generated from the classification only. No form grade, no safety statement, no claim beyond what was measured. */
/* ----------------------------------------------------------------------------------------------------------------- */

function romMessage(id: WorkoutMirrorExerciseId, c: Exclude<RomClassification, 'unavailable'>, shortfall?: RomAssessment['shortfall']): string {
  if (id === 'jumping_jack') {
    if (c === 'sufficient') return 'Open position target reached.';
    if (c === 'uncertain') return 'Open position could not be confirmed; the measurement was borderline.';
    if (shortfall === 'arms') return 'Measured arm height was limited.';
    if (shortfall === 'feet') return 'Measured foot spread was limited.';
    if (shortfall === 'combined_position') return 'Arms and feet did not reach the open position together.';
    return 'Measured open position was limited (arms and feet).';
  }
  const noun = ANGLE_ROM_RULES[id]?.noun ?? 'range';
  const cap = noun.charAt(0).toUpperCase() + noun.slice(1);
  if (c === 'sufficient') return `${cap} target reached.`;
  if (c === 'uncertain') return `${cap} could not be confirmed; the measurement was borderline.`;
  if (id === 'pushup') return 'Push-up elbow range was not fully reached.';
  return `Measured ${noun} was limited.`;
}

function unavailableMessage(reason: RomUnavailableReason, id?: WorkoutMirrorExerciseId): string {
  switch (reason) {
    case 'tracking_interrupted':
      return 'Range could not be assessed: tracking was interrupted.';
    case 'not_applicable':
      return id === 'plank' ? 'Plank is timed; range of motion is not assessed.' : 'Range of motion is not assessed for this exercise.';
    default:
      return 'ROM could not be assessed for this repetition.';
  }
}

/** One short label per class, for compact live display. Distinguishes a limited range from an unconfirmed one and from a tracking gap. */
export function romClassLabel(c: RomClassification): string {
  switch (c) {
    case 'sufficient':
      return 'Range reached';
    case 'limited':
      return 'Limited range';
    case 'uncertain':
      return 'Unconfirmed';
    default:
      return 'Not assessed';
  }
}
