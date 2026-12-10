/**
 * U6-D Phase 3 Stage 0: tests of the TEST FIXTURES themselves (poseFixtures.testutil.ts).
 *
 * These check that a fixture builds the geometry it claims, using only the production geometry helper `calculateAngle`
 * and NO exercise engine. If a fixture were wrong, every characterization test built on it would be meaningless.
 */
import { describe, it, expect } from 'vitest';
import { POSE_LANDMARKS as L } from '../../types/workoutMirror';
import { calculateAngle, calculateDistance2D, LandmarkSmoothingFilter } from './jointGeometry';
import { createExerciseEngine } from './exerciseEngines';
import * as F from './poseFixtures.testutil';

const angle = (p: ReturnType<typeof F.buildPose>, a: number, b: number, c: number) => calculateAngle(p[a], p[b], p[c]);

describe('pose fixtures: schema and determinism', () => {
  it.each(F.ALL_EXERCISE_IDS)('%s: builds 33 finite landmarks in the repository schema, inside the frame', (id) => {
    const p = F.buildPose(id, F.PROFILES[id].rest);
    expect(p).toHaveLength(33);
    for (const pt of p) {
      expect(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z as number)).toBe(true);
      expect(pt.x).toBeGreaterThanOrEqual(0);
      expect(pt.x).toBeLessThanOrEqual(1);
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(1);
      expect(pt.visibility).toBe(0.95);
    }
  });

  it('is deterministic: the same inputs give identical output, and nothing is shared between calls', () => {
    const a = F.buildPose('squat', 120);
    const b = F.buildPose('squat', 120);
    expect(a).toEqual(b);
    a[0].x = 0.99;
    expect(F.buildPose('squat', 120)[0].x).not.toBe(0.99);
  });

  it('seeded jitter is reproducible and different seeds differ', () => {
    const base = F.renderFrames('squat', F.holdDescriptor(175, 4));
    expect(F.addJitter(base, 0.01, 5)).toEqual(F.addJitter(base, 0.01, 5));
    expect(F.addJitter(base, 0.01, 5)).not.toEqual(F.addJitter(base, 0.01, 6));
    const r1 = F.seededRandom(42);
    const r2 = F.seededRandom(42);
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()]);
  });

  it('visibility options apply per landmark', () => {
    const p = F.buildPose('squat', 175, { visibility: 0.8, visibilityOverrides: { [L.LEFT_KNEE]: 0.1 } });
    expect(p[L.LEFT_KNEE].visibility).toBe(0.1);
    expect(p[L.RIGHT_KNEE].visibility).toBe(0.8);
  });
});

describe('pose fixtures: the primary joint reads the angle the descriptor asks for (side/canonical view)', () => {
  it.each([175, 130, 90])('squat: knee angle %i', (a) => {
    const p = F.buildPose('squat', a);
    expect(angle(p, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE)).toBeCloseTo(a, 0);
    expect(angle(p, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE)).toBeCloseTo(a, 0);
  });

  it.each([175, 130, 85])('pushup: elbow angle %i with a level, straight body (spine 180)', (a) => {
    const p = F.buildPose('pushup', a);
    expect(angle(p, L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST)).toBeCloseTo(a, 0);
    expect(angle(p, L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_ANKLE)).toBeCloseTo(180, 0);
  });

  it.each([170, 110, 45])('bicep_curl: elbow angle %i', (a) => {
    const p = F.buildPose('bicep_curl', a);
    expect(angle(p, L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST)).toBeCloseTo(a, 0);
    expect(angle(p, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST)).toBeCloseTo(a, 0);
  });

  it.each([90, 130, 175])('shoulder_press: elbow angle %i (front view)', (a) => {
    const p = F.buildPose('shoulder_press', a);
    expect(angle(p, L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST)).toBeCloseTo(a, 0);
    expect(angle(p, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST)).toBeCloseTo(a, 0);
  });

  it('shoulder_press: at lockout the wrist is above the shoulder, at rack it is not', () => {
    const rack = F.buildPose('shoulder_press', 90);
    const lock = F.buildPose('shoulder_press', 175);
    expect(lock[L.LEFT_WRIST].y).toBeLessThan(lock[L.LEFT_SHOULDER].y);
    expect(rack[L.LEFT_WRIST].y).toBeGreaterThan(0.1); // wrist is up the arm, not overhead
  });

  it.each([
    [175, 175],
    [150, 150],
    [130, 130],
  ])('lunge: lead knee %i, rear knee stays at its own angle', (lead, expected) => {
    const left = F.buildPose('forward_lunge', lead);
    expect(angle(left, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE)).toBeCloseTo(expected, 0);
    expect(angle(left, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE)).toBeCloseTo(175, 0);
    const right = F.buildPose('forward_lunge', lead, { leadSide: 'right', rearKneeAngle: 170 });
    expect(angle(right, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE)).toBeCloseTo(expected, 0);
    expect(angle(right, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE)).toBeCloseTo(170, 0);
  });

  it.each([180, 150, 130])('plank: shoulder-hip-ankle angle %i, horizontal and upright', (a) => {
    for (const plankOrientation of ['horizontal', 'upright'] as const) {
      const p = F.buildPose('plank', a, { plankOrientation });
      expect(angle(p, L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_ANKLE)).toBeCloseTo(a, 0);
    }
    const flat = F.buildPose('plank', 180, { plankOrientation: 'horizontal' });
    const stand = F.buildPose('plank', 180, { plankOrientation: 'upright' });
    expect(Math.abs(flat[L.LEFT_SHOULDER].y - flat[L.LEFT_ANKLE].y)).toBeLessThan(0.01); // lying
    expect(Math.abs(stand[L.LEFT_SHOULDER].y - stand[L.LEFT_ANKLE].y)).toBeGreaterThan(0.4); // standing
  });

  it('jumping_jack: feet ratio and arms follow the descriptor in front view', () => {
    const closed = F.buildPose('jumping_jack', { feetRatio: 0.5, arms: 0 });
    const open = F.buildPose('jumping_jack', { feetRatio: 1.9, arms: 1 });
    const ratio = (p: typeof closed) =>
      calculateDistance2D(p[L.LEFT_ANKLE], p[L.RIGHT_ANKLE]) / calculateDistance2D(p[L.LEFT_SHOULDER], p[L.RIGHT_SHOULDER]);
    expect(ratio(closed)).toBeCloseTo(0.5, 1);
    expect(ratio(open)).toBeCloseTo(1.9, 1);
    expect(closed[L.LEFT_WRIST].y).toBeGreaterThan(closed[L.LEFT_SHOULDER].y);
    expect(open[L.LEFT_WRIST].y).toBeLessThan(open[L.LEFT_SHOULDER].y - 0.08);
  });
});

describe('pose fixtures: camera yaw projection', () => {
  it('side view collapses the left/right axis; front view collapses the forward axis', () => {
    const side = F.buildPose('jumping_jack', { feetRatio: 1.9, arms: 1 }, { yawDeg: 90 });
    const front = F.buildPose('jumping_jack', { feetRatio: 1.9, arms: 1 }, { yawDeg: 0 });
    expect(calculateDistance2D(side[L.LEFT_ANKLE], side[L.RIGHT_ANKLE])).toBeLessThan(0.001);
    expect(calculateDistance2D(front[L.LEFT_ANKLE], front[L.RIGHT_ANKLE])).toBeGreaterThan(0.3);
  });

  it('a diagonal view sits between front and side', () => {
    const w = (yawDeg: number) => {
      const p = F.buildPose('jumping_jack', { feetRatio: 1.9, arms: 1 }, { yawDeg });
      return calculateDistance2D(p[L.LEFT_ANKLE], p[L.RIGHT_ANKLE]);
    };
    expect(w(45)).toBeLessThan(w(0));
    expect(w(45)).toBeGreaterThan(w(90));
  });

  it('squat knee angle is foreshortened toward 180 in a front view at moderate flexion (synthetic projection only)', () => {
    const side = F.buildPose('squat', 130, { yawDeg: 90 });
    const front = F.buildPose('squat', 130, { yawDeg: 0 });
    expect(angle(side, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE)).toBeCloseTo(130, 0);
    expect(angle(front, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE)).toBeGreaterThan(170);
  });
});

describe('pose fixtures: sequences', () => {
  it.each(F.ALL_EXERCISE_IDS.filter((id) => id !== 'plank'))('%s: a cycle starts at rest, reaches the extreme and returns to rest', (id) => {
    const d = F.cycleDescriptors(id);
    expect(d[0]).toEqual(F.PROFILES[id].rest);
    expect(d[d.length - 1]).toEqual(F.PROFILES[id].rest);
    expect(d).toContainEqual(F.PROFILES[id].full);
    expect(d).toHaveLength(17); // 1 + 8 out + 8 back, no dwell
  });

  it('ramp includes its end value and excludes its start', () => {
    expect(F.ramp(0, 10, 5)).toEqual([2, 4, 6, 8, 10]);
  });

  it('frames are 33 ms apart by default, from t0 = 1000', () => {
    const f = F.renderFrames('squat', F.holdDescriptor(175, 3));
    expect(f.map((x) => x.tMs)).toEqual([1000, 1033, 1066]);
  });

  it('repetitionFrames concatenates cycles', () => {
    expect(F.repetitionFrames('squat', 3)).toHaveLength(51);
  });

  it('yawAt changes the camera part-way through one sequence', () => {
    const f = F.renderFrames('jumping_jack', F.holdDescriptor({ feetRatio: 1.9, arms: 1 }, 4), { yawAt: (i) => (i < 2 ? 0 : 90) });
    const spread = (fr: F.Frame) => calculateDistance2D(fr.landmarks![L.LEFT_ANKLE], fr.landmarks![L.RIGHT_ANKLE]);
    expect(spread(f[0])).toBeGreaterThan(0.3);
    expect(spread(f[3])).toBeLessThan(0.001);
  });
});

describe('pose fixtures: frame transforms are pure and do what they say', () => {
  const base = () => F.renderFrames('squat', F.holdDescriptor(175, 6));

  it('dropFrames nulls a window, keeps timestamps, and does not mutate its input', () => {
    const b = base();
    const snapshot = JSON.stringify(b);
    const d = F.dropFrames(b, 2, 2);
    expect(d.map((f) => f.landmarks === null)).toEqual([false, false, true, true, false, false]);
    expect(d.map((f) => f.tMs)).toEqual(b.map((f) => f.tMs));
    expect(JSON.stringify(b)).toBe(snapshot);
  });

  it('insertNullGap adds null frames and pushes later timestamps by their duration', () => {
    const b = base();
    const g = F.insertNullGap(b, 2, 3, 33);
    expect(g).toHaveLength(9);
    expect(g.slice(3, 6).every((f) => f.landmarks === null)).toBe(true);
    expect(g[6].tMs).toBe(b[3].tMs + 3 * 33);
  });

  it('insertTimeGap moves timestamps without adding frames', () => {
    const b = base();
    const g = F.insertTimeGap(b, 2, 5000);
    expect(g).toHaveLength(6);
    expect(g[3].tMs).toBe(b[3].tMs + 5000);
    expect(g[2].tMs).toBe(b[2].tMs);
  });

  it('duplicateFrame repeats identical landmarks with later timestamps', () => {
    const b = base();
    const g = F.duplicateFrame(b, 1, 2);
    expect(g).toHaveLength(8);
    expect(g[2].landmarks).toEqual(b[1].landmarks);
    expect(g[3].landmarks).toEqual(b[1].landmarks);
    expect(g[2].tMs).toBe(b[1].tMs + 33);
  });

  it('setVisibility changes only the selected landmarks inside the window', () => {
    const g = F.setVisibility(base(), 1, 2, [L.LEFT_KNEE], 0.1);
    expect(g[0].landmarks![L.LEFT_KNEE].visibility).toBe(0.95);
    expect(g[1].landmarks![L.LEFT_KNEE].visibility).toBe(0.1);
    expect(g[1].landmarks![L.RIGHT_KNEE].visibility).toBe(0.95);
    expect(g[3].landmarks![L.LEFT_KNEE].visibility).toBe(0.95);
  });

  it('shiftX moves every landmark from the given frame on', () => {
    const b = base();
    const g = F.shiftX(b, 3, 0.2);
    expect(g[2].landmarks![0].x).toBe(b[2].landmarks![0].x);
    expect(g[3].landmarks![0].x).toBeCloseTo(b[3].landmarks![0].x + 0.2, 6);
  });

  it('mergeSides takes the left body side from one pose and the right side from the other', () => {
    const merged = F.mergeSides(F.buildPose('squat', 175), F.buildPose('squat', 90));
    expect(angle(merged, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE)).toBeCloseTo(175, 0);
    expect(angle(merged, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE)).toBeCloseTo(90, 0);
  });
});

describe('replay harness: models the LiveMirrorView frame body', () => {
  it('skips null frames (the engine is never called) and reports engine calls', () => {
    const e = createExerciseEngine('squat');
    const frames = F.dropFrames(F.repetitionFrames('squat', 1), 3, 4);
    const r = F.replay(e, frames, { smooth: false });
    expect(r.engineCalls).toBe(frames.length - 4);
    expect(r.results.filter((x) => x === null)).toHaveLength(4);
    expect(r.phases.filter((x) => x === null)).toHaveLength(4);
  });

  it('smooth:true runs frames through LandmarkSmoothingFilter(0.65); smooth:false feeds raw landmarks', () => {
    const seen: number[][] = [[], []];
    const spy = (bucket: number[]) =>
      ({
        exerciseId: 'squat',
        processFrame: (lm: { y: number }[]) => {
          bucket.push(lm[L.LEFT_HIP].y);
          return { movementPhase: 'idle', repCompletedThisFrame: false, repCount: 0, formScoreThisFrame: 0, observations: [], progressPercent: 0 };
        },
        reset() {},
        getRepCount: () => 0,
        setRepCount() {},
      }) as unknown as Parameters<typeof F.replay>[0];
    const frames = F.renderFrames('squat', [175, 90]);
    F.replay(spy(seen[0]), frames, { smooth: false });
    F.replay(spy(seen[1]), frames, { smooth: true });
    expect(seen[0][1]).toBeCloseTo(frames[1].landmarks![L.LEFT_HIP].y, 6);
    const f = new LandmarkSmoothingFilter(0.65);
    f.filter(frames[0].landmarks!);
    expect(seen[1][1]).toBeCloseTo(f.filter(frames[1].landmarks!)[L.LEFT_HIP].y, 6);
    expect(seen[1][1]).not.toBeCloseTo(seen[0][1], 3);
  });

  it('phaseTrail drops skipped frames and collapses repeats', () => {
    expect(F.phaseTrail(['a', 'a', null, 'b', 'b', null, 'a'])).toEqual(['a', 'b', 'a']);
  });
});
