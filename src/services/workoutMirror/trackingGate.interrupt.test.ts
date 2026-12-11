/**
 * U6-D Phase 3 Stage 1 Correction 1: TrackingGate.interrupt(), the explicit lifecycle interruption (Pause, Resume, camera switch).
 *
 * The Stage 1 gate only noticed Pause and camera switches through a timestamp gap above maxFrameGapMs (500 ms). Every scenario here
 * uses a gap BELOW that threshold, and where it matters runs a control without interrupt() to show the gap rule alone would have let
 * the stale repetition through, so a passing test proves interrupt() is what made the difference.
 *
 * Synthetic frames only. Nothing here proves real-camera or MediaPipe accuracy.
 */
import { describe, it, expect, vi } from 'vitest';
import { MirrorPoint, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { LandmarkSmoothingFilter } from './jointGeometry';
import { createExerciseEngine, PlankEngine } from './exerciseEngines';
import { EngineFrameResult, IExerciseEngine } from './exerciseEngines/types';
import * as F from './poseFixtures.testutil';
import { TRACKING_CONFIG } from './poseQuality';
import { GateOutcome, TrackingGate } from './trackingGate';

const DT = 33;
const QUICK_GAP = 200; // a quick pause or camera switch: well under maxFrameGapMs
const NEED = TRACKING_CONFIG.reacquireFrames;

it('the scenario gap is below the timestamp-gap threshold', () => expect(QUICK_GAP).toBeLessThan(TRACKING_CONFIG.maxFrameGapMs));

/** Drives one gate with its own clock, so a test can pause the clock, interrupt and carry on. */
function harness(id: WorkoutMirrorExerciseId, engine: IExerciseEngine = createExerciseEngine(id)) {
  const filter = new LandmarkSmoothingFilter(0.65);
  const gate = new TrackingGate({ exerciseId: id, engine, filter });
  let clock = 1000;
  const outcomes: GateOutcome[] = [];
  const feed = (poses: Array<MirrorPoint[] | null>, gapBeforeMs = 0): GateOutcome[] => {
    const out = poses.map((p, i) => {
      clock += DT + (i === 0 ? gapBeforeMs : 0);
      return gate.processFrame(p, clock);
    });
    outcomes.push(...out);
    return out;
  };
  const results = () => outcomes.map((o) => o.result).filter((r): r is EngineFrameResult => r !== null);
  const reps = () => engine.getRepCount();
  return { gate, engine, filter, feed, results, reps };
}

const poses = (frames: F.Frame[]) => frames.map((f) => f.landmarks);
const sq = F.PROFILES.squat;
const standing = (n: number, options?: F.PoseOptions) => Array.from({ length: n }, () => F.buildPose('squat', sq.rest, options));
/** rest -> bottom of one squat (the repetition is open, nothing credited yet) and the way back up. */
const down = () => poses(F.renderFrames('squat', [sq.rest, ...F.ramp(sq.rest, sq.full, 8), sq.full]));
const up = () => poses(F.renderFrames('squat', [...F.ramp(sq.full, sq.rest, 8), sq.rest, sq.rest]));
const fullRep = () => poses(F.repetitionFrames('squat', 1));

describe('quick pause during a squat repetition (gap below maxFrameGapMs)', () => {
  it('control: without interrupt() the gap rule alone lets the paused repetition complete (the Stage 1 defect)', () => {
    const h = harness('squat');
    h.feed(down());
    h.feed(up(), QUICK_GAP);
    expect(h.reps()).toBe(1);
  });

  it('pause + resume abandon the open repetition, keep the count, require reacquisition, and the next full repetition counts once', () => {
    const h = harness('squat');
    h.feed(down());
    expect(h.results().at(-1)!.movementPhase).not.toBe('idle'); // the repetition is open
    expect(h.reps()).toBe(0);

    h.gate.interrupt(); // Pause
    h.gate.interrupt(); // Resume
    const back = h.feed(up(), QUICK_GAP);

    // reacquisition: the first NEED-1 frames are not analysed, and say so
    back.slice(0, NEED - 1).forEach((o, i) => {
      expect(o.result).toBeNull();
      expect(o.tracking.countingActive).toBe(false);
      expect(o.tracking.status).toBe('unstable');
      expect(o.tracking.reason).toBe('reacquiring');
      expect(o.tracking.reacquire).toEqual({ have: i + 1, need: NEED });
    });
    expect(back[NEED - 1].result).not.toBeNull();
    expect(back[NEED - 1].tracking.status).toBe('recovered');
    expect(h.reps()).toBe(0); // the incomplete repetition was abandoned

    h.feed(fullRep());
    expect(h.reps()).toBe(1);
    expect(h.results().filter((r) => r.repCompletedThisFrame)).toHaveLength(1);
  });

  it('with no gap at all (pause and resume within one frame interval) the repetition is still abandoned', () => {
    const h = harness('squat');
    h.feed(down());
    h.gate.interrupt();
    h.feed(up(), 0);
    expect(h.reps()).toBe(0);
  });
});

describe('quick camera switch', () => {
  /** The new camera sees the person standing, from a different angle and position: a discontinuity with the last valid frame. */
  const newCamera = (n: number) => standing(n, { yawDeg: 60 }).map((p) => p.map((q) => ({ ...q, x: q.x + 0.08 })));

  it('control: without interrupt() the bottom -> new-camera standing discontinuity credits a false repetition', () => {
    const h = harness('squat');
    h.feed(fullRep());
    h.feed(down());
    h.feed(newCamera(15), QUICK_GAP);
    expect(h.reps()).toBe(2);
  });

  it('the previous cycle is abandoned, no false repetition is credited, completed repetitions stay', () => {
    const h = harness('squat');
    h.feed(fullRep());
    expect(h.reps()).toBe(1);
    h.feed(down());

    h.gate.interrupt(); // switch starts
    const fromNew = h.feed(newCamera(15), QUICK_GAP);
    expect(fromNew.slice(0, NEED - 1).every((o) => o.result === null)).toBe(true);
    expect(h.reps()).toBe(1);
    expect(fromNew.some((o) => o.result?.repCompletedThisFrame)).toBe(false);

    h.feed(fullRep());
    expect(h.reps()).toBe(2);
  });

  it('a body side locked before the switch is released: the new camera can commit the other side straight away', () => {
    const h = harness('squat');
    const leftOnly = { visibilityOverrides: { 24: 0.2, 26: 0.2, 28: 0.2 } }; // right hip/knee/ankle hidden
    const rightOnly = { visibilityOverrides: { 23: 0.2, 25: 0.2, 27: 0.2 } };
    h.feed(standing(5, leftOnly));
    expect(h.feed(standing(1, leftOnly))[0].tracking.side).toBe('left');
    h.gate.interrupt();
    const after = h.feed(standing(NEED + 2, rightOnly), QUICK_GAP);
    expect(after.at(-1)!.tracking.side).toBe('right');
    expect(after.at(-1)!.tracking.countingActive).toBe(true);
  });
});

describe('plank: quick pause during a hold', () => {
  // dt 100 ms so the floored seconds give decisive arithmetic: 30 frames = 29 steps = 2.9 s good time.
  const plankPose = () => F.buildPose('plank', 180);
  const feedHold = (gate: TrackingGate, t0: number, n: number) =>
    Array.from({ length: n }, (_, i) => gate.processFrame(plankPose(), t0 + i * 100));

  const setup = () => {
    const engine = new PlankEngine();
    const gate = new TrackingGate({ exerciseId: 'plank', engine, filter: new LandmarkSmoothingFilter(0.65) });
    const before = feedHold(gate, 1000, 30).at(-1)!.result!;
    return { engine, gate, before, lastT: 1000 + 29 * 100 };
  };

  it('control: without interrupt() the first frame after a 400 ms pause is credited a 200 ms step', () => {
    const { gate, before, lastT } = setup();
    expect(before.goodFormDurationSec).toBe(2); // 2.9 s
    const first = gate.processFrame(plankPose(), lastT + 400)!.result!;
    expect(first.goodFormDurationSec).toBe(3); // 3.1 s: the paused interval leaked in
  });

  it('earned time is kept, the paused interval is not credited, and the first analysed frame back adds no time', () => {
    const { engine, gate, before, lastT } = setup();
    expect(before.goodFormDurationSec).toBe(2);

    gate.interrupt(); // Pause
    expect(engine.getRepCount()).toBe(2); // preserved
    gate.interrupt(); // Resume

    const back = feedHold(gate, lastT + 400, 15); // resumes 400 ms later (< maxFrameGapMs)
    expect(back.slice(0, NEED - 1).every((o) => o.result === null)).toBe(true);
    const firstAnalysed = back[NEED - 1].result!;
    expect(firstAnalysed.goodFormDurationSec).toBe(before.goodFormDurationSec);
    expect(firstAnalysed.activeDurationSec).toBe(before.activeDurationSec);
    expect(firstAnalysed.repCompletedThisFrame).toBe(false);

    // Engine sees frames NEED..15 → 10 steps of 100 ms after the zero-time first frame: 2.9 + 1.0 = 3.9 s.
    // Crediting the pause (or a capped first step) would reach 4.1 s or more.
    const last = back.at(-1)!.result!;
    expect(last.goodFormDurationSec).toBe(3);
    expect(last.activeDurationSec).toBe(3);
    expect(last.movementPhase).toBe('hold');
  });
});

describe('regression', () => {
  it('repeated interrupt() calls in every state never change the completed count, and never reset or overwrite the engine', () => {
    const engine = createExerciseEngine('squat');
    const reset = vi.spyOn(engine, 'reset');
    const setRepCount = vi.spyOn(engine, 'setRepCount');
    const h = harness('squat', engine);

    h.gate.interrupt(); // before the first frame
    h.gate.interrupt();
    h.feed(standing(NEED));
    h.feed(fullRep());
    h.feed(fullRep());
    expect(h.reps()).toBe(2);

    for (let i = 0; i < 5; i++) h.gate.interrupt(); // interrupted
    expect(h.reps()).toBe(2);
    h.feed(standing(2)); // reacquiring
    h.gate.interrupt();
    h.gate.interrupt();
    h.feed([null, null]); // interrupted by frames
    h.gate.interrupt();
    expect(h.reps()).toBe(2);
    expect(reset).not.toHaveBeenCalled();
    expect(setRepCount).not.toHaveBeenCalled();

    h.feed(standing(NEED));
    h.feed(fullRep());
    expect(h.reps()).toBe(3);
  });

  it('interrupt() during reacquisition restarts the window', () => {
    const h = harness('squat');
    h.feed(standing(3));
    h.gate.interrupt();
    h.feed(standing(NEED - 1));
    h.gate.interrupt(); // e.g. paused again before counting resumed
    const out = h.feed(standing(NEED));
    expect(out.slice(0, NEED - 1).every((o) => o.result === null)).toBe(true);
    expect(out[NEED - 1].result).not.toBeNull();
  });

  it('repeated interrupt() calls keep plank durations', () => {
    const engine = new PlankEngine();
    const gate = new TrackingGate({ exerciseId: 'plank', engine, filter: new LandmarkSmoothingFilter(0.65) });
    let last: EngineFrameResult | null = null;
    for (let i = 0; i < 40; i++) last = gate.processFrame(F.buildPose('plank', 180), 1000 + i * 100).result ?? last;
    for (let i = 0; i < 6; i++) gate.interrupt();
    expect(engine.getRepCount()).toBe(last!.goodFormDurationSec);
    expect(last!.goodFormDurationSec).toBe(3);
  });

  it('the smoothing filter is reset: the first analysed frame after an interruption carries none of the pre-interruption pose', () => {
    const filter = new LandmarkSmoothingFilter(0.65);
    const reset = vi.spyOn(filter, 'reset');
    const gate = new TrackingGate({ exerciseId: 'squat', engine: createExerciseEngine('squat'), filter });
    gate.processFrame(F.buildPose('squat', sq.full), 1000);
    gate.interrupt();
    expect(reset).toHaveBeenCalled();
    const fresh = F.buildPose('squat', sq.rest);
    const out = gate.processFrame(fresh, 1033);
    expect(out.smoothed![25].y).toBeCloseTo(fresh[25].y, 10); // no blend with the old bottom pose
  });

  it('after an interruption the lost timer starts at the next frame, not at the last frame before the pause', () => {
    const h = harness('squat');
    h.feed(standing(5));
    h.gate.interrupt();
    const [first] = h.feed([null], 3000); // a long pause, then no person
    expect(first.tracking.status).toBe('unstable');
    const later = h.feed(Array.from({ length: Math.ceil(TRACKING_CONFIG.lostAfterMs / DT) + 1 }, () => null));
    expect(later.at(-1)!.tracking.status).toBe('lost');
  });

  it('ordinary tracking without interruptions is unchanged: same results as the Stage 1 replay on every exercise', () => {
    for (const id of F.ALL_EXERCISE_IDS) {
      const frames = id === 'plank' ? F.renderFrames('plank', F.holdDescriptor(180, 60), { dtMs: 100 }) : F.repetitionFrames(id, 3);
      const h = harness(id);
      frames.forEach((f) => h.gate.processFrame(f.landmarks, f.tMs));
      const reference = F.replayTracked(createExerciseEngine(id), frames);
      expect(h.engine.getRepCount()).toBe(reference.finalRepCount);
      expect(reference.engineCalls).toBe(frames.length);
    }
  });
});
