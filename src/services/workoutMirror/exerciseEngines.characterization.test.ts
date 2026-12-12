/**
 * U6-D Phase 3, Stage 0: CHARACTERIZATION of the existing exercise engines.
 *
 * READ THIS BEFORE EDITING OR "FIXING" ANY TEST HERE.
 *
 * This file records what the engines DO TODAY, on synthetic landmark sequences (poseFixtures.testutil.ts). It is a safety net
 * for later Phase 3 stages, not a statement of what the product should do. Nothing here proves real-world camera accuracy:
 * the fixtures are clean synthetic geometry, not MediaPipe output, and `replay()` is a model of LiveMirrorView's frame body.
 *
 * Every test title carries one of three labels:
 *
 *   [existing]            What the current implementation does and that is also acceptable. A later stage should keep it.
 *   [known defect F-xx]   What the current implementation does that the Phase 3 audit (F-01..F-08) calls unreliable.
 *                         The assertion pins TODAY'S result so a later stage notices when it changes. It is NOT desired
 *                         behaviour. When a later stage fixes the defect, the stage MUST update or delete the test on purpose
 *                         and say so in its report. Never "fix" the engine to keep one of these green.
 *   [desired F-xx]        `it.todo` entries only (bottom of file): the behaviour a later stage should enforce. They are
 *                         pending specifications, not failing tests. They contain no assertions.
 *
 * STAGE 1 UPDATE (tracking gate). `LiveMirrorView` now puts `TrackingGate` in front of the engine. These tests call the ENGINE
 * directly (F.replay), so their assertions are unchanged and still pass: they describe the engine on its own, which the gate
 * relies on, not the live behaviour. Tests whose defect the gate now closes in production carry the label
 *   [engine-level, gated in Stage 1: F-xx]
 * and the gated behaviour (counts, states, side lock) is asserted in trackingGate.test.ts, which runs the same fixtures through
 * F.replayTracked(). Two [existing] short-interruption tests are labelled the same way because Stage 1 DELIBERATELY changes that
 * behaviour: any interruption now abandons the in-progress repetition (undercount rather than a phantom rep). F-02, F-05..F-08
 * and the plank backwards-timestamp tests are untouched. LungeEngine now holds its lead leg for a cycle (engine-level F-03 change);
 * its Stage 0 tests did not pin the old flip and still pass.
 *
 * Title prefixes follow the Stage 0 brief: characterizes_current_*, documents_*, tracks_existing_*, expected_future_behavior_*.
 *
 * Audit finding map (IRONLOG_U6D_PHASE3_REP_DETECTION_AUDIT_REPORT.md):
 *   F-01 no landmark-confidence gating   F-02 shallow/partial reps counted   F-03 side/lead selection flips frame to frame
 *   F-04 stale phase survives tracking loss / pause / camera change   F-05 plank times without an established pose
 *   F-06 elbow/knee-only engines accept the wrong exercise   F-07 no debounce / minimum duration   F-08 camera angle never validated
 */
import { describe, it, expect } from 'vitest';
import { POSE_LANDMARKS as L, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { LandmarkSmoothingFilter } from './jointGeometry';
import { createExerciseEngine, LungeEngine, PlankEngine, SquatEngine } from './exerciseEngines';
import * as F from './poseFixtures.testutil';

/** Stage 2: phases in which an attempt is under way. After a not-counted movement the engine must NOT be parked in one of these. */
const IN_CYCLE = ['eccentric', 'inflection', 'concentric'];

type RepId = Exclude<WorkoutMirrorExerciseId, 'plank'>;
const REP_IDS = F.REP_EXERCISE_IDS as RepId[];

const run = (id: WorkoutMirrorExerciseId, frames: F.Frame[], opts: F.ReplayOptions = {}) =>
  F.replay(createExerciseEngine(id), frames, opts);

/**
 * Phases a clean full cycle walks through, per engine, read from the source and asserted below. The trailing `starting` is the
 * engine re-arming on the frames after `lockout` (the rest position), which is how it is ready for the next rep.
 */
const CLEAN_TRAIL: Record<RepId, string[]> = {
  squat: ['starting', 'eccentric', 'inflection', 'concentric', 'lockout', 'starting'],
  pushup: ['starting', 'eccentric', 'inflection', 'concentric', 'lockout', 'starting'],
  forward_lunge: ['starting', 'eccentric', 'inflection', 'concentric', 'lockout', 'starting'],
  reverse_lunge: ['starting', 'eccentric', 'inflection', 'concentric', 'lockout', 'starting'],
  shoulder_press: ['starting', 'concentric', 'inflection', 'eccentric', 'lockout', 'starting'],
  bicep_curl: ['starting', 'concentric', 'inflection', 'eccentric', 'lockout', 'starting'],
  jumping_jack: ['starting', 'eccentric', 'inflection', 'concentric', 'lockout', 'starting'],
};

/* ================================================================================================================== */
/* 0. Inventory                                                                                                       */
/* ================================================================================================================== */

describe('0. engine inventory', () => {
  it('documents_supported_engines [existing]: eight exercise ids map to seven classes; unknown ids fall back to SquatEngine', () => {
    const ids = F.ALL_EXERCISE_IDS;
    expect(ids).toHaveLength(8);
    for (const id of ids) expect(createExerciseEngine(id).exerciseId).toBe(id);
    expect(createExerciseEngine('forward_lunge')).toBeInstanceOf(LungeEngine);
    expect(createExerciseEngine('reverse_lunge')).toBeInstanceOf(LungeEngine);
    expect(createExerciseEngine('plank')).toBeInstanceOf(PlankEngine);
    expect(createExerciseEngine('not_an_exercise' as WorkoutMirrorExerciseId)).toBeInstanceOf(SquatEngine);
  });

  it('characterizes_current_lunge_ids [known defect F-06]: forward and reverse lunge share every line, so the same frames give identical results', () => {
    const frames = F.repetitionFrames('forward_lunge', 3);
    const fwd = run('forward_lunge', frames);
    const rev = run('reverse_lunge', frames);
    expect(fwd.finalRepCount).toBe(3);
    expect(rev.finalRepCount).toBe(fwd.finalRepCount);
    expect(rev.phases).toEqual(fwd.phases);
    expect(rev.repFrames).toEqual(fwd.repFrames);
  });

  it('documents_reset_semantics [existing]: reset() clears the count AND the phase, so it cannot abandon one cycle and keep earlier reps', () => {
    const e = createExerciseEngine('squat');
    F.replay(e, F.repetitionFrames('squat', 2), { smooth: false });
    expect(e.getRepCount()).toBe(2);
    e.reset();
    expect(e.getRepCount()).toBe(0);
    expect(e.processFrame(F.buildPose('squat', 175), 5000).movementPhase).toBe('starting');
  });

  it('documents_set_rep_count [existing]: setRepCount clamps at zero (Phase 2 never calls it from Mirror)', () => {
    const e = createExerciseEngine('squat');
    e.setRepCount(-4);
    expect(e.getRepCount()).toBe(0);
    e.setRepCount(5);
    expect(e.getRepCount()).toBe(5);
  });
});

/* ================================================================================================================== */
/* A. Normal movement                                                                                                 */
/* ================================================================================================================== */

describe('A. normal movement (every repetition engine)', () => {
  describe.each(REP_IDS)('%s', (id) => {
    it('characterizes_current_clean_cycle [existing]: one full cycle counts exactly one rep and walks the expected phases', () => {
      const r = run(id, F.repetitionFrames(id, 1), { smooth: false });
      expect(r.finalRepCount).toBe(1);
      expect(r.repFrames).toHaveLength(1);
      expect(F.phaseTrail(r.phases)).toEqual(CLEAN_TRAIL[id]);
    });

    it('characterizes_current_clean_cycle_through_smoothing [existing]: the same cycle still counts one rep through LandmarkSmoothingFilter(0.65)', () => {
      expect(run(id, F.repetitionFrames(id, 1), { smooth: true }).finalRepCount).toBe(1);
    });

    it('characterizes_current_consecutive_cycles [existing]: three back-to-back cycles count three reps, evenly spaced', () => {
      const r = run(id, F.repetitionFrames(id, 3), { smooth: false });
      expect(r.finalRepCount).toBe(3);
      expect(r.repFrames).toHaveLength(3);
      expect(r.repFrames[1] - r.repFrames[0]).toBe(17);
      expect(r.repFrames[2] - r.repFrames[1]).toBe(17);
      expect(r.last?.repCount).toBe(3);
    });

    it('characterizes_current_starting_position [existing]: holding the start position arms the engine but never counts', () => {
      const r = run(id, F.renderFrames(id, F.holdDescriptor(F.PROFILES[id].rest, 40)), { smooth: false });
      expect(r.finalRepCount).toBe(0);
      expect(r.lastPhase).toBe('starting');
    });

    it('characterizes_current_rep_timing [existing]: the rep is credited on the frame the movement returns past the completion threshold', () => {
      const r = run(id, F.repetitionFrames(id, 1), { smooth: false });
      // 17 frames per cycle; the count lands near the end of the return ramp, before the final rest frame for most engines.
      expect(r.repFrames[0]).toBeGreaterThan(8);
      expect(r.repFrames[0]).toBeLessThanOrEqual(16);
    });
  });

  describe('completion threshold, per angle-based engine', () => {
    // Where the return leg stops. `short` is on the wrong side of the threshold, `past` on the right side, each by ~5 degrees.
    const cases: Array<{ id: RepId; threshold: string; short: number; past: number }> = [
      { id: 'squat', threshold: 'knee >= 155', short: 150, past: 160 },
      { id: 'pushup', threshold: 'elbow >= 150', short: 144, past: 156 },
      { id: 'forward_lunge', threshold: 'lead knee >= 150', short: 144, past: 156 },
      { id: 'reverse_lunge', threshold: 'lead knee >= 150', short: 144, past: 156 },
      { id: 'bicep_curl', threshold: 'elbow >= 142', short: 136, past: 148 },
      { id: 'shoulder_press', threshold: 'elbow <= 102 (return to rack)', short: 108, past: 96 },
    ];
    it.each(cases)('documents_completion_threshold [existing]: $id counts when it returns past $threshold, not before', ({ id, short, past }) => {
      const p = F.PROFILES[id];
      const path = (end: number) => [p.rest, ...F.ramp(p.rest, p.full, 8), ...F.ramp(p.full, end, 8)];
      expect(run(id, F.renderFrames(id, path(short)), { smooth: false }).finalRepCount).toBe(0);
      expect(run(id, F.renderFrames(id, path(past)), { smooth: false }).finalRepCount).toBe(1);
    });

    it('documents_completion_threshold [existing]: jumping_jack counts when feet close to <= 1.3 shoulder widths with wrists below shoulders', () => {
      const open = F.PROFILES.jumping_jack.full as F.JackState;
      const path = (ratio: number) => [F.PROFILES.jumping_jack.rest, ...F.ramp(F.PROFILES.jumping_jack.rest, open, 8), ...F.ramp(open, { feetRatio: ratio, arms: 0 }, 8)];
      expect(run('jumping_jack', F.renderFrames('jumping_jack', path(1.5)), { smooth: false }).finalRepCount).toBe(0);
      expect(run('jumping_jack', F.renderFrames('jumping_jack', path(1.1)), { smooth: false }).finalRepCount).toBe(1);
    });
  });
});

/* ================================================================================================================== */
/* B. Incomplete movement                                                                                             */
/* ================================================================================================================== */

describe('B. incomplete movement', () => {
  /**
   * `counted`: the shallowest extreme (per engine) that STILL counts a rep today, vs the engine's own target.
   * `stuck`: an extreme that is shallower again, which is not counted and leaves the machine mid-cycle.
   */
  const SHALLOW: Record<RepId, { counted: F.Descriptor; target: string; stuck: F.Descriptor; stuckPhase: string }> = {
    squat: { counted: 125, target: 'knee <= 98', stuck: 140, stuckPhase: 'eccentric' },
    pushup: { counted: 120, target: 'elbow <= 92', stuck: 136, stuckPhase: 'eccentric' },
    forward_lunge: { counted: 125, target: 'lead knee <= 98', stuck: 136, stuckPhase: 'eccentric' },
    reverse_lunge: { counted: 125, target: 'lead knee <= 98', stuck: 136, stuckPhase: 'eccentric' },
    bicep_curl: { counted: 100, target: 'elbow <= 60', stuck: 120, stuckPhase: 'concentric' },
    shoulder_press: { counted: 130, target: 'elbow >= 162', stuck: 150, stuckPhase: 'concentric' },
    jumping_jack: { counted: { feetRatio: 1.45, arms: 0 }, target: 'arms overhead and feet >= 1.6', stuck: { feetRatio: 1.9, arms: 0 }, stuckPhase: 'eccentric' },
  };

  describe.each(REP_IDS)('%s', (id) => {
    it('characterizes_stage2_shallow_range_not_counted [fixed in Stage 2, was known defect F-02]: a clearly incomplete range of motion is NOT counted', () => {
      const r = run(id, F.renderFrames(id, F.cycleDescriptors(id, { extreme: SHALLOW[id].counted })), { smooth: false });
      expect(r.finalRepCount).toBe(0);
      expect(IN_CYCLE).not.toContain(r.lastPhase);
    });

    it('characterizes_stage2_shallower_movement_not_parked [changed in Stage 2]: a still shallower movement is not counted and no longer leaves the machine mid-cycle', () => {
      const r = run(id, F.renderFrames(id, F.cycleDescriptors(id, { extreme: SHALLOW[id].stuck })), { smooth: false });
      expect(r.finalRepCount).toBe(0);
      // Before Stage 2 this parked the engine in SHALLOW[id].stuckPhase (a silently discarded attempt). It now re-arms at the start posture.
      expect(IN_CYCLE).not.toContain(r.lastPhase);
    });

    it('characterizes_current_stuck_phase_recovery [existing]: after a not-counted partial movement, the next full rep still counts exactly one', () => {
      const d = [...F.cycleDescriptors(id, { extreme: SHALLOW[id].stuck }), ...F.cycleDescriptors(id)];
      expect(run(id, F.renderFrames(id, d), { smooth: false }).finalRepCount).toBe(1);
    });

    it('characterizes_stage2_partial_then_valid [fixed in Stage 2, was known defect F-02]: a partial attempt followed by a full rep gives exactly one rep (the full one)', () => {
      const d = [...F.cycleDescriptors(id, { extreme: SHALLOW[id].counted }), ...F.cycleDescriptors(id)];
      expect(run(id, F.renderFrames(id, d), { smooth: false }).finalRepCount).toBe(1);
    });

    it('characterizes_current_never_completes [existing]: movement that goes to the extreme and stays there never counts', () => {
      const p = F.PROFILES[id];
      const d = [p.rest, ...F.ramp(p.rest, p.full, 8), ...F.holdDescriptor(p.full, 40)];
      const r = run(id, F.renderFrames(id, d), { smooth: false });
      expect(r.finalRepCount).toBe(0);
      expect(r.lastPhase).toBe('inflection');
    });
  });

  it('characterizes_current_reversal_before_depth [existing]: reversing before the depth is reached, then going all the way down, counts one rep', () => {
    const d: F.Descriptor[] = [175, ...F.ramp(175, 140, 5), ...F.ramp(140, 165, 3), ...F.ramp(165, 90, 8), ...F.ramp(90, 175, 8)];
    expect(run('squat', F.renderFrames('squat', d), { smooth: false }).finalRepCount).toBe(1);
  });

  it('characterizes_stage2_partial_press [fixed in Stage 2, was known defect F-02]: a press that never nears lockout is not counted, and one that stalls between 145 and 162 no longer sticks in concentric', () => {
    const r130 = run('shoulder_press', F.renderFrames('shoulder_press', F.cycleDescriptors('shoulder_press', { extreme: 130 })), { smooth: false });
    expect(r130.finalRepCount).toBe(0);
    const r150 = run('shoulder_press', F.renderFrames('shoulder_press', F.cycleDescriptors('shoulder_press', { extreme: 150 })), { smooth: false });
    expect(r150.finalRepCount).toBe(0);
    expect(IN_CYCLE).not.toContain(r150.lastPhase);
  });

  it('characterizes_stage2_jack_without_arms [fixed in Stage 2, was known defect F-02/F-06]: feet-only movement with arms never raised is not counted', () => {
    const feetOnly = F.cycleDescriptors('jumping_jack', { extreme: { feetRatio: 1.45, arms: 0 } });
    expect(run('jumping_jack', F.renderFrames('jumping_jack', feetOnly), { smooth: false }).finalRepCount).toBe(0);
  });

  it('characterizes_stage2_jack_wide_feet_arms_down [changed in Stage 2]: wide feet with arms down is not counted and no longer sticks in the opening phase', () => {
    const r = run('jumping_jack', F.renderFrames('jumping_jack', F.cycleDescriptors('jumping_jack', { extreme: { feetRatio: 1.9, arms: 0 } })), { smooth: false });
    expect(r.finalRepCount).toBe(0);
    expect(IN_CYCLE).not.toContain(r.lastPhase);
  });

  it('characterizes_current_lunge_rear_leg_bent [existing]: a lunge whose rear leg is bent at rest never arms the engine, so nothing is counted', () => {
    const r = run('forward_lunge', F.renderFrames('forward_lunge', F.cycleDescriptors('forward_lunge'), { rearKneeAngle: 130 }), { smooth: false });
    expect(r.finalRepCount).toBe(0);
    expect(r.lastPhase).toBe('idle');
  });

  it('characterizes_current_lunge_alternating_legs [existing]: left-lead then right-lead lunges count two reps and report the lead side', () => {
    const left = F.renderFrames('forward_lunge', F.cycleDescriptors('forward_lunge'), { leadSide: 'left' });
    const right = F.renderFrames('forward_lunge', F.cycleDescriptors('forward_lunge'), { leadSide: 'right', t0: 1000 + 17 * 33 });
    const e = createExerciseEngine('forward_lunge');
    const rl = F.replay(e, left, { smooth: false });
    expect(rl.finalRepCount).toBe(1);
    const at = (fr: F.Frame[], i: number) => F.replay(createExerciseEngine('forward_lunge'), fr.slice(0, i + 1), { smooth: false }).last?.debugMetrics?.leadSide;
    expect(at(left, 8)).toBe('left');
    expect(at(right, 8)).toBe('right');
    expect(F.replay(e, right, { smooth: false }).finalRepCount).toBe(2);
  });
});

/* ================================================================================================================== */
/* C. Landmark quality                                                                                                */
/* ================================================================================================================== */

describe('C. landmark quality', () => {
  describe.each(REP_IDS)('%s', (id) => {
    const profile = F.PROFILES[id];
    const base = () => F.repetitionFrames(id, 2);

    it('characterizes_current_all_visible [existing]: all required landmarks visible counts every rep', () => {
      expect(run(id, base(), { smooth: false }).finalRepCount).toBe(2);
    });

    it('documents_missing_landmark_behavior_low_visibility [engine-level, gated in Stage 1: F-01]: required landmarks at visibility 0.1 (and 0) for the whole set are still counted', () => {
      for (const vis of [0.1, 0]) {
        const f = F.setVisibility(base(), 0, 34, profile.requiredLandmarks, vis);
        expect(run(id, f, { smooth: false }).finalRepCount).toBe(2);
      }
    });

    it('documents_irrelevant_landmark_missing [existing]: hiding a landmark the engine never reads changes nothing', () => {
      const f = F.setVisibility(base(), 0, 34, [profile.irrelevantLandmark], 0);
      expect(run(id, f, { smooth: false }).finalRepCount).toBe(2);
    });

    it('documents_one_required_landmark_hidden [engine-level, gated in Stage 1: F-01]: one required landmark at visibility 0 does not stop counting (no gating; side engines just pick the other side)', () => {
      const f = F.setVisibility(base(), 0, 34, [profile.requiredLandmarks[1]], 0);
      expect(run(id, f, { smooth: false }).finalRepCount).toBe(2);
    });

    it('characterizes_current_fluctuating_confidence [existing]: confidence jumping between 0.2 and 0.95 on every landmark does not change the count when both sides agree', () => {
      const rnd = F.seededRandom(3);
      const f = base().map((fr) => ({ ...fr, landmarks: fr.landmarks!.map((p) => ({ ...p, visibility: 0.2 + rnd() * 0.75 })) }));
      expect(run(id, f, { smooth: false }).finalRepCount).toBe(2);
    });

    it('documents_no_landmarks_detected [existing]: a set with no person detected never calls the engine and counts nothing', () => {
      const f = base().map((fr) => ({ ...fr, landmarks: null }));
      const r = run(id, f);
      expect(r.engineCalls).toBe(0);
      expect(r.finalRepCount).toBe(0);
      expect(r.lastPhase).toBeUndefined();
    });
  });

  it.each(F.ALL_EXERCISE_IDS)('documents_unreachable_missing_landmark_guard [existing]: %s given an empty array returns idle with a fabricated form score of 80 and no state change', (id) => {
    // detectForVideo returns null or a full 33-landmark array, never []. These early returns are unreachable from LiveMirrorView.
    const e = createExerciseEngine(id);
    const r = e.processFrame([], 100);
    expect(r.movementPhase).toBe('idle');
    expect(r.repCompletedThisFrame).toBe(false);
    expect(r.repCount).toBe(0);
    expect(r.formScoreThisFrame).toBe(80);
  });

  it('documents_hidden_joint_with_wandering_coordinates [engine-level, gated in Stage 1: F-01]: a motionless person with a low-visibility knee that the model places in alternating spots is counted as doing squats', () => {
    const still = F.renderFrames('squat', F.holdDescriptor(175, 40));
    const wander = still.map((fr, i) => ({
      ...fr,
      landmarks: fr.landmarks!.map((p, idx) =>
        idx === L.LEFT_KNEE || idx === L.RIGHT_KNEE ? { ...p, visibility: 0.2, x: p.x + (i % 2 === 0 ? 0.15 : 0) } : p
      ),
    }));
    expect(run('squat', still, { smooth: false }).finalRepCount).toBe(0);
    // Stage 2: this wander (angle ~108 vs 175) never reaches the squat's bottom phase (<= 98), so the engine alone no longer counts it.
    // That is incidental, not protection: a wander that does reach the bottom would still be counted by the engine alone. The tracking
    // gate (visibility 0.2 < 0.5) is what keeps wandering low-visibility landmarks out, as in Stage 1.
    expect(run('squat', wander, { smooth: false }).finalRepCount).toBe(0);
    expect(run('squat', wander, { smooth: true }).finalRepCount).toBe(0);
  });

  it('documents_visibility_used_only_to_pick_a_side [existing]: with asymmetric limbs, the engine reads the side with the larger visibility sum and ties go to the left', () => {
    const merged = F.mergeSides(F.buildPose('squat', 175), F.buildPose('squat', 100));
    const tie = new SquatEngine().processFrame(merged, 100);
    expect(tie.currentAngle).toBe(175); // left
    const rightMore = merged.map((p, i) => (i >= 11 && i % 2 === 0 ? { ...p, visibility: 0.99 } : p));
    expect(new SquatEngine().processFrame(rightMore, 100).currentAngle).toBe(100); // right
  });
});

/* ================================================================================================================== */
/* D. Tracking interruptions                                                                                          */
/* ================================================================================================================== */

describe('D. tracking interruptions', () => {
  /** A squat set up to the bottom, then standing. `bottomIndex` is the last frame at the bottom. */
  const squatToBottomThenStand = () => {
    const d: F.Descriptor[] = [175, ...F.ramp(175, 90, 8), 90, 90, ...F.holdDescriptor(175, 5)];
    return { frames: F.renderFrames('squat', d), bottomIndex: 10 };
  };

  it('characterizes_current_one_frame_interruption [existing, engine-level only: Stage 1 deliberately abandons the rep, see trackingGate.test.ts]: a single dropped frame mid-descent does not change the count', () => {
    const f = F.dropFrames(F.repetitionFrames('squat', 1), 4, 1);
    const r = run('squat', f, { smooth: false });
    expect(r.engineCalls).toBe(16);
    expect(r.finalRepCount).toBe(1);
  });

  it('characterizes_short_interruption [engine-level only; changed in Stage 2: Stage 1 abandons the rep anyway, see trackingGate.test.ts]: three dropped frames that contain the bottom of the squat leave an attempt that never reached the bottom, so it is not counted', () => {
    const f = F.dropFrames(F.repetitionFrames('squat', 1), 6, 3);
    // Frames 6-8 hold the deepest poses (the 90 degree bottom is frame 8). Without them the engine saw 101 degrees at best.
    expect(run('squat', f, { smooth: false }).finalRepCount).toBe(0);
    // Dropping frames that do NOT contain the bottom leaves a complete attempt for the engine alone to count.
    const g = F.dropFrames(F.repetitionFrames('squat', 1), 3, 2);
    expect(run('squat', g, { smooth: false }).finalRepCount).toBe(1);
  });

  it('documents_long_interruption_mid_rep [engine-level, gated in Stage 1: F-04]: the phase survives a 5 second dropout, and the rep is credited from stale bottom state', () => {
    const { frames, bottomIndex } = squatToBottomThenStand();
    const gapped = F.insertNullGap(frames, bottomIndex, 150);
    const r = run('squat', gapped, { smooth: false });
    expect(r.engineCalls).toBe(frames.length); // the engine never hears about the 150 lost frames
    expect(r.finalRepCount).toBe(1); // the engine saw: bottom ... (nothing) ... standing
    expect(r.repFrames).toHaveLength(1);
  });

  it('documents_interruption_length_is_ignored [engine-level, gated in Stage 1: F-04]: 1 lost frame and 150 lost frames give identical counts and phase trails', () => {
    const { frames, bottomIndex } = squatToBottomThenStand();
    const short = run('squat', F.insertNullGap(frames, bottomIndex, 1), { smooth: false });
    const long = run('squat', F.insertNullGap(frames, bottomIndex, 150), { smooth: false });
    expect(long.finalRepCount).toBe(short.finalRepCount);
    expect(F.phaseTrail(long.phases)).toEqual(F.phaseTrail(short.phases));
  });

  it('documents_pause_or_stall_without_null_frames [engine-level, gated in Stage 1: F-04]: a 5 second timestamp gap (what a Pause looks like to the engine) does not stop the rep being credited', () => {
    const { frames, bottomIndex } = squatToBottomThenStand();
    const r = run('squat', F.insertTimeGap(frames, bottomIndex, 5000), { smooth: false });
    expect(r.finalRepCount).toBe(1);
  });

  it('documents_loss_between_reps_restored_in_same_position [existing]: tracking lost while standing between reps and restored in the same place continues counting', () => {
    const two = F.repetitionFrames('squat', 2);
    const gapped = F.insertNullGap(two, 16, 60); // frame 16 is the last frame of rep 1 (standing)
    expect(run('squat', gapped, { smooth: false }).finalRepCount).toBe(2);
  });

  it('documents_restored_in_different_position [existing]: the engine reads angles, so a whole-body shift after the gap does not matter', () => {
    const { frames, bottomIndex } = squatToBottomThenStand();
    const gapped = F.shiftX(F.insertNullGap(frames, bottomIndex, 30), bottomIndex + 31, 0.3);
    expect(run('squat', gapped, { smooth: false }).finalRepCount).toBe(1);
  });

  it('documents_restored_after_camera_orientation_change [engine-level, gated in Stage 1: F-04; known defect F-08 unchanged]: bottom in side view, tracking lost, standing seen from the front: the rep is credited', () => {
    const { bottomIndex } = squatToBottomThenStand();
    const rendered = F.renderFrames(
      'squat',
      [175, ...F.ramp(175, 90, 8), 90, 90, ...F.holdDescriptor(175, 5)],
      { yawAt: (i) => (i > bottomIndex ? 0 : 90) }
    );
    const gapped = F.insertNullGap(rendered, bottomIndex, 60);
    expect(run('squat', gapped, { smooth: false }).finalRepCount).toBe(1);
  });

  it('tracks_existing_filter_state_across_gaps [engine-level, gated in Stage 1: F-04]: LandmarkSmoothingFilter keeps its state through skipped frames, so the first frame after a gap is 35% old pose', () => {
    // LiveMirrorView never calls filterRef.current.reset(): not on a null frame, not on Pause, not on a camera switch.
    const bottom = F.buildPose('squat', 90);
    const stand = F.buildPose('squat', 175);
    const f = new LandmarkSmoothingFilter(0.65);
    f.filter(bottom);
    // ...any number of null frames: the loop does not touch the filter...
    const firstAfterGap = f.filter(stand);
    expect(firstAfterGap[L.LEFT_HIP].y).toBeCloseTo(0.65 * stand[L.LEFT_HIP].y + 0.35 * bottom[L.LEFT_HIP].y, 5);
    expect(firstAfterGap[L.LEFT_HIP].y).not.toBeCloseTo(stand[L.LEFT_HIP].y, 2);
  });

  it('documents_completed_reps_survive_a_gap [existing]: reps counted before a dropout are kept', () => {
    const two = F.repetitionFrames('squat', 2);
    const r = run('squat', F.insertNullGap(two, 16, 200), { smooth: false });
    expect(r.finalRepCount).toBe(2);
    expect(r.results.filter((x) => x === null)).toHaveLength(200);
  });
});

/* ================================================================================================================== */
/* E. Noisy movement                                                                                                  */
/* ================================================================================================================== */

describe('E. noisy movement', () => {
  describe.each(REP_IDS)('%s', (id) => {
    it('characterizes_current_small_jitter [existing; fixture changed in Stage 2]: +/-0.004 landmark jitter over three reps keeps the count at three, raw and smoothed', () => {
      // Stage 2: the fixture now pauses 2 frames (66 ms) at the extreme. Without it a rep turns around in a single frame, and the
      // smoothing filter (alpha 0.65) can pull a fast push-up's smoothed peak a few degrees short of the engine's 92 degree bottom
      // (seen: 93). A real repetition does not reverse in one frame. See the Stage 2 tests for what such a rep is reported as.
      const noisy = F.addJitter(F.repetitionFrames(id, 3, { dwell: 2 }), 0.004, 7);
      expect(run(id, noisy, { smooth: false }).finalRepCount).toBe(3);
      expect(run(id, noisy, { smooth: true }).finalRepCount).toBe(3);
    });

    it('characterizes_current_single_frame_glitch [known defect F-07; lunge changed in Stage 2]: one frame of full-range pose inside a still sequence is counted as a rep', () => {
      const p = F.PROFILES[id];
      const still = F.renderFrames(id, F.holdDescriptor(p.rest, 12));
      const full = F.buildPose(id, p.full);
      for (const frames of [1, 2]) {
        let g = still;
        for (let k = 0; k < frames; k++) g = F.spliceFrame(g, 5 + k, full);
        // The lunge engine always leaves the start posture through 'eccentric' and checks the bottom only on the NEXT frame, so a
        // ONE-frame spike never reaches its bottom phase and is not counted (it is reported as an incomplete attempt). Two frames are.
        // That is the lunge's existing phase order, not a minimum-duration rule: F-07 remains open for every other engine.
        const expected = (id === 'forward_lunge' || id === 'reverse_lunge') && frames === 1 ? 0 : 1;
        expect(run(id, g, { smooth: false }).finalRepCount).toBe(expected);
      }
    });

    it('characterizes_current_duplicate_frames [existing]: twenty duplicated frames at the bottom of a rep do not add or remove a count', () => {
      const f = F.duplicateFrame(F.repetitionFrames(id, 1), 8, 20);
      expect(run(id, f, { smooth: false }).finalRepCount).toBe(1);
    });

    it('characterizes_current_out_of_order_timestamps [existing]: repetition counting ignores timestamps, so reordered times change nothing', () => {
      const f = F.repetitionFrames(id, 2).map((fr, i) => ({ ...fr, tMs: i % 2 === 0 ? 100000 - i * 33 : fr.tMs }));
      expect(run(id, f, { smooth: false }).finalRepCount).toBe(2);
    });
  });

  it('characterizes_glitch_through_smoothing [known defect F-07; one-frame case changed in Stage 2]: EMA alpha 0.65 damps a 1 frame squat glitch below the bottom phase, but a 2 to 3 frame one still counts', () => {
    const still = F.renderFrames('squat', F.holdDescriptor(175, 12));
    const bottom = F.buildPose('squat', 90);
    for (const n of [1, 2, 3]) {
      let g = still;
      for (let k = 0; k < n; k++) g = F.spliceFrame(g, 5 + k, bottom);
      const r = run('squat', g, { smooth: true });
      // One frame: the smoothed knee peaks at 117, never reaches 98, so it is reported as an incomplete attempt and NOT counted
      // (before Stage 2 it was credited as a shallow rep). Two and three frames (66 to 99 ms) still reach 98 and count: this is
      // damping by the filter, not a minimum-duration rule, so F-07 stays open.
      expect(r.finalRepCount).toBe(n === 1 ? 0 : 1);
    }
  });

  it('characterizes_current_larger_jitter [existing]: +/-0.02 jitter on a squat set still counts three reps', () => {
    const noisy = F.addJitter(F.repetitionFrames('squat', 3), 0.02, 7);
    expect(run('squat', noisy, { smooth: false }).finalRepCount).toBe(3);
    expect(run('squat', noisy, { smooth: true }).finalRepCount).toBe(3);
  });

  it('characterizes_oscillation_at_start_threshold [changed in Stage 2]: wobbling between 140 and 150 degrees never counts, and no longer parks the machine in eccentric', () => {
    const osc: F.Descriptor[] = [175, 140, 148, 142, 149, 141, 150, 140, 148, 142, 150];
    const r = run('squat', F.renderFrames('squat', osc), { smooth: false });
    expect(r.finalRepCount).toBe(0);
    // The wobble never gets below the meaningful-depth line (135), so it is not an attempt. Stage 0 recorded 'eccentric' here; the
    // engine now re-arms at the start posture. It produces no incomplete-attempt message either (see the Stage 2 tests).
    expect(r.lastPhase).toBe('starting');
    expect(r.results.every((x) => x === null || x.attempt === undefined)).toBe(true);
  });

  it('characterizes_current_oscillation_at_lockout_threshold [existing]: wobbling across the 155 lockout line after a real bottom counts once, not once per crossing', () => {
    const osc: F.Descriptor[] = [175, 120, 100, 96, 100, 96, 100, 96, 150, 158, 150, 158, 150, 158];
    const r = run('squat', F.renderFrames('squat', osc), { smooth: false });
    expect(r.finalRepCount).toBe(1);
    expect(r.repFrames).toHaveLength(1);
  });

  it('documents_no_minimum_cycle_time [known defect F-07]: a full squat cycle in five frames (165 ms) is counted', () => {
    const fast: F.Descriptor[] = [175, 120, 90, 120, 175];
    const r = run('squat', F.renderFrames('squat', fast), { smooth: false });
    expect(r.finalRepCount).toBe(1);
  });
});

/* ================================================================================================================== */
/* F. Camera orientation                                                                                              */
/* ================================================================================================================== */

describe('F. camera orientation (synthetic projection only; the real effect on MediaPipe output is a [DEVICE] question)', () => {
  it('characterizes_current_press_in_front_and_side_view [known defect F-08]: the press counts from the front and never arms from the side', () => {
    const front = run('shoulder_press', F.repetitionFrames('shoulder_press', 2, {}, { yawDeg: 0 }), { smooth: false });
    const side = run('shoulder_press', F.repetitionFrames('shoulder_press', 2, {}, { yawDeg: 90 }), { smooth: false });
    expect(front.finalRepCount).toBe(2);
    expect(side.finalRepCount).toBe(0);
    expect(side.lastPhase).toBe('idle');
  });

  it('characterizes_current_jack_in_front_and_side_view [known defect F-08]: jumping jacks count from the front and never from the side (ankle distance collapses to 0)', () => {
    const front = run('jumping_jack', F.repetitionFrames('jumping_jack', 2, {}, { yawDeg: 0 }), { smooth: false });
    const side = run('jumping_jack', F.repetitionFrames('jumping_jack', 2, {}, { yawDeg: 90 }), { smooth: false });
    expect(front.finalRepCount).toBe(2);
    expect(side.finalRepCount).toBe(0);
  });

  it('characterizes_current_squat_foreshortening [existing]: the 2D knee angle in a front view stays near 180 at moderate flexion, so mid-range depth is invisible to the engine', () => {
    const e = new SquatEngine();
    const front = e.processFrame(F.buildPose('squat', 130, { yawDeg: 0 }), 100);
    expect(front.currentAngle).toBeGreaterThan(170);
    const side = new SquatEngine().processFrame(F.buildPose('squat', 130, { yawDeg: 90 }), 100);
    expect(side.currentAngle).toBe(130);
  });

  it('tracks_existing_front_to_side_transition [known defect F-08/F-04]: a press rep started in the front view is never completed after the camera turns to the side', () => {
    // Press up to lockout from the front, then the user turns: the side view reads ~180 at every pose, so "return to rack" never happens.
    const d = F.cycleDescriptors('shoulder_press');
    const peakIndex = 8;
    const f = F.renderFrames('shoulder_press', [...d, ...d], { yawAt: (i) => (i <= peakIndex ? 0 : 90) });
    const r = run('shoulder_press', f, { smooth: false });
    expect(r.finalRepCount).toBe(0);
    expect(r.lastPhase).toBe('inflection');
  });

  it('tracks_existing_side_to_front_transition [existing]: a press set that begins side-on counts nothing until the camera is in front, then counts normally', () => {
    const d = F.cycleDescriptors('shoulder_press');
    const f = F.renderFrames('shoulder_press', [...d, ...d], { yawAt: (i) => (i < 17 ? 90 : 0) });
    const r = run('shoulder_press', f, { smooth: false });
    expect(r.finalRepCount).toBe(1);
    expect(r.repFrames[0]).toBeGreaterThanOrEqual(17);
  });

  it('tracks_existing_jack_orientation_transition [known defect F-08]: front-view reps are counted, then side-on reps are silently dropped', () => {
    const d = F.cycleDescriptors('jumping_jack');
    const f = F.renderFrames('jumping_jack', [...d, ...d, ...d], { yawAt: (i) => (i < 34 ? 0 : 90) });
    expect(run('jumping_jack', f, { smooth: false }).finalRepCount).toBe(2);
  });

  it('tracks_existing_side_switch_behavior [existing]: when both legs agree, which side the engine reads does not matter even if visibility changes mid-rep', () => {
    const f = F.renderFrames('squat', F.cycleDescriptors('squat'), {
      optionsAt: (i) =>
        i < 8
          ? { visibilityOverrides: Object.fromEntries([L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE].map((k) => [k, 0.5])) }
          : { visibilityOverrides: Object.fromEntries([L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE].map((k) => [k, 0.5])) },
    });
    const r = run('squat', f, { smooth: false });
    expect(r.finalRepCount).toBe(1);
  });

  it('tracks_existing_side_switch_behavior [engine-level, gated in Stage 1: F-03]: with limbs that disagree, alternating which side looks more visible produces reps on a motionless person', () => {
    const merged = F.mergeSides(F.buildPose('squat', 175), F.buildPose('squat', 90));
    const frame = (i: number, alternate: boolean): F.Frame => ({
      tMs: 1000 + i * 33,
      landmarks: merged.map((p, idx) => {
        if (idx < 11) return p;
        const isLeft = idx % 2 === 1;
        const leftDominant = alternate ? i % 2 === 0 : true;
        return { ...p, visibility: isLeft === leftDominant ? 0.95 : 0.9 };
      }),
    });
    const steady = Array.from({ length: 20 }, (_, i) => frame(i, false));
    const flipping = Array.from({ length: 20 }, (_, i) => frame(i, true));
    expect(run('squat', steady, { smooth: false }).finalRepCount).toBe(0);
    expect(run('squat', flipping, { smooth: false }).finalRepCount).toBe(5);
  });

  it('tracks_existing_side_switch_behavior [engine-level, gated in Stage 1: F-03]: the same flip on a curl (two different elbows, one still arm) is also counted', () => {
    const merged = F.mergeSides(F.buildPose('bicep_curl', 170), F.buildPose('bicep_curl', 45));
    const frames: F.Frame[] = Array.from({ length: 20 }, (_, i) => ({
      tMs: 1000 + i * 33,
      landmarks: merged.map((p, idx) => (idx < 11 ? p : { ...p, visibility: (idx % 2 === 1) === (i % 2 === 0) ? 0.95 : 0.9 })),
    }));
    expect(run('bicep_curl', frames, { smooth: false }).finalRepCount).toBeGreaterThanOrEqual(3);
  });
});

/* ================================================================================================================== */
/* G. Static hold (plank)                                                                                             */
/* ================================================================================================================== */

describe('G. static hold (plank)', () => {
  /** 100 ms between frames keeps the arithmetic readable; the engine caps one step at 200 ms. */
  const hold = (n: number, angle = 180, extra: F.RenderOptions = {}) => F.renderFrames('plank', F.holdDescriptor(angle, n), { dtMs: 100, ...extra });
  const plank = (frames: F.Frame[]) => {
    const r = F.replay(new PlankEngine(), frames, { smooth: false });
    return { r, good: r.last?.goodFormDurationSec, total: r.last?.activeDurationSec, phase: r.lastPhase };
  };

  it('characterizes_current_valid_plank [existing]: a straight, level plank accrues good-form and total time and reports the hold phase', () => {
    const { good, total, phase } = plank(hold(100));
    expect(phase).toBe('hold');
    expect(good).toBe(9); // 99 steps of 100 ms; the first frame only starts the clock
    expect(total).toBe(9);
  });

  it('documents_plank_count_is_seconds [existing]: getRepCount() of the plank engine returns good-form SECONDS, which Mirror stores as holdSeconds with detectedReps 0 (Phase 2)', () => {
    const e = new PlankEngine();
    F.replay(e, hold(100), { smooth: false });
    expect(e.getRepCount()).toBe(9);
    const r = e.processFrame(F.buildPose('plank', 180), 100000);
    expect(r.repCompletedThisFrame).toBe(false);
  });

  it('documents_invalid_starting_pose_sag [existing]: a sagging start accrues total time but no good-form time and reports breakdown', () => {
    const { good, total, phase } = plank(hold(100, 140));
    expect(phase).toBe('breakdown');
    expect(good).toBe(0);
    expect(total).toBe(9);
  });

  it('documents_invalid_starting_pose_standing [known defect F-05]: a person standing upright in front of the camera is credited good-form plank seconds', () => {
    const upright = hold(100, 180, { plankOrientation: 'upright' });
    const { good, total, phase } = plank(upright);
    expect(phase).toBe('hold');
    expect(good).toBe(9);
    expect(total).toBe(9);
  });

  it('documents_timer_starts_on_first_frame [known defect F-05]: there is no "pose established" condition; the first analysed frame starts the clock', () => {
    const e = new PlankEngine();
    const first = e.processFrame(F.buildPose('plank', 180), 5000);
    expect(first.activeDurationSec).toBe(0);
    const second = e.processFrame(F.buildPose('plank', 180), 5100);
    expect(second.movementPhase).toBe('hold');
    expect(second.formScoreThisFrame).toBe(100);
  });

  it('documents_pose_becoming_invalid_mid_hold [existing]: sag time counts toward total but not good-form time, and good time resumes when the pose returns', () => {
    const f = F.renderFrames('plank', [...F.holdDescriptor(180, 50), ...F.holdDescriptor(140, 50), ...F.holdDescriptor(180, 50)], { dtMs: 100 });
    const { good, total, r } = plank(f);
    expect(good).toBe(9); // ~10 s good in total
    expect(total).toBe(14); // ~15 s elapsed
    const phases = F.phaseTrail(r.phases);
    expect(phases).toEqual(['hold', 'breakdown', 'hold']);
  });

  it('documents_brief_tracking_loss [existing]: a 0.5 s dropout is credited as one 200 ms step, so about 0.4 s of wall-clock time goes missing and nothing records the gap', () => {
    const frames = hold(100);
    const withGap = F.insertNullGap(frames, 49, 5, 100);
    const withLoss = plank(withGap);
    const without = plank(frames);
    const wallClockSec = (withGap[withGap.length - 1].tMs - withGap[0].tMs) / 1000; // 10.4 s
    expect(without.total).toBe(9); // 99 steps of 100 ms
    expect(withLoss.total).toBe(10); // 99 steps of 100 ms + one extra capped 100 ms; the 600 ms step is capped at 200 ms
    expect(withLoss.total as number).toBeLessThan(wallClockSec);
    expect(withLoss.r.results.filter((x) => x === null)).toHaveLength(5);
    expect(Object.keys(withLoss.r.last ?? {})).not.toContain('trackingLostMs');
  });

  it('documents_long_tracking_loss [existing]: a 30 s dropout is not credited as hold time (the step is capped at 200 ms) and not recorded anywhere', () => {
    const f = F.insertNullGap(hold(100), 49, 300, 100);
    const { total, good } = plank(f);
    expect(total).toBe(10); // 99 steps of 100 ms plus one capped 200 ms step spanning the whole 30 s dropout
    expect(good).toBe(10);
  });

  it('documents_stall_without_null_frames [existing]: a 30 s timestamp gap with no null frames is also capped at one 200 ms step', () => {
    const f = F.insertTimeGap(hold(100), 49, 30000);
    const { total } = plank(f);
    expect(total).toBe(10);
  });

  it('documents_valid_pose_restored_after_loss [known defect F-05]: the first valid frame after a 30 s loss reports hold immediately and accrues one capped 200 ms step, with no re-establishing step', () => {
    const e = new PlankEngine();
    F.replay(e, hold(50), { smooth: false }); // 49 steps of 100 ms: 4.9 s
    expect(e.getRepCount()).toBe(4);
    const restored = e.processFrame(F.buildPose('plank', 180), 5900 + 30000);
    expect(restored.movementPhase).toBe('hold');
    expect(restored.formScoreThisFrame).toBe(100);
    expect(e.getRepCount()).toBe(5); // 4.9 s + 0.2 s
  });

  it('documents_plank_low_visibility [engine-level, gated in Stage 1: F-01; known defect F-05 unchanged]: a plank at visibility 0.05 on every landmark still accrues good-form time', () => {
    const { good } = plank(hold(60, 180, { visibility: 0.05 }));
    expect(good).toBe(5);
  });

  it('documents_plank_out_of_order_timestamps [known defect, engine-level only]: a timestamp that goes backwards subtracts time, so durations can go negative. LiveMirrorView feeds requestAnimationFrame timestamps, which are monotonic, so this is not reachable from the live loop', () => {
    const f = hold(5, 180, { t0: 5000 });
    f[3].tMs = 4000;
    const { r } = plank(f);
    expect(r.results.map((x) => x?.activeDurationSec)).toEqual([0, 0, 0, -1, -1]);
  });

  it('documents_plank_view_dependence [existing]: the plank angle is read from shoulder-hip-ankle only; a side view reads 180 and holds', () => {
    const side = plank(hold(40, 180, { yawDeg: 90 }));
    expect(side.phase).toBe('hold');
  });
});

/* ================================================================================================================== */
/* H. Cross-exercise acceptance                                                                                       */
/* ================================================================================================================== */

describe('H. the wrong exercise is accepted by an engine that only watches one joint', () => {
  it('documents_squat_counted_as_lunge [known defect F-06]: real squat poses are counted by the lunge engine', () => {
    const squat = F.repetitionFrames('squat', 2);
    expect(run('squat', squat, { smooth: false }).finalRepCount).toBe(2);
    expect(run('forward_lunge', squat, { smooth: false }).finalRepCount).toBe(2);
    expect(run('reverse_lunge', squat, { smooth: false }).finalRepCount).toBe(2);
  });

  it('documents_pushup_counted_as_curl [known defect F-06; changed in Stage 2]: push-up poses are no longer counted by the bicep curl engine', () => {
    const pushups = F.repetitionFrames('pushup', 2);
    expect(run('pushup', pushups, { smooth: false }).finalRepCount).toBe(2);
    // The curl engine now needs the elbow to reach 60 degrees. A push-up bottoms out at 85, so nothing is counted. This is a side
    // effect of the curl's own range requirement, not wrong-exercise detection: F-06 stays open for movements that do reach 60.
    expect(run('bicep_curl', pushups, { smooth: false }).finalRepCount).toBe(0);
  });

  it('documents_curl_counted_as_pushup [known defect F-06]: bicep curl poses are counted by the push-up engine', () => {
    const curls = F.repetitionFrames('bicep_curl', 2);
    expect(run('bicep_curl', curls, { smooth: false }).finalRepCount).toBe(2);
    expect(run('pushup', curls, { smooth: false }).finalRepCount).toBe(2);
  });

  it('documents_curl_counted_as_press [known defect F-06]: repeated curl motion drives the shoulder-press engine through full presses', () => {
    const curls = F.repetitionFrames('bicep_curl', 3);
    const asPress = run('shoulder_press', curls, { smooth: false });
    expect(asPress.finalRepCount).toBeGreaterThanOrEqual(2);
  });

  it('documents_wrist_height_never_checked_by_press [known defect F-06]: the press engine decides from the elbow angle alone; a swing whose wrist never rises above the shoulder is counted', () => {
    // Elbow angles of a press cycle (90 -> 175 -> 90) drawn on the curl fixture: the forearm swings forward and down, and the
    // wrist stays below the shoulder on every frame.
    const swing = F.renderFrames('bicep_curl', [...F.cycleDescriptors('shoulder_press'), ...F.cycleDescriptors('shoulder_press')], { yawDeg: 90 });
    expect(swing.every((fr) => fr.landmarks![L.LEFT_WRIST].y > fr.landmarks![L.LEFT_SHOULDER].y)).toBe(true);
    expect(run('shoulder_press', swing, { smooth: false }).finalRepCount).toBe(2);
  });
});

/* ================================================================================================================== */
/* I. Source facts the audit relied on (guards against the audit going stale)                                         */
/* ================================================================================================================== */

describe('I. source facts', () => {
  it('documents_pushup_pike_unreachable [existing]: calculateAngle never exceeds 180, so the push-up and plank pike branches (> 195) cannot trigger', () => {
    const e = new PlankEngine();
    for (const a of [175, 180]) {
      const r = e.processFrame(F.buildPose('plank', a), 1000 + a);
      expect(r.observations.some((o) => o.id.startsWith('plank-pike'))).toBe(false);
    }
  });

  it('documents_form_score_baseline [existing]: every analysed frame of a still, upright set scores 95 (plank 100), independent of reps or confidence', () => {
    const squat = run('squat', F.renderFrames('squat', F.holdDescriptor(175, 10), { visibility: 0.05 }), { smooth: false });
    expect(squat.results.every((x) => x?.formScoreThisFrame === 95)).toBe(true);
    const plankR = F.replay(new PlankEngine(), F.renderFrames('plank', F.holdDescriptor(180, 10), { visibility: 0.05 }), { smooth: false });
    expect(plankR.results.every((x) => x?.formScoreThisFrame === 100)).toBe(true);
  });
});

/* ================================================================================================================== */
/* Pending specifications for later Phase 3 stages. No assertions; not failing.                                       */
/* ================================================================================================================== */

describe('pending specifications (desired behaviour for later Phase 3 stages)', () => {
  it.todo('expected_future_behavior_F02: a repetition below that exercise\'s own minimum range of motion is not counted and does not leave the phase stuck');
  it.todo('expected_future_behavior_F02: a full-range repetition after a partial one counts exactly once');
  it.todo('expected_future_behavior_F04: a SHORT gap with continuous movement before and after still counts the rep (deliberately deferred from Stage 1: needs a continuity check tuned on real-device dropout data; Stage 1 abandons the rep)');
  it.todo('expected_future_behavior_F05: plank time starts only after the pose is established for N consecutive frames; standing in front of the camera adds no hold time');
  it.todo('expected_future_behavior_F06: each engine rejects movements of other exercises (press needs wrist above shoulder, push-up needs a near-horizontal torso, curl needs a still upper arm, lunge needs leg separation)');
  it.todo('expected_future_behavior_F07: a one to two frame spike never counts, and a minimum cycle time is enforced');
  it.todo('expected_future_behavior_F08: a wrong camera orientation warns and holds counting instead of silently counting nothing or the wrong thing');
});
