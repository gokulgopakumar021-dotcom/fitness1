import {
  FormObservation,
  MirrorPoint,
  MovementPhase,
  WorkoutMirrorExerciseId,
} from '../../../types/workoutMirror';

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
  reset(): void;
  getRepCount(): number;
  setRepCount(count: number): void;
}
