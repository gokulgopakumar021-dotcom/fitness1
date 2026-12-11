/**
 * U6-D Phase 3 Stage 1: pose frame validity for the Workout Mirror.
 *
 * Pure functions only (no state, no clock, no DOM). Answers one question per frame: "are the landmarks THIS exercise's
 * detection logic reads present, finite, inside the image and visible enough to be trusted?"
 *
 * What this module is NOT
 * - It is not a measure of camera or MediaPipe accuracy. `visibility` is the model's own confidence for a landmark. Every number
 *   below is a starting point that has not been tuned on real devices (see TRACKING_CONFIG); none is claimed to be right for all
 *   phones, lenses, lighting or bodies.
 * - It does not decide whether the person is doing the right exercise (Phase 3 Stage 6) or whether a rep is deep enough
 *   (Stage 4). It only decides whether the input is trustworthy enough to be looked at.
 *
 * The required-landmark map below is derived from what each engine's COUNTING logic reads (squat: hip/knee/ankle of one side,
 * and so on). Joints that an engine only uses for an optional form cue (torso tilt, hip sag, asymmetry) are deliberately NOT
 * required, so hiding them never blocks counting. The flip side is that those optional cues are not gated by this module.
 */

import { MirrorPoint, POSE_LANDMARKS, WorkoutMirrorExerciseId } from '../../types/workoutMirror';

const L = POSE_LANDMARKS;

/* ----------------------------------------------------------------------------------------------------------------- */
/* Configuration                                                                                                      */
/* ----------------------------------------------------------------------------------------------------------------- */

export interface TrackingConfig {
  /**
   * A required landmark counts as visible when `visibility >= minVisibility`. A missing or non-numeric visibility counts as 0
   * (not visible). 0.5 matches the threshold `evaluateBodyVisibility` already uses for the calibration screen; it is a
   * conventional midpoint, not a tuned value.
   */
  minVisibility: number;
  /**
   * How far outside the image (in normalised units) a required landmark may sit and still be used. 0 means it must be inside
   * [0, 1]. A point outside the image is extrapolated by the model, not observed.
   */
  outOfFrameMargin: number;
  /**
   * For exercises that read one side of the body: the other side must beat the locked side's mean visibility by MORE than this
   * before the locked side is dropped, and only between repetitions. Stops two near-equal sides from alternating.
   */
  sideSwitchMargin: number;
  /**
   * A gap between two analysed frames longer than this is treated as an interruption even when no frame was reported missing.
   * That is what a Pause, a camera switch, a stalled video or a very slow device looks like to the loop. The normal cadence is
   * about 33 ms (the loop throttles at 32 ms); slow CPU inference can be several times that, hence the generous value.
   */
  maxFrameGapMs: number;
  /** An interruption that lasts at least this long is shown as "lost" instead of "unstable". Display only. */
  lostAfterMs: number;
  /**
   * After an interruption, this many CONSECUTIVE valid frames are required before the engine receives frames again. Any invalid
   * frame inside the window restarts it. 5 frames is about 165 ms at the normal cadence.
   */
  reacquireFrames: number;
  /** How long the "tracking recovered" status is shown after counting resumes. Display only. */
  recoveredDisplayMs: number;
}

/** Defaults. All thresholds live here and nowhere else; override per call (tests, future tuning) with a Partial. */
export const TRACKING_CONFIG: Readonly<TrackingConfig> = Object.freeze({
  minVisibility: 0.5,
  outOfFrameMargin: 0,
  sideSwitchMargin: 0.15,
  maxFrameGapMs: 500,
  lostAfterMs: 500,
  reacquireFrames: 5,
  recoveredDisplayMs: 1500,
});

export function resolveTrackingConfig(overrides?: Partial<TrackingConfig>): TrackingConfig {
  return { ...TRACKING_CONFIG, ...(overrides ?? {}) };
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Required landmarks per exercise                                                                                    */
/* ----------------------------------------------------------------------------------------------------------------- */

export type BodySide = 'left' | 'right';

/**
 * - `sided`: the engine reads ONE complete side (it picks left or right). Valid when at least one side is complete.
 * - `all`: the engine reads every listed landmark on both sides. Valid only when all of them are good.
 */
export type LandmarkRequirement =
  | { kind: 'sided'; left: readonly number[]; right: readonly number[] }
  | { kind: 'all'; landmarks: readonly number[] };

const SQUAT_LEGS: LandmarkRequirement = {
  kind: 'sided',
  left: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE],
  right: [L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
};

const ARM_CHAIN: LandmarkRequirement = {
  kind: 'sided',
  left: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST],
  right: [L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
};

/**
 * What each engine's counting logic reads (verified against the engine sources):
 * - squat:           hip, knee, ankle of one side            (shoulder = torso-tilt cue only; the other leg = valgus cue only)
 * - pushup:          shoulder, elbow, wrist of one side      (hip/ankle = sag cue only)
 * - forward/reverse_lunge: hip, knee, ankle of BOTH legs     (the engine compares the two knee angles every frame)
 * - shoulder_press:  shoulder, elbow, wrist of one side      (hip = arch cue; the other arm = asymmetry cue)
 * - bicep_curl:      shoulder, elbow, wrist of one side
 * - plank:           shoulder, hip, ankle of one side        (a timed hold, not a repetition)
 * - jumping_jack:    both wrists, both shoulders, both ankles
 */
export const REQUIRED_LANDMARKS: Readonly<Record<WorkoutMirrorExerciseId, LandmarkRequirement>> = Object.freeze({
  squat: SQUAT_LEGS,
  pushup: ARM_CHAIN,
  forward_lunge: {
    kind: 'all',
    landmarks: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
  },
  reverse_lunge: {
    kind: 'all',
    landmarks: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
  },
  shoulder_press: ARM_CHAIN,
  bicep_curl: ARM_CHAIN,
  plank: {
    kind: 'sided',
    left: [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_ANKLE],
    right: [L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_ANKLE],
  },
  jumping_jack: {
    kind: 'all',
    landmarks: [L.LEFT_WRIST, L.RIGHT_WRIST, L.LEFT_SHOULDER, L.RIGHT_SHOULDER, L.LEFT_ANKLE, L.RIGHT_ANKLE],
  },
});

/** Same fallback as `createExerciseEngine`: an unknown id is handled by the squat engine, so it needs the squat landmarks. */
export function getLandmarkRequirement(exerciseId: WorkoutMirrorExerciseId): LandmarkRequirement {
  return REQUIRED_LANDMARKS[exerciseId] ?? REQUIRED_LANDMARKS.squat;
}

/** True when the exercise's engine reads one side of the body (and therefore needs a stable side choice). */
export function usesSideSelection(exerciseId: WorkoutMirrorExerciseId): boolean {
  return getLandmarkRequirement(exerciseId).kind === 'sided';
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Single landmark check                                                                                              */
/* ----------------------------------------------------------------------------------------------------------------- */

export type LandmarkProblem = 'missing' | 'out_of_frame' | 'low_visibility';

/**
 * Why one landmark cannot be trusted, or null when it can. "Missing" covers an absent entry and non-finite coordinates; a
 * missing visibility is treated as 0 (the engines already read it with `?? 0`; `detectForVideo` fills 1.0 so production frames
 * always carry a number).
 */
export function checkLandmark(point: MirrorPoint | undefined | null, config: TrackingConfig): LandmarkProblem | null {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return 'missing';
  const m = config.outOfFrameMargin;
  if (point.x < -m || point.x > 1 + m || point.y < -m || point.y > 1 + m) return 'out_of_frame';
  const visibility = typeof point.visibility === 'number' && Number.isFinite(point.visibility) ? point.visibility : 0;
  if (visibility < config.minVisibility) return 'low_visibility';
  return null;
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Frame evaluation                                                                                                   */
/* ----------------------------------------------------------------------------------------------------------------- */

export type FrameProblem = 'no_pose' | 'missing_landmarks' | 'out_of_frame' | 'low_visibility';

export interface FrameQuality {
  usable: boolean;
  /** The side that should be read, for one-sided exercises. null for two-sided exercises or when no side is usable. */
  side: BodySide | null;
  /** Why the frame is unusable; null when usable. */
  problem: FrameProblem | null;
  /** The landmark indices that failed (for the best candidate side, when none is complete). Empty when usable. */
  problemJoints: number[];
}

export interface EvaluateOptions {
  /**
   * The side the engine is committed to for the repetition in progress. When set, ONLY that side may be used: if it is incomplete
   * the frame is unusable even when the other side looks perfect (switching mid-repetition would jump the measured angle).
   */
  requiredSide?: BodySide | null;
  /** The side used on the previous usable frame; it is kept unless the other side is clearly better (see `sideSwitchMargin`). */
  preferredSide?: BodySide | null;
}

interface GroupCheck {
  ok: boolean;
  meanVisibility: number;
  failed: number[];
  worst: FrameProblem | null;
}

const PROBLEM_RANK: Record<LandmarkProblem, number> = { missing: 3, out_of_frame: 2, low_visibility: 1 };
const PROBLEM_TO_FRAME: Record<LandmarkProblem, FrameProblem> = {
  missing: 'missing_landmarks',
  out_of_frame: 'out_of_frame',
  low_visibility: 'low_visibility',
};

function checkGroup(landmarks: readonly (MirrorPoint | undefined)[], indices: readonly number[], config: TrackingConfig): GroupCheck {
  const failed: number[] = [];
  let worst: LandmarkProblem | null = null;
  let sum = 0;
  for (const idx of indices) {
    const point = landmarks[idx];
    const problem = checkLandmark(point, config);
    if (problem) {
      failed.push(idx);
      if (!worst || PROBLEM_RANK[problem] > PROBLEM_RANK[worst]) worst = problem;
    }
    const v = point && typeof point.visibility === 'number' && Number.isFinite(point.visibility) ? point.visibility : 0;
    sum += v;
  }
  return {
    ok: failed.length === 0,
    meanVisibility: indices.length ? sum / indices.length : 0,
    failed,
    worst: worst ? PROBLEM_TO_FRAME[worst] : null,
  };
}

const UNUSABLE_NO_POSE: FrameQuality = { usable: false, side: null, problem: 'no_pose', problemJoints: [] };

/**
 * Decides whether a frame may be given to the exercise engine. Only the landmarks the exercise actually reads are examined.
 *
 * Side choice for one-sided exercises (the engines used to re-pick by visibility sum on every frame, ties to the left):
 * - `requiredSide` set (a repetition is in progress): only that side is acceptable. No fallback to the other side.
 * - otherwise: among complete sides, keep `preferredSide` unless the other side's mean visibility is higher by more than
 *   `sideSwitchMargin`; with no preference, pick the higher mean visibility and break ties to the left (as before).
 */
export function evaluateFrameQuality(
  exerciseId: WorkoutMirrorExerciseId,
  landmarks: readonly (MirrorPoint | undefined)[] | null | undefined,
  configOverrides?: Partial<TrackingConfig>,
  options: EvaluateOptions = {}
): FrameQuality {
  if (!landmarks || landmarks.length === 0) return UNUSABLE_NO_POSE;
  const config = resolveTrackingConfig(configOverrides);
  const requirement = getLandmarkRequirement(exerciseId);

  if (requirement.kind === 'all') {
    const g = checkGroup(landmarks, requirement.landmarks, config);
    return g.ok
      ? { usable: true, side: null, problem: null, problemJoints: [] }
      : { usable: false, side: null, problem: g.worst, problemJoints: g.failed };
  }

  const left = checkGroup(landmarks, requirement.left, config);
  const right = checkGroup(landmarks, requirement.right, config);
  const byName = { left, right } as const;

  if (options.requiredSide) {
    const g = byName[options.requiredSide];
    return g.ok
      ? { usable: true, side: options.requiredSide, problem: null, problemJoints: [] }
      : { usable: false, side: null, problem: g.worst, problemJoints: g.failed };
  }

  if (left.ok || right.ok) {
    let side: BodySide;
    if (left.ok && right.ok) {
      const pref = options.preferredSide;
      if (pref) {
        const other: BodySide = pref === 'left' ? 'right' : 'left';
        side = byName[other].meanVisibility > byName[pref].meanVisibility + config.sideSwitchMargin ? other : pref;
      } else {
        side = right.meanVisibility > left.meanVisibility ? 'right' : 'left';
      }
    } else {
      side = left.ok ? 'left' : 'right';
    }
    return { usable: true, side, problem: null, problemJoints: [] };
  }

  // Neither side is complete: report the side that was closer to usable so the hint names the joints that actually need to come back.
  const better = right.meanVisibility > left.meanVisibility ? right : left;
  return { usable: false, side: null, problem: better.worst, problemJoints: better.failed };
}
