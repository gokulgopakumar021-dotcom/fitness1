import { FormObservation, MirrorPoint, MovementPhase, POSE_LANDMARKS } from '../../../types/workoutMirror';
import { calculateAngle, calculateVerticalAngle } from '../jointGeometry';
import { EngineFrameContext, EngineFrameResult, IExerciseEngine } from './types';
import { completedAttempt, incompleteRangeAttempt, uncertainRangeAttempt } from './attemptAssessment';

/**
 * Stage 2 attempt rules (shoulder press).
 * - PEAK: elbow >= 162 is the engine's own 'inflection' (overhead lockout) phase. A repetition counts only if the attempt passed
 *   through it. Existing number, unchanged.
 * - BORDERLINE: the engine's existing lockout cue only fires below 155, so 155..162 is a miss the camera cannot resolve. Existing number.
 * - MEANINGFUL_MAX_ELBOW_ANGLE: the ONE number this stage introduces. Unlike the other engines, the press had no rule for "too small
 *   to be an attempt". The others put it where the extremum has covered about a third of the travel between the arming threshold and
 *   the peak (squat 29%, push-up 34%, lunge 38%, curl 38%). For the press, arming is <= 100 and the peak is 162, so a third of the
 *   travel is about 120. A press that never opened the elbow past it is a fidget at the rack, not an attempt, and gives no feedback.
 * The press's old rule that held a drop only when the peak was under 145 left presses that stalled between 145 and 162 parked in
 * 'concentric' forever (silently discarded, Stage 0 finding F-02). That cap is removed: any drop of more than 18 degrees from the
 * highest point reached ends the upward movement, and the attempt is classified when the elbows return to the rack.
 */
const PEAK_ELBOW_ANGLE = 162;
const BORDERLINE_ELBOW_ANGLE = 155;
const MEANINGFUL_MAX_ELBOW_ANGLE = 120;

export class ShoulderPressEngine implements IExerciseEngine {
  readonly exerciseId = 'shoulder_press' as const;

  private repCount = 0;
  private phase: MovementPhase = 'idle';
  private maxElbowAngle = 80;
  private hadIncompleteLockout = false;
  private hadAsymmetry = false;
  private hadArchingBack = false;
  /** True once the attempt has passed through the 'inflection' phase (elbow >= PEAK). Required for the repetition to count. */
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
    this.maxElbowAngle = 80;
    this.hadIncompleteLockout = false;
    this.hadAsymmetry = false;
    this.hadArchingBack = false;
    this.reachedPeak = false;
  }

  /** Drops the cycle in progress; the count is kept. See IExerciseEngine.invalidateCycle. */
  invalidateCycle(): void {
    this.phase = 'idle';
    this.maxElbowAngle = 80;
    this.hadIncompleteLockout = false;
    this.hadAsymmetry = false;
    this.hadArchingBack = false;
    this.reachedPeak = false;
  }

  /**
   * Stage 2 Correction 1: true only while an attempt that has crossed this engine's existing meaningful-attempt line is under way
   * (elbow opened to 120° or more, the engine's own comparison). A movement in the same phase that has not crossed it is a fidget: it ends with no outcome, and an interruption
   * must not tally it as abandoned. Derived from state the engine already keeps, and the same comparison its outcome logic uses, so the
   * two cannot disagree. False once the attempt ends (completion, a re-arm) and after invalidateCycle()/reset(), because those restore
   * the extremum and the phase.
   */
  hasMeaningfulAttempt(): boolean {
    return (this.phase === 'concentric' || this.phase === 'inflection' || this.phase === 'eccentric') && (this.maxElbowAngle >= MEANINGFUL_MAX_ELBOW_ANGLE);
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

    // Asymmetry check if both arms are visible
    if (leftShoulder && leftElbow && leftWrist && rightShoulder && rightElbow && rightWrist) {
      const leftAngle = calculateAngle(leftShoulder, leftElbow, leftWrist);
      const rightAngle = calculateAngle(rightShoulder, rightElbow, rightWrist);
      const wristHeightDiff = Math.abs(leftWrist.y - rightWrist.y);

      if (elbowAngle > 120 && (Math.abs(leftAngle - rightAngle) > 28 || wristHeightDiff > 0.09)) {
        this.hadAsymmetry = true;
        observations.push({
          id: `press-asym-${timestampMs}`,
          category: 'correction',
          severity: 'warning',
          message: 'Press both arms symmetrically to equal overhead height.',
          timestamp: timestampMs,
          highlightJoints: [POSE_LANDMARKS.LEFT_WRIST, POSE_LANDMARKS.RIGHT_WRIST],
        });
      }
    }

    // Spine lean check (hyperextension / leaning back)
    if (shoulder && hip) {
      const spineTilt = calculateVerticalAngle(shoulder, hip);
      if (elbowAngle > 130 && spineTilt > 18) {
        this.hadArchingBack = true;
        observations.push({
          id: `press-arch-${timestampMs}`,
          category: 'correction',
          severity: 'warning',
          message: 'Brace your core! Avoid arching your lower back overhead.',
          timestamp: timestampMs,
        });
      }
    }

    // State Machine for Shoulder Press:
    // Racked/Bottom: elbow angle <= 95°, wrists near shoulders
    // Pressing up (concentric): elbow angle increasing
    // Overhead Lockout: elbow angle >= 165°
    // Lowering down (eccentric): elbow angle decreasing
    // Returned to rack: returns <= 95° -> Rep!
    let progressPercent = 0;

    switch (this.phase) {
      case 'idle':
      case 'setup':
      case 'lockout':
        if (elbowAngle <= 100) {
          this.phase = 'starting';
          this.maxElbowAngle = elbowAngle;
        }
        break;

      case 'starting':
        if (elbowAngle > 105) {
          this.maxElbowAngle = elbowAngle;
          this.hadIncompleteLockout = false;
          this.hadAsymmetry = false;
          this.hadArchingBack = false;
          this.reachedPeak = false;
          if (elbowAngle >= PEAK_ELBOW_ANGLE) {
            this.reachedPeak = true;
            this.phase = 'inflection';
          } else {
            this.phase = 'concentric';
          }
        }
        break;

      case 'concentric':
        if (elbowAngle > this.maxElbowAngle) {
          this.maxElbowAngle = elbowAngle;
        }
        progressPercent = Math.min(100, Math.max(0, ((elbowAngle - 90) / (165 - 90)) * 100));

        if (elbowAngle >= PEAK_ELBOW_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
        } else if (elbowAngle < this.maxElbowAngle - 18) {
          // Coming back down before lockout: a partial attempt. Classified (and NOT counted) when the elbows return to the rack.
          this.hadIncompleteLockout = true;
          this.phase = 'eccentric';
        } else if (elbowAngle <= 102 && this.maxElbowAngle < MEANINGFUL_MAX_ELBOW_ANGLE) {
          // Left the rack by a few degrees and is back: not an attempt. Re-arm instead of staying parked mid-cycle.
          this.phase = 'lockout';
        }
        break;

      case 'inflection':
        if (elbowAngle > this.maxElbowAngle) {
          this.maxElbowAngle = elbowAngle;
        }
        progressPercent = 100;
        if (elbowAngle <= 102) {
          this.phase = 'lockout';
          repCompletedThisFrame = true;
          this.repCount += 1;
          attempt = completedAttempt(this.exerciseId, { extremeDeg: this.maxElbowAngle });
        } else if (elbowAngle < this.maxElbowAngle - 10) {
          this.phase = 'eccentric';
        }
        break;

      case 'eccentric':
        if (elbowAngle > this.maxElbowAngle) {
          this.maxElbowAngle = elbowAngle;
        }
        // A partial attempt that is pressed again and reaches lockout is one continuous movement that has now reached the peak.
        if (!this.reachedPeak && elbowAngle >= PEAK_ELBOW_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
          progressPercent = 100;
          break;
        }

        progressPercent = Math.min(100, Math.max(0, ((165 - elbowAngle) / (165 - 90)) * 100));
        if (elbowAngle <= 102) {
          this.phase = 'lockout';
          if (this.reachedPeak) {
            // Rep completed: rack -> overhead lockout -> rack.
            repCompletedThisFrame = true;
            this.repCount += 1;
            attempt = completedAttempt(this.exerciseId, { extremeDeg: this.maxElbowAngle });

            if (!this.hadAsymmetry && !this.hadArchingBack) {
              observations.push({
                id: `good-press-${timestampMs}`,
                category: 'positive',
                severity: 'positive',
                message: attempt?.rom?.message ?? 'Overhead lockout target reached.',
                timestamp: timestampMs,
              });
            }
          } else if (this.maxElbowAngle >= MEANINGFUL_MAX_ELBOW_ANGLE) {
            // Back at the rack without ever reaching lockout: NOT counted.
            attempt =
              this.maxElbowAngle >= BORDERLINE_ELBOW_ANGLE ? uncertainRangeAttempt(this.exerciseId, { extremeDeg: this.maxElbowAngle }) : incompleteRangeAttempt(this.exerciseId, { extremeDeg: this.maxElbowAngle });
          }
          // else: never opened the elbows beyond the meaningful line. Not an attempt, no outcome.
        }
        break;
    }

    let formScoreThisFrame = 95;
    if (this.hadAsymmetry) formScoreThisFrame -= 20;
    if (this.hadArchingBack) formScoreThisFrame -= 25;
    if (this.hadIncompleteLockout) formScoreThisFrame -= 15;
    formScoreThisFrame = Math.max(40, formScoreThisFrame);

    return {
      movementPhase: this.phase,
      currentAngle: Math.round(elbowAngle),
      targetAngle: 165,
      repCompletedThisFrame,
      repCount: this.repCount,
      formScoreThisFrame,
      observations,
      attempt,
      progressPercent: Math.round(progressPercent),
      debugMetrics: {
        elbowAngle: Math.round(elbowAngle),
        maxElbowAngle: Math.round(this.maxElbowAngle),
      },
    };
  }
}
