import { FormObservation, MirrorPoint, MovementPhase, POSE_LANDMARKS } from '../../../types/workoutMirror';
import { calculateDistance2D } from '../jointGeometry';
import { EngineFrameResult, IExerciseEngine } from './types';
import { ShortfallDetail, completedAttempt, incompleteRangeAttempt, uncertainRangeAttempt } from './attemptAssessment';

/**
 * Stage 2 attempt rules (jumping jack). All numbers already existed in this engine; none was changed.
 * - PEAK: arms overhead AND feet >= 1.6 shoulder widths at the same moment is the engine's own 'inflection' (open) phase. A
 *   repetition counts only if the attempt passed through it.
 * - BORDERLINE_FEET: the engine's existing narrow-feet rule uses 1.5, so with the arms overhead, feet between 1.5 and 1.6 is a miss the
 *   camera cannot resolve.
 * - MEANINGFUL: an attempt is deliberate once the feet opened to at least 1.5 (the same line) or the arms went overhead. Opening the
 *   feet to 1.36..1.49 with the arms down is not classified.
 */
const PEAK_FEET_RATIO = 1.6;
const BORDERLINE_FEET_RATIO = 1.5;

export class JumpingJackEngine implements IExerciseEngine {
  readonly exerciseId = 'jumping_jack' as const;

  private repCount = 0;
  private phase: MovementPhase = 'idle';
  private maxWristSpread = 0;
  private maxFootSpread = 0;
  private hadIncompleteArmExtension = false;
  private hadNarrowFeet = false;
  /** True once the attempt has passed through the 'inflection' phase (arms overhead and feet wide together). Required for the repetition to count. */
  private reachedPeak = false;
  /** Whether the arms were overhead on any frame of this attempt (separate from the peak, which needs the feet too). */
  private everArmsOverhead = false;

  getRepCount(): number {
    return this.repCount;
  }

  setRepCount(count: number): void {
    this.repCount = Math.max(0, count);
  }

  reset(): void {
    this.repCount = 0;
    this.phase = 'idle';
    this.maxWristSpread = 0;
    this.maxFootSpread = 0;
    this.hadIncompleteArmExtension = false;
    this.hadNarrowFeet = false;
    this.reachedPeak = false;
    this.everArmsOverhead = false;
  }

  /** Drops the cycle in progress; the count is kept. See IExerciseEngine.invalidateCycle. */
  invalidateCycle(): void {
    this.phase = 'idle';
    this.maxWristSpread = 0;
    this.maxFootSpread = 0;
    this.hadIncompleteArmExtension = false;
    this.hadNarrowFeet = false;
    this.reachedPeak = false;
    this.everArmsOverhead = false;
  }

  /**
   * Stage 2 Correction 1: true only while an attempt that has crossed this engine's existing meaningful-attempt line is under way
   * (feet spread at least 1.5 shoulder widths, or arms overhead). A movement in the same phase that has not crossed it is a fidget: it ends with no outcome, and an interruption
   * must not tally it as abandoned. Derived from state the engine already keeps, and the same comparison its outcome logic uses, so the
   * two cannot disagree. False once the attempt ends (completion, a re-arm) and after invalidateCycle()/reset(), because those restore
   * the extremum and the phase.
   */
  hasMeaningfulAttempt(): boolean {
    return (this.phase === 'eccentric' || this.phase === 'inflection' || this.phase === 'concentric') && (this.maxFootSpread >= BORDERLINE_FEET_RATIO || this.everArmsOverhead);
  }

  processFrame(landmarks: MirrorPoint[], timestampMs: number): EngineFrameResult {
    const leftWrist = landmarks[POSE_LANDMARKS.LEFT_WRIST];
    const rightWrist = landmarks[POSE_LANDMARKS.RIGHT_WRIST];
    const leftShoulder = landmarks[POSE_LANDMARKS.LEFT_SHOULDER];
    const rightShoulder = landmarks[POSE_LANDMARKS.RIGHT_SHOULDER];
    const leftHip = landmarks[POSE_LANDMARKS.LEFT_HIP];
    const rightHip = landmarks[POSE_LANDMARKS.RIGHT_HIP];
    const leftAnkle = landmarks[POSE_LANDMARKS.LEFT_ANKLE];
    const rightAnkle = landmarks[POSE_LANDMARKS.RIGHT_ANKLE];

    const observations: FormObservation[] = [];
    let repCompletedThisFrame = false;
    let attempt: EngineFrameResult['attempt'];

    if (!leftWrist || !rightWrist || !leftShoulder || !rightShoulder || !leftAnkle || !rightAnkle) {
      return {
        movementPhase: this.phase,
        repCompletedThisFrame: false,
        repCount: this.repCount,
        formScoreThisFrame: 80,
        observations: [],
        progressPercent: 0,
      };
    }

    const shoulderDist = Math.max(0.08, calculateDistance2D(leftShoulder, rightShoulder));
    const ankleDist = calculateDistance2D(leftAnkle, rightAnkle);
    const wristDist = calculateDistance2D(leftWrist, rightWrist);

    // Height of wrists relative to shoulders (negative if above shoulders)
    const avgWristY = (leftWrist.y + rightWrist.y) / 2;
    const avgShoulderY = (leftShoulder.y + rightShoulder.y) / 2;
    const armsOverhead = avgWristY < avgShoulderY - 0.08;
    const feetSpreadRatio = ankleDist / shoulderDist;
    const closed = feetSpreadRatio <= 1.3 && avgWristY > avgShoulderY;

    /** What this attempt reached, for the ROM measurement (Stage 3). Read from the extrema the engine already keeps. */
    const jackMeasurement = () => ({
      maxFeetRatio: this.maxFootSpread,
      armsOverheadSeen: this.everArmsOverhead,
      openPositionSeen: this.reachedPeak,
    });

    /** Ends an attempt that did not reach the open phase. Returns undefined when it was too small to be a deliberate attempt. */
    const classifyMiss = (): EngineFrameResult['attempt'] => {
      const feetWideEnough = this.maxFootSpread >= PEAK_FEET_RATIO;
      if (this.maxFootSpread < BORDERLINE_FEET_RATIO && !this.everArmsOverhead) return undefined;
      if (this.everArmsOverhead && this.maxFootSpread >= BORDERLINE_FEET_RATIO && !feetWideEnough) return uncertainRangeAttempt(this.exerciseId, jackMeasurement());
      let detail: ShortfallDetail = 'arms_and_feet';
      if (feetWideEnough && !this.everArmsOverhead) detail = 'arms';
      else if (this.everArmsOverhead && this.maxFootSpread < BORDERLINE_FEET_RATIO) detail = 'feet';
      return incompleteRangeAttempt(this.exerciseId, jackMeasurement(), detail);
    };

    // Jumping Jack States:
    // Closed (start/end): feet together (ratio < 1.3), hands down (avgWristY > avgShoulderY)
    // Opening: feet moving apart, arms swinging up
    // Open (apex): arms overhead, feet wide (ratio >= 1.6)
    // Closing: returning to start
    // Closed: Rep!
    let progressPercent = 0;

    switch (this.phase) {
      case 'idle':
      case 'setup':
      case 'lockout':
        if (feetSpreadRatio < 1.3 && avgWristY > avgShoulderY) {
          this.phase = 'starting';
          this.maxWristSpread = wristDist;
          this.maxFootSpread = feetSpreadRatio;
        }
        break;

      case 'starting':
        if (feetSpreadRatio > 1.35 || armsOverhead) {
          this.maxWristSpread = wristDist;
          this.maxFootSpread = feetSpreadRatio;
          this.hadIncompleteArmExtension = false;
          this.hadNarrowFeet = false;
          this.reachedPeak = false;
          this.everArmsOverhead = armsOverhead;
          if (armsOverhead && feetSpreadRatio >= PEAK_FEET_RATIO) {
            this.reachedPeak = true;
            this.phase = 'inflection';
          } else {
            this.phase = 'eccentric';
          }
        }
        break;

      case 'eccentric': // Opening
        if (feetSpreadRatio > this.maxFootSpread) this.maxFootSpread = feetSpreadRatio;
        if (wristDist > this.maxWristSpread) this.maxWristSpread = wristDist;
        if (armsOverhead) this.everArmsOverhead = true;

        progressPercent = Math.min(100, Math.max(0, ((feetSpreadRatio - 1.2) / (1.8 - 1.2)) * 100));

        if (armsOverhead && feetSpreadRatio >= PEAK_FEET_RATIO) {
          this.reachedPeak = true;
          this.phase = 'inflection'; // Peak open
        } else if (closed) {
          // Closed again without ever opening fully: NOT counted (or not an attempt at all, if it was too small).
          this.phase = 'lockout';
          attempt = classifyMiss();
        } else if (feetSpreadRatio < this.maxFootSpread - 0.25 && this.maxFootSpread < BORDERLINE_FEET_RATIO) {
          this.hadNarrowFeet = true;
          this.phase = 'concentric'; // Returning prematurely
        }
        break;

      case 'inflection':
        progressPercent = 100;
        if (closed) {
          this.phase = 'lockout';
          repCompletedThisFrame = true;
          this.repCount += 1;
          attempt = completedAttempt(this.exerciseId, jackMeasurement());
        } else if (feetSpreadRatio < this.maxFootSpread - 0.15 || !armsOverhead) {
          this.phase = 'concentric'; // Closing inward
        }
        break;

      case 'concentric': // Closing
        if (feetSpreadRatio > this.maxFootSpread) this.maxFootSpread = feetSpreadRatio;
        if (armsOverhead) this.everArmsOverhead = true;
        // A partial attempt that opens again and reaches the open position is one continuous movement that has now reached the peak.
        if (!this.reachedPeak && armsOverhead && feetSpreadRatio >= PEAK_FEET_RATIO) {
          this.reachedPeak = true;
          this.phase = 'inflection';
          progressPercent = 100;
          break;
        }

        progressPercent = Math.min(100, Math.max(0, ((1.8 - feetSpreadRatio) / (1.8 - 1.2)) * 100));
        if (closed) {
          this.phase = 'lockout';
          if (this.reachedPeak) {
            // Rep completed: closed -> open -> closed.
            repCompletedThisFrame = true;
            this.repCount += 1;
            attempt = completedAttempt(this.exerciseId, jackMeasurement());

            if (!this.hadNarrowFeet) {
              observations.push({
                id: `good-jack-${timestampMs}`,
                category: 'positive',
                severity: 'positive',
                message: attempt?.rom?.message ?? 'Open position target reached.',
                timestamp: timestampMs,
              });
            }
          } else {
            // Closed again without ever opening fully: NOT counted.
            attempt = classifyMiss();
          }
        }
        break;
    }

    let formScoreThisFrame = 95;
    if (this.hadIncompleteArmExtension) formScoreThisFrame -= 20;
    if (this.hadNarrowFeet) formScoreThisFrame -= 15;
    formScoreThisFrame = Math.max(50, formScoreThisFrame);

    return {
      movementPhase: this.phase,
      currentAngle: Math.round(feetSpreadRatio * 100),
      targetAngle: 180,
      repCompletedThisFrame,
      repCount: this.repCount,
      formScoreThisFrame,
      observations,
      attempt,
      progressPercent: Math.round(progressPercent),
      debugMetrics: {
        feetSpreadRatio: feetSpreadRatio.toFixed(2),
        armsOverhead: armsOverhead ? 1 : 0,
      },
    };
  }
}
