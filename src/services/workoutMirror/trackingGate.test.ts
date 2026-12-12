/**
 * U6-D Phase 3 Stage 1: TrackingGate behaviour on the Stage 0 synthetic fixtures.
 *
 * Every test here runs the SAME frames through two paths and, where it matters, states both results:
 *   raw     = F.replay(): the engine with nothing in front of it (the pre-Stage-1 frame body; what Stage 0 characterized)
 *   gated   = F.replayTracked(): every frame goes through TrackingGate first (the current frame body)
 * so a test that passes proves the gate changed the outcome, not that the fixture happened to be harmless.
 *
 * Synthetic frames only. Nothing here proves real-camera or MediaPipe accuracy, and none of the thresholds is claimed to be right for real devices.
 */
import { describe, it, expect, vi } from 'vitest';
import { POSE_LANDMARKS as L, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { LandmarkSmoothingFilter } from './jointGeometry';
import { createExerciseEngine, LungeEngine, PlankEngine } from './exerciseEngines';
import { IExerciseEngine } from './exerciseEngines/types';
import * as F from './poseFixtures.testutil';
import { REQUIRED_LANDMARKS, TRACKING_CONFIG } from './poseQuality';
import { TrackingGate } from './trackingGate';

const CYCLE = 17; // rest + 8 out + 8 back, from F.cycleDescriptors defaults
const REP_IDS = F.REP_EXERCISE_IDS;

const gated = (id: WorkoutMirrorExerciseId, frames: F.Frame[], config?: Partial<typeof TRACKING_CONFIG>) =>
  F.replayTracked(createExerciseEngine(id), frames, { config });
const raw = (id: WorkoutMirrorExerciseId, frames: F.Frame[]) => F.replay(createExerciseEngine(id), frames);
// Stage 2: the engine without the gate, UNSMOOTHED. For the "engine alone would have counted it" contrast across a dropout. Smoothing
// across a dropout (the filter is not reset without the gate) pulls a fast rep's peak toward the stale pre-gap pose, which with the
// Stage 2 peak requirement can leave a push-up or lunge a few degrees short of its bottom phase. That would be a statement about the
// filter, not about the gate, so the contrast removes it.
const rawUnsmoothed = (id: WorkoutMirrorExerciseId, frames: F.Frame[]) => F.replay(createExerciseEngine(id), frames, { smooth: false });

const required = (id: WorkoutMirrorExerciseId): number[] => {
  const r = REQUIRED_LANDMARKS[id];
  return r.kind === 'sided' ? [...r.left, ...r.right] : [...r.landmarks];
};
const sideOf = (id: WorkoutMirrorExerciseId, side: 'left' | 'right'): number[] => {
  const r = REQUIRED_LANDMARKS[id];
  return r.kind === 'sided' ? [...r[side]] : [];
};

/** rest, ramp to the extreme, `dwell` frames at the extreme, ramp back, then `tail` frames of rest. Returns the frames and the extreme's last index. */
const cycleThenRest = (id: WorkoutMirrorExerciseId, tail: number, dwell = 2) => {
  const p = F.PROFILES[id];
  const d = [p.rest, ...F.ramp(p.rest, p.full, 8), ...F.holdDescriptor(p.full, dwell), ...F.ramp(p.full, p.rest, 8), ...F.holdDescriptor(p.rest, tail)];
  return { frames: F.renderFrames(id, d), extremeIndex: 8 + dwell };
};

/** Distinct consecutive values. */
const dedupe = <T,>(xs: T[]): T[] => xs.filter((x, i) => i === 0 || x !== xs[i - 1]);

describe.each(REP_IDS)('%s', (id) => {
  describe('valid frames', () => {
    it('keep normal detection: three cycles count three, nothing is interrupted, the engine sees every frame', () => {
      const frames = F.repetitionFrames(id, 3);
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(3);
      expect(g.engineCalls).toBe(frames.length);
      expect(new Set(g.statuses)).toEqual(new Set(['tracking']));
      expect(g.finalRepCount).toBe(raw(id, frames).finalRepCount);
    });
  });

  describe('missing required landmarks', () => {
    it('non-finite coordinates on every required landmark: the engine is never called and nothing is counted', () => {
      const frames = F.repetitionFrames(id, 2).map((f) => ({
        ...f,
        landmarks: f.landmarks!.map((p, i) => (required(id).includes(i) ? { ...p, x: NaN, y: NaN } : p)),
      }));
      const g = gated(id, frames);
      expect(g.engineCalls).toBe(0);
      expect(g.finalRepCount).toBe(0);
      expect(g.snapshots.at(-1)?.reason).toBe('missing_landmarks');
    });

    it('a pose reported with no landmarks at all is the same as no pose', () => {
      const frames = F.repetitionFrames(id, 1).map((f) => ({ ...f, landmarks: [] }));
      const g = gated(id, frames);
      expect(g.engineCalls).toBe(0);
      expect(g.snapshots.at(-1)?.reason).toBe('no_pose');
    });
  });

  describe('low visibility of required landmarks (was F-01)', () => {
    it.each([0.1, 0])('required landmarks at visibility %s: nothing counts and the engine is never called (raw engine counted 2)', (v) => {
      const frames = F.repetitionFrames(id, 2, {}, { optionsAt: () => ({ visibilityOverrides: Object.fromEntries(required(id).map((i) => [i, v])) }) });
      expect(raw(id, frames).finalRepCount).toBe(2); // the defect, for contrast
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(0);
      expect(g.engineCalls).toBe(0);
      expect(g.statuses.at(-1)).toBe('lost');
    });

    it('visibility exactly at the threshold still counts; just below it does not', () => {
      const at = (v: number) =>
        F.repetitionFrames(id, 1, {}, { optionsAt: () => ({ visibilityOverrides: Object.fromEntries(required(id).map((i) => [i, v])) }) });
      expect(gated(id, at(TRACKING_CONFIG.minVisibility)).finalRepCount).toBe(1);
      expect(gated(id, at(TRACKING_CONFIG.minVisibility - 0.01)).finalRepCount).toBe(0);
    });
  });

  describe('low visibility of irrelevant landmarks', () => {
    it('does not reject frames, interrupt tracking, or change the count', () => {
      const frames = F.repetitionFrames(id, 2, {}, { optionsAt: () => ({ visibilityOverrides: { [F.PROFILES[id].irrelevantLandmark]: 0 } }) });
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(2);
      expect(g.engineCalls).toBe(frames.length);
      expect(new Set(g.statuses)).toEqual(new Set(['tracking']));
    });
  });

  describe('interruption during a repetition', () => {
    it.each([1, 3, 12])('%i dropped frames mid-descent abandon that repetition only; the next two still count', (n) => {
      const frames = F.dropFrames(F.repetitionFrames(id, 3), 4, n);
      const g = gated(id, frames);
      // Stage 0 [existing] contrast. 12 dropped frames span the rest of cycle 1 (it ends at frame 16), so the raw engine loses that rep too.
      if (n < 12) expect(rawUnsmoothed(id, frames).finalRepCount).toBe(3);
      // 1 and 3 dropped frames: only cycle 1 is lost. 12 dropped frames end at the last frame of cycle 1, and the reacquisition window then
      // consumes the start of cycle 2 (these frames are back-to-back with no rest), so cycle 2 has no start posture to be seen from: an
      // undercount by design (strict policy), not a phantom rep.
      // (Jumping jack keeps its "closed" start posture for longer into the ramp, so it can still pick cycle 2 up: 1 or 2, never 3.)
      if (n < 12) expect(g.finalRepCount).toBe(2);
      else expect([1, 2]).toContain(g.finalRepCount);
      expect(g.repFrames.every((i) => i >= CYCLE)).toBe(true); // nothing was credited inside the interrupted cycle
    });

    it('the engine is told once per interruption, not once per invalid frame, and is never reset or given a count', () => {
      const engine = createExerciseEngine(id);
      const invalidate = vi.spyOn(engine, 'invalidateCycle' as never);
      const reset = vi.spyOn(engine, 'reset');
      const setRep = vi.spyOn(engine, 'setRepCount');
      F.replayTracked(engine, F.dropFrames(F.repetitionFrames(id, 2), 4, 10));
      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(reset).not.toHaveBeenCalled();
      expect(setRep).not.toHaveBeenCalled();
    });
  });

  describe('interruption near a repetition completion boundary', () => {
    it('losing the frames around the completion frame does not credit the repetition (raw engine credited it)', () => {
      const clean = cycleThenRest(id, 12).frames;
      const completion = raw(id, clean).repFrames[0];
      expect(completion).toBeGreaterThan(0);
      const frames = F.dropFrames(clean, completion - 1, 2);
      expect(raw(id, frames).finalRepCount).toBe(1);
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(0);
    });

    it('a repetition completed BEFORE the interruption is kept, and the count survives it', () => {
      const clean = [...cycleThenRest(id, 4).frames];
      const completion = raw(id, clean).repFrames[0];
      const after = F.dropFrames(clean, completion + 1, 3);
      expect(gated(id, after).finalRepCount).toBe(1);
    });
  });

  describe('pose reacquisition', () => {
    it('bottom of the movement, long loss, return at rest: no repetition (raw engine credited one) and the engine hears nothing until the window is full', () => {
      const { frames: base, extremeIndex } = cycleThenRest(id, 14);
      const frames = F.insertNullGap(base, extremeIndex, 150);
      expect(raw(id, frames).finalRepCount).toBe(1); // Stage 0 F-04
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(0);

      const firstValidAfter = extremeIndex + 151;
      const need = TRACKING_CONFIG.reacquireFrames;
      for (let k = 0; k < need - 1; k++) {
        expect(g.results[firstValidAfter + k]).toBeNull();
        expect(g.snapshots[firstValidAfter + k]).toMatchObject({ status: 'unstable', reason: 'reacquiring', countingActive: false });
      }
      expect(g.results[firstValidAfter + need - 1]).not.toBeNull();
      expect(g.statuses[firstValidAfter + need - 1]).toBe('recovered');
    });

    it('a stall in the timestamps (Pause, camera switch) is an interruption even though no frame was reported missing', () => {
      const { frames: base, extremeIndex } = cycleThenRest(id, 14);
      const frames = F.insertTimeGap(base, extremeIndex, 5000);
      expect(raw(id, frames).finalRepCount).toBe(1);
      expect(gated(id, frames).finalRepCount).toBe(0);
    });

    it('after recovery a full repetition counts exactly once, and counts made before the loss are untouched', () => {
      const first = F.repetitionFrames(id, 1);
      const second = cycleThenRest(id, 14);
      const mid = F.insertNullGap(second.frames, second.extremeIndex, 40);
      const lastT = first[first.length - 1].tMs;
      const joined = [...first, ...mid.map((f) => ({ ...f, tMs: f.tMs + lastT }))];
      const tail = F.renderFrames(id, F.cycleDescriptors(id), { t0: joined[joined.length - 1].tMs + 33 });
      const g = gated(id, [...joined, ...tail]);
      expect(g.finalRepCount).toBe(2); // rep 1 kept, interrupted rep dropped, the new full rep counted once
    });
  });

  describe('sudden coordinate discontinuity after reacquisition', () => {
    it('the person comes back elsewhere in the frame and in a different posture: no repetition is credited', () => {
      const { frames: base, extremeIndex } = cycleThenRest(id, 14);
      const gap = F.insertNullGap(base, extremeIndex, 30);
      const frames = F.shiftX(gap, extremeIndex + 31, 0.06);
      const g = gated(id, frames);
      expect(['tracking', 'recovered']).toContain(g.snapshots.at(-1)?.status); // 'recovered' is shown for recoveredDisplayMs after resuming
      expect(g.finalRepCount).toBe(0);
    });

    it('the person comes back still part-way through the movement, then finishes it: not credited (the cycle that was open is gone)', () => {
      const p = F.PROFILES[id];
      const d = [p.rest, ...F.ramp(p.rest, p.full, 8), ...F.holdDescriptor(p.full, 12), ...F.ramp(p.full, p.rest, 8), ...F.holdDescriptor(p.rest, 5)];
      const frames = F.dropFrames(F.renderFrames(id, d), 5, 6); // lost on the way down, back at the extreme
      expect(raw(id, frames).finalRepCount).toBe(1);
      expect(gated(id, frames).finalRepCount).toBe(0);
    });
  });

  describe('repeated invalid frames', () => {
    it('a long run of mixed invalid frames never reaches the engine and never changes the count', () => {
      const frames = F.repetitionFrames(id, 3);
      const kinds: Array<(f: F.Frame) => F.Frame> = [
        (f) => ({ ...f, landmarks: null }),
        (f) => ({ ...f, landmarks: f.landmarks!.map((p, i) => (required(id).includes(i) ? { ...p, x: NaN } : p)) }),
        (f) => ({ ...f, landmarks: f.landmarks!.map((p, i) => (required(id).includes(i) ? { ...p, visibility: 0.05 } : p)) }),
      ];
      // 100 invalid frames inserted in the middle of cycle 2
      const injected: F.Frame[] = [];
      frames.forEach((f, i) => {
        injected.push(f);
        if (i === CYCLE + 3) for (let k = 0; k < 100; k++) injected.push({ ...kinds[k % 3](f), tMs: f.tMs + (k + 1) * 33 });
      });
      const shifted = injected.map((f, i) => (i > CYCLE + 3 + 100 ? { ...f, tMs: f.tMs + 100 * 33 } : f));

      const g = gated(id, shifted);
      let before = 0;
      g.results.forEach((r, i) => {
        if (shifted[i].landmarks === null || !g.snapshots[i].countingActive) {
          expect(r).toBeNull();
        }
        const reps = g.results.slice(0, i + 1).reduce((acc, x) => (x ? Math.max(acc, x.repCount) : acc), 0);
        expect(reps).toBeGreaterThanOrEqual(before); // the count never goes down
        before = reps;
      });
      expect(g.finalRepCount).toBe(2); // cycle 1 and cycle 3; the interrupted cycle 2 is not credited
    });
  });

  describe('recovery after several invalid frames', () => {
    it('3 invalid frames: tracking -> unstable -> recovered -> tracking, then counting continues', () => {
      const frames = F.dropFrames([...F.repetitionFrames(id, 1), ...F.renderFrames(id, F.holdDescriptor(F.PROFILES[id].rest, 70), { t0: 5000 })], 10, 3);
      const g = gated(id, frames);
      expect(dedupe(g.statuses)).toEqual(['tracking', 'unstable', 'recovered', 'tracking']);
    });

    it('a loss longer than lostAfterMs is shown as lost, and the way back goes through reacquiring before recovered', () => {
      const frames = F.dropFrames([...F.repetitionFrames(id, 1), ...F.renderFrames(id, F.holdDescriptor(F.PROFILES[id].rest, 80), { t0: 5000 })], 10, 30);
      const g = gated(id, frames);
      expect(dedupe(g.statuses)).toEqual(['tracking', 'unstable', 'lost', 'unstable', 'recovered', 'tracking']);
      expect(g.snapshots.some((s) => s.reason === 'reacquiring' && s.reacquire?.need === TRACKING_CONFIG.reacquireFrames)).toBe(true);
    });
  });
});

/* ----------------------------------------------------------------------------------------------------------------- */
/* Smoothing and baseline                                                                                             */
/* ----------------------------------------------------------------------------------------------------------------- */

describe('smoothing filter across an interruption', () => {
  it('the first valid frame after a gap is the raw frame, not 35% of the old pose (raw path blended it)', () => {
    const p = F.PROFILES.squat;
    const bottom = F.buildPose('squat', p.full);
    const standing = F.buildPose('squat', p.rest);
    const engine = createExerciseEngine('squat');
    const gate = new TrackingGate({ exerciseId: 'squat', engine, filter: new LandmarkSmoothingFilter(0.65) });
    for (let i = 0; i < 5; i++) gate.processFrame(bottom, 1000 + i * 33);
    gate.processFrame(null, 1200);
    const out = gate.processFrame(standing, 7000);
    expect(bottom[L.LEFT_HIP].y).not.toBe(standing[L.LEFT_HIP].y); // the contrast needs a landmark that actually moves
    expect(out.smoothed![L.LEFT_HIP].y).toBe(standing[L.LEFT_HIP].y);

    const f = new LandmarkSmoothingFilter(0.65);
    f.filter(bottom);
    expect(f.filter(standing)[L.LEFT_HIP].y).not.toBe(standing[L.LEFT_HIP].y);
  });

  it('invalid frames are not fed to the filter at all', () => {
    const filter = new LandmarkSmoothingFilter(0.65);
    const spy = vi.spyOn(filter, 'filter');
    const gate = new TrackingGate({ exerciseId: 'squat', engine: createExerciseEngine('squat'), filter });
    gate.processFrame(null, 1000);
    gate.processFrame(F.buildPose('squat', 175, { visibility: 0.1 }), 1033);
    expect(spy).not.toHaveBeenCalled();
  });
});

/* ----------------------------------------------------------------------------------------------------------------- */
/* Side consistency                                                                                                   */
/* ----------------------------------------------------------------------------------------------------------------- */

describe('left/right side consistency', () => {
  const SIDED: WorkoutMirrorExerciseId[] = ['squat', 'pushup', 'shoulder_press', 'bicep_curl'];

  describe.each(SIDED)('%s', (id) => {
    const p = F.PROFILES[id];

    it('a static asymmetric body with alternating side dominance counts nothing, and the committed side never changes (raw engine switched every frame)', () => {
      const asymmetric = F.mergeSides(F.buildPose(id, p.rest), F.buildPose(id, p.full));
      const frames: F.Frame[] = Array.from({ length: 20 }, (_, i) => {
        const leftDominant = i % 2 === 0;
        const landmarks = asymmetric.map((pt, idx) => {
          const left = idx % 2 === 1 && idx >= 11;
          const right = idx % 2 === 0 && idx >= 11;
          return { ...pt, visibility: left ? (leftDominant ? 0.95 : 0.9) : right ? (leftDominant ? 0.9 : 0.95) : pt.visibility };
        });
        return { tMs: 1000 + i * 33, landmarks };
      });
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(0);
      expect(new Set(g.snapshots.map((s) => s.side))).toEqual(new Set(['left']));
    });

    it('stays on the committed side for the whole repetition even when the other side becomes much more visible; may switch between repetitions', () => {
      const frames = F.repetitionFrames(id, 2, {}, {
        visibility: 0.7,
        optionsAt: (i) => (i >= 6 ? { visibilityOverrides: Object.fromEntries(sideOf(id, 'right').map((k) => [k, 0.99])) } : undefined),
      });
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(2);
      // The completion frame itself returns the engine to its start phase, so the side is free again from that frame on.
      expect(g.snapshots.slice(0, CYCLE - 1).map((s) => s.side)).toEqual(Array(CYCLE - 1).fill('left')); // whole repetition on one side
      expect(g.snapshots[CYCLE].side).toBe('right'); // between repetitions the clearly better side may be taken
    });

    it('a small visibility difference never causes a switch even between repetitions (hysteresis)', () => {
      const frames = F.repetitionFrames(id, 3, {}, {
        optionsAt: (i) => ({ visibilityOverrides: Object.fromEntries(sideOf(id, i % 2 ? 'right' : 'left').map((k) => [k, 0.99])) }),
      });
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(3);
      expect(new Set(g.snapshots.map((s) => s.side)).size).toBe(1);
    });

    it('losing the committed side mid-repetition does NOT fall back to the other side: that repetition is abandoned (raw engine switched silently and counted 3)', () => {
      const leftVis = Object.fromEntries(sideOf(id, 'left').map((k) => [k, 0.1]));
      const frames = F.repetitionFrames(id, 3, {}, { optionsAt: (i) => (i >= 8 && i < 12 ? { visibilityOverrides: leftVis } : undefined) });
      expect(raw(id, frames).finalRepCount).toBe(3);
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(2);
      // The first frame without the committed side is invalid. The lock is then cleared with the interruption, so the next frames (other side visible) are reacquiring, never counting.
      expect(g.snapshots[8]).toMatchObject({ countingActive: false, reason: 'low_visibility' });
      expect(g.snapshots[9]).toMatchObject({ countingActive: false, reason: 'reacquiring' });
    });

    it('one whole side hidden for the entire set: the other side counts normally', () => {
      const frames = F.repetitionFrames(id, 2, {}, { optionsAt: () => ({ visibilityOverrides: Object.fromEntries(sideOf(id, 'left').map((k) => [k, 0])) }) });
      const g = gated(id, frames);
      expect(g.finalRepCount).toBe(2);
      expect(new Set(g.snapshots.map((s) => s.side))).toEqual(new Set(['right']));
    });
  });

  describe.each(['forward_lunge', 'reverse_lunge', 'jumping_jack'] as WorkoutMirrorExerciseId[])('%s needs both sides, so there is no side to switch', (id) => {
    it('one required landmark hidden for the whole set: nothing counts', () => {
      const frames = F.repetitionFrames(id, 2, {}, { optionsAt: () => ({ visibilityOverrides: { [required(id)[0]]: 0 } }) });
      expect(gated(id, frames).finalRepCount).toBe(0);
    });
    it('reports no committed side', () => {
      expect(new Set(gated(id, F.repetitionFrames(id, 1)).snapshots.map((s) => s.side))).toEqual(new Set([null]));
    });
  });
});

describe('lunge: the lead leg is held for the repetition', () => {
  /** Left knee starts the repetition at 140; then the REAR (right) knee wobbles down to 90 while the left stays put; then the right returns. */
  const wobble = () => {
    const pose = (left: number, right: number) => F.buildPose('forward_lunge', left, { rearKneeAngle: right, leadSide: 'left' });
    const seq: Array<[number, number]> = [
      [175, 175], [175, 175], [160, 175], [140, 175], [140, 175],
      [140, 150], [140, 120], [140, 90], [140, 90], [140, 120], [140, 150], [140, 175],
      [150, 175], [160, 175], [175, 175], [175, 175],
    ];
    return seq.map(([l, r], i) => ({ tMs: 1000 + i * 33, landmarks: pose(l, r) }));
  };

  it('a rear-leg wobble mid-repetition cannot take over as the lead and credit a repetition (engine without the lock counted one)', () => {
    const frames = wobble();
    const engine = new LungeEngine('forward_lunge');
    // Before Stage 1 the lead flipped to the wobbling leg and this credited one repetition. The engine now holds the lead leg itself (no gate needed):
    void engine;
    const locked = F.replay(new LungeEngine('forward_lunge'), frames, { smooth: false });
    expect(locked.finalRepCount).toBe(0);
  });

  it('the lock is released once both legs are straight, so the other leg can start the next repetition after a stuck one', () => {
    const left = F.renderFrames('forward_lunge', [175, 175, 150, 140, 140, 150, 175, 175, 175], { leadSide: 'left', rearKneeAngle: 175 });
    const rightRep = F.renderFrames('forward_lunge', F.cycleDescriptors('forward_lunge'), { leadSide: 'right', rearKneeAngle: 175, t0: 5000 });
    const r = F.replay(new LungeEngine('forward_lunge'), [...left, ...rightRep], { smooth: false });
    expect(r.finalRepCount).toBe(1);
  });

  it('a normal alternating-leg set still counts every repetition', () => {
    const a = F.renderFrames('forward_lunge', F.cycleDescriptors('forward_lunge'), { leadSide: 'left' });
    const b = F.renderFrames('forward_lunge', F.cycleDescriptors('forward_lunge'), { leadSide: 'right', t0: 1000 + CYCLE * 33 });
    const c = F.renderFrames('forward_lunge', F.cycleDescriptors('forward_lunge'), { leadSide: 'left', t0: 1000 + 2 * CYCLE * 33 });
    expect(gated('forward_lunge', [...a, ...b, ...c]).finalRepCount).toBe(3);
  });
});

/* ----------------------------------------------------------------------------------------------------------------- */
/* Plank: a duration, not a repetition count                                                                          */
/* ----------------------------------------------------------------------------------------------------------------- */

describe('plank', () => {
  const hold = (n: number, t0 = 1000) => F.renderFrames('plank', F.holdDescriptor(180, n), { t0, dtMs: 100 });
  const plank = () => new PlankEngine();

  it('stays a duration engine: no repetition is ever reported, with or without interruptions', () => {
    const g = F.replayTracked(plank(), F.dropFrames(hold(100), 40, 20));
    expect(g.repFrames).toEqual([]);
    expect(g.results.every((r) => r === null || r.repCompletedThisFrame === false)).toBe(true);
    expect(g.gate).toBeInstanceOf(TrackingGate);
  });

  it('an uninterrupted hold is credited exactly as before', () => {
    const frames = hold(100);
    const g = F.replayTracked(plank(), frames);
    const r = F.replay(plank(), frames);
    expect(g.last!.goodFormDurationSec).toBeGreaterThan(0);
    expect(g.last!.goodFormDurationSec).toBe(r.last!.goodFormDurationSec);
    expect(g.last!.activeDurationSec).toBe(r.last!.activeDurationSec);
    expect(g.finalRepCount).toBe(r.finalRepCount);
  });

  it('tracking lost for 5 s: that time is credited to nobody, and the first frame after it adds none (the raw engine credited a capped 200 ms step)', () => {
    const frames = F.insertNullGap(hold(100), 49, 50, 100);
    const r = F.replay(plank(), frames);
    const g = F.replayTracked(plank(), frames);
    expect(r.finalRepCount).toBe(10); // 4.9 s + one capped 200 ms step + 4.9 s
    expect(g.finalRepCount).toBe(9); // 4.9 s + (4 window frames unanalysed) + 4.5 s

    const lastBefore = g.results[49]!;
    const firstAfter = g.results.find((x, i) => i > 49 && x !== null)!;
    expect(lastBefore.goodFormDurationSec).toBeGreaterThan(0);
    expect(firstAfter.goodFormDurationSec).toBe(lastBefore.goodFormDurationSec); // no time added by the resuming frame
    expect(firstAfter.activeDurationSec).toBe(lastBefore.activeDurationSec);
    // indices 50..99 are the lost frames; 100..103 fill the reacquisition window; the engine hears again at 104
    expect(g.results.slice(50, 100 + TRACKING_CONFIG.reacquireFrames - 1).every((x) => x === null)).toBe(true);
    expect(g.results[100 + TRACKING_CONFIG.reacquireFrames - 1]).not.toBeNull();
  });

  it('no time accrues while tracking is unreliable (required landmarks below the threshold)', () => {
    const frames = F.setVisibility(hold(60), 20, 20, required('plank'), 0.05);
    const g = F.replayTracked(plank(), frames);
    const during = g.results.slice(20, 40);
    expect(during.every((x) => x === null)).toBe(true);
    expect(g.engineCalls).toBeLessThan(60 - 20);
  });

  it('a hold with unreliable landmarks for the whole set accrues nothing (was F-01 for plank)', () => {
    const frames = F.setVisibility(hold(60), 0, 60, required('plank'), 0.05);
    expect(F.replay(plank(), frames).finalRepCount).toBeGreaterThan(0);
    const g = F.replayTracked(plank(), frames);
    expect(g.finalRepCount).toBe(0);
    expect(g.engineCalls).toBe(0);
  });

  it('after an interruption the engine starts a fresh stretch and keeps the time already earned', () => {
    const g = F.replayTracked(plank(), F.dropFrames(hold(100), 50, 10));
    expect(g.finalRepCount).toBeGreaterThanOrEqual(8);
    expect(g.last!.movementPhase).toBe('hold');
  });

  it('known limitation kept from Stage 0 (F-05, not in this stage): an upright standing person is still credited as holding', () => {
    const upright = F.renderFrames('plank', F.holdDescriptor(180, 100), { dtMs: 100, plankOrientation: 'upright' });
    expect(F.replayTracked(plank(), upright).finalRepCount).toBeGreaterThan(8);
  });
});

/* ----------------------------------------------------------------------------------------------------------------- */
/* Gate contract                                                                                                      */
/* ----------------------------------------------------------------------------------------------------------------- */

describe('gate contract', () => {
  const spyEngine = () => {
    const engine = createExerciseEngine('squat') as IExerciseEngine;
    return { engine, process: vi.spyOn(engine, 'processFrame') };
  };

  it('thresholds are configurable: a larger window delays resumption, a stricter visibility rejects frames', () => {
    const frames = F.dropFrames(F.repetitionFrames('squat', 2), 20, 2);
    const slow = gated('squat', frames, { reacquireFrames: 10 });
    const fast = gated('squat', frames, { reacquireFrames: 2 });
    expect(slow.engineCalls).toBeLessThan(fast.engineCalls);
    expect(gated('squat', F.repetitionFrames('squat', 1), { minVisibility: 0.99 }).engineCalls).toBe(0);
  });

  it('commits a side and passes it to the engine only for one-sided exercises', () => {
    const { engine, process } = spyEngine();
    F.replayTracked(engine, F.repetitionFrames('squat', 1));
    expect(process.mock.calls.every((c) => c[2]?.side === 'left')).toBe(true);

    const jack = createExerciseEngine('jumping_jack');
    const jackSpy = vi.spyOn(jack, 'processFrame');
    F.replayTracked(jack, F.repetitionFrames('jumping_jack', 1));
    expect(jackSpy.mock.calls.every((c) => c[2] === undefined)).toBe(true);
  });

  it('an engine without invalidateCycle (a fake) is tolerated', () => {
    const fake: IExerciseEngine = {
      exerciseId: 'squat',
      processFrame: vi.fn(() => ({ repCount: 0 }) as never),
      reset: vi.fn(),
      getRepCount: () => 0,
      setRepCount: vi.fn(),
    } as unknown as IExerciseEngine;
    const gate = new TrackingGate({ exerciseId: 'squat', engine: fake, filter: new LandmarkSmoothingFilter(0.65) });
    expect(() => {
      gate.processFrame(F.buildPose('squat', 175), 1000);
      gate.processFrame(null, 1033);
    }).not.toThrow();
  });

  it('a frame is never given to the engine twice, and each valid frame is smoothed once', () => {
    const { engine, process } = spyEngine();
    const frames = F.repetitionFrames('squat', 1);
    const r = F.replayTracked(engine, frames);
    expect(process).toHaveBeenCalledTimes(r.engineCalls);
    expect(r.engineCalls).toBe(frames.length);
  });
});
