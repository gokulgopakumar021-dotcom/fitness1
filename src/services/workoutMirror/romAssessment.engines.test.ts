/**
 * U6-D Phase 3 Stage 3: ROM assessment through the REAL engines and the REAL TrackingGate, on deterministic synthetic frames.
 *
 * What this is: proof that the engines hand the classifier their measured extremum, that the classes line up with the Stage 2 outcomes,
 * that ROM never changes a count, and that dropped or hidden landmarks are reported as "not assessed" and never as poor range.
 *
 * What this is NOT: the camera pipeline. The frames are clean geometry from poseFixtures.testutil.ts. No MediaPipe, no lens, no
 * lighting, no real body. Nothing here shows that real people reach these angles in real frames, or that 2D angles from one phone
 * camera match true joint angles. See the Stage 3 report for the on-device checks that are still required.
 * (The pure classifier is tested separately in romAssessment.algorithm.test.ts.)
 */
import { describe, it, expect } from 'vitest';
import { POSE_LANDMARKS as L, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { LandmarkSmoothingFilter } from './jointGeometry';
import { createExerciseEngine } from './exerciseEngines';
import type { AttemptAssessment, RomClassification } from './exerciseEngines/types';
import { classifyRom } from './exerciseEngines/romAssessment';
import { TrackingGate } from './trackingGate';
import * as F from './poseFixtures.testutil';

type AngleId = 'squat' | 'pushup' | 'forward_lunge' | 'reverse_lunge' | 'bicep_curl' | 'shoulder_press';
const ANGLE_IDS: AngleId[] = ['squat', 'pushup', 'forward_lunge', 'reverse_lunge', 'bicep_curl', 'shoulder_press'];
const REP_IDS = F.REP_EXERCISE_IDS as WorkoutMirrorExerciseId[];
const UNSUPPORTED_CLAIM = /perfect|flawless|safe|injur|excellent|great|strict|clean|solid|crisp|elite|proper|correct|good form|bad form|poor form|recover/i;

/**
 * Extremes per exercise, using each engine's own existing numbers (the same ones the Stage 2 tests use):
 *   full ......... a normal full-range repetition (fixture profile)
 *   justShort .... one degree inside the engine's cue margin: borderline
 *   clearlyShort . one degree past the margin: a clear shortfall
 *   partial ...... a clear partial attempt
 */
const EXT: Record<AngleId, { justShort: number; clearlyShort: number; partial: number }> = {
  squat: { justShort: 99, clearlyShort: 103, partial: 120 },
  pushup: { justShort: 93, clearlyShort: 97, partial: 115 },
  forward_lunge: { justShort: 99, clearlyShort: 106, partial: 120 },
  reverse_lunge: { justShort: 99, clearlyShort: 106, partial: 120 },
  bicep_curl: { justShort: 61, clearlyShort: 71, partial: 90 },
  shoulder_press: { justShort: 161, clearlyShort: 154, partial: 140 },
};
const FULL_JACK: F.JackState = { feetRatio: 1.9, arms: 1 };
const JACK = {
  full: FULL_JACK,
  borderline: { feetRatio: 1.55, arms: 1 } as F.JackState, // arms overhead, feet 1.5..1.6
  feetOnly: { feetRatio: 1.9, arms: 0 } as F.JackState, // arms never overhead
  armsOnly: { feetRatio: 1.3, arms: 1 } as F.JackState, // feet never open
};

const attemptsOf = (r: F.ReplayResult) => r.results.flatMap((x) => (x?.attempt ? [x.attempt] : []));
const run = (id: WorkoutMirrorExerciseId, d: F.Descriptor[], smooth = false) => F.replay(createExerciseEngine(id), F.renderFrames(id, d), { smooth });
const cycle = (id: WorkoutMirrorExerciseId, extreme?: F.Descriptor) => F.cycleDescriptors(id, extreme === undefined ? {} : { extreme });
const only = (a: AttemptAssessment[]): AttemptAssessment => {
  expect(a).toHaveLength(1);
  return a[0];
};

const MAP: Record<string, RomClassification> = { completed: 'sufficient', incomplete_range: 'limited', uncertain_range: 'uncertain', abandoned_tracking: 'unavailable' };

describe.each(ANGLE_IDS)('%s: ROM through the engine (algorithm fed by the real extremum)', (id) => {
  const e = EXT[id];
  const p = F.PROFILES[id];

  it('a full repetition is counted once and its ROM is sufficient, measured against the engine criterion', () => {
    const r = run(id, cycle(id));
    expect(r.finalRepCount).toBe(1);
    const a = only(attemptsOf(r));
    expect(a.outcome).toBe('completed');
    expect(a.rom).toMatchObject({ classification: 'sufficient' });
    expect(a.rom?.measuredValue).toBeDefined();
    expect(a.rom?.criterionValue).toBe(ID_CRITERION[id]);
    // measured value really is the extremum the fixture reached (full profile), not a constant
    expect(Math.abs((a.rom?.measuredValue as number) - (p.full as number))).toBeLessThanOrEqual(1);
    expect(a.rangeOfMotion).toBe('met');
    expect(a.message).toBeUndefined();
  });

  it('a clearly limited range is NOT counted and its ROM is limited', () => {
    const r = run(id, cycle(id, e.clearlyShort));
    expect(r.finalRepCount).toBe(0);
    const a = only(attemptsOf(r));
    expect(a).toMatchObject({ outcome: 'incomplete_range', rangeOfMotion: 'not_met', movementSequence: 'not_met' });
    expect(a.rom?.classification).toBe('limited');
    expect(Math.abs((a.rom?.measuredValue as number) - e.clearlyShort)).toBeLessThanOrEqual(1);
  });

  it('a borderline range is NOT counted and its ROM stays uncertain (never silently positive, never labelled limited)', () => {
    const r = run(id, cycle(id, e.justShort));
    expect(r.finalRepCount).toBe(0);
    const a = only(attemptsOf(r));
    expect(a).toMatchObject({ outcome: 'uncertain_range', rangeOfMotion: 'unavailable', movementSequence: 'unavailable' });
    expect(a.rom?.classification).toBe('uncertain');
    expect(a.rom?.message).not.toMatch(/limited|target reached/);
  });

  it('a clear partial attempt: not counted, limited; the ROM text is the wording for this exercise', () => {
    const a = only(attemptsOf(run(id, cycle(id, e.partial))));
    expect(a.rom?.classification).toBe('limited');
    expect(a.rom?.message).toBe(classifyRom(id, { extremeDeg: e.partial }).message);
  });

  it('a movement too small to be an attempt produces no assessment at all (so no ROM claim either way)', () => {
    const fidget = { squat: 140, pushup: 136, forward_lunge: 138, reverse_lunge: 138, bicep_curl: 125, shoulder_press: 112 }[id];
    expect(attemptsOf(run(id, cycle(id, fidget)))).toEqual([]);
  });

  it('through the smoothing filter, a repetition with a short dwell at the extreme is still sufficient', () => {
    const r = run(id, [...F.cycleDescriptors(id, { dwell: 2 })], true);
    expect(only(attemptsOf(r)).rom?.classification).toBe('sufficient');
  });
});

/** The criterion each engine uses; asserted so a change to either side of the engine/table pair is caught here. */
const ID_CRITERION: Record<AngleId, number> = { squat: 98, pushup: 92, forward_lunge: 98, reverse_lunge: 98, bicep_curl: 60, shoulder_press: 162 };

/** Squat, push-up, curl and press can complete straight from their peak phase when the return is one frame (the lunge engine always passes through its closing phase first). */
describe.each(['squat', 'pushup', 'bicep_curl', 'shoulder_press'] as const)('%s: a repetition that returns to the start in one frame (completed straight from the peak phase)', (id) => {
  it('is counted once and still reports its own measured extremum', () => {
    const step = id === 'shoulder_press' ? 1 : -1; // one degree further into the range than the criterion
    for (const v of [F.PROFILES[id].full as number, ID_CRITERION[id] + step]) {
      const r = run(id, F.cycleDescriptors(id, { extreme: v, dwell: 2, framesBack: 1 }));
      expect(r.finalRepCount, `${id} @ ${v}`).toBe(1);
      const a = only(attemptsOf(r));
      expect(a.rom?.classification).toBe('sufficient');
      expect(Math.abs((a.rom?.measuredValue as number) - v), `${id} @ ${v}`).toBeLessThanOrEqual(1);
    }
  });
});

describe('jumping jack: ROM through the engine', () => {
  const id = 'jumping_jack' as const;

  it('a full jack counts once and is sufficient', () => {
    const r = run(id, cycle(id, JACK.full));
    expect(r.finalRepCount).toBe(1);
    const a = only(attemptsOf(r));
    expect(a.rom).toMatchObject({ classification: 'sufficient', measure: 'foot_spread_and_arm_height', criterionValue: 1.6 });
    expect(a.rom?.measuredValue).toBeGreaterThanOrEqual(1.6);
  });

  it('feet wide, arms never overhead: not counted, limited, arms named', () => {
    const r = run(id, cycle(id, JACK.feetOnly));
    expect(r.finalRepCount).toBe(0);
    expect(only(attemptsOf(r)).rom).toMatchObject({ classification: 'limited', shortfall: 'arms', message: 'Measured arm height was limited.' });
  });

  it('arms overhead, feet never open: not counted, limited, feet named', () => {
    const r = run(id, cycle(id, JACK.armsOnly));
    expect(r.finalRepCount).toBe(0);
    expect(only(attemptsOf(r)).rom).toMatchObject({ classification: 'limited', shortfall: 'feet', message: 'Measured foot spread was limited.' });
  });

  it('arms overhead with feet in the engine margin: not counted, uncertain', () => {
    const r = run(id, cycle(id, JACK.borderline));
    expect(r.finalRepCount).toBe(0);
    const a = only(attemptsOf(r));
    expect(a.outcome).toBe('uncertain_range');
    expect(a.rom?.classification).toBe('uncertain');
  });

  it('feet wide first and arms up only after the feet closed: not counted, limited as a COMBINATION shortfall, neither range called limited', () => {
    const rest = F.PROFILES[id].rest;
    const d: F.Descriptor[] = [rest, ...F.ramp(rest, JACK.feetOnly, 6), ...F.ramp(JACK.feetOnly, { feetRatio: 1.4, arms: 1 }, 5), ...F.ramp({ feetRatio: 1.4, arms: 1 }, rest, 8)];
    const r = run(id, d);
    expect(r.finalRepCount).toBe(0);
    const a = only(attemptsOf(r));
    expect(a.outcome).toBe('incomplete_range');
    expect(a.rom).toMatchObject({ classification: 'limited', shortfall: 'combined_position', message: 'Arms and feet did not reach the open position together.' });
    expect(a.rom?.message).not.toMatch(/limited|arm height|foot spread/i);
  });

  it('a small feet-only movement is not an attempt: no assessment', () => {
    expect(attemptsOf(run(id, cycle(id, { feetRatio: 1.42, arms: 0 })))).toEqual([]);
  });
});

describe('the ROM class agrees with the Stage 2 outcome across a sweep of extremes, and never changes a count', () => {
  /** Integer extremes from well inside the range to well short of it, on each side of the existing margin. */
  const SWEEP: Record<AngleId, number[]> = {
    squat: range(88, 124),
    pushup: range(84, 124),
    forward_lunge: range(88, 126),
    reverse_lunge: range(88, 126),
    bicep_curl: range(50, 100),
    shoulder_press: range(170, 124, -1),
  };
  function range(from: number, to: number, step = from <= to ? 1 : -1): number[] {
    const out: number[] = [];
    for (let v = from; step > 0 ? v <= to : v >= to; v += step) out.push(v);
    return out;
  }

  it.each(ANGLE_IDS)('%s: counted <=> sufficient, uncertain_range <=> uncertain, incomplete_range <=> limited', (id) => {
    let seenAll = new Set<string>();
    for (const v of SWEEP[id]) {
      const r = run(id, cycle(id, v));
      const a = attemptsOf(r);
      expect(a).toHaveLength(1);
      const attempt = a[0];
      expect(attempt.rom?.classification, `${id} @ ${v}`).toBe(MAP[attempt.outcome]);
      // the reported measurement is this repetition's own extremum, whichever path ended it (not a constant, not a neighbour's)
      expect(Math.abs((attempt.rom?.measuredValue as number) - v), `${id} @ ${v}`).toBeLessThanOrEqual(1);
      expect(attempt.rangeOfMotion, `${id} @ ${v}`).toBe(attempt.rom?.classification === 'sufficient' ? 'met' : attempt.rom?.classification === 'limited' ? 'not_met' : 'unavailable');
      // ROM never changes a count: only a completed attempt counts, exactly once
      expect(r.finalRepCount, `${id} @ ${v}`).toBe(attempt.outcome === 'completed' ? 1 : 0);
      // and a counted repetition is never reported as anything but a measured, sufficient range
      if (r.finalRepCount === 1) expect(attempt.rom?.classification).toBe('sufficient');
      seenAll.add(attempt.rom!.classification);
    }
    expect(seenAll).toEqual(new Set(['sufficient', 'uncertain', 'limited']));
  });

  it('the Stage 2 dimensions keep their Stage 2 values for every outcome', () => {
    const want: Record<string, Pick<AttemptAssessment, 'rangeOfMotion' | 'movementSequence' | 'tracking'>> = {
      completed: { rangeOfMotion: 'met', movementSequence: 'met', tracking: 'unavailable' },
      incomplete_range: { rangeOfMotion: 'not_met', movementSequence: 'not_met', tracking: 'unavailable' },
      uncertain_range: { rangeOfMotion: 'unavailable', movementSequence: 'unavailable', tracking: 'unavailable' },
    };
    for (const id of ANGLE_IDS) {
      for (const v of [F.PROFILES[id].full as number, EXT[id].justShort, EXT[id].clearlyShort]) {
        const a = only(attemptsOf(run(id, cycle(id, v))));
        expect(a).toMatchObject(want[a.outcome]);
      }
    }
  });
});

/* ----------------------------------------------------------------------------------------------------------------- */
/* The gate: tracking, dropped and hidden landmarks                                                                    */
/* ----------------------------------------------------------------------------------------------------------------- */

const IN_CYCLE = ['eccentric', 'inflection', 'concentric'];
/** Both sides of every landmark the engine's count needs (poseQuality.REQUIRED_LANDMARKS); hiding these makes the gate reject frames. */
const REQUIRED = (id: WorkoutMirrorExerciseId) => F.PROFILES[id].requiredLandmarks;

function tracked(id: WorkoutMirrorExerciseId, frames: F.Frame[]) {
  return F.replayTracked(createExerciseEngine(id), frames, {});
}

describe.each(REP_IDS)('%s: tracking and ROM stay separate', (id) => {
  const partial: F.Descriptor = id === 'jumping_jack' ? JACK.feetOnly : EXT[id as AngleId].partial;

  it('a full repetition through the gate: ROM sufficient AND tracking met, each reported on its own', () => {
    const r = tracked(id, F.renderFrames(id, [...F.holdDescriptor(F.PROFILES[id].rest, 8), ...F.cycleDescriptors(id, { dwell: 2 }), ...F.holdDescriptor(F.PROFILES[id].rest, 4)]));
    expect(r.finalRepCount).toBe(1);
    const a = r.attempts.map((x) => x.attempt);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ outcome: 'completed', tracking: 'met', movementSequence: 'met', rangeOfMotion: 'met' });
    expect(a[0].rom?.classification).toBe('sufficient');
  });

  it('a limited range through the gate keeps ROM limited and tracking met (poor range is not poor tracking)', () => {
    const frames = F.renderFrames(id, [...F.holdDescriptor(F.PROFILES[id].rest, 8), ...F.cycleDescriptors(id, { extreme: partial, dwell: 2 }), ...F.holdDescriptor(F.PROFILES[id].rest, 4)]);
    const r = tracked(id, frames);
    expect(r.finalRepCount).toBe(0);
    const a = r.attempts.map((x) => x.attempt);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ outcome: 'incomplete_range', tracking: 'met', rangeOfMotion: 'not_met' });
    expect(a[0].rom?.classification).toBe('limited');
  });

  /** Index of the first frame at which a reference engine reports a meaningful attempt under way. */
  const meaningfulAt = (frames: F.Frame[]) => {
    const engine = createExerciseEngine(id);
    const filter = new LandmarkSmoothingFilter(0.65);
    for (let i = 0; i < frames.length; i++) {
      engine.processFrame(filter.filter(frames[i].landmarks!), frames[i].tMs);
      if (engine.hasMeaningfulAttempt?.()) return i;
    }
    return -1;
  };

  it('landmarks that drop out mid-repetition: ROM is unavailable (tracking interrupted), NEVER limited; nothing is counted', () => {
    const rest = F.PROFILES[id].rest;
    const base = F.renderFrames(id, [...F.holdDescriptor(rest, 8), ...F.ramp(rest, partial, 10), ...F.holdDescriptor(partial, 4), ...F.ramp(partial, rest, 10), ...F.holdDescriptor(rest, 6)]);
    const k = meaningfulAt(base);
    expect(k).toBeGreaterThan(-1);
    const frames = F.dropFrames(base, k + 2, 6);
    const r = tracked(id, frames);
    const a = r.attempts.map((x) => x.attempt);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ outcome: 'abandoned_tracking', rangeOfMotion: 'unavailable', movementSequence: 'unavailable', tracking: 'not_met' });
    expect(a[0].rom).toMatchObject({ classification: 'unavailable', reason: 'tracking_interrupted' });
    expect(a[0].rom?.measuredValue).toBeUndefined();
    expect(r.finalRepCount).toBe(0);
  });

  it('low-visibility landmarks are treated the same way (a camera problem, not a range finding)', () => {
    const rest = F.PROFILES[id].rest;
    const base = F.renderFrames(id, [...F.holdDescriptor(rest, 8), ...F.ramp(rest, partial, 10), ...F.holdDescriptor(partial, 4), ...F.ramp(partial, rest, 10), ...F.holdDescriptor(rest, 6)]);
    const k = meaningfulAt(base);
    const frames = F.setVisibility(base, k + 2, 6, REQUIRED(id), 0.1);
    const r = tracked(id, frames);
    const a = r.attempts.map((x) => x.attempt);
    expect(a).toHaveLength(1);
    expect(a[0].outcome).toBe('abandoned_tracking');
    expect(a[0].rom?.classification).toBe('unavailable');
    expect(r.attempts.some((x) => x.attempt.rom?.classification === 'limited')).toBe(false);
    expect(r.finalRepCount).toBe(0);
  });

  it('a fidget whose landmarks drop out produces no assessment at all (nothing to say about range)', () => {
    const fidget = id === 'jumping_jack' ? ({ feetRatio: 1.42, arms: 0 } as F.JackState) : ({ squat: 140, pushup: 135, forward_lunge: 140, reverse_lunge: 140, bicep_curl: 125, shoulder_press: 110 } as Record<string, number>)[id];
    const rest = F.PROFILES[id].rest;
    const base = F.renderFrames(id, [...F.holdDescriptor(rest, 8), ...F.ramp(rest, fidget, 10), ...F.holdDescriptor(fidget, 4)]);
    const r = tracked(id, F.dropFrames(base, 18, 6));
    expect(r.attempts).toEqual([]);
    expect(IN_CYCLE).toContain(r.phases.filter(Boolean).slice(-1)[0] ?? 'eccentric');
  });
});

describe('sided exercises: the same range is measured whichever side faces the camera', () => {
  const SIDED: AngleId[] = ['squat', 'pushup', 'bicep_curl', 'shoulder_press'];
  const sideChain: Record<AngleId, { left: number[]; right: number[] }> = {
    squat: { left: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE], right: [L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE] },
    pushup: { left: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST], right: [L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST] },
    bicep_curl: { left: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST], right: [L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST] },
    shoulder_press: { left: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST], right: [L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST] },
    forward_lunge: { left: [], right: [] },
    reverse_lunge: { left: [], right: [] },
  };

  const assess = (id: AngleId, extreme: number | undefined, hidden: 'left' | 'right') => {
    const rest = F.PROFILES[id].rest;
    const frames = F.renderFrames(id, [...F.holdDescriptor(rest, 8), ...F.cycleDescriptors(id, extreme === undefined ? { dwell: 2 } : { extreme, dwell: 2 }), ...F.holdDescriptor(rest, 4)], {
      visibilityOverrides: Object.fromEntries(sideChain[id][hidden].map((i) => [i, 0.1])),
    });
    const r = tracked(id, frames);
    return { r, a: r.attempts.map((x) => x.attempt) };
  };

  it.each(SIDED)('%s: left side hidden vs right side hidden give the same classification and the same measured range', (id) => {
    for (const extreme of [undefined, EXT[id].justShort, EXT[id].clearlyShort]) {
      const L1 = assess(id, extreme, 'right'); // right hidden: reads the left
      const R1 = assess(id, extreme, 'left'); // left hidden: reads the right
      expect(L1.a).toHaveLength(1);
      expect(R1.a).toHaveLength(1);
      expect(L1.a[0].outcome).toBe(R1.a[0].outcome);
      expect(L1.a[0].rom?.classification).toBe(R1.a[0].rom?.classification);
      expect(Math.abs((L1.a[0].rom?.measuredValue as number) - (R1.a[0].rom?.measuredValue as number))).toBeLessThanOrEqual(1);
      expect(L1.r.finalRepCount).toBe(R1.r.finalRepCount);
      expect(L1.a[0].tracking).toBe('met');
    }
  });

  it.each(SIDED)('%s: if BOTH sides are hidden the range is not assessed (unavailable), and nothing is counted', (id) => {
    const rest = F.PROFILES[id].rest;
    const base = F.renderFrames(id, [...F.holdDescriptor(rest, 8), ...F.ramp(rest, EXT[id].partial, 10), ...F.holdDescriptor(EXT[id].partial, 4), ...F.ramp(EXT[id].partial, rest, 10), ...F.holdDescriptor(rest, 6)]);
    const frames = F.setVisibility(base, 12, 8, [...sideChain[id].left, ...sideChain[id].right], 0.1);
    const r = tracked(id, frames);
    expect(r.finalRepCount).toBe(0);
    for (const x of r.attempts) expect(x.attempt.rom?.classification).not.toBe('limited');
  });
});

describe('forward and reverse lunge: the lead knee is measured whichever leg leads', () => {
  it.each(['forward_lunge', 'reverse_lunge'] as const)('%s: left lead and right lead are classified alike', (id) => {
    for (const extreme of [undefined, EXT[id].justShort, EXT[id].clearlyShort] as const) {
      const out = (['left', 'right'] as const).map((leadSide) => {
        const frames = F.renderFrames(id, F.cycleDescriptors(id, extreme === undefined ? {} : { extreme }), { leadSide });
        const r = F.replay(createExerciseEngine(id), frames, { smooth: false });
        return only(attemptsOf(r)).rom!.classification;
      });
      expect(out[0]).toBe(out[1]);
    }
  });
});

describe('state does not leak between repetitions, outcomes or exercises', () => {
  it.each(ANGLE_IDS)('%s: sufficient -> limited -> uncertain -> sufficient on ONE engine reports each from its own extremum', (id) => {
    const e = EXT[id];
    const d = [...cycle(id), ...cycle(id, e.clearlyShort), ...cycle(id, e.justShort), ...cycle(id)];
    const r = run(id, d);
    const a = attemptsOf(r);
    expect(a.map((x) => x.rom?.classification)).toEqual(['sufficient', 'limited', 'uncertain', 'sufficient']);
    expect(r.finalRepCount).toBe(2);
    // the last repetition's measurement is its own: not the earlier limited extremum
    expect(Math.abs((a[3].rom!.measuredValue as number) - (F.PROFILES[id].full as number))).toBeLessThanOrEqual(1);
    expect(Math.abs((a[1].rom!.measuredValue as number) - e.clearlyShort)).toBeLessThanOrEqual(1);
  });

  it('jumping jack: sufficient -> limited -> uncertain -> sufficient', () => {
    const id = 'jumping_jack';
    const r = run(id, [...cycle(id), ...cycle(id, JACK.feetOnly), ...cycle(id, JACK.borderline), ...cycle(id)]);
    expect(attemptsOf(r).map((x) => x.rom?.classification)).toEqual(['sufficient', 'limited', 'uncertain', 'sufficient']);
    expect(r.finalRepCount).toBe(2);
  });

  it('after an abandoned attempt the next repetition is assessed from scratch', () => {
    for (const id of REP_IDS) {
      const engine = createExerciseEngine(id);
      const gate = new TrackingGate({ exerciseId: id, engine, filter: new LandmarkSmoothingFilter(0.65) });
      const rest = F.PROFILES[id].rest;
      const partial: F.Descriptor = id === 'jumping_jack' ? JACK.feetOnly : EXT[id as AngleId].partial;
      const first = F.renderFrames(id, [...F.holdDescriptor(rest, 6), ...F.ramp(rest, partial, 8), ...F.holdDescriptor(partial, 3)]);
      first.forEach((f) => gate.processFrame(f.landmarks, f.tMs));
      expect(gate.interrupt()).toBe(true);
      const t0 = first[first.length - 1].tMs + 33;
      const next = F.renderFrames(id, [...F.holdDescriptor(rest, 10), ...F.cycleDescriptors(id, { dwell: 2 }), ...F.holdDescriptor(rest, 4)], { t0 });
      const seen: AttemptAssessment[] = [];
      next.forEach((f) => {
        const o = gate.processFrame(f.landmarks, f.tMs);
        if (o.attempt) seen.push(o.attempt);
      });
      expect(seen).toHaveLength(1);
      expect(seen[0].rom?.classification, id).toBe('sufficient');
      expect(engine.getRepCount()).toBe(1);
    }
  });

  it('exercises do not share measurements: each engine reports its own measure name', () => {
    const measure = (id: WorkoutMirrorExerciseId) => only(attemptsOf(run(id, cycle(id)))).rom?.measure;
    expect(measure('squat')).toBe('knee_angle');
    expect(measure('forward_lunge')).toBe('knee_angle');
    expect(measure('pushup')).toBe('elbow_angle');
    expect(measure('bicep_curl')).toBe('elbow_angle');
    expect(measure('shoulder_press')).toBe('elbow_angle');
    expect(measure('jumping_jack')).toBe('foot_spread_and_arm_height');
  });
});

describe('wording seen through the engines', () => {
  it('every ROM message and positive cue the engines produce is free of form, safety and score claims', () => {
    const msgs: string[] = [];
    for (const id of REP_IDS) {
      const e = id === 'jumping_jack' ? null : EXT[id as AngleId];
      const seqs: F.Descriptor[][] =
        id === 'jumping_jack'
          ? [cycle(id), cycle(id, JACK.feetOnly), cycle(id, JACK.armsOnly), cycle(id, JACK.borderline)]
          : [cycle(id), cycle(id, e!.partial), cycle(id, e!.justShort), cycle(id, e!.clearlyShort)];
      for (const s of seqs) {
        const r = run(id, [...s, ...F.holdDescriptor(F.PROFILES[id].rest, 2)]);
        r.results.forEach((x) => {
          if (x?.attempt?.rom) msgs.push(x.attempt.rom.message);
          x?.observations.filter((o) => o.category === 'positive').forEach((o) => msgs.push(o.message));
        });
      }
    }
    expect(msgs.length).toBeGreaterThan(24);
    for (const m of msgs) {
      expect(m).not.toMatch(UNSUPPORTED_CLAIM);
      expect(m).not.toMatch(/\d/);
    }
  });

  it('the positive cue of a counted repetition is the ROM message of that repetition', () => {
    for (const id of REP_IDS) {
      const r = run(id, cycle(id));
      const done = r.results.find((x) => x?.attempt?.outcome === 'completed')!;
      const positives = done.observations.filter((o) => o.category === 'positive');
      if (positives.length) expect(positives[0].message).toBe(done.attempt!.rom!.message);
    }
  });
});

describe('plank stays duration-based', () => {
  it('produces no attempt and no ROM assessment, on any frame, while the hold time still accrues', () => {
    const id = 'plank' as const;
    const frames = F.renderFrames(id, F.holdDescriptor(F.PROFILES[id].full, 120));
    const engine = createExerciseEngine(id);
    const r = F.replay(engine, frames, { smooth: false });
    expect(attemptsOf(r)).toEqual([]);
    expect(r.results.every((x) => x && x.attempt === undefined)).toBe(true);
    expect(engine.getRepCount()).toBeGreaterThan(0); // seconds of good-form hold, as before
    expect(engine.hasMeaningfulAttempt).toBeUndefined();
  });

  it('through the gate: no attempts, an interruption keeps the hold already earned', () => {
    const id = 'plank' as const;
    const frames = F.renderFrames(id, F.holdDescriptor(F.PROFILES[id].full, 120));
    const engine = createExerciseEngine(id);
    const r = F.replayTracked(engine, F.dropFrames(frames, 80, 10));
    expect(r.attempts).toEqual([]);
    expect(engine.getRepCount()).toBeGreaterThan(0);
    expect(classifyRom('plank', { extremeDeg: 175 })).toMatchObject({ classification: 'unavailable', reason: 'not_applicable' });
  });
});
