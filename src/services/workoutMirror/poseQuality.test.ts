/**
 * U6-D Phase 3 Stage 1: pose frame validity (poseQuality.ts). Pure-function tests on synthetic frames from the Stage 0 fixtures.
 * These prove the rules are applied as written. They say nothing about real MediaPipe output or real-camera accuracy.
 */
import { describe, it, expect } from 'vitest';
import { MirrorPoint, POSE_LANDMARKS as L, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { createExerciseEngine } from './exerciseEngines';
import * as F from './poseFixtures.testutil';
import {
  REQUIRED_LANDMARKS,
  TRACKING_CONFIG,
  checkLandmark,
  evaluateFrameQuality,
  getLandmarkRequirement,
  resolveTrackingConfig,
  usesSideSelection,
} from './poseQuality';
import { describeProblemParts, describeTracking } from './trackingMessages';

const cfg = resolveTrackingConfig();
const pose = (id: WorkoutMirrorExerciseId, d: F.Descriptor = F.PROFILES[id].rest, o: F.PoseOptions = {}) => F.buildPose(id, d, o);
const withPoint = (frame: MirrorPoint[], idx: number, patch: Partial<MirrorPoint>): MirrorPoint[] =>
  frame.map((p, i) => (i === idx ? { ...p, ...patch } : p));
const withVis = (frame: MirrorPoint[], idx: number[], v: number): MirrorPoint[] => frame.map((p, i) => (idx.includes(i) ? { ...p, visibility: v } : p));

const allRequired = (id: WorkoutMirrorExerciseId): number[] => {
  const r = getLandmarkRequirement(id);
  return r.kind === 'sided' ? [...r.left, ...r.right] : [...r.landmarks];
};

describe('configuration', () => {
  it('keeps every threshold in one documented, frozen object that can be overridden per call', () => {
    expect(Object.isFrozen(TRACKING_CONFIG)).toBe(true);
    expect(TRACKING_CONFIG.minVisibility).toBe(0.5);
    expect(resolveTrackingConfig({ minVisibility: 0.8 }).minVisibility).toBe(0.8);
    expect(resolveTrackingConfig({ minVisibility: 0.8 }).reacquireFrames).toBe(TRACKING_CONFIG.reacquireFrames);
  });

  it('a stricter threshold rejects a frame the default accepts', () => {
    const f = withVis(pose('squat'), allRequired('squat'), 0.7);
    expect(evaluateFrameQuality('squat', f).usable).toBe(true);
    expect(evaluateFrameQuality('squat', f, { minVisibility: 0.8 }).usable).toBe(false);
  });
});

describe('required landmark map', () => {
  it('covers all eight exercise ids and nothing falls through', () => {
    for (const id of F.ALL_EXERCISE_IDS) expect(REQUIRED_LANDMARKS[id]).toBeDefined();
  });

  it('an unknown exercise id uses the squat requirement, like createExerciseEngine does', () => {
    expect(getLandmarkRequirement('nope' as WorkoutMirrorExerciseId)).toBe(REQUIRED_LANDMARKS.squat);
  });

  it.each([
    ['squat', true],
    ['pushup', true],
    ['shoulder_press', true],
    ['bicep_curl', true],
    ['plank', true],
    ['forward_lunge', false],
    ['reverse_lunge', false],
    ['jumping_jack', false],
  ] as Array<[WorkoutMirrorExerciseId, boolean]>)('%s uses one-sided selection: %s', (id, sided) => {
    expect(usesSideSelection(id)).toBe(sided);
  });

  /**
   * Guard against the map drifting from the engines. For every landmark that is NOT listed as required, displacing it by a large
   * amount on EVERY frame must not change the phase sequence or the count. (Optional form-cue joints such as the squat shoulder may change
   * observations or form scores, which is why those are not compared.) If an engine starts reading a joint the map does not list, this fails.
   */
  describe.each(F.ALL_EXERCISE_IDS)('%s: unlisted landmarks never influence phases or count', (id) => {
    const required = new Set(allRequired(id));
    const frames = id === 'plank' ? F.renderFrames(id, F.holdDescriptor(180, 12), { dtMs: 100 }) : F.repetitionFrames(id, 2);
    const baseline = F.replay(createExerciseEngine(id), frames, { smooth: false });

    const unlisted = Array.from({ length: 33 }, (_, i) => i).filter((i) => !required.has(i));
    it.each(unlisted)('landmark %i', (idx) => {
      const displaced = frames.map((fr) => ({
        ...fr,
        landmarks: fr.landmarks!.map((p, i) => (i === idx ? { ...p, x: p.x + 0.2, y: p.y - 0.2 } : p)),
      }));
      const r = F.replay(createExerciseEngine(id), displaced, { smooth: false });
      expect(r.finalRepCount).toBe(baseline.finalRepCount);
      expect(r.phases).toEqual(baseline.phases);
    });
  });
});

describe('checkLandmark', () => {
  const good: MirrorPoint = { x: 0.5, y: 0.5, visibility: 0.9 };

  it('accepts a visible, in-frame point', () => {
    expect(checkLandmark(good, cfg)).toBeNull();
  });

  it('treats an absent point and non-finite coordinates as missing', () => {
    expect(checkLandmark(undefined, cfg)).toBe('missing');
    expect(checkLandmark(null, cfg)).toBe('missing');
    expect(checkLandmark({ x: NaN, y: 0.5, visibility: 1 }, cfg)).toBe('missing');
    expect(checkLandmark({ x: 0.5, y: Infinity, visibility: 1 }, cfg)).toBe('missing');
  });

  it('treats a missing or non-numeric visibility as not visible (one rule everywhere)', () => {
    expect(checkLandmark({ x: 0.5, y: 0.5 }, cfg)).toBe('low_visibility');
    expect(checkLandmark({ x: 0.5, y: 0.5, visibility: NaN }, cfg)).toBe('low_visibility');
    expect(checkLandmark({ x: 0.5, y: 0.5, visibility: undefined }, cfg)).toBe('low_visibility');
  });

  it('is inclusive at the visibility threshold and rejects just below it', () => {
    expect(checkLandmark({ ...good, visibility: 0.5 }, cfg)).toBeNull();
    expect(checkLandmark({ ...good, visibility: 0.4999 }, cfg)).toBe('low_visibility');
  });

  it('rejects points outside the image, with a configurable margin', () => {
    expect(checkLandmark({ ...good, x: -0.01 }, cfg)).toBe('out_of_frame');
    expect(checkLandmark({ ...good, y: 1.01 }, cfg)).toBe('out_of_frame');
    expect(checkLandmark({ ...good, x: 0 }, cfg)).toBeNull();
    expect(checkLandmark({ ...good, x: 1 }, cfg)).toBeNull();
    expect(checkLandmark({ ...good, x: -0.01 }, resolveTrackingConfig({ outOfFrameMargin: 0.05 }))).toBeNull();
  });
});

describe('evaluateFrameQuality', () => {
  it('a null or empty frame is "no pose"', () => {
    expect(evaluateFrameQuality('squat', null)).toMatchObject({ usable: false, problem: 'no_pose' });
    expect(evaluateFrameQuality('squat', [])).toMatchObject({ usable: false, problem: 'no_pose' });
  });

  it.each(F.ALL_EXERCISE_IDS)('%s: a clean, fully visible frame is usable', (id) => {
    expect(evaluateFrameQuality(id, pose(id))).toMatchObject({ usable: true, problem: null, problemJoints: [] });
  });

  it.each(F.ALL_EXERCISE_IDS)('%s: every required landmark hidden is unusable and names the joints', (id) => {
    const f = withVis(pose(id), allRequired(id), 0.05);
    const q = evaluateFrameQuality(id, f);
    expect(q.usable).toBe(false);
    expect(q.problem).toBe('low_visibility');
    expect(q.problemJoints.length).toBeGreaterThan(0);
  });

  it.each(F.ALL_EXERCISE_IDS)('%s: low visibility on an UNRELATED landmark does not reject the frame', (id) => {
    const f = withVis(pose(id), [F.PROFILES[id].irrelevantLandmark], 0);
    expect(evaluateFrameQuality(id, f).usable).toBe(true);
  });

  it('a short landmark array (entries absent) is unusable, not an exception', () => {
    const short = pose('squat').slice(0, 20);
    expect(evaluateFrameQuality('squat', short)).toMatchObject({ usable: false, problem: 'missing_landmarks' });
  });

  it('NaN coordinates on a required landmark are missing, and the problem names the worst cause', () => {
    const f = withPoint(withVis(pose('squat'), [L.LEFT_ANKLE], 0.1), L.LEFT_KNEE, { x: NaN });
    const q = evaluateFrameQuality('squat', withPoint(f, L.RIGHT_KNEE, { y: NaN }));
    expect(q.usable).toBe(false);
    expect(q.problem).toBe('missing_landmarks');
  });

  describe('one-sided exercises', () => {
    it('either side alone is enough, and the complete side is chosen', () => {
      const leftHidden = withVis(pose('squat'), REQUIRED_LANDMARKS.squat.kind === 'sided' ? [...REQUIRED_LANDMARKS.squat.left] : [], 0);
      expect(evaluateFrameQuality('squat', leftHidden)).toMatchObject({ usable: true, side: 'right' });
      const rightHidden = withVis(pose('squat'), REQUIRED_LANDMARKS.squat.kind === 'sided' ? [...REQUIRED_LANDMARKS.squat.right] : [], 0);
      expect(evaluateFrameQuality('squat', rightHidden)).toMatchObject({ usable: true, side: 'left' });
    });

    it('one hidden joint on each side leaves no complete side: unusable, and the hint names the closer side', () => {
      const f = withVis(pose('squat'), [L.LEFT_KNEE, L.RIGHT_ANKLE], 0.1);
      const q = evaluateFrameQuality('squat', f);
      expect(q.usable).toBe(false);
      expect(q.problemJoints).toHaveLength(1);
    });

    it('with no preference, higher mean visibility wins and ties go to the left (as the engines did)', () => {
      const tie = pose('squat');
      expect(evaluateFrameQuality('squat', tie).side).toBe('left');
      const rightMore = withVis(tie, [L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE], 0.99);
      expect(evaluateFrameQuality('squat', rightMore).side).toBe('right');
    });

    it('a preferred side is kept unless the other is better by MORE than the margin', () => {
      const base = pose('squat'); // all 0.95
      const slightlyBetterRight = withVis(base, [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE], 0.95 - cfg.sideSwitchMargin + 0.01);
      expect(evaluateFrameQuality('squat', slightlyBetterRight, undefined, { preferredSide: 'left' }).side).toBe('left');
      const clearlyBetterRight = withVis(base, [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE], 0.95 - cfg.sideSwitchMargin - 0.01);
      expect(evaluateFrameQuality('squat', clearlyBetterRight, undefined, { preferredSide: 'left' }).side).toBe('right');
    });

    it('a required side is the ONLY acceptable side: its loss is unusable even when the other side is perfect', () => {
      const f = withVis(pose('squat'), [L.LEFT_KNEE], 0.1);
      expect(evaluateFrameQuality('squat', f, undefined, { requiredSide: 'right' })).toMatchObject({ usable: true, side: 'right' });
      expect(evaluateFrameQuality('squat', f, undefined, { requiredSide: 'left' })).toMatchObject({
        usable: false,
        problem: 'low_visibility',
        problemJoints: [L.LEFT_KNEE],
      });
    });
  });

  describe('two-sided exercises (lunges, jumping jack)', () => {
    it.each(['forward_lunge', 'reverse_lunge', 'jumping_jack'] as WorkoutMirrorExerciseId[])('%s needs every required landmark', (id) => {
      const need = allRequired(id);
      for (const idx of need) {
        expect(evaluateFrameQuality(id, withVis(pose(id), [idx], 0.1)).usable).toBe(false);
      }
      expect(evaluateFrameQuality(id, pose(id)).side).toBeNull();
    });
  });
});

describe('tracking messages', () => {
  const snap = (over: Partial<Parameters<typeof describeTracking>[0]>) => ({
    status: 'unstable' as const,
    countingActive: false,
    reason: null,
    problemJoints: [],
    side: null,
    reacquire: null,
    ...over,
  });

  it('says nothing during normal tracking', () => {
    expect(describeTracking(snap({ status: 'tracking', countingActive: true }))).toBeNull();
  });

  it('names the parts that need to come back, head to toe', () => {
    expect(describeProblemParts([L.RIGHT_ANKLE, L.LEFT_KNEE])).toBe('knees and ankles');
    expect(describeProblemParts([L.LEFT_WRIST, L.LEFT_SHOULDER, L.LEFT_ELBOW])).toBe('shoulders, elbows and wrists');
    expect(describeProblemParts([])).toBeNull();
  });

  it('separates partly hidden, lost, reacquiring and recovered, and never shows a percentage', () => {
    const partly = describeTracking(snap({ status: 'unstable', reason: 'low_visibility', problemJoints: [L.LEFT_KNEE] }));
    const lost = describeTracking(snap({ status: 'lost', reason: 'no_pose' }));
    const back = describeTracking(snap({ status: 'unstable', reason: 'reacquiring' }));
    const ok = describeTracking(snap({ status: 'recovered', countingActive: true }));
    expect(partly).toEqual({ tone: 'warning', text: 'Pose partly hidden. Counting is paused. Keep your knees in view.' });
    expect(lost?.tone).toBe('danger');
    expect(lost?.text).toContain('Tracking lost');
    expect(back?.text).toContain('Hold your position');
    expect(ok).toEqual({ tone: 'success', text: 'Tracking recovered. Counting resumed.' });
    for (const m of [partly, lost, back, ok]) expect(m?.text).not.toMatch(/%|\d/);
  });

  it('talks about timing, not counting, for a static hold', () => {
    expect(describeTracking(snap({ status: 'lost', reason: 'no_pose' }), true)?.text).toContain('Timing is paused');
  });
});
