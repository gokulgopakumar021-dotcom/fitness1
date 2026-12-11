/**
 * U6-D Phase 3 Stage 1: the tracking gate between the pose model and an exercise engine.
 *
 * LiveMirrorView hands every pose result (a 33-landmark frame or null) to `TrackingGate.processFrame`. The gate decides whether
 * the exercise engine may see it:
 *
 *   valid frame ........ smooth it, give it to the engine (with a committed body side for one-sided exercises)
 *   invalid frame ...... the engine is NOT called and the smoothing filter is NOT fed. The first invalid frame (or a stall in the
 *                        frame timestamps: Pause, camera switch, frozen video, very slow device) ends the interruption-free
 *                        stretch: the engine abandons the repetition in progress (`invalidateCycle`, count kept) and the filter is reset.
 *   valid again ........ the engine still receives nothing until `reacquireFrames` consecutive valid frames have been seen. It then
 *                        starts from an unarmed state and must see the start posture before it can begin, and so complete, a repetition.
 *
 * Consequences, by construction:
 * - an invalid frame can never advance a phase, add a repetition or add hold time;
 * - what happens between the last valid frame and the first reacquired one (a different pose, position or camera) cannot complete
 *   a repetition, because the engine no longer remembers the cycle that was open;
 * - the count is never reduced or reset, and the gate holds no reference to set data or manual corrections.
 *
 * Deliberate trade-off: ANY interruption abandons the repetition in progress, however short. A single dropped frame mid-rep costs that
 * repetition (the user can correct the total with +). A shorter tolerance would need a continuity check between the last and the next valid
 * frame, and its numbers can only be chosen from real device dropout data, which does not exist yet. Undercounting after a
 * dropout was chosen over any chance of a phantom repetition.
 *
 * Nothing here measures camera or MediaPipe accuracy; see poseQuality.ts for what a "valid" frame means.
 */

import { MirrorPoint, MovementPhase, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { LandmarkSmoothingFilter } from './jointGeometry';
import { EngineFrameResult, IExerciseEngine } from './exerciseEngines/types';
import {
  BodySide,
  FrameProblem,
  FrameQuality,
  TrackingConfig,
  evaluateFrameQuality,
  resolveTrackingConfig,
  usesSideSelection,
} from './poseQuality';

export type TrackingStatus =
  /** Frames are being analysed normally. */
  | 'tracking'
  /** Required landmarks are partly hidden or unreliable, or tracking is coming back and counting has not resumed yet. */
  | 'unstable'
  /** The pose has been unusable for a while. Counting is paused. */
  | 'lost'
  /** Counting resumed a moment ago (shown briefly). */
  | 'recovered';

export type TrackingReason = FrameProblem | 'reacquiring';

export interface TrackingSnapshot {
  status: TrackingStatus;
  /** True when the engine received this frame. */
  countingActive: boolean;
  /** Why counting is paused (null while counting). */
  reason: TrackingReason | null;
  /** Landmark indices that need to come back into view (empty unless the cause is hidden/unreliable landmarks). */
  problemJoints: number[];
  /** The body side currently committed to, for one-sided exercises. */
  side: BodySide | null;
  /** While reacquiring: valid frames seen so far and how many are required. */
  reacquire: { have: number; need: number } | null;
}

export interface GateOutcome {
  /** The engine's result, or null when the engine was not called. */
  result: EngineFrameResult | null;
  /** Smoothed landmarks (or null when the frame was invalid / no pose). For drawing; invalid raw frames are NOT smoothed. */
  smoothed: MirrorPoint[] | null;
  tracking: TrackingSnapshot;
}

export interface TrackingGateOptions {
  exerciseId: WorkoutMirrorExerciseId;
  engine: IExerciseEngine;
  filter: LandmarkSmoothingFilter;
  config?: Partial<TrackingConfig>;
}

/** Engine phases in which a repetition (or a plank hold stretch) is under way. The body side is frozen while one of these is active. */
const IN_CYCLE_PHASES: ReadonlySet<MovementPhase> = new Set<MovementPhase>(['eccentric', 'inflection', 'concentric', 'hold', 'breakdown']);

type Mode = 'tracking' | 'interrupted' | 'reacquiring';

export class TrackingGate {
  private readonly exerciseId: WorkoutMirrorExerciseId;
  private readonly engine: IExerciseEngine;
  private readonly filter: LandmarkSmoothingFilter;
  private readonly config: TrackingConfig;
  private readonly sided: boolean;

  private mode: Mode = 'tracking';
  private lastTs: number | null = null;
  private interruptedAtTs = 0;
  private validStreak = 0;
  private lockedSide: BodySide | null = null;
  private recoveredUntilTs = 0;
  private lastPhase: MovementPhase = 'idle';

  constructor(options: TrackingGateOptions) {
    this.exerciseId = options.exerciseId;
    this.engine = options.engine;
    this.filter = options.filter;
    this.config = resolveTrackingConfig(options.config);
    this.sided = usesSideSelection(options.exerciseId);
  }

  processFrame(raw: MirrorPoint[] | null, timestampMs: number): GateOutcome {
    const cfg = this.config;
    const previousTs = this.lastTs;
    this.lastTs = timestampMs;

    // A long silence between two analysed frames is an interruption even though nothing reported "no pose".
    if (previousTs !== null && timestampMs - previousTs > cfg.maxFrameGapMs) {
      this.beginInterruption(previousTs);
    }

    const repetitionOpen = this.mode === 'tracking' && this.lockedSide !== null && IN_CYCLE_PHASES.has(this.lastPhase);
    const quality: FrameQuality = raw
      ? evaluateFrameQuality(this.exerciseId, raw, cfg, {
          requiredSide: repetitionOpen ? this.lockedSide : null,
          preferredSide: this.mode === 'tracking' ? this.lockedSide : null,
        })
      : { usable: false, side: null, problem: 'no_pose', problemJoints: [] };

    if (!quality.usable) {
      this.beginInterruption(timestampMs);
      return { result: null, smoothed: null, tracking: this.snapshot(timestampMs, false, quality) };
    }

    // Valid frame. The frame goes through the filter exactly once, here.
    const smoothed = this.filter.filter(raw as MirrorPoint[]);

    if (this.mode === 'interrupted') {
      this.mode = 'reacquiring';
      this.validStreak = 0;
    }

    if (this.mode === 'reacquiring') {
      this.validStreak += 1;
      if (this.validStreak < cfg.reacquireFrames) {
        // Counted towards the window, but the engine hears nothing yet. The filter is warmed up so its first engine frame is not a jump.
        return { result: null, smoothed, tracking: this.snapshot(timestampMs, false, quality) };
      }
      this.mode = 'tracking';
      this.recoveredUntilTs = timestampMs + cfg.recoveredDisplayMs;
    }

    this.lockedSide = this.sided ? quality.side : null;
    const result = this.engine.processFrame(smoothed, timestampMs, this.sided && quality.side ? { side: quality.side } : undefined);
    this.lastPhase = result.movementPhase;
    return { result, smoothed, tracking: this.snapshot(timestampMs, true, quality) };
  }

  /** Ends the stretch of trusted frames. Idempotent while an interruption is already open. */
  private beginInterruption(atTs: number): void {
    if (this.mode === 'tracking') {
      this.engine.invalidateCycle?.();
      this.filter.reset();
      this.lockedSide = null;
      this.lastPhase = 'idle';
      this.interruptedAtTs = atTs;
    } else if (this.mode === 'reacquiring') {
      // Window frames were smoothed to warm the filter; drop them so the next window starts clean.
      this.filter.reset();
    }
    this.mode = 'interrupted';
    this.validStreak = 0;
  }

  private snapshot(ts: number, countingActive: boolean, quality: FrameQuality): TrackingSnapshot {
    let status: TrackingStatus;
    let reason: TrackingReason | null = null;
    let problemJoints: number[] = [];
    let reacquire: TrackingSnapshot['reacquire'] = null;

    if (this.mode === 'tracking') {
      status = ts < this.recoveredUntilTs ? 'recovered' : 'tracking';
    } else if (this.mode === 'reacquiring') {
      status = 'unstable';
      reason = 'reacquiring';
      reacquire = { have: this.validStreak, need: this.config.reacquireFrames };
    } else {
      status = ts - this.interruptedAtTs >= this.config.lostAfterMs ? 'lost' : 'unstable';
      reason = quality.problem ?? 'no_pose';
      problemJoints = quality.problemJoints;
    }

    return {
      status,
      countingActive,
      reason,
      problemJoints,
      side: this.mode === 'tracking' ? this.lockedSide : null,
      reacquire,
    };
  }
}
