import { FormObservation, MirrorPoint, MovementPhase, POSE_LANDMARKS } from '../../../types/workoutMirror';
import { calculateAngle, calculateVerticalAngle } from '../jointGeometry';
import { EngineFrameContext, EngineFrameResult, IExerciseEngine } from './types';
import { completedAttempt, incompleteRangeAttempt, uncertainRangeAttempt } from './attemptAssessment';

/**
 * Stage 2 attempt rules (bicep curl). All three numbers already existed in this engine; none was changed.
 * - PEAK: elbow <= 60 is the engine's own 'inflection' (peak flexion) phase. A repetition counts only if the attempt passed through it.
 * - BORDERLINE: the engine's existing peak-contraction cue only fires above 70, so 60..70 is a miss the camera cannot resolve.
 * - MEANINGFUL: the engine's existing incomplete-flexion rule needs the elbow below 110; a curl that never got below it is not an attempt.
 */
const PEAK_ELBOW_ANGLE = 60;
const BORDERLINE_ELBOW_ANGLE = 70;
const MEANINGFUL_ELBOW_ANGLE = 110;

export class BicepCurlEngine implements IExerciseEngine {
  readonly exerciseId = 'bicep_curl' as const;

  private repCount = 0;
  private phase: MovementPhase = 'idle';
  private minElbowAngle = 180;
  private hadElbowDrift = false;
  private hadIncompleteExtension = false;
  private hadIncompleteFlexion = false;
  /** True once the attempt has passed through the 'inflection' phase (elbow <= PEAK). Required for the repetition to count. */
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
    this.minElbowAngle = 180;
    this.hadElbowDrift = false;
    this.hadIncompleteExtension = false;
    this.hadIncompleteFlexion = false;
    this.reachedPeak = false;
  }

  /** Drops the cycle in progress; the count is kept. See IExerciseEngine.invalidateCycle. */
  invalidateCycle(): void {
    this.phase = 'idle';
    this.minElbowAngle = 180;
    this.hadElbowDrift = false;
    this.hadIncompleteExtension = false;
    this.hadIncompleteFlexion = false;
    this.reachedPeak = false;
  }

  /**
   * Stage 2 Correction 1: true only while an attempt that has crossed this engine's existing meaningful-attempt line is under way
   * (elbow below 110°). A movement in the same phase that has not crossed it is a fidget: it ends with no outcome, and an interruption
   * must not tally it as abandoned. Derived from state the engine already keeps, and the same comparison its outcome logic uses, so the
   * two cannot disagree. False once the attempt ends (completion, a re-arm) and after invalidateCycle()/reset(), because those restore
   * the extremum and the phase.
   */
  hasMeaningfulAttempt(): boolean {
    return (this.phase === 'concentric' || this.phase === 'inflection' || this.phase === 'eccentric') && (this.minElbowAngle < MEANINGFUL_ELBOW_ANGLE);
  }

  processFrame(landmarks: MirrorPoint[], timestampMs: number, context?: EngineFrameContext): EngineFrameResult {
    const leftShoulder = landmarks[POSE_LANDMARKS.LEFT_SHOULDER];
    const leftElbow = landmarks[POSE_LANDMARKS.LEFT_ELBOW];
    const leftWrist = landmarks[POSE_LANDMARKS.LEFT_WRIST];
    const leftHip = landmarks[POSE_LANDMARKS.LEFT_HIP];

    const rightShoulder = landmarks[POSE_LANDMARKS.RIGHT_SHOULDER];
    const rightElbow = landmarks[POSE_LANDMARKS.RIGHT_ELBOW];
    const rightWrist = landmarks[POSE_LANDMARKS.RIGHT_WRIST];
    const rightHip = landmarks[POSE_LANDMARKS.RIGHT_HIP];

    const leftVis = (leftShoulder?.visibility ?? 0) + (leftElbow?.visibility ?? 0) + (leftWrist?.visibility ?? 0);
    const rightVis = (rightShoulder?.visibility ?? 0) + (rightElbow?.visibility ?? 0) + (rightWrist?.visibility ?? 0);

    // A side chosen by the tracking gate wins; without one the per-frame visibility pick is unchanged.
    const useRight = context?.side ? context.side === 'right' : rightVis > leftVis;
    const shoulder = useRight ? rightShoulder : leftShoulder;
    const elbow = useRight ? rightElbow : leftElbow;
    const wrist = useRight ? rightWrist : leftWrist;
    const hip = useRight ? rightHip : leftHip;

    const observations: FormObservation[] = [];
    let repCompletedThisFrame = false;
    let attempt: EngineFrameResult['attempt'];

    if (!shoulder || !elbow || !wrist) {
      return {
        movementPhase: this.phase,
        repCompletedThisFrame: false,
        repCount: this.repCount,
        formScoreThisFrame: 80,
        observations: [],
        progressPercent: 0,
      };
    }

    const elbowAngle = calculateAngle(shoulder, elbow, wrist);

    // Elbow drift check: angle of upper arm (shoulder -> elbow) relative to vertical
    let upperArmTilt = 0;
    if (shoulder && elbow) {
      upperArmTilt = calculateVerticalAngle(shoulder, elbow);
      // If elbow swings forward > 32° during curl
      if (elbowAngle < 120 && upperArmTilt > 32) {
        this.hadElbowDrift = true;
        observations.push({
          id: `elbow-drift-${timestampMs}`,
          category: 'correction',
          severity: 'warning',
          message: 'Pin elbows to your ribs! Avoid swinging elbows forward.',
          timestamp: timestampMs,
          highlightJoints: [POSE_LANDMARKS.LEFT_ELBOW, POSE_LANDMARKS.RIGHT_ELBOW],
        });
      }
    }

    // Curl State Machine:
    // Bottom Extension: elbowAngle >= 145°
    // Curling up (concentric): elbowAngle decreasing
    // Peak Flexion (inflection): elbowAngle <= 60° (target 45°-55°)
    // Lowering down (eccentric): elbowAngle opening back up
    // Extension: returns >= 145° -> Rep!
    let progressPercent = 0;

    switch (this.phase) {
      case 'idle':
      case 'setup':
      case 'lockout':
        if (elbowAngle >= 140) {
          this.phase = 'starting';
          this.minElbowAngle = elbowAngle;
        }
        break;

      case 'starting':
        if (elbowAngle < 135) {
          this.minElbowAngle = elbowAngle;
          this.hadElbowDrift = false;
          this.hadIncompleteExtension = false;
          this.hadIncompleteFlexion = false;
          this.reachedPeak = false;
          if (elbowAngle <= PEAK_ELBOW_ANGLE) {
            this.reachedPeak = true;
            this.phase = 'inflection';
          } else {
            this.phase = 'concentric';
          }
        }
        break;

      case 'concentric':
        if (elbowAngle < this.minElbowAngle) {
          this.minElbowAngle = elbowAngle;
        }
        // Progress from 145° down to 55°
        progressPercent = Math.min(100, Math.max(0, ((145 - elbowAngle) / (145 - 55)) * 100));

        if (elbowAngle <= PEAK_ELBOW_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
        } else if (elbowAngle > this.minElbowAngle + 18 && this.minElbowAngle < MEANINGFUL_ELBOW_ANGLE) {
          // Lowering before the top of the curl: a partial attempt. Classified (and NOT counted) when the arm is extended.
          this.hadIncompleteFlexion = true;
          this.phase = 'eccentric';
        } else if (elbowAngle >= 140 && this.minElbowAngle >= MEANINGFUL_ELBOW_ANGLE) {
          // Started to bend under the start threshold but never got below the meaningful-flexion line, and the arm is straight again.
          this.phase = 'starting';
          this.minElbowAngle = elbowAngle;
          this.hadIncompleteFlexion = false;
        }
        break;

      case 'inflection':
        if (elbowAngle < this.minElbowAngle) {
          this.minElbowAngle = elbowAngle;
        }
        progressPercent = 100;
        if (elbowAngle >= 142) {
          this.phase = 'lockout';
          repCompletedThisFrame = true;
          this.repCount += 1;
          attempt = completedAttempt(this.exerciseId, { extremeDeg: this.minElbowAngle });
        } else if (elbowAngle > this.minElbowAngle + 12) {
          this.phase = 'eccentric';
        }
        break;

      case 'eccentric':
        if (elbowAngle < this.minElbowAngle) {
          this.minElbowAngle = elbowAngle;
        }
        // A partial attempt that curls up again and reaches the top is one continuous movement that has now reached peak flexion.
        if (!this.reachedPeak && elbowAngle <= PEAK_ELBOW_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
          progressPercent = 100;
          break;
        }

        progressPercent = Math.min(100, Math.max(0, ((elbowAngle - 55) / (145 - 55)) * 100));
        if (elbowAngle >= 142) {
          this.phase = 'lockout';
          if (this.reachedPeak) {
            // Rep completed: start -> peak flexion -> start.
            repCompletedThisFrame = true;
            this.repCount += 1;
            attempt = completedAttempt(this.exerciseId, { extremeDeg: this.minElbowAngle });

            if (!this.hadElbowDrift) {
              observations.push({
                id: `good-curl-${timestampMs}`,
                category: 'positive',
                severity: 'positive',
                message: attempt?.rom?.message ?? 'Curl range target reached.',
                timestamp: timestampMs,
              });
            }
          } else {
            // Arm straight again without ever reaching peak flexion: NOT counted.
            attempt =
              this.minElbowAngle <= BORDERLINE_ELBOW_ANGLE ? uncertainRangeAttempt(this.exerciseId, { extremeDeg: this.minElbowAngle }) : incompleteRangeAttempt(this.exerciseId, { extremeDeg: this.minElbowAngle });
          }
        }
        break;
    }

    let formScoreThisFrame = 95;
    if (this.hadElbowDrift) formScoreThisFrame -= 25;
    if (this.hadIncompleteFlexion) formScoreThisFrame -= 15;
    formScoreThisFrame = Math.max(40, formScoreThisFrame);

    return {
      movementPhase: this.phase,
      currentAngle: Math.round(elbowAngle),
      targetAngle: 55,
      repCompletedThisFrame,
      repCount: this.repCount,
      formScoreThisFrame,
      observations,
      attempt,
      progressPercent: Math.round(progressPercent),
      debugMetrics: {
        elbowAngle: Math.round(elbowAngle),
        minElbowAngle: Math.round(this.minElbowAngle),
        upperArmTilt: Math.round(upperArmTilt),
      },
    };
  }
}
