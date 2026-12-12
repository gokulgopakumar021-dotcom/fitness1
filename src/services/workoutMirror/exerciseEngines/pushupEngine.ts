import { FormObservation, MirrorPoint, MovementPhase, POSE_LANDMARKS } from '../../../types/workoutMirror';
import { calculateAngle } from '../jointGeometry';
import { EngineFrameContext, EngineFrameResult, IExerciseEngine } from './types';
import { completedAttempt, incompleteRangeAttempt, uncertainRangeAttempt } from './attemptAssessment';

/**
 * Stage 2 attempt rules (push-up). All three numbers already existed in this engine; none was changed.
 * - PEAK: elbow <= 92 is the engine's own 'inflection' (bottom) phase. A repetition counts only if the attempt passed through it.
 * - BORDERLINE: the engine's existing depth cue only fires above 96, so 92..96 is a miss the camera cannot resolve.
 * - MEANINGFUL: the engine's existing incomplete-depth rule needs the elbow below 130; a dip that never got below it is not an attempt.
 */
const PEAK_ELBOW_ANGLE = 92;
const BORDERLINE_ELBOW_ANGLE = 96;
const MEANINGFUL_ELBOW_ANGLE = 130;

export class PushupEngine implements IExerciseEngine {
  readonly exerciseId = 'pushup' as const;

  private repCount = 0;
  private phase: MovementPhase = 'idle';
  private minElbowAngle = 180;
  private hadHipSag = false;
  private hadHipPike = false;
  private hadIncompleteDepth = false;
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
    this.hadHipSag = false;
    this.hadHipPike = false;
    this.hadIncompleteDepth = false;
    this.reachedPeak = false;
  }

  /** Drops the cycle in progress; the count is kept. See IExerciseEngine.invalidateCycle. */
  invalidateCycle(): void {
    this.phase = 'idle';
    this.minElbowAngle = 180;
    this.hadHipSag = false;
    this.hadHipPike = false;
    this.hadIncompleteDepth = false;
    this.reachedPeak = false;
  }

  /**
   * Stage 2 Correction 1: true only while an attempt that has crossed this engine's existing meaningful-attempt line is under way
   * (elbow below 130°). A movement in the same phase that has not crossed it is a fidget: it ends with no outcome, and an interruption
   * must not tally it as abandoned. Derived from state the engine already keeps, and the same comparison its outcome logic uses, so the
   * two cannot disagree. False once the attempt ends (completion, a re-arm) and after invalidateCycle()/reset(), because those restore
   * the extremum and the phase.
   */
  hasMeaningfulAttempt(): boolean {
    return (this.phase === 'eccentric' || this.phase === 'inflection' || this.phase === 'concentric') && (this.minElbowAngle < MEANINGFUL_ELBOW_ANGLE);
  }

  processFrame(landmarks: MirrorPoint[], timestampMs: number, context?: EngineFrameContext): EngineFrameResult {
    const leftShoulder = landmarks[POSE_LANDMARKS.LEFT_SHOULDER];
    const leftElbow = landmarks[POSE_LANDMARKS.LEFT_ELBOW];
    const leftWrist = landmarks[POSE_LANDMARKS.LEFT_WRIST];
    const leftHip = landmarks[POSE_LANDMARKS.LEFT_HIP];
    const leftAnkle = landmarks[POSE_LANDMARKS.LEFT_ANKLE];

    const rightShoulder = landmarks[POSE_LANDMARKS.RIGHT_SHOULDER];
    const rightElbow = landmarks[POSE_LANDMARKS.RIGHT_ELBOW];
    const rightWrist = landmarks[POSE_LANDMARKS.RIGHT_WRIST];
    const rightHip = landmarks[POSE_LANDMARKS.RIGHT_HIP];
    const rightAnkle = landmarks[POSE_LANDMARKS.RIGHT_ANKLE];

    const leftVis = (leftShoulder?.visibility ?? 0) + (leftElbow?.visibility ?? 0) + (leftWrist?.visibility ?? 0);
    const rightVis = (rightShoulder?.visibility ?? 0) + (rightElbow?.visibility ?? 0) + (rightWrist?.visibility ?? 0);

    // A side chosen by the tracking gate wins; without one the per-frame visibility pick is unchanged.
    const useRight = context?.side ? context.side === 'right' : rightVis > leftVis;
    const shoulder = useRight ? rightShoulder : leftShoulder;
    const elbow = useRight ? rightElbow : leftElbow;
    const wrist = useRight ? rightWrist : leftWrist;
    const hip = useRight ? rightHip : leftHip;
    const ankle = useRight ? rightAnkle : leftAnkle;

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

    // Core alignment check if shoulder, hip, ankle are in view
    let spineAngle = 180;
    if (shoulder && hip && ankle) {
      spineAngle = calculateAngle(shoulder, hip, ankle);

      // In pushup plank, hip sag causes angle < 155°
      if (spineAngle < 155) {
        this.hadHipSag = true;
        observations.push({
          id: `sag-${timestampMs}`,
          category: 'correction',
          severity: 'warning',
          message: 'Hips are sagging! Engage glutes and core to protect your back.',
          timestamp: timestampMs,
          highlightJoints: [POSE_LANDMARKS.LEFT_HIP, POSE_LANDMARKS.RIGHT_HIP],
        });
      } else if (spineAngle > 195) {
        this.hadHipPike = true;
        observations.push({
          id: `pike-${timestampMs}`,
          category: 'correction',
          severity: 'info',
          message: 'Lower your hips into a straight plank line.',
          timestamp: timestampMs,
        });
      }
    }

    // Push-up state machine:
    // Lockout/Plank: elbow angle >= 155°
    // Lowering: elbow angle < 140°
    // Bottom: elbow angle <= 92°
    // Pressing: elbow angle rising past 120°
    // Lockout: returns >= 155° -> Rep!
    let progressPercent = 0;

    switch (this.phase) {
      case 'idle':
      case 'setup':
      case 'lockout':
        if (elbowAngle >= 150) {
          this.phase = 'starting';
          this.minElbowAngle = elbowAngle;
        }
        break;

      case 'starting':
        if (elbowAngle < 140) {
          this.minElbowAngle = elbowAngle;
          this.hadHipSag = false;
          this.hadHipPike = false;
          this.hadIncompleteDepth = false;
          this.reachedPeak = false;
          if (elbowAngle <= PEAK_ELBOW_ANGLE) {
            this.reachedPeak = true;
            this.phase = 'inflection';
          } else {
            this.phase = 'eccentric';
          }
        }
        break;

      case 'eccentric':
        if (elbowAngle < this.minElbowAngle) {
          this.minElbowAngle = elbowAngle;
        }
        // Progress down to 90°
        progressPercent = Math.min(100, Math.max(0, ((155 - elbowAngle) / (155 - 90)) * 100));

        if (elbowAngle <= PEAK_ELBOW_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
        } else if (elbowAngle > this.minElbowAngle + 15 && this.minElbowAngle < MEANINGFUL_ELBOW_ANGLE) {
          // Pressing back up before the bottom: a partial attempt. Classified (and NOT counted) when the arms straighten.
          this.hadIncompleteDepth = true;
          this.phase = 'concentric';
        } else if (elbowAngle >= 150 && this.minElbowAngle >= MEANINGFUL_ELBOW_ANGLE) {
          // Dipped under the start threshold but never below the meaningful-depth line, and is locked out again: not an attempt.
          this.phase = 'starting';
          this.minElbowAngle = elbowAngle;
          this.hadIncompleteDepth = false;
        }
        break;

      case 'inflection':
        if (elbowAngle < this.minElbowAngle) {
          this.minElbowAngle = elbowAngle;
        }
        progressPercent = 100;
        if (elbowAngle >= 150) {
          this.phase = 'lockout';
          repCompletedThisFrame = true;
          this.repCount += 1;
          attempt = completedAttempt(this.exerciseId, { extremeDeg: this.minElbowAngle });
        } else if (elbowAngle > this.minElbowAngle + 12) {
          this.phase = 'concentric';
        }
        break;

      case 'concentric':
        if (elbowAngle < this.minElbowAngle) {
          this.minElbowAngle = elbowAngle;
        }
        // A partial attempt that goes down again and reaches the bottom is one continuous movement that has now reached depth.
        if (!this.reachedPeak && elbowAngle <= PEAK_ELBOW_ANGLE) {
          this.reachedPeak = true;
          this.phase = 'inflection';
          progressPercent = 100;
          break;
        }

        progressPercent = Math.min(100, Math.max(0, ((elbowAngle - 90) / (155 - 90)) * 100));
        if (elbowAngle >= 150) {
          this.phase = 'lockout';
          if (this.reachedPeak) {
            // Rep completed: start -> bottom -> start.
            repCompletedThisFrame = true;
            this.repCount += 1;
            attempt = completedAttempt(this.exerciseId, { extremeDeg: this.minElbowAngle });

            if (!this.hadHipSag && !this.hadHipPike) {
              observations.push({
                id: `good-pushup-${timestampMs}`,
                category: 'positive',
                severity: 'positive',
                message: attempt?.rom?.message ?? 'Push-up elbow range target reached.',
                timestamp: timestampMs,
              });
            }
          } else {
            // Back to lockout without ever reaching the bottom phase: NOT counted.
            attempt =
              this.minElbowAngle <= BORDERLINE_ELBOW_ANGLE ? uncertainRangeAttempt(this.exerciseId, { extremeDeg: this.minElbowAngle }) : incompleteRangeAttempt(this.exerciseId, { extremeDeg: this.minElbowAngle });
          }
        }
        break;
    }

    let formScoreThisFrame = 95;
    if (this.hadHipSag) formScoreThisFrame -= 25;
    if (this.hadHipPike) formScoreThisFrame -= 15;
    if (this.hadIncompleteDepth) formScoreThisFrame -= 15;
    formScoreThisFrame = Math.max(40, formScoreThisFrame);

    return {
      movementPhase: this.phase,
      currentAngle: Math.round(elbowAngle),
      targetAngle: 90,
      repCompletedThisFrame,
      repCount: this.repCount,
      formScoreThisFrame,
      observations,
      attempt,
      progressPercent: Math.round(progressPercent),
      debugMetrics: {
        elbowAngle: Math.round(elbowAngle),
        minElbowAngle: Math.round(this.minElbowAngle),
        spineAngle: Math.round(spineAngle),
      },
    };
  }
}
