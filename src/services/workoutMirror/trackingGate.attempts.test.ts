/**
 * U6-D Phase 3 Stage 2: attempt outcomes through the TrackingGate (real engines, real gate, synthetic frames).
 *
 * Proves: a tracking interruption never turns an incomplete attempt into a completed one; an abandoned attempt is reported once;
 * nothing is invented during reacquisition; tracking quality stays a separate dimension from range of motion.
 * Nothing here measures real-camera or MediaPipe accuracy.
 */
import { describe, it, expect } from 'vitest';
import { POSE_LANDMARKS as L, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { LandmarkSmoothingFilter } from './jointGeometry';
import { createExerciseEngine } from './exerciseEngines';
import { TrackingGate } from './trackingGate';
import { TRACKING_CONFIG } from './poseQuality';
import * as F from './poseFixtures.testutil';

const NEED = TRACKING_CONFIG.reacquireFrames;
const IDS: WorkoutMirrorExerciseId[] = ['squat', 'pushup', 'forward_lunge', 'reverse_lunge', 'bicep_curl', 'shoulder_press', 'jumping_jack'];
const PARTIAL: Record<string, F.Descriptor> = { squat: 120, pushup: 115, forward_lunge: 120, reverse_lunge: 120, bicep_curl: 90, shoulder_press: 140, jumping_jack: { feetRatio: 1.9, arms: 0 } };

const tracked = (id: WorkoutMirrorExerciseId, frames: F.Frame[]) => F.replayTracked(createExerciseEngine(id), frames);
const cyc = (id: WorkoutMirrorExerciseId, extreme?: F.Descriptor, dwell = 0) =>
  F.cycleDescriptors(id, { ...(extreme === undefined ? {} : { extreme }), dwell });
const render = (id: WorkoutMirrorExerciseId, d: F.Descriptor[], t0 = 1000) => F.renderFrames(id, d, { t0 });
const kinds = (r: F.TrackedReplayResult) => r.attempts.map((a) => a.attempt.outcome);

describe.each(IDS)('%s: attempt outcomes through the gate', (id) => {
  const rest = F.PROFILES[id].rest;

  it('a completed attempt is stamped tracking "met" in the engine result and in the gate outcome, and is the only thing that adds a rep', () => {
    const r = tracked(id, render(id, [...cyc(id, undefined, 2), ...F.holdDescriptor(rest, 6)]));
    expect(r.finalRepCount).toBe(1);
    expect(kinds(r)).toEqual(['completed']);
    expect(r.attempts[0].attempt).toMatchObject({ rangeOfMotion: 'met', movementSequence: 'met', tracking: 'met' });
    expect(r.results[r.attempts[0].frame]?.attempt?.tracking).toBe('met');
  });

  it('a partial attempt is reported as incomplete with tracking "met" (the camera saw it fine), and adds no rep', () => {
    const r = tracked(id, render(id, [...cyc(id, PARTIAL[id]), ...F.holdDescriptor(rest, 6)]));
    expect(r.finalRepCount).toBe(0);
    expect(kinds(r)).toEqual(['incomplete_range']);
    expect(r.attempts[0].attempt).toMatchObject({ rangeOfMotion: 'not_met', tracking: 'met' });
  });

  describe('interruption during a partial attempt', () => {
    it('is reported as abandoned exactly once and never becomes a rep or an incomplete outcome later; the next full repetition counts once', () => {
      // 6 rest frames, then the partial attempt; frames after its peak are lost; the user then finishes and rests.
      const d = [...F.holdDescriptor(rest, 6), ...cyc(id, PARTIAL[id]), ...F.holdDescriptor(rest, 14), ...cyc(id), ...F.holdDescriptor(rest, 4)];
      // Drop from 2 frames into the return ramp: by then every exercise's partial has crossed its meaningful-attempt line.
      const frames = F.dropFrames(render(id, d), 6 + 10, 3);
      const r = tracked(id, frames);
      expect(kinds(r).filter((k) => k === 'abandoned_tracking')).toHaveLength(1);
      expect(kinds(r)).not.toContain('incomplete_range');
      expect(kinds(r)).not.toContain('uncertain_range');
      expect(r.finalRepCount).toBe(1);
      expect(kinds(r)[kinds(r).length - 1]).toBe('completed');
    });

    it('many consecutive invalid frames still report the abandoned attempt once', () => {
      const frames = F.dropFrames(render(id, [...F.holdDescriptor(rest, 4), ...cyc(id, PARTIAL[id]), ...F.holdDescriptor(rest, 20)]), 4 + 10, 25);
      const r = tracked(id, frames);
      expect(kinds(r)).toEqual(['abandoned_tracking']);
      expect(r.finalRepCount).toBe(0);
    });
  });

  describe('interruption near the completion boundary', () => {
    it('losing the frames in which a partial attempt would have ended produces no incomplete outcome and no rep after reacquisition', () => {
      const clean = render(id, [...F.holdDescriptor(rest, 4), ...cyc(id, PARTIAL[id]), ...F.holdDescriptor(rest, 16)]);
      const endFrame = F.replay(createExerciseEngine(id), clean, { smooth: true }).results.findIndex((x) => x?.attempt);
      expect(endFrame).toBeGreaterThan(0);
      const r = tracked(id, F.dropFrames(clean, endFrame - 1, 3));
      expect(r.finalRepCount).toBe(0);
      expect(kinds(r)).toEqual(['abandoned_tracking']);
    });

    it('losing the frames in which a FULL repetition would have ended abandons it: no rep, one abandoned outcome, nothing invented on reacquisition', () => {
      const clean = render(id, [...F.holdDescriptor(rest, 4), ...cyc(id, undefined, 2), ...F.holdDescriptor(rest, 16)]);
      const endFrame = F.replay(createExerciseEngine(id), clean, { smooth: true }).repFrames[0];
      expect(endFrame).toBeGreaterThan(0);
      const r = tracked(id, F.dropFrames(clean, endFrame - 1, 3));
      expect(r.finalRepCount).toBe(0);
      expect(kinds(r)).toEqual(['abandoned_tracking']);
    });
  });

  describe('reacquisition', () => {
    it('frames inside the reacquisition window produce no outcome and no rep, even if they show a complete movement', () => {
      // The user is mid-attempt, loses tracking, and comes back already moving: the window frames sweep through a full range.
      const lost = F.dropFrames(render(id, [...F.holdDescriptor(rest, 4), ...F.ramp(rest, F.PROFILES[id].full, 6), ...F.holdDescriptor(F.PROFILES[id].full, 2)]), 4 + 5, 1);
      const back = render(id, [...F.ramp(F.PROFILES[id].full, rest, NEED - 1)], 1000 + lost.length * 33);
      const r = tracked(id, [...lost, ...back]);
      expect(r.finalRepCount).toBe(0);
      expect(kinds(r)).toEqual(['abandoned_tracking']);
    });

    it('the abandoned attempt leaves the engine armed only by a fresh start posture: the next full repetition counts exactly once', () => {
      const frames = F.dropFrames(render(id, [...F.holdDescriptor(rest, 4), ...cyc(id, undefined, 1), ...F.holdDescriptor(rest, 14), ...cyc(id, undefined, 1), ...F.holdDescriptor(rest, 4)]), 4 + 9, 2);
      const r = tracked(id, frames);
      expect(r.finalRepCount).toBe(1);
      expect(kinds(r)).toEqual(['abandoned_tracking', 'completed']);
    });
  });

  describe('tracking is a separate dimension from range of motion', () => {
    it('an abandoned attempt says the range and sequence are unavailable, not that they failed, and its message does not blame the movement', () => {
      const frames = F.dropFrames(render(id, [...F.holdDescriptor(rest, 4), ...cyc(id, undefined, 1), ...F.holdDescriptor(rest, 10)]), 4 + 9, 4);
      const a = tracked(id, frames).attempts[0].attempt;
      expect(a).toMatchObject({ outcome: 'abandoned_tracking', rangeOfMotion: 'unavailable', movementSequence: 'unavailable', tracking: 'not_met' });
      expect(a.message).toBe('Rep not counted — tracking was interrupted.');
      expect(a.message).not.toMatch(/form|lower|higher|deeper|wider|range/i);
    });
  });

  describe('interrupt() (Pause, camera switch)', () => {
    const gateWithOpenAttempt = () => {
      const engine = createExerciseEngine(id);
      const gate = new TrackingGate({ exerciseId: id, engine, filter: new LandmarkSmoothingFilter(0.65) });
      render(id, [...F.holdDescriptor(rest, 4), ...F.ramp(rest, F.PROFILES[id].full, 6)]).forEach((f) => gate.processFrame(f.landmarks, f.tMs));
      return { gate, engine };
    };

    it('returns true when it drops an attempt under way, false on every later call, and never changes the count', () => {
      const { gate, engine } = gateWithOpenAttempt();
      expect(gate.interrupt()).toBe(true);
      expect(gate.interrupt()).toBe(false);
      expect(gate.interrupt()).toBe(false);
      expect(engine.getRepCount()).toBe(0);
    });

    it('returns false when no attempt is open (at rest, before any frame)', () => {
      const gate = new TrackingGate({ exerciseId: id, engine: createExerciseEngine(id), filter: new LandmarkSmoothingFilter(0.65) });
      expect(gate.interrupt()).toBe(false);
      render(id, F.holdDescriptor(rest, 8)).forEach((f) => gate.processFrame(f.landmarks, f.tMs));
      expect(gate.interrupt()).toBe(false);
    });
  });
});

describe('low visibility is evidence about the camera, not about the exercise', () => {
  it('hiding a required landmark mid-attempt gives an abandoned outcome with range "unavailable"; it never produces an incomplete-range outcome', () => {
    const base = F.renderFrames('squat', [...F.holdDescriptor(175, 4), ...F.ramp(175, 90, 8), ...F.holdDescriptor(90, 2), ...F.ramp(90, 175, 8), ...F.holdDescriptor(175, 12)]);
    // Hidden from frame 10: the knee is already below the 135° meaningful-attempt line there (about 111°), so an attempt is under way.
    const hidden = F.setVisibility(base, 10, 5, [L.LEFT_KNEE, L.RIGHT_KNEE], 0.1);
    const r = tracked('squat', hidden);
    expect(kinds(r)).toEqual(['abandoned_tracking']);
    expect(r.attempts[0].attempt.rangeOfMotion).toBe('unavailable');
    expect(r.finalRepCount).toBe(0);
  });
});

describe('plank is not a repetition exercise', () => {
  it('produces no attempt outcome of any kind, completed or abandoned; the hold already earned is kept through an interruption', () => {
    const hold = F.renderFrames('plank', F.holdDescriptor(180, 91));
    const lostPart = F.dropFrames(F.renderFrames('plank', F.holdDescriptor(180, 40), { t0: 1000 + 91 * 33 }), 5, 10);
    const r = tracked('plank', [...hold, ...lostPart]);
    expect(r.attempts).toEqual([]);
    expect(r.results.every((x) => !x || x.attempt === undefined)).toBe(true);
    expect(r.last?.goodFormDurationSec ?? 0).toBeGreaterThanOrEqual(2);
    const gate = new TrackingGate({ exerciseId: 'plank', engine: createExerciseEngine('plank'), filter: new LandmarkSmoothingFilter(0.65) });
    F.renderFrames('plank', F.holdDescriptor(180, 10)).forEach((f) => gate.processFrame(f.landmarks, f.tMs));
    expect(gate.interrupt()).toBe(false);
  });
});
