/**
 * U6-D Phase 3 Stage 0: deterministic pose fixtures and a replay harness for the Workout Mirror exercise engines.
 *
 * TEST-ONLY. NEVER import this from production code.
 *
 * WHAT THIS IS
 * - Synthetic landmark sequences in the repository's real schema: 33 `MirrorPoint`s (`POSE_LANDMARKS` indices,
 *   normalised x/y in 0..1 with y pointing DOWN, optional z and visibility). No replacement pose format.
 * - Bodies are authored in 3 body axes (u = left/right, w = forward, y = down) and projected to the screen with a camera
 *   yaw (0 = front view, 90 = side view, 45 = diagonal). That gives principled front / side / transition fixtures.
 * - Everything is deterministic: no Math.random, no Date. Noise uses a seeded PRNG.
 *
 * WHAT THIS IS NOT
 * - It is NOT evidence of real MediaPipe output or real camera accuracy. A synthetic projection says how an ENGINE reacts to
 *   clean geometry, nothing about how a real person, lens or model behaves. Anything that depends on that is a [DEVICE] item.
 * - `replay()` is a hand-written MODEL of the PRE-Stage-1 frame body (`null` -> skip; otherwise
 *   `LandmarkSmoothingFilter.filter` -> `engine.processFrame`): the raw engine with nothing in front of it. It is kept so the
 *   Stage 0 characterization of the engines stays meaningful.
 * - `replayTracked()` (Stage 1) models the CURRENT frame body: every pose result goes through `TrackingGate` (validity, interruption,
 *   reacquisition, side lock) before the engine. It is still a model, not the component: LiveMirrorView.tracking.test.tsx covers the real
 *   component with the real engine. If LiveMirrorView's loop changes, both models must be re-checked against it.
 *
 * Fixtures are built per exercise: every engine reads different joints, so there is no single generic cycle.
 */

import { MirrorPoint, POSE_LANDMARKS, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { LandmarkSmoothingFilter } from './jointGeometry';
import { AttemptAssessment, EngineFrameResult, IExerciseEngine } from './exerciseEngines/types';
import { TrackingGate, TrackingSnapshot, TrackingStatus } from './trackingGate';
import type { TrackingConfig } from './poseQuality';

/* ----------------------------------------------------------------------------------------------------------------- */
/* Types                                                                                                              */
/* ----------------------------------------------------------------------------------------------------------------- */

/** Jumping-jack state: feet spread as a multiple of shoulder width, and whether the arms are overhead. */
export interface JackState {
  feetRatio: number;
  /** 0 = arms down at the sides, 1 = arms fully overhead. */
  arms: number;
}

/**
 * What a frame "means" for one exercise:
 * - squat / lunges: the (lead) knee angle in degrees
 * - pushup / bicep_curl / shoulder_press: the elbow angle in degrees
 * - plank: the shoulder-hip-ankle angle in degrees
 * - jumping_jack: a JackState
 */
export type Descriptor = number | JackState;

export interface PoseOptions {
  /** Camera yaw in degrees: 0 = front, 90 = side, 45 = diagonal. Default: the fixture's canonical view for the exercise. */
  yawDeg?: number;
  /** Visibility applied to every landmark. Default 0.95 (the value the existing engine tests use). */
  visibility?: number;
  /** Per-landmark visibility overrides, applied after `visibility`. */
  visibilityOverrides?: Partial<Record<number, number>>;
  /** Lunge only: the rear knee angle. Default 175 (nearly straight). */
  rearKneeAngle?: number;
  /** Lunge only: which leg is the lead (the one whose knee angle is the descriptor). Default `left`. */
  leadSide?: 'left' | 'right';
  /** Plank only: `upright` stands the body vertically (shoulder above hip above ankle). Default `horizontal`. */
  plankOrientation?: 'horizontal' | 'upright';
  /** Extra shift added to every x. Used to model "restored in a different position". */
  offsetX?: number;
}

export interface Frame {
  tMs: number;
  /** `null` models detectForVideo returning no person. */
  landmarks: MirrorPoint[] | null;
  label?: string;
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Exercise profiles                                                                                                  */
/* ----------------------------------------------------------------------------------------------------------------- */

export const ALL_EXERCISE_IDS: WorkoutMirrorExerciseId[] = [
  'squat',
  'pushup',
  'forward_lunge',
  'reverse_lunge',
  'shoulder_press',
  'bicep_curl',
  'plank',
  'jumping_jack',
];

export const REP_EXERCISE_IDS = ALL_EXERCISE_IDS.filter((id) => id !== 'plank');

export interface ExerciseProfile {
  /** Descriptor at rest (the position the engine counts a rep from and back to). */
  rest: Descriptor;
  /** A full-range descriptor for the exercise's extreme. */
  full: Descriptor;
  /** Camera yaw in which the fixture's geometry is meaningful for that exercise. NOT the catalog recommendation. */
  canonicalYawDeg: number;
  /** What the catalog (exerciseCatalog.ts) recommends, for reference in tests. */
  catalogView: 'front' | 'side' | 'front_or_side' | 'diagonal_45';
  /** Landmarks the engine's count actually depends on (both sides listed; the engine picks one per frame). */
  requiredLandmarks: number[];
  /** A landmark the engine never reads for the count (safe to hide). */
  irrelevantLandmark: number;
}

const L = POSE_LANDMARKS;

export const PROFILES: Record<WorkoutMirrorExerciseId, ExerciseProfile> = {
  squat: {
    rest: 175,
    full: 90,
    canonicalYawDeg: 90,
    catalogView: 'diagonal_45',
    requiredLandmarks: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
    irrelevantLandmark: L.LEFT_WRIST,
  },
  pushup: {
    rest: 175,
    full: 85,
    canonicalYawDeg: 90,
    catalogView: 'side',
    requiredLandmarks: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    irrelevantLandmark: L.LEFT_KNEE,
  },
  forward_lunge: {
    rest: 175,
    full: 90,
    canonicalYawDeg: 90,
    catalogView: 'diagonal_45',
    requiredLandmarks: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
    irrelevantLandmark: L.LEFT_WRIST,
  },
  reverse_lunge: {
    rest: 175,
    full: 90,
    canonicalYawDeg: 90,
    catalogView: 'diagonal_45',
    requiredLandmarks: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
    irrelevantLandmark: L.LEFT_WRIST,
  },
  shoulder_press: {
    rest: 90,
    full: 175,
    canonicalYawDeg: 0,
    catalogView: 'front',
    requiredLandmarks: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    irrelevantLandmark: L.LEFT_KNEE,
  },
  bicep_curl: {
    rest: 170,
    full: 45,
    canonicalYawDeg: 90,
    catalogView: 'front_or_side',
    requiredLandmarks: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    irrelevantLandmark: L.LEFT_KNEE,
  },
  plank: {
    rest: 180,
    full: 180,
    canonicalYawDeg: 90,
    catalogView: 'side',
    requiredLandmarks: [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_ANKLE, L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_ANKLE],
    irrelevantLandmark: L.LEFT_WRIST,
  },
  jumping_jack: {
    rest: { feetRatio: 0.5, arms: 0 },
    full: { feetRatio: 1.9, arms: 1 },
    canonicalYawDeg: 0,
    catalogView: 'front',
    requiredLandmarks: [
      L.LEFT_WRIST,
      L.RIGHT_WRIST,
      L.LEFT_SHOULDER,
      L.RIGHT_SHOULDER,
      L.LEFT_ANKLE,
      L.RIGHT_ANKLE,
    ],
    irrelevantLandmark: L.LEFT_KNEE,
  },
};

/* ----------------------------------------------------------------------------------------------------------------- */
/* Body model                                                                                                         */
/* ----------------------------------------------------------------------------------------------------------------- */

interface V3 {
  u: number; // left/right axis; + = subject's left
  w: number; // forward axis
  y: number; // down (screen convention)
}

const v3 = (u: number, w: number, y: number): V3 => ({ u, w, y });

/** Neutral standing skeleton, arms hanging, all 33 landmarks. Index order matches POSE_LANDMARKS. */
function neutralSkeleton(): V3[] {
  const s: V3[] = new Array(33);
  s[L.NOSE] = v3(0, 0.04, 0.12);
  s[L.LEFT_EYE_INNER] = v3(0.015, 0.03, 0.105);
  s[L.LEFT_EYE] = v3(0.03, 0.03, 0.105);
  s[L.LEFT_EYE_OUTER] = v3(0.045, 0.03, 0.105);
  s[L.RIGHT_EYE_INNER] = v3(-0.015, 0.03, 0.105);
  s[L.RIGHT_EYE] = v3(-0.03, 0.03, 0.105);
  s[L.RIGHT_EYE_OUTER] = v3(-0.045, 0.03, 0.105);
  s[L.LEFT_EAR] = v3(0.07, -0.02, 0.115);
  s[L.RIGHT_EAR] = v3(-0.07, -0.02, 0.115);
  s[L.MOUTH_LEFT] = v3(0.02, 0.03, 0.15);
  s[L.MOUTH_RIGHT] = v3(-0.02, 0.03, 0.15);
  s[L.LEFT_SHOULDER] = v3(0.1, 0, 0.3);
  s[L.RIGHT_SHOULDER] = v3(-0.1, 0, 0.3);
  s[L.LEFT_ELBOW] = v3(0.13, 0, 0.43);
  s[L.RIGHT_ELBOW] = v3(-0.13, 0, 0.43);
  s[L.LEFT_WRIST] = v3(0.13, 0, 0.56);
  s[L.RIGHT_WRIST] = v3(-0.13, 0, 0.56);
  s[L.LEFT_PINKY] = v3(0.14, 0, 0.6);
  s[L.RIGHT_PINKY] = v3(-0.14, 0, 0.6);
  s[L.LEFT_INDEX] = v3(0.135, 0.01, 0.6);
  s[L.RIGHT_INDEX] = v3(-0.135, 0.01, 0.6);
  s[L.LEFT_THUMB] = v3(0.125, 0.01, 0.59);
  s[L.RIGHT_THUMB] = v3(-0.125, 0.01, 0.59);
  s[L.LEFT_HIP] = v3(0.06, 0, 0.52);
  s[L.RIGHT_HIP] = v3(-0.06, 0, 0.52);
  s[L.LEFT_KNEE] = v3(0.06, 0, 0.72);
  s[L.RIGHT_KNEE] = v3(-0.06, 0, 0.72);
  s[L.LEFT_ANKLE] = v3(0.06, 0, 0.92);
  s[L.RIGHT_ANKLE] = v3(-0.06, 0, 0.92);
  s[L.LEFT_HEEL] = v3(0.06, -0.03, 0.95);
  s[L.RIGHT_HEEL] = v3(-0.06, -0.03, 0.95);
  s[L.LEFT_FOOT_INDEX] = v3(0.06, 0.08, 0.96);
  s[L.RIGHT_FOOT_INDEX] = v3(-0.06, 0.08, 0.96);
  return s;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Point C so that the 2D angle A-B-C equals `angleDeg`, at distance `len` from B. `sign` picks the rotation direction. */
function thirdPoint(a: [number, number], b: [number, number], angleDeg: number, len: number, sign: 1 | -1): [number, number] {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const mag = Math.hypot(dx, dy) || 1;
  const ux = dx / mag;
  const uy = dy / mag;
  const phi = rad(angleDeg) * sign;
  const rx = ux * Math.cos(phi) - uy * Math.sin(phi);
  const ry = ux * Math.sin(phi) + uy * Math.cos(phi);
  return [b[0] + len * rx, b[1] + len * ry];
}

const LEG = 0.22;
const ARM = 0.15;

/** One leg planted at `ankleW`, knee above the ankle, hip placed so the knee angle is exactly `kneeAngle`. */
function setLeg(s: V3[], side: 'left' | 'right', kneeAngle: number, ankleW: number) {
  const sign = side === 'left' ? 1 : -1;
  const hip = side === 'left' ? L.LEFT_HIP : L.RIGHT_HIP;
  const knee = side === 'left' ? L.LEFT_KNEE : L.RIGHT_KNEE;
  const ankle = side === 'left' ? L.LEFT_ANKLE : L.RIGHT_ANKLE;
  const shoulder = side === 'left' ? L.LEFT_SHOULDER : L.RIGHT_SHOULDER;
  s[ankle] = v3(0.065 * sign, ankleW, 0.92);
  s[knee] = v3(0.065 * sign, ankleW, 0.92 - LEG);
  const t = rad(kneeAngle);
  // Hip goes BACK (-w) as the knee closes: at 180 it is straight above the knee, at 90 level with it and behind.
  s[hip] = v3(0.06 * sign, ankleW - LEG * Math.sin(t), s[knee].y + LEG * Math.cos(t));
  s[shoulder] = v3(0.1 * sign, s[hip].w, s[hip].y - 0.2);
}

function buildSquat(s: V3[], knee: number) {
  setLeg(s, 'left', knee, 0);
  setLeg(s, 'right', knee, 0);
}

function buildLunge(s: V3[], lead: number, rear: number, leadSide: 'left' | 'right') {
  const rearSide = leadSide === 'left' ? 'right' : 'left';
  setLeg(s, leadSide, lead, 0.2);
  setLeg(s, rearSide, rear, -0.15);
}

/** Sagittal arm for push-ups: wrists on the floor, elbow above the wrist, shoulder placed for the requested elbow angle. */
function buildPushup(s: V3[], elbow: number) {
  const t = rad(elbow);
  const wristW = 0.2;
  const wristY = 0.75;
  const elbowY = wristY - ARM;
  const shoulderW = wristW + ARM * Math.sin(t);
  const shoulderY = elbowY + ARM * Math.cos(t);
  for (const sign of [1, -1] as const) {
    const sh = sign === 1 ? L.LEFT_SHOULDER : L.RIGHT_SHOULDER;
    const el = sign === 1 ? L.LEFT_ELBOW : L.RIGHT_ELBOW;
    const wr = sign === 1 ? L.LEFT_WRIST : L.RIGHT_WRIST;
    const hip = sign === 1 ? L.LEFT_HIP : L.RIGHT_HIP;
    const kn = sign === 1 ? L.LEFT_KNEE : L.RIGHT_KNEE;
    const an = sign === 1 ? L.LEFT_ANKLE : L.RIGHT_ANKLE;
    s[wr] = v3(0.1 * sign, wristW, wristY);
    s[el] = v3(0.1 * sign, wristW, elbowY);
    s[sh] = v3(0.1 * sign, shoulderW, shoulderY);
    // Rigid, level body: shoulder -> hip -> ankle collinear, so the spine angle reads 180.
    s[hip] = v3(0.06 * sign, shoulderW - 0.3, shoulderY);
    s[kn] = v3(0.06 * sign, shoulderW - 0.45, shoulderY);
    s[an] = v3(0.065 * sign, shoulderW - 0.6, shoulderY);
  }
  s[L.NOSE] = v3(0, shoulderW + 0.1, shoulderY - 0.03);
}

/** Sagittal arm for curls: upper arm hangs, forearm swings forward and up. */
function buildCurl(s: V3[], elbow: number) {
  const t = rad(elbow);
  for (const sign of [1, -1] as const) {
    const sh = sign === 1 ? L.LEFT_SHOULDER : L.RIGHT_SHOULDER;
    const el = sign === 1 ? L.LEFT_ELBOW : L.RIGHT_ELBOW;
    const wr = sign === 1 ? L.LEFT_WRIST : L.RIGHT_WRIST;
    s[sh] = v3(0.1 * sign, 0, 0.3);
    s[el] = v3(0.1 * sign, 0, 0.3 + 0.25);
    s[wr] = v3(0.1 * sign, 0.25 * Math.sin(t), 0.3 + 0.25 - 0.25 * Math.cos(t));
  }
}

/** Frontal-plane arms for presses: elbow flared out, forearm swinging up, upper arm rising toward overhead. */
function buildPress(s: V3[], elbow: number) {
  // Upper-arm elevation: 0 = horizontal out (rack, elbow 90), 90 = straight up (lockout, elbow 180).
  const psi = rad(Math.min(90, Math.max(0, elbow - 90)));
  for (const sign of [1, -1] as const) {
    const sh = sign === 1 ? L.LEFT_SHOULDER : L.RIGHT_SHOULDER;
    const el = sign === 1 ? L.LEFT_ELBOW : L.RIGHT_ELBOW;
    const wr = sign === 1 ? L.LEFT_WRIST : L.RIGHT_WRIST;
    const shoulder: [number, number] = [0.1 * sign, 0.3];
    const elbowPt: [number, number] = [shoulder[0] + sign * ARM * Math.cos(psi), shoulder[1] - ARM * Math.sin(psi)];
    const wrist = thirdPoint(shoulder, elbowPt, elbow, ARM, sign);
    s[sh] = v3(shoulder[0], 0, shoulder[1]);
    s[el] = v3(elbowPt[0], 0, elbowPt[1]);
    s[wr] = v3(wrist[0], 0, wrist[1]);
  }
}

function buildPlank(s: V3[], spine: number, orientation: 'horizontal' | 'upright') {
  for (const sign of [1, -1] as const) {
    const sh = sign === 1 ? L.LEFT_SHOULDER : L.RIGHT_SHOULDER;
    const hp = sign === 1 ? L.LEFT_HIP : L.RIGHT_HIP;
    const an = sign === 1 ? L.LEFT_ANKLE : L.RIGHT_ANKLE;
    const kn = sign === 1 ? L.LEFT_KNEE : L.RIGHT_KNEE;
    if (orientation === 'horizontal') {
      const shoulder: [number, number] = [0.3, 0.5];
      const hip: [number, number] = [0, 0.5];
      const ankle = thirdPoint(shoulder, hip, spine, 0.3, 1);
      s[sh] = v3(0.1 * sign, shoulder[0], shoulder[1]);
      s[hp] = v3(0.06 * sign, hip[0], hip[1]);
      s[an] = v3(0.065 * sign, ankle[0], ankle[1]);
      s[kn] = v3(0.06 * sign, (hip[0] + ankle[0]) / 2, (hip[1] + ankle[1]) / 2);
    } else {
      // Standing: shoulder above hip above ankle in the (w, y) plane.
      const shoulder: [number, number] = [0, 0.3];
      const hip: [number, number] = [0, 0.55];
      const ankle = thirdPoint(shoulder, hip, spine, 0.35, 1);
      s[sh] = v3(0.1 * sign, shoulder[0], shoulder[1]);
      s[hp] = v3(0.06 * sign, hip[0], hip[1]);
      s[an] = v3(0.065 * sign, ankle[0], ankle[1]);
      s[kn] = v3(0.06 * sign, (hip[0] + ankle[0]) / 2, (hip[1] + ankle[1]) / 2);
    }
  }
}

function buildJack(s: V3[], state: JackState) {
  const shoulderHalf = 0.1; // shoulder distance 0.2 in the frontal plane
  const ankleHalf = (state.feetRatio * (shoulderHalf * 2)) / 2;
  const armsY = 0.6 - state.arms * 0.5; // 0.6 (down) .. 0.1 (overhead)
  const armsU = 0.14 + state.arms * 0.06;
  for (const sign of [1, -1] as const) {
    const wr = sign === 1 ? L.LEFT_WRIST : L.RIGHT_WRIST;
    const el = sign === 1 ? L.LEFT_ELBOW : L.RIGHT_ELBOW;
    const an = sign === 1 ? L.LEFT_ANKLE : L.RIGHT_ANKLE;
    const kn = sign === 1 ? L.LEFT_KNEE : L.RIGHT_KNEE;
    s[wr] = v3(armsU * sign, 0, armsY);
    s[el] = v3((0.12 + state.arms * 0.04) * sign, 0, 0.3 + (armsY - 0.3) / 2);
    s[an] = v3(ankleHalf * sign, 0, 0.92);
    s[kn] = v3((ankleHalf * 0.6 + 0.04) * sign, 0, 0.72);
  }
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Pose builder                                                                                                       */
/* ----------------------------------------------------------------------------------------------------------------- */

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Builds one full 33-landmark frame for an exercise at a given descriptor. Deterministic. */
export function buildPose(id: WorkoutMirrorExerciseId, descriptor: Descriptor, options: PoseOptions = {}): MirrorPoint[] {
  const s = neutralSkeleton();
  const num = typeof descriptor === 'number' ? descriptor : 180;

  switch (id) {
    case 'squat':
      buildSquat(s, num);
      break;
    case 'forward_lunge':
    case 'reverse_lunge':
      buildLunge(s, num, options.rearKneeAngle ?? 175, options.leadSide ?? 'left');
      break;
    case 'pushup':
      buildPushup(s, num);
      break;
    case 'bicep_curl':
      buildCurl(s, num);
      break;
    case 'shoulder_press':
      buildPress(s, num);
      break;
    case 'plank':
      buildPlank(s, num, options.plankOrientation ?? 'horizontal');
      break;
    case 'jumping_jack':
      buildJack(s, typeof descriptor === 'number' ? PROFILES.jumping_jack.rest as JackState : descriptor);
      break;
    default:
      break;
  }

  const yaw = rad(options.yawDeg ?? PROFILES[id].canonicalYawDeg);
  const vis = options.visibility ?? 0.95;
  const offsetX = options.offsetX ?? 0;

  return s.map((p, index) => ({
    x: round6(0.5 + offsetX + p.u * Math.cos(yaw) + p.w * Math.sin(yaw)),
    y: round6(p.y),
    z: round6(p.w * Math.cos(yaw) - p.u * Math.sin(yaw)),
    visibility: options.visibilityOverrides?.[index] ?? vis,
  }));
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Sequences                                                                                                          */
/* ----------------------------------------------------------------------------------------------------------------- */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function lerpDescriptor(a: Descriptor, b: Descriptor, t: number): Descriptor {
  if (typeof a === 'number' && typeof b === 'number') return lerp(a, b, t);
  if (typeof a !== 'number' && typeof b !== 'number') {
    return { feetRatio: lerp(a.feetRatio, b.feetRatio, t), arms: lerp(a.arms, b.arms, t) };
  }
  throw new Error('lerpDescriptor: mixed descriptor kinds');
}

/** `n` descriptors going from `a` toward `b`. Includes `b`, excludes `a`. */
export function ramp(a: Descriptor, b: Descriptor, n: number): Descriptor[] {
  const out: Descriptor[] = [];
  for (let i = 1; i <= n; i++) out.push(lerpDescriptor(a, b, i / n));
  return out;
}

export function holdDescriptor(d: Descriptor, n: number): Descriptor[] {
  return Array.from({ length: n }, () => d);
}

export interface CycleOptions {
  /** The extreme reached. Defaults to the profile's full-range value. */
  extreme?: Descriptor;
  /** Where the cycle starts and ends. Defaults to the profile's rest value. */
  rest?: Descriptor;
  framesOut?: number;
  framesBack?: number;
  /** Frames held at the extreme. */
  dwell?: number;
}

/**
 * ONE movement cycle as descriptors: rest -> extreme -> rest. Starts with the rest position as its first element so a fresh
 * engine is armed, then ramps out to the extreme and back. Concatenating cycles gives consecutive repetitions.
 */
export function cycleDescriptors(id: WorkoutMirrorExerciseId, options: CycleOptions = {}): Descriptor[] {
  const p = PROFILES[id];
  const rest = options.rest ?? p.rest;
  const extreme = options.extreme ?? p.full;
  return [
    rest,
    ...ramp(rest, extreme, options.framesOut ?? 8),
    ...holdDescriptor(extreme, options.dwell ?? 0),
    ...ramp(extreme, rest, options.framesBack ?? 8),
  ];
}

export interface RenderOptions extends PoseOptions {
  t0?: number;
  dtMs?: number;
  /** Per-frame yaw override: lets one sequence change camera orientation part-way. */
  yawAt?: (index: number) => number | undefined;
  /** Per-frame pose option override (visibility etc.), merged over the base options. */
  optionsAt?: (index: number) => PoseOptions | undefined;
}

/** Turns descriptors into timestamped frames. 33 ms by default, matching the live loop's >= 32 ms throttle. */
export function renderFrames(id: WorkoutMirrorExerciseId, descriptors: Descriptor[], options: RenderOptions = {}): Frame[] {
  const { t0 = 1000, dtMs = 33, yawAt, optionsAt, ...base } = options;
  return descriptors.map((d, i) => {
    const merged: PoseOptions = { ...base, ...(optionsAt?.(i) ?? {}) };
    const yaw = yawAt?.(i);
    if (yaw !== undefined) merged.yawDeg = yaw;
    return { tMs: t0 + i * dtMs, landmarks: buildPose(id, d, merged) };
  });
}

/** Convenience: `count` consecutive full cycles. */
export function repetitionFrames(
  id: WorkoutMirrorExerciseId,
  count: number,
  cycle: CycleOptions = {},
  render: RenderOptions = {}
): Frame[] {
  const descriptors: Descriptor[] = [];
  for (let i = 0; i < count; i++) descriptors.push(...cycleDescriptors(id, cycle));
  return renderFrames(id, descriptors, render);
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Frame transforms (landmark quality, interruptions, noise)                                                          */
/* ----------------------------------------------------------------------------------------------------------------- */

const cloneFrame = (f: Frame): Frame => ({ ...f, landmarks: f.landmarks ? f.landmarks.map((p) => ({ ...p })) : null });

/** Replace `count` frames starting at `from` with "no person" (null) frames, keeping their timestamps. */
export function dropFrames(frames: Frame[], from: number, count: number): Frame[] {
  return frames.map((f, i) => (i >= from && i < from + count ? { ...f, landmarks: null, label: 'dropped' } : cloneFrame(f)));
}

/** Insert `count` null frames after `index`, then shift every later timestamp by the time they take. Models a dropout that costs real time. */
export function insertNullGap(frames: Frame[], index: number, count: number, dtMs = 33): Frame[] {
  const out: Frame[] = [];
  frames.forEach((f, i) => {
    out.push(i > index ? { ...cloneFrame(f), tMs: f.tMs + count * dtMs } : cloneFrame(f));
    if (i === index) {
      for (let k = 1; k <= count; k++) out.push({ tMs: f.tMs + k * dtMs, landmarks: null, label: 'gap' });
    }
  });
  return out;
}

/** Shift every later timestamp by `gapMs` WITHOUT inserting frames (what a Pause, or a stalled video, looks like to the engine). */
export function insertTimeGap(frames: Frame[], index: number, gapMs: number): Frame[] {
  return frames.map((f, i) => (i > index ? { ...cloneFrame(f), tMs: f.tMs + gapMs } : cloneFrame(f)));
}

/** Set the visibility of selected landmarks on frames in [from, from + count). */
export function setVisibility(frames: Frame[], from: number, count: number, indices: number[], visibility: number): Frame[] {
  return frames.map((f, i) => {
    const c = cloneFrame(f);
    if (c.landmarks && i >= from && i < from + count) {
      for (const idx of indices) c.landmarks[idx] = { ...c.landmarks[idx], visibility };
    }
    return c;
  });
}

/** Shift x of every landmark on frames in [from, end). */
export function shiftX(frames: Frame[], from: number, dx: number): Frame[] {
  return frames.map((f, i) => {
    const c = cloneFrame(f);
    if (c.landmarks && i >= from) c.landmarks = c.landmarks.map((p) => ({ ...p, x: round6(p.x + dx) }));
    return c;
  });
}

/**
 * Combine two poses into one: landmarks 0..10 (face) from `leftPose`, then for 11..32 the LEFT body side (odd indices)
 * from `leftPose` and the RIGHT body side (even indices) from `rightPose`. Lets a fixture give the two legs/arms different angles.
 */
export function mergeSides(leftPose: MirrorPoint[], rightPose: MirrorPoint[]): MirrorPoint[] {
  return leftPose.map((p, i) => (i >= 11 && i % 2 === 0 ? { ...rightPose[i] } : { ...p }));
}

/** Illustrative visibility threshold for tests only. NOT an existing production constant: Stage 1 decides the real value. */
export const ILLUSTRATIVE_MIN_VISIBILITY = 0.5;

/** Deterministic PRNG (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Add uniform jitter in [-amplitude, +amplitude] to x and y of every landmark (or of `indices`). */
export function addJitter(frames: Frame[], amplitude: number, seed = 1, indices?: number[]): Frame[] {
  const rnd = seededRandom(seed);
  return frames.map((f) => {
    const c = cloneFrame(f);
    if (!c.landmarks) return c;
    const targets = indices ?? c.landmarks.map((_, i) => i);
    for (const i of targets) {
      c.landmarks[i] = {
        ...c.landmarks[i],
        x: round6(c.landmarks[i].x + (rnd() * 2 - 1) * amplitude),
        y: round6(c.landmarks[i].y + (rnd() * 2 - 1) * amplitude),
      };
    }
    return c;
  });
}

/** Overwrite one frame's landmarks with those of another frame (a sudden unrealistic jump when `source` is far from its neighbours). */
export function spliceFrame(frames: Frame[], index: number, source: MirrorPoint[]): Frame[] {
  return frames.map((f, i) => (i === index ? { ...f, landmarks: source.map((p) => ({ ...p })), label: 'spliced' } : cloneFrame(f)));
}

/** Repeat frame `index` `times` extra times with the SAME landmarks and later timestamps (a stalled video frame). */
export function duplicateFrame(frames: Frame[], index: number, times: number, dtMs = 33): Frame[] {
  const out: Frame[] = [];
  frames.forEach((f, i) => {
    out.push(i > index ? { ...cloneFrame(f), tMs: f.tMs + times * dtMs } : cloneFrame(f));
    if (i === index) {
      for (let k = 1; k <= times; k++) out.push({ ...cloneFrame(f), tMs: f.tMs + k * dtMs, label: 'duplicate' });
    }
  });
  return out;
}

/* ----------------------------------------------------------------------------------------------------------------- */
/* Replay harness                                                                                                     */
/* ----------------------------------------------------------------------------------------------------------------- */

export interface ReplayOptions {
  /**
   * true (default) mirrors LiveMirrorView: every non-null frame goes through LandmarkSmoothingFilter(0.65) before the engine.
   * false feeds raw landmarks, to isolate the engine's own thresholds from the filter.
   */
  smooth?: boolean;
  /** Supply a filter to share state across several replay() calls (to model a filter that is not reset). */
  filter?: LandmarkSmoothingFilter;
}

export interface ReplayResult {
  /** One entry per input frame; null where the frame was skipped (null landmarks). */
  results: Array<EngineFrameResult | null>;
  finalRepCount: number;
  /** Indices of input frames on which the engine reported repCompletedThisFrame. */
  repFrames: number[];
  /** Phase after each processed frame, null for skipped frames. */
  phases: Array<string | null>;
  /** Number of frames the engine actually received. */
  engineCalls: number;
  /** Final phase string, or undefined if the engine saw no frame. */
  lastPhase: string | undefined;
  /** The last EngineFrameResult the engine returned. */
  last: EngineFrameResult | undefined;
}

/** Feeds frames to an engine the way LiveMirrorView's frame body does. See the file header for the limits of this model. */
export function replay(engine: IExerciseEngine, frames: Frame[], options: ReplayOptions = {}): ReplayResult {
  const smooth = options.smooth ?? true;
  const filter = options.filter ?? new LandmarkSmoothingFilter(0.65);
  const results: Array<EngineFrameResult | null> = [];
  const repFrames: number[] = [];
  const phases: Array<string | null> = [];
  let engineCalls = 0;
  let last: EngineFrameResult | undefined;

  frames.forEach((f, i) => {
    if (!f.landmarks) {
      results.push(null);
      phases.push(null);
      return;
    }
    const input = smooth ? filter.filter(f.landmarks) : f.landmarks;
    const r = engine.processFrame(input, f.tMs);
    engineCalls += 1;
    last = r;
    results.push(r);
    phases.push(r.movementPhase);
    if (r.repCompletedThisFrame) repFrames.push(i);
  });

  return {
    results,
    finalRepCount: engine.getRepCount(),
    repFrames,
    phases,
    engineCalls,
    lastPhase: last?.movementPhase,
    last,
  };
}

export interface TrackedReplayOptions {
  /** Overrides for the gate's thresholds (poseQuality.TRACKING_CONFIG is the default). */
  config?: Partial<TrackingConfig>;
  /** Share a filter across calls, as ReplayOptions does. */
  filter?: LandmarkSmoothingFilter;
}

export interface TrackedReplayResult extends ReplayResult {
  /** One snapshot per input frame. */
  snapshots: TrackingSnapshot[];
  statuses: TrackingStatus[];
  gate: TrackingGate;
  /** Stage 2: every attempt outcome the gate reported (`GateOutcome.attempt`), with the input frame it was reported on. */
  attempts: Array<{ frame: number; attempt: AttemptAssessment }>;
}

/**
 * Feeds frames through `TrackingGate` and then the engine, the way LiveMirrorView's frame body now does (smoothing happens INSIDE the
 * gate, on valid frames only). `results[i]` is null whenever the engine was not called for frame i (no pose, invalid frame, or still
 * reacquiring), so `engineCalls` counts exactly the frames the engine saw.
 */
export function replayTracked(engine: IExerciseEngine, frames: Frame[], options: TrackedReplayOptions = {}): TrackedReplayResult {
  const gate = new TrackingGate({
    exerciseId: engine.exerciseId,
    engine,
    filter: options.filter ?? new LandmarkSmoothingFilter(0.65),
    config: options.config,
  });
  const results: Array<EngineFrameResult | null> = [];
  const repFrames: number[] = [];
  const phases: Array<string | null> = [];
  const snapshots: TrackingSnapshot[] = [];
  const attempts: Array<{ frame: number; attempt: AttemptAssessment }> = [];
  let engineCalls = 0;
  let last: EngineFrameResult | undefined;

  frames.forEach((f, i) => {
    const out = gate.processFrame(f.landmarks, f.tMs);
    snapshots.push(out.tracking);
    if (out.attempt) attempts.push({ frame: i, attempt: out.attempt });
    results.push(out.result);
    phases.push(out.result ? out.result.movementPhase : null);
    if (out.result) {
      engineCalls += 1;
      last = out.result;
      if (out.result.repCompletedThisFrame) repFrames.push(i);
    }
  });

  return {
    results,
    finalRepCount: engine.getRepCount(),
    repFrames,
    phases,
    engineCalls,
    lastPhase: last?.movementPhase,
    last,
    snapshots,
    statuses: snapshots.map((x) => x.status),
    gate,
    attempts,
  };
}

/** Distinct consecutive phases, skipped (null) frames removed. Handy for asserting "the machine walked these states". */
export function phaseTrail(phases: Array<string | null>): string[] {
  const out: string[] = [];
  for (const p of phases) {
    if (p === null) continue;
    if (out[out.length - 1] !== p) out.push(p);
  }
  return out;
}
