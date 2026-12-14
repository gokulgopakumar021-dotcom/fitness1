import {
  FormObservation,
  MirrorPoint,
  MovementPhase,
  WorkoutMirrorExerciseId,
} from '../../../types/workoutMirror';

/**
 * U6-D Phase 3 Stage 2: how one movement attempt ended. An attempt runs from leaving the start posture to returning to it.
 *
 * - `completed`: the engine's own required phases were all passed through (start -> peak -> start). Only this outcome adds a repetition.
 * - `incomplete_range`: the movement started clearly but never reached the engine's peak phase. NOT counted.
 * - `uncertain_range`: the peak was missed by less than the engine's own borderline margin, which the camera cannot resolve reliably.
 *   NOT counted, and reported as unconfirmed rather than as a shortfall.
 * - `abandoned_tracking`: the tracking gate dropped a MEANINGFUL attempt (lost or hidden landmarks, a stall, Pause, camera switch). NOT counted.
 *   An interrupted movement that had not crossed the engine's meaningful-attempt line is a fidget and produces no outcome (see hasMeaningfulAttempt).
 *
 * A movement too small to be a deliberate attempt (a fidget near the start posture) produces no outcome at all.
 */
export type AttemptOutcomeKind = 'completed' | 'incomplete_range' | 'uncertain_range' | 'abandoned_tracking';

/** `unavailable` means the camera and the landmarks in use cannot support a statement either way. It is never a guess. */
export type QualityStatus = 'met' | 'not_met' | 'unavailable';

/**
 * What can honestly be said about one attempt. Three separate dimensions, because a low-visibility frame is evidence about the
 * camera, not about the exercise:
 * - `rangeOfMotion`: the engine's peak phase (its documented depth / flexion / lockout / open threshold) was reached.
 * - `movementSequence`: start -> peak -> start was passed through in order.
 * - `tracking`: every frame of the attempt passed the tracking gate. Set by the gate; an engine called without the gate reports
 *   `unavailable`, because the engine alone cannot know.
 *
 * Deliberately absent: any overall "form" grade, any safety statement, any claim about joints the engine does not read.
 */
export interface AttemptAssessment {
  outcome: AttemptOutcomeKind;
  rangeOfMotion: QualityStatus;
  movementSequence: QualityStatus;
  tracking: QualityStatus;
  /** Wording for an attempt that was NOT counted. Absent for `completed`. States the rep was not counted; never claims otherwise. */
  message?: string;
  /**
   * Stage 3: the exercise-specific range-of-motion measurement for this attempt, in four classes (sufficient / limited / uncertain /
   * unavailable) with the measured extremum and the criterion it was compared with. Computed from the measured extremum by
   * `romAssessment.ts`, never from the repetition counter, and it never changes a count. `rangeOfMotion` above is kept exactly as
   * Stage 2 defined it and is always consistent with this (sufficient -> met, limited -> not_met, otherwise unavailable).
   */
  rom?: RomAssessment;
}

/** `unavailable` is not poor range: it means the measurement cannot support a statement (see RomUnavailableReason). */
export type RomClassification = 'sufficient' | 'limited' | 'uncertain' | 'unavailable';

/**
 * - `tracking_interrupted`: the attempt was dropped by the tracking gate; no complete measurement exists.
 * - `no_measurement`: the extremum was missing or not a finite number.
 * - `not_applicable`: a duration-based exercise (Plank); repetition range of motion does not exist for it.
 */
export type RomUnavailableReason = 'tracking_interrupted' | 'no_measurement' | 'not_applicable';

/** What was measured. Names the landmarks' angle (or ratio), never an anatomical position the landmarks do not represent. */
export type RomMeasureId = 'knee_angle' | 'elbow_angle' | 'foot_spread_and_arm_height';

export interface RomAssessment {
  classification: RomClassification;
  measure?: RomMeasureId;
  /** The measured extremum: degrees (knee/elbow angle) or shoulder widths (jumping-jack feet). A measurement, not a score. */
  measuredValue?: number;
  /** The existing engine threshold the measurement was compared with (same units as measuredValue). */
  criterionValue?: number;
  /** Only for `unavailable`. */
  reason?: RomUnavailableReason;
  /**
   * Jumping jack, `limited` only: which part of the movement fell short.
   * `arms` / `feet`: that one range was not reached. `arms_and_feet`: neither range was reached.
   * `combined_position`: each range WAS reached, but never in the same frame; neither individual range was limited.
   */
  shortfall?: 'arms' | 'feet' | 'arms_and_feet' | 'combined_position';
  /** Short wording generated from this result and nothing else. */
  message: string;
}

export interface EngineFrameResult {
  movementPhase: MovementPhase;
  currentAngle?: number;
  targetAngle?: number;
  repCompletedThisFrame: boolean;
  repCount: number;
  formScoreThisFrame: number; // 0..100
  observations: FormObservation[];
  activeDurationSec?: number; // for static holds like plank
  goodFormDurationSec?: number;
  progressPercent: number; // 0..100 in current rep cycle
  debugMetrics?: Record<string, number | string>;
  /**
   * Present only on the single frame on which an attempt ends (the return to the start posture), never repeated on later frames.
   * Live-session information only: it is not part of what is stored, and it never changes `repCount`.
   */
  attempt?: AttemptAssessment;
}

/** Optional per-frame hints from the tracking gate. An engine called without them behaves exactly as before Stage 1. */
export interface EngineFrameContext {
  /**
   * Which body side to read, for engines that read one side. The tracking gate commits to a side for a whole repetition so the
   * measured angle cannot jump between the left and right limb. Ignored by engines that read both sides.
   */
  side?: 'left' | 'right';
}

export interface IExerciseEngine {
  readonly exerciseId: WorkoutMirrorExerciseId;
  processFrame(landmarks: MirrorPoint[], timestampMs: number, context?: EngineFrameContext): EngineFrameResult;
  /**
   * Abandons the movement in progress WITHOUT touching what was already counted: the count (or, for a hold, the accumulated
   * durations) is kept, the phase goes back to the unarmed start state, and per-cycle extrema and form flags are cleared. The
   * engine must then see the start posture again before it can begin, and so complete, another repetition. Called by the
   * tracking gate when frames could not be trusted. Never use `reset()` for this: it also zeroes the count.
   * Optional so existing fakes of this interface stay valid; every real engine implements it.
   */
  invalidateCycle?(): void;
  /**
   * Stage 2 Correction 1: true only while a repetition attempt that crossed the engine's existing meaningful-attempt threshold is
   * under way. The tracking gate asks this (never the phase alone) before it reports an interruption as an abandoned attempt, so a
   * fidget that is interrupted produces no outcome. Absent on engines with no repetition attempts (Plank) and on test fakes: absent
   * means "no meaningful attempt".
   */
  hasMeaningfulAttempt?(): boolean;
  reset(): void;
  getRepCount(): number;
  setRepCount(count: number): void;
}
