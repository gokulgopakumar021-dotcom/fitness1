import { FormObservation, MirrorPoint, MovementPhase, POSE_LANDMARKS } from '../../../types/workoutMirror';
import { calculateAngle, calculateVerticalAngle, calculateDistance2D } from '../jointGeometry';
import { EngineFrameContext, EngineFrameResult, IExerciseEngine } from './types';
import { completedAttempt, incompleteRangeAttempt, uncertainRangeAttempt } from './attemptAssessment';

/**
 * Stage 2 attempt rules (squat). All three numbers already existed in this engine; none was changed.
 * - PEAK: knee <= 98 is the engine's own 'inflection' (bottom) phase. A repetition counts only if the attempt passed through it.
 * - BORDERLINE: the engine's existing depth cue only fires above 102, so 98..102 is treated as a miss the camera cannot resolve.
 * - MEANINGFUL: the engine's existing shallow-depth rule needs the knee below 135; a dip that never got below it is not an attempt.
 */
const PEAK_KNEE_ANGLE = 98;
const BORDERLINE_KNEE_ANGLE = 102;
const MEANINGFUL_KNEE_ANGLE = 135;

export class SquatEngine implements IExerciseEngine {
  readonly exerciseId = 'squat' as const;

  private repCount = 0;
  private phase: MovementPhase = 'idle';
  private minKneeAngle = 180;
  private repStartTime = 0;
  private hadKneeValgus = false;
  private hadExcessiveLean = false;
  private hadShallowDepth = false;
  /** True once the attempt has passed through the 'inflection' phase (knee <= PEAK). Required for the repetition to count. */
  private reachedPeak = false;

  getRepCount(): number {
    return this.repCount;
  }

  setRepCount(count: number): void {
    this.repCount = Math.max(0, count);
  }

  reset(): void {
    this.repCount = 0;
    this.phase = 'idle';
    this.minKneeAngle = 180;
    this.repStartTime = 0;
    this.hadKneeValgus = false;
    this.hadExcessiveLean = false;
    this.hadShallowDepth = false;
    this.reachedPeak = false;
  }

  /** Drops the cycle in progress; the count is kept. See IExerciseEngine.invalidateCycle. */
  invalidateCycle(): void {
    this.phase = 'idle';
    this.minKneeAngle = 180;
    this.repStartTime = 0;
    this.hadKneeValgus = false;
    this.hadExcessiveLean = false;
    this.hadShallowDepth = false;
    this.reachedPeak = false;
  }

  /**
   * Stage 2 Correction 1: true only while an attempt that has crossed this engine's existing meaningful-attempt line is under way
   * (knee below 135°). A movement in the same phase that has not crossed it is a fidget: it ends with no outcome, and an interruption
   * must not tally it as abandoned. Derived from state the engine already keeps, and the same comparison its outcome logic uses, so the
   * two cannot disagree. False once the attempt ends (completion, a re-arm) and after invalidateCycle()/reset(), because those restore
   * the extremum and the phase.
   */
  hasMeaningfulAttempt(): boolean {
    return (this.phase === 'eccentric' || this.phase === 'inflection' || this.phase === 'concentric') && (this.minKneeAngle < MEANINGFUL_KNEE_ANGLE);
  }

  processFrame(landmarks: MirrorPoint[], timestampMs: number, context?: EngineFrameContext): EngineFrameResult {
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

    // Use side with higher visibility or average if both visible
    const leftVis = (leftHip?.visibility ?? 0) + (leftKnee?.visibility ?? 0) + (leftAnkle?.visibility ?? 0);
    const rightVis = (rightHip?.visibility ?? 0) + (rightKnee?.visibility ?? 0) + (rightAnkle?.visibility ?? 0);

    let activeHip = leftHip;
    let activeKnee = leftKnee;
    let activeAnkle = leftAnkle;
    let activeShoulder = leftShoulder;

    // A side chosen by the tracking gate wins; without one the per-frame visibility pick is unchanged.
    const useRight = context?.side ? context.side === 'right' : rightVis > leftVis;
    if (useRight) {
      activeHip = rightHip;
      activeKnee = rightKnee;
      activeAnkle = rightAnkle;
      activeShoulder = rightShoulder;
    }

    if (!activeHip || !activeKnee || !activeAnkle) {
      return {
        movementPhase: this.phase,
        repCompletedThisFrame: false,
        repCount: this.repCount,
        formScoreThisFrame: 80,
        observations: [],
        progressPercent: 0,
      };
    }

    const kneeAngle = calculateAngle(activeHip, activeKnee, activeAnkle);
    let torsoTilt = 0;
    if (activeShoulder) {
      torsoTilt = calculateVerticalAngle(activeShoulder, activeHip);
    }

    // Check knee valgus if both knees and ankles are in view
    if (leftKnee && rightKnee && leftAnkle && rightAnkle && leftHip && rightHip) {
      const kneeDist = calculateDistance2D(leftKnee, rightKnee);
      const ankleDist = calculateDistance2D(leftAnkle, rightAnkle);
      const hipDist = calculateDistance2D(leftHip, rightHip);

      // In descent / bottom, if knees pinch closer than 78% of ankle/hip distance
      if (kneeAngle < 130 && ankleDist > 0.08 && kneeDist < ankleDist * 0.72) {
        this.hadKneeValgus = true;
        observations.push({
          id: `valgus-${timestampMs}`,
          category: 'correction',
          severity: 'warning',
          message: 'Knees caving inward! Push knees outward over your toes.',
          timestamp: timestampMs,
          highlightJoints: [POSE_LANDMARKS.LEFT_KNEE, POSE_LANDMARKS.RIGHT_KNEE],
        });
      }
    }

    // Check excessive forward torso collapse (> 48° from vertical)
    if (kneeAngle < 130 && torsoTilt > 48) {
      this.hadExcessiveLean = true;
      observations.push({
        id: `lean-${timestampMs}`,
        category: 'correction',
        severity: 'warning',
        message: 'Keep your chest proud; avoid collapsing torso forward.',
        timestamp: timestampMs,
        highlightJoints: [POSE_LANDMARKS.LEFT_SHOULDER, POSE_LANDMARKS.RIGHT_SHOULDER],
      });
    }

    // State Machine
    // Standing: kneeAngle >= 155°
    // Descending: kneeAngle drops below 145°
    // Inflection (Bottom): kneeAngle <= 100° (target <= 95°)
    // Ascending: kneeAngle rising above 115°
    // Lockout: returns >= 155° -> Rep counted!
    let progressPercent = 0;

    switch (this.phase) {
      case 'idle':
      case 'setup':
      case 'lockout':
        if (kneeAngle >= 150) {
          this.phase = 'starting';
          this.minKneeAngle = kneeAngle;
        }
        break;

      case 'starting':
        if (kneeAngle < 145) {
          this.repStartTime = timestampMs;
          this.minKneeAngle = kneeAngle;
          this.hadKneeValgus = false;
          this.hadExcessiveLean = false;
          this.hadShallowDepth = false;
          this.reachedPeak = false;
          if (kneeAngle <= PEAK_KNEE_ANGLE) {
            this.reachedPeak = true;
            this.phase = 'inflection';
          } else {
            this.phase = 'eccentric';
          }
        }
        break;

      case 'eccentric':
        if (kneeAngle < this.minKneeAngle) {
          this.minKneeAngle = kneeAngle;
        }

        // Calculate progress toward 90° target (160° down to 90°)
        progressPercent = Math.min(100, Math.max(0, ((160 - kneeAngle) / (160 - 90)) * 100));

        if (kneeAngle <= PEAK_KNEE_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
        } else if (kneeAngle > this.minKneeAngle + 15 && this.minKneeAngle < MEANINGFUL_KNEE_ANGLE) {
          // Began standing up before hitting parallel: a partial attempt. It is classified (and NOT counted) when the legs straighten.
          this.hadShallowDepth = true;
          this.phase = 'concentric';
        } else if (kneeAngle >= 150 && this.minKneeAngle >= MEANINGFUL_KNEE_ANGLE) {
          // Dipped under the start threshold but never below the meaningful-depth line, and is standing again: not an attempt.
          // Re-arm at the start posture instead of staying parked mid-cycle.
          this.phase = 'starting';
          this.minKneeAngle = kneeAngle;
          this.hadShallowDepth = false;
        }
        break;

      case 'inflection':
        if (kneeAngle < this.minKneeAngle) {
          this.minKneeAngle = kneeAngle;
        }
        progressPercent = 100;
        if (kneeAngle >= 155) {
          this.phase = 'lockout';
          repCompletedThisFrame = true;
          this.repCount += 1;
          attempt = completedAttempt(this.exerciseId, { extremeDeg: this.minKneeAngle });
        } else if (kneeAngle > this.minKneeAngle + 10) {
          this.phase = 'concentric';
        }
        break;

      case 'concentric':
        if (kneeAngle < this.minKneeAngle) {
          this.minKneeAngle = kneeAngle;
        }
        // A partial attempt that goes down again and reaches the bottom is one continuous movement that has now reached depth.
        if (!this.reachedPeak && kneeAngle <= PEAK_KNEE_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
          progressPercent = 100;
          break;
        }

        // Ascending back up from 90° to 160°
        progressPercent = Math.min(100, Math.max(0, ((kneeAngle - 90) / (160 - 90)) * 100));

        if (kneeAngle >= 155) {
          this.phase = 'lockout';
          if (this.reachedPeak) {
            // Rep completed: start -> bottom -> start.
            repCompletedThisFrame = true;
            this.repCount += 1;
            attempt = completedAttempt(this.exerciseId, { extremeDeg: this.minKneeAngle });

            if (!this.hadKneeValgus && !this.hadExcessiveLean) {
              observations.push({
                id: `good-squat-${timestampMs}`,
                category: 'positive',
                severity: 'positive',
                message: attempt?.rom?.message ?? 'Squat depth target reached.',
                timestamp: timestampMs,
              });
            }
          } else {
            // Back to standing without ever reaching the bottom phase: NOT counted.
            attempt =
              this.minKneeAngle <= BORDERLINE_KNEE_ANGLE ? uncertainRangeAttempt(this.exerciseId, { extremeDeg: this.minKneeAngle }) : incompleteRangeAttempt(this.exerciseId, { extremeDeg: this.minKneeAngle });
          }
        }
        break;
    }

    // Compute instantaneous form score
    let formScoreThisFrame = 95;
    if (this.hadKneeValgus) formScoreThisFrame -= 25;
    if (this.hadExcessiveLean) formScoreThisFrame -= 20;
    if (this.hadShallowDepth) formScoreThisFrame -= 15;
    formScoreThisFrame = Math.max(40, formScoreThisFrame);

    return {
      movementPhase: this.phase,
      currentAngle: Math.round(kneeAngle),
      targetAngle: 90,
      repCompletedThisFrame,
      repCount: this.repCount,
      formScoreThisFrame,
      observations,
      attempt,
      progressPercent: Math.round(progressPercent),
      debugMetrics: {
        kneeAngle: Math.round(kneeAngle),
        minKneeAngle: Math.round(this.minKneeAngle),
        torsoTilt: Math.round(torsoTilt),
      },
    };
  }
}
