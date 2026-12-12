/**
 * U6-D Phase 3 Stage 2, Correction 1: an interruption abandons an attempt only if a MEANINGFUL attempt was under way.
 *
 * The defect: the gate used to look at the engine's phase alone. The same phase also covers a fidget near the start posture (a
 * movement that never crossed the engine's existing meaningful-attempt line), so interrupting a fidget produced `abandoned_tracking`.
 *
 * Real engines, real gate, deterministic synthetic frames. Nothing here measures real-camera or MediaPipe accuracy.
 * No threshold is introduced or changed: the fidget extremes below sit between each engine's existing entry line and its existing
 * meaningful line; the partial extremes sit between the meaningful line and the peak.
 */
import { describe, it, expect } from 'vitest';
import { MovementPhase, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { LandmarkSmoothingFilter } from './jointGeometry';
import { createExerciseEngine } from './exerciseEngines';
import { IExerciseEngine } from './exerciseEngines/types';
import { TrackingGate } from './trackingGate';
import { TRACKING_CONFIG } from './poseQuality';
import * as F from './poseFixtures.testutil';

const NEED = TRACKING_CONFIG.reacquireFrames;
const IDS: WorkoutMirrorExerciseId[] = ['squat', 'pushup', 'forward_lunge', 'reverse_lunge', 'bicep_curl', 'shoulder_press', 'jumping_jack'];
const IN_CYCLE: MovementPhase[] = ['eccentric', 'inflection', 'concentric'];

/**
 * Extremes that enter the engine's movement phase but stay on the start side of its existing meaningful line.
 *   squat / lunges: enter < 145, meaningful < 130/135   -> 140
 *   push-up:        enter < 140, meaningful < 130       -> 135
 *   curl:           enter < 135, meaningful < 110       -> 125
 *   press:          enter > 105, meaningful >= 120      -> 110
 *   jumping jack:   enter feet > 1.35, meaningful feet >= 1.5 or arms overhead -> feet 1.42, arms down
 */
const FIDGET: Record<string, F.Descriptor> = {
  squat: 140,
  pushup: 135,
  forward_lunge: 140,
  reverse_lunge: 140,
  bicep_curl: 125,
  shoulder_press: 110,
  jumping_jack: { feetRatio: 1.42, arms: 0 },
};
/** Extremes past the meaningful line but short of the peak (the same ones Stage 2's partial tests use). */
const PARTIAL: Record<string, F.Descriptor> = {
  squat: 120,
  pushup: 115,
  forward_lunge: 120,
  reverse_lunge: 120,
  bicep_curl: 90,
  shoulder_press: 140,
  jumping_jack: { feetRatio: 1.9, arms: 0 },
};

const kinds = (r: F.TrackedReplayResult) => r.attempts.map((a) => a.attempt.outcome);
const mk = (id: WorkoutMirrorExerciseId) => {
  const engine = createExerciseEngine(id);
  const gate = new TrackingGate({ exerciseId: id, engine, filter: new LandmarkSmoothingFilter(0.65) });
  return { engine, gate };
};

/** Rest, ramp out to `extreme`, a short dwell, and `back` frames of the return: the movement stops mid-return, still unfinished. */
const unfinished = (id: WorkoutMirrorExerciseId, extreme: F.Descriptor, back = 2): F.Descriptor[] => {
  const rest = F.PROFILES[id].rest;
  return [...F.holdDescriptor(rest, 6), rest, ...F.ramp(rest, extreme, 8), ...F.holdDescriptor(extreme, 3), ...F.ramp(extreme, rest, 8).slice(0, back)];
};
const play = (id: WorkoutMirrorExerciseId, gate: TrackingGate, d: F.Descriptor[], t0: number) => {
  const frames = F.renderFrames(id, d, { t0 });
  const out = frames.map((f) => gate.processFrame(f.landmarks, f.tMs));
  const end = frames.length ? frames[frames.length - 1].tMs : t0;
  return { out, end, attempts: out.filter((o) => o.attempt).map((o) => o.attempt!.outcome) };
};
/** After an interruption: rest long enough to reacquire, one full dwelling repetition, rest. Returns outcomes seen. */
const nextFullRep = (id: WorkoutMirrorExerciseId, gate: TrackingGate, t0: number) => {
  const rest = F.PROFILES[id].rest;
  return play(id, gate, [...F.holdDescriptor(rest, NEED + 4), ...F.cycleDescriptors(id, { dwell: 2 }), ...F.holdDescriptor(rest, 6)], t0);
};

describe.each(IDS)('%s: meaningful-attempt validation before abandonment', (id) => {
  describe('A. a fidget that is interrupted', () => {
    it('is in the engine movement phase but not a meaningful attempt', () => {
      const { engine, gate } = mk(id);
      const p = play(id, gate, unfinished(id, FIDGET[id], 0), 1000);
      const phase = p.out[p.out.length - 1].result?.movementPhase;
      expect(IN_CYCLE).toContain(phase); // the old phase-only check would have called this an open attempt
      expect(engine.hasMeaningfulAttempt?.()).toBe(false);
    });

    it('interrupt() returns false, produces no abandoned outcome, and the next full repetition counts exactly once', () => {
      const { engine, gate } = mk(id);
      const p = play(id, gate, unfinished(id, FIDGET[id], 0), 1000);
      expect(gate.interrupt()).toBe(false);
      expect(gate.interrupt()).toBe(false);
      expect(p.attempts).toEqual([]);
      expect(engine.getRepCount()).toBe(0);
      const next = nextFullRep(id, gate, p.end + 33);
      expect(next.attempts).toEqual(['completed']);
      expect(engine.getRepCount()).toBe(1);
    });

    it('lost frames (the gate path) also produce no abandoned outcome; the next full repetition counts once', () => {
      const rest = F.PROFILES[id].rest;
      const d = [...unfinished(id, FIDGET[id], 4), ...F.holdDescriptor(rest, 12), ...F.cycleDescriptors(id, { dwell: 2 }), ...F.holdDescriptor(rest, 6)];
      // Frames dropped while the fidget is held at its extreme, still inside the engine's movement phase.
      const r = F.replayTracked(createExerciseEngine(id), F.dropFrames(F.renderFrames(id, d), 6 + 1 + 8 + 1, 4));
      expect(kinds(r)).toEqual(['completed']);
      expect(r.finalRepCount).toBe(1);
    });

    it('a fidget that returns to the start posture with no interruption also produces no outcome (unchanged)', () => {
      const rest = F.PROFILES[id].rest;
      const r = F.replayTracked(createExerciseEngine(id), F.renderFrames(id, [...unfinished(id, FIDGET[id], 8), ...F.holdDescriptor(rest, 8)]));
      expect(r.attempts).toEqual([]);
      expect(r.finalRepCount).toBe(0);
    });
  });

  describe('B. a meaningful partial that is interrupted', () => {
    it('crosses the meaningful line (engine reports an attempt under way) without reaching the peak', () => {
      const { engine, gate } = mk(id);
      play(id, gate, unfinished(id, PARTIAL[id]), 1000);
      expect(engine.hasMeaningfulAttempt?.()).toBe(true);
    });

    it('interrupt() abandons it exactly once; repeated interrupt() returns false; no rep; the next full repetition counts once', () => {
      const { engine, gate } = mk(id);
      const p = play(id, gate, unfinished(id, PARTIAL[id]), 1000);
      expect(p.attempts).toEqual([]); // nothing ended yet
      expect(gate.interrupt()).toBe(true);
      expect(engine.hasMeaningfulAttempt?.()).toBe(false);
      expect(gate.interrupt()).toBe(false);
      expect(gate.interrupt()).toBe(false);
      expect(engine.getRepCount()).toBe(0);
      const next = nextFullRep(id, gate, p.end + 33);
      expect(next.attempts).toEqual(['completed']);
      expect(engine.getRepCount()).toBe(1);
    });

    it('lost frames (the gate path) give exactly one abandoned outcome, no incomplete/uncertain outcome, no rep; the next full repetition counts once', () => {
      const rest = F.PROFILES[id].rest;
      const d = [...unfinished(id, PARTIAL[id], 4), ...F.holdDescriptor(rest, 14), ...F.cycleDescriptors(id, { dwell: 2 }), ...F.holdDescriptor(rest, 6)];
      const r = F.replayTracked(createExerciseEngine(id), F.dropFrames(F.renderFrames(id, d), 6 + 1 + 8 + 3 + 2, 4));
      expect(kinds(r)).toEqual(['abandoned_tracking', 'completed']);
      expect(r.finalRepCount).toBe(1);
    });

    it('a long run of invalid frames still reports it once', () => {
      const rest = F.PROFILES[id].rest;
      const d = [...unfinished(id, PARTIAL[id], 4), ...F.holdDescriptor(rest, 30)];
      const r = F.replayTracked(createExerciseEngine(id), F.dropFrames(F.renderFrames(id, d), 6 + 1 + 8 + 3 + 2, 25));
      expect(kinds(r)).toEqual(['abandoned_tracking']);
      expect(r.finalRepCount).toBe(0);
    });
  });

  describe('state contract', () => {
    it('is false at rest and before any frame, false after a completed repetition, and false after invalidateCycle() and reset()', () => {
      const { engine, gate } = mk(id);
      expect(engine.hasMeaningfulAttempt?.()).toBe(false);
      const rest = F.PROFILES[id].rest;
      // Timestamps are chained (no gap above the gate's 500 ms limit), so nothing here is an interruption.
      const a = play(id, gate, F.holdDescriptor(rest, 6), 1000);
      expect(engine.hasMeaningfulAttempt?.()).toBe(false);

      const done = play(id, gate, [...F.cycleDescriptors(id, { dwell: 2 }), ...F.holdDescriptor(rest, 6)], a.end + 33);
      expect(done.attempts).toEqual(['completed']);
      expect(engine.hasMeaningfulAttempt?.()).toBe(false);

      const b = play(id, gate, unfinished(id, PARTIAL[id]), done.end + 33);
      expect(engine.hasMeaningfulAttempt?.()).toBe(true);
      engine.invalidateCycle?.();
      expect(engine.hasMeaningfulAttempt?.()).toBe(false);

      play(id, gate, unfinished(id, PARTIAL[id]), b.end + 33);
      engine.reset();
      expect(engine.hasMeaningfulAttempt?.()).toBe(false);
    });

    it('stays true from crossing the line until the attempt ends, and does not turn true again for the movement that follows it', () => {
      const { engine, gate } = mk(id);
      const rest = F.PROFILES[id].rest;
      const frames = F.renderFrames(id, [...F.holdDescriptor(rest, 6), ...F.cycleDescriptors(id, { extreme: PARTIAL[id] }), ...F.holdDescriptor(rest, 6)], { t0: 1000 });
      const flags = frames.map((f) => {
        gate.processFrame(f.landmarks, f.tMs);
        return engine.hasMeaningfulAttempt?.() === true;
      });
      const first = flags.indexOf(true);
      const lastTrue = flags.lastIndexOf(true);
      expect(first).toBeGreaterThan(6);
      expect(flags.slice(first, lastTrue + 1).every(Boolean)).toBe(true); // one unbroken stretch
      expect(lastTrue).toBeLessThan(flags.length - 1); // ended when the attempt did
    });
  });
});

describe('engine-contract edge cases', () => {
  it('an engine with no hasMeaningfulAttempt (a fake, or Plank) is never reported as an abandoned attempt', () => {
    const fake: IExerciseEngine = {
      exerciseId: 'squat',
      processFrame: () => ({ movementPhase: 'eccentric', repCompletedThisFrame: false, repCount: 0, formScoreThisFrame: 80, observations: [], progressPercent: 0 }),
      reset: () => {},
      getRepCount: () => 0,
      setRepCount: () => {},
    };
    const gate = new TrackingGate({ exerciseId: 'squat', engine: fake, filter: new LandmarkSmoothingFilter(0.65) });
    F.renderFrames('squat', F.holdDescriptor(175, 6)).forEach((f) => gate.processFrame(f.landmarks, f.tMs));
    expect(gate.interrupt()).toBe(false);
  });

  it('plank implements no attempt state and its interruption never reports an attempt', () => {
    const engine = createExerciseEngine('plank');
    expect(engine.hasMeaningfulAttempt).toBeUndefined();
    const gate = new TrackingGate({ exerciseId: 'plank', engine, filter: new LandmarkSmoothingFilter(0.65) });
    F.renderFrames('plank', F.holdDescriptor(180, 20)).forEach((f) => gate.processFrame(f.landmarks, f.tMs));
    expect(gate.interrupt()).toBe(false);
    expect(gate.interrupt()).toBe(false);
  });

  it('interrupting while reacquiring (the engine was already invalidated) reports nothing', () => {
    const { gate } = mk('squat');
    const p = play('squat', gate, unfinished('squat', PARTIAL.squat), 1000);
    expect(gate.interrupt()).toBe(true);
    play('squat', gate, F.holdDescriptor(175, 2), p.end + 33); // inside the reacquisition window
    expect(gate.interrupt()).toBe(false);
  });
});

describe('the engines use exactly their existing meaningful-attempt lines (no new or moved threshold)', () => {
  /** Held long enough at the extreme that the smoothing filter has converged on it. */
  const holdAt = (id: WorkoutMirrorExerciseId, extreme: F.Descriptor) => {
    const { engine, gate } = mk(id);
    const rest = F.PROFILES[id].rest;
    play(id, gate, [...F.holdDescriptor(rest, 6), rest, ...F.ramp(rest, extreme, 8), ...F.holdDescriptor(extreme, 12)], 1000);
    return { engine, gate };
  };
  // [id, just on the meaningful side, just on the fidget side]. Lines: squat <135, push-up <130, lunges <130, curl <110, press >=120.
  const BOUNDARY: Array<[WorkoutMirrorExerciseId, number, number]> = [
    ['squat', 134, 136],
    ['pushup', 129, 131],
    ['forward_lunge', 129, 131],
    ['reverse_lunge', 129, 131],
    ['bicep_curl', 109, 111],
    ['shoulder_press', 121, 119],
  ];
  it.each(BOUNDARY)('%s: 1° past the line is an attempt, 1° short of it is a fidget', (id, meaningful, fidget) => {
    const a = holdAt(id, meaningful);
    expect(a.engine.hasMeaningfulAttempt?.()).toBe(true);
    expect(a.gate.interrupt()).toBe(true);
    const b = holdAt(id, fidget);
    expect(b.engine.hasMeaningfulAttempt?.()).toBe(false);
    expect(b.gate.interrupt()).toBe(false);
  });

  describe('jumping jack: feet at least 1.5 shoulder widths, OR arms overhead', () => {
    it('feet just past 1.5 with the arms down is an attempt; just short of it is a fidget', () => {
      expect(holdAt('jumping_jack', { feetRatio: 1.52, arms: 0 }).engine.hasMeaningfulAttempt?.()).toBe(true);
      expect(holdAt('jumping_jack', { feetRatio: 1.48, arms: 0 }).engine.hasMeaningfulAttempt?.()).toBe(false);
    });
    it('arms overhead with the feet still narrow is an attempt (arms alone are enough), and interrupting it abandons it once', () => {
      const { engine, gate } = holdAt('jumping_jack', { feetRatio: 0.9, arms: 1 });
      expect(engine.hasMeaningfulAttempt?.()).toBe(true);
      expect(gate.interrupt()).toBe(true);
      expect(gate.interrupt()).toBe(false);
    });
  });
});
