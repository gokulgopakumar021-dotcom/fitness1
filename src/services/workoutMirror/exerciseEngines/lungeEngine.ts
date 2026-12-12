import {
  FormObservation,
  MirrorPoint,
  MovementPhase,
  POSE_LANDMARKS,
  WorkoutMirrorExerciseId,
} from '../../../types/workoutMirror';
import { calculateAngle, calculateVerticalAngle } from '../jointGeometry';
import { EngineFrameResult, IExerciseEngine } from './types';
import { completedAttempt, incompleteRangeAttempt, uncertainRangeAttempt } from './attemptAssessment';

/**
 * Stage 2 attempt rules (forward and reverse lunge share this engine). All three numbers already existed here; none was changed.
 * - PEAK: lead knee <= 98 is the engine's own 'inflection' (bottom) phase. A repetition counts only if the attempt passed through it.
 * - BORDERLINE: the engine's existing depth cue only fires above 105, so 98..105 is a miss the camera cannot resolve.
 * - MEANINGFUL: the engine's existing shallow-depth rule needs the lead knee below 130; a dip that never got below it is not an attempt.
 */
const PEAK_KNEE_ANGLE = 98;
const BORDERLINE_KNEE_ANGLE = 105;
const MEANINGFUL_KNEE_ANGLE = 130;

export class LungeEngine implements IExerciseEngine {
  readonly exerciseId: WorkoutMirrorExerciseId;

  private repCount = 0;
  private phase: MovementPhase = 'idle';
  private minLeadKneeAngle = 180;
  private hadExcessiveLean = false;
  private hadShallowDepth = false;
  /** True once the attempt has passed through the 'inflection' phase (lead knee <= PEAK). Required for the repetition to count. */
  private reachedPeak = false;
  /** The leg that started the current repetition. Held until the repetition ends so a wobbling rear leg cannot take over mid-rep. */
  private leadSide: 'left' | 'right' | null = null;

  constructor(exerciseId: 'forward_lunge' | 'reverse_lunge' = 'forward_lunge') {
    this.exerciseId = exerciseId;
  }

  getRepCount(): number {
    return this.repCount;
  }

  setRepCount(count: number): void {
    this.repCount = Math.max(0, count);
  }

  reset(): void {
    this.repCount = 0;
    this.phase = 'idle';
    this.minLeadKneeAngle = 180;
    this.hadExcessiveLean = false;
    this.hadShallowDepth = false;
    this.reachedPeak = false;
    this.leadSide = null;
  }

  /** Drops the cycle in progress; the count is kept. See IExerciseEngine.invalidateCycle. */
  invalidateCycle(): void {
    this.phase = 'idle';
    this.minLeadKneeAngle = 180;
    this.hadExcessiveLean = false;
    this.hadShallowDepth = false;
    this.reachedPeak = false;
    this.leadSide = null;
  }

  /**
   * Stage 2 Correction 1: true only while an attempt that has crossed this engine's existing meaningful-attempt line is under way
   * (lead knee below 130°). A movement in the same phase that has not crossed it is a fidget: it ends with no outcome, and an interruption
   * must not tally it as abandoned. Derived from state the engine already keeps, and the same comparison its outcome logic uses, so the
   * two cannot disagree. False once the attempt ends (completion, a re-arm) and after invalidateCycle()/reset(), because those restore
   * the extremum and the phase.
   */
  hasMeaningfulAttempt(): boolean {
    return (this.phase === 'eccentric' || this.phase === 'inflection' || this.phase === 'concentric') && (this.minLeadKneeAngle < MEANINGFUL_KNEE_ANGLE);
  }

  processFrame(landmarks: MirrorPoint[], timestampMs: number): EngineFrameResult {
    const leftHip = landmarks[POSE_LANDMARKS.LEFT_HIP];
    const leftKnee = landmarks[POSE_LANDMARKS.LEFT_KNEE];
    const leftAnkle = landmarks[POSE_LANDMARKS.LEFT_ANKLE];
    const leftShoulder = landmarks[POSE_LANDMARKS.LEFT_SHOULDER];

    const rightHip = landmarks[POSE_LANDMARKS.RIGHT_HIP];
    const rightKnee = landmarks[POSE_LANDMARKS.RIGHT_KNEE];
    const rightAnkle = landmarks[POSE_LANDMARKS.RIGHT_ANKLE];
    const rightShoulder = landmarks[POSE_LANDMARKS.RIGHT_SHOULDER];

    const observations: FormObservation[] = [];
    let repCompletedThisFrame = false;
    let attempt: EngineFrameResult['attempt'];

    if (!leftKnee || !leftHip || !leftAnkle || !rightKnee || !rightHip || !rightAnkle) {
      return {
        movementPhase: this.phase,
        repCompletedThisFrame: false,
        repCount: this.repCount,
        formScoreThisFrame: 80,
        observations: [],
        progressPercent: 0,
      };
    }

    const leftKneeAngle = calculateAngle(leftHip, leftKnee, leftAnkle);
    const rightKneeAngle = calculateAngle(rightHip, rightKnee, rightAnkle);

    // Both legs straight again means no repetition is under way, even if the phase never completed (a shallow start can park the
    // machine mid-cycle). Release the lock then, so the other leg is not shut out of the next repetition by a stale choice.
    if (this.leadSide && leftKneeAngle >= 150 && rightKneeAngle >= 150) {
      this.leadSide = null;
    }

    // Lead leg is the one undergoing deeper flexion. Between repetitions that is re-evaluated every frame (it is only used to
    // detect the start); once a repetition has begun the leg that started it stays the lead until the repetition ends.
    const isLeftLead = this.leadSide ? this.leadSide === 'left' : leftKneeAngle < rightKneeAngle;
    const leadKneeAngle = isLeftLead ? leftKneeAngle : rightKneeAngle;
    const leadShoulder = isLeftLead ? leftShoulder : rightShoulder;
    const leadHip = isLeftLead ? leftHip : rightHip;

    // Torso incline check
    let torsoTilt = 0;
    if (leadShoulder && leadHip) {
      torsoTilt = calculateVerticalAngle(leadShoulder, leadHip);
      if (leadKneeAngle < 130 && torsoTilt > 30) {
        this.hadExcessiveLean = true;
        observations.push({
          id: `lunge-torso-${timestampMs}`,
          category: 'correction',
          severity: 'warning',
          message: 'Keep chest upright and tall over your hips.',
          timestamp: timestampMs,
        });
      }
    }

    // State machine for lunge:
    // Standing: leadKneeAngle >= 155°
    // Stepping/Descending: leadKneeAngle < 145°
    // Bottom lunge: leadKneeAngle <= 98° (target ~90°)
    // Ascending / Recovery: leadKneeAngle rising > 120°
    // Lockout: returns >= 155° -> Rep!
    let progressPercent = 0;

    switch (this.phase) {
      case 'idle':
      case 'setup':
      case 'lockout':
        if (leadKneeAngle >= 150) {
          this.phase = 'starting';
          this.minLeadKneeAngle = leadKneeAngle;
        }
        break;

      case 'starting':
        if (leadKneeAngle < 145) {
          this.phase = 'eccentric';
          this.leadSide = isLeftLead ? 'left' : 'right';
          this.minLeadKneeAngle = leadKneeAngle;
          this.hadExcessiveLean = false;
          this.hadShallowDepth = false;
          this.reachedPeak = false;
        }
        break;

      case 'eccentric':
        if (leadKneeAngle < this.minLeadKneeAngle) {
          this.minLeadKneeAngle = leadKneeAngle;
        }
        progressPercent = Math.min(100, Math.max(0, ((155 - leadKneeAngle) / (155 - 90)) * 100));

        if (leadKneeAngle <= PEAK_KNEE_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
        } else if (leadKneeAngle > this.minLeadKneeAngle + 15 && this.minLeadKneeAngle < MEANINGFUL_KNEE_ANGLE) {
          // Rising before the bottom: a partial attempt. Classified (and NOT counted) when the legs straighten.
          this.hadShallowDepth = true;
          this.phase = 'concentric';
        } else if (leadKneeAngle >= 150 && this.minLeadKneeAngle >= MEANINGFUL_KNEE_ANGLE) {
          // Stepped under the start threshold but never below the meaningful-depth line, and is upright again: not an attempt.
          this.phase = 'starting';
          this.leadSide = null;
          this.minLeadKneeAngle = leadKneeAngle;
          this.hadShallowDepth = false;
        }
        break;

      case 'inflection':
        if (leadKneeAngle < this.minLeadKneeAngle) {
          this.minLeadKneeAngle = leadKneeAngle;
        }
        progressPercent = 100;
        if (leadKneeAngle > this.minLeadKneeAngle + 12) {
          this.phase = 'concentric';
        }
        break;

      case 'concentric':
        if (leadKneeAngle < this.minLeadKneeAngle) {
          this.minLeadKneeAngle = leadKneeAngle;
        }
        // A partial attempt that goes down again and reaches the bottom is one continuous movement that has now reached depth.
        if (!this.reachedPeak && leadKneeAngle <= PEAK_KNEE_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
          progressPercent = 100;
          break;
        }

        progressPercent = Math.min(100, Math.max(0, ((leadKneeAngle - 90) / (155 - 90)) * 100));
        if (leadKneeAngle >= 150) {
          this.phase = 'lockout';
          this.leadSide = null;
          if (this.reachedPeak) {
            // Rep completed: start -> bottom -> start.
            repCompletedThisFrame = true;
            this.repCount += 1;
            attempt = completedAttempt(this.exerciseId, { extremeDeg: this.minLeadKneeAngle });

            if (!this.hadExcessiveLean) {
              observations.push({
                id: `good-lunge-${timestampMs}`,
                category: 'positive',
                severity: 'positive',
                message: attempt?.rom?.message ?? 'Lunge depth target reached.',
                timestamp: timestampMs,
              });
            }
          } else {
            // Upright again without ever reaching the bottom phase: NOT counted.
            attempt =
              this.minLeadKneeAngle <= BORDERLINE_KNEE_ANGLE ? uncertainRangeAttempt(this.exerciseId, { extremeDeg: this.minLeadKneeAngle }) : incompleteRangeAttempt(this.exerciseId, { extremeDeg: this.minLeadKneeAngle });
          }
        }
        break;
    }

    let formScoreThisFrame = 95;
    if (this.hadExcessiveLean) formScoreThisFrame -= 25;
    if (this.hadShallowDepth) formScoreThisFrame -= 15;
    formScoreThisFrame = Math.max(40, formScoreThisFrame);

    return {
      movementPhase: this.phase,
      currentAngle: Math.round(leadKneeAngle),
      targetAngle: 90,
      repCompletedThisFrame,
      repCount: this.repCount,
      formScoreThisFrame,
      observations,
      attempt,
      progressPercent: Math.round(progressPercent),
      debugMetrics: {
        leadKneeAngle: Math.round(leadKneeAngle),
        minLeadKneeAngle: Math.round(this.minLeadKneeAngle),
        torsoTilt: Math.round(torsoTilt),
        leadSide: isLeftLead ? 'left' : 'right',
      },
    };
  }
}
