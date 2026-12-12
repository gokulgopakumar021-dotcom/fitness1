/**
 * U6-D Phase 3 Stage 2: partial repetitions and attempt outcomes, at engine level, for every repetition exercise.
 *
 * Synthetic, deterministic fixtures only (poseFixtures.testutil.ts). They show how the ENGINES react to clean geometry. They say nothing
 * about real cameras or MediaPipe, or about whether real people reach these joint angles in real frames: see the Stage 2 report for the
 * device checks that are still needed.
 *
 * Each case table below uses the engine's OWN thresholds (quoted in the engine files), because every engine reads different joints:
 *   peak ........ the engine's existing bottom / peak / lockout / open phase. Reaching it is required for a repetition to count.
 *   borderline .. the engine's existing cue margin just short of the peak: a miss the camera cannot resolve (reported as uncertain).
 *   meaningful .. the engine's existing line below which a movement is a fidget, not an attempt (no outcome at all).
 */
import { describe, it, expect } from 'vitest';
import { WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { createExerciseEngine } from './exerciseEngines';
import type { AttemptAssessment } from './exerciseEngines/types';
import * as F from './poseFixtures.testutil';

type AngleId = Exclude<WorkoutMirrorExerciseId, 'plank' | 'jumping_jack'>;
const ANGLE_IDS: AngleId[] = ['squat', 'pushup', 'forward_lunge', 'reverse_lunge', 'bicep_curl', 'shoulder_press'];
const REP_IDS = F.REP_EXERCISE_IDS as WorkoutMirrorExerciseId[];

interface Case {

  peak: number;
  /** One degree short of the peak: inside the borderline band (uncertain, not counted). */
  justShort: number;
  /** One degree past the borderline band: a clear shortfall (incomplete, not counted). */
  clearlyShort: number;
  /** A clear partial attempt. */
  partial: number;
  /** Where the partial attempt turns around part-way: the movement reverses by about 20 degrees, then goes on to the full range. */
  reversal: number;
  /** A movement too small to be an attempt: no outcome at all. */
  fidget: number;
  /** Word that the not-counted message must contain, so the wording is exercise-specific. */
  noun: RegExp;
}

const CASES: Record<AngleId, Case> = {
  squat: { peak: 98, justShort: 99, clearlyShort: 103, partial: 120, reversal: 140, fidget: 140, noun: /squat/ },
  pushup: { peak: 91, justShort: 93, clearlyShort: 97, partial: 115, reversal: 135, fidget: 136, noun: /push-up/ },
  forward_lunge: { peak: 98, justShort: 99, clearlyShort: 106, partial: 120, reversal: 140, fidget: 138, noun: /lunge/ },
  reverse_lunge: { peak: 98, justShort: 99, clearlyShort: 106, partial: 120, reversal: 140, fidget: 138, noun: /lunge/ },
  bicep_curl: { peak: 60, justShort: 61, clearlyShort: 71, partial: 90, reversal: 110, fidget: 125, noun: /curl|movement/ },
  shoulder_press: { peak: 163, justShort: 161, clearlyShort: 154, partial: 140, reversal: 120, fidget: 112, noun: /press|movement/ },
};

const run = (id: WorkoutMirrorExerciseId, descriptors: F.Descriptor[], smooth = false) =>
  F.replay(createExerciseEngine(id), F.renderFrames(id, descriptors), { smooth });
const cycle = (id: WorkoutMirrorExerciseId, extreme?: F.Descriptor, options: F.CycleOptions = {}) =>
  F.cycleDescriptors(id, { ...(extreme === undefined ? {} : { extreme }), ...options });
const attemptsOf = (r: F.ReplayResult) => r.results.flatMap((x, i) => (x?.attempt ? [{ frame: i, ...x.attempt }] : []));
const outcomes = (r: F.ReplayResult) => attemptsOf(r).map((a) => a.outcome);
const IN_CYCLE = ['eccentric', 'inflection', 'concentric'];

/** Words that would claim more than a landmark angle can support. No attempt message or positive cue may contain one. */
const UNSUPPORTED_CLAIM = /perfect|flawless|safe|injur|excellent|great|strict|clean|solid|crisp|elite|proper|correct form|good form|bad form|poor form/i;

describe.each(ANGLE_IDS)('%s: partial repetitions (engine level)', (id) => {
  const c = CASES[id];
  const p = F.PROFILES[id];

  describe('normal repetitions', () => {
    it('one full movement counts exactly once and reports one completed attempt on the frame that counted it', () => {
      const r = run(id, cycle(id));
      expect(r.finalRepCount).toBe(1);
      expect(outcomes(r)).toEqual(['completed']);
      expect(attemptsOf(r)[0].frame).toBe(r.repFrames[0]);
    });

    it('repeated full movements count correctly (three in a row)', () => {
      const r = run(id, [...cycle(id), ...cycle(id), ...cycle(id)]);
      expect(r.finalRepCount).toBe(3);
      expect(outcomes(r)).toEqual(['completed', 'completed', 'completed']);
    });

    it('frames that keep arriving after the movement ends (at rest, and held at the extreme) add no count and no second outcome', () => {
      const atRest = run(id, [...cycle(id), ...F.holdDescriptor(p.rest, 40)]);
      expect(atRest.finalRepCount).toBe(1);
      expect(outcomes(atRest)).toEqual(['completed']);
      const held = run(id, cycle(id, undefined, { dwell: 15 }));
      expect(held.finalRepCount).toBe(1);
      expect(outcomes(held)).toEqual(['completed']);
    });

    it('a full movement through the smoothing filter (with the short pause at the extreme a real repetition has) counts once', () => {
      const r = run(id, [...cycle(id, undefined, { dwell: 2 }), ...cycle(id, undefined, { dwell: 2 })], true);
      expect(r.finalRepCount).toBe(2);
      expect(outcomes(r)).toEqual(['completed', 'completed']);
    });

    it('the completed attempt claims range and sequence were met, says nothing about tracking (the engine alone cannot know) and carries no message', () => {
      const a = attemptsOf(run(id, cycle(id)))[0];
      expect(a).toMatchObject({ outcome: 'completed', rangeOfMotion: 'met', movementSequence: 'met', tracking: 'unavailable' });
      expect(a.message).toBeUndefined();
    });
  });

  describe('partial repetitions', () => {
    it('a clear partial range is NOT counted and is reported once, as incomplete, with a not-counted message for this exercise', () => {
      const r = run(id, cycle(id, c.partial));
      expect(r.finalRepCount).toBe(0);
      expect(r.repFrames).toEqual([]);
      const found = attemptsOf(r);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ outcome: 'incomplete_range', rangeOfMotion: 'not_met', movementSequence: 'not_met', tracking: 'unavailable' });
      expect(found[0].message).toMatch(/not counted/i);
      expect(found[0].message).toMatch(c.noun);
    });

    it('the outcome is reported on one frame only; the frames that follow (still at rest) say nothing more', () => {
      const r = run(id, [...cycle(id, c.partial), ...F.holdDescriptor(p.rest, 30)]);
      expect(attemptsOf(r)).toHaveLength(1);
      expect(r.finalRepCount).toBe(0);
    });

    it('the engine is not left parked in a movement phase after a partial attempt, so the next attempt starts from the start posture', () => {
      const r = run(id, [...cycle(id, c.partial), ...F.holdDescriptor(p.rest, 3)]);
      expect(IN_CYCLE).not.toContain(r.lastPhase);
    });

    it('a partial attempt followed by a full repetition counts exactly once, and the outcomes come in that order', () => {
      const r = run(id, [...cycle(id, c.partial), ...cycle(id)]);
      expect(r.finalRepCount).toBe(1);
      expect(outcomes(r)).toEqual(['incomplete_range', 'completed']);
    });

    it('several partial attempts in a row never add up to a repetition', () => {
      const r = run(id, [...cycle(id, c.partial), ...cycle(id, c.partial), ...cycle(id, c.partial)]);
      expect(r.finalRepCount).toBe(0);
      expect(outcomes(r)).toEqual(['incomplete_range', 'incomplete_range', 'incomplete_range']);
    });

    it('a partial attempt after a counted repetition leaves that count alone', () => {
      const r = run(id, [...cycle(id), ...cycle(id, c.partial)]);
      expect(r.finalRepCount).toBe(1);
      expect(outcomes(r)).toEqual(['completed', 'incomplete_range']);
    });

    it('a movement that turns back part-way and then goes all the way is one continuous repetition: counted once, no incomplete outcome', () => {
      // Out part of the way, reverse by about 20 degrees without returning to the start posture, then out to the full range and back.
      const d: F.Descriptor[] = [
        p.rest as number,
        ...F.ramp(p.rest, c.partial, 5),
        ...F.ramp(c.partial, c.reversal, 3),
        ...F.ramp(c.reversal, p.full, 6),
        ...F.ramp(p.full, p.rest, 8),
      ];
      const r = run(id, d);
      expect(r.finalRepCount).toBe(1);
      expect(outcomes(r)).toEqual(['completed']);
    });

    it('returning to the starting position without completing the range creates no repetition, whatever the speed of the return', () => {
      const slowBack = run(id, cycle(id, c.partial, { framesOut: 10, framesBack: 30 }));
      const fastBack = run(id, cycle(id, c.partial, { framesOut: 10, framesBack: 2 }));
      expect(slowBack.finalRepCount).toBe(0);
      expect(fastBack.finalRepCount).toBe(0);
    });
  });

  describe('where the line falls', () => {
    it('an extreme that exactly reaches the engine\'s peak phase counts', () => {
      const r = run(id, cycle(id, c.peak));
      expect(r.finalRepCount).toBe(1);
      expect(outcomes(r)).toEqual(['completed']);
    });

    it('an extreme one degree short, inside the engine\'s own borderline margin, is NOT counted and is reported as unconfirmed, not as a shortfall', () => {
      const r = run(id, cycle(id, c.justShort));
      expect(r.finalRepCount).toBe(0);
      const found = attemptsOf(r);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ outcome: 'uncertain_range', rangeOfMotion: 'unavailable', movementSequence: 'unavailable' });
      expect(found[0].message).toMatch(/not counted/i);
      expect(found[0].message).toMatch(/could not be confirmed/i);
    });

    it('an extreme just past the borderline margin is a clear shortfall (incomplete), not an unconfirmed one', () => {
      const r = run(id, cycle(id, c.clearlyShort));
      expect(r.finalRepCount).toBe(0);
      expect(outcomes(r)).toEqual(['incomplete_range']);
    });

    it('a movement too small to be an attempt counts nothing, says nothing, and leaves the engine ready for the next repetition', () => {
      const r = run(id, [...cycle(id, c.fidget), ...cycle(id)]);
      expect(attemptsOf(run(id, cycle(id, c.fidget)))).toEqual([]);
      expect(r.finalRepCount).toBe(1);
      expect(outcomes(r)).toEqual(['completed']);
    });
  });

  describe('invalidated cycle', () => {
    it('abandoning the cycle at the peak keeps the count, and the abandoned peak cannot complete a later partial attempt', () => {
      const engine = createExerciseEngine(id);
      const rep = F.replay(engine, F.renderFrames(id, cycle(id)), { smooth: false });
      expect(rep.finalRepCount).toBe(1);
      const toPeak = F.renderFrames(id, [...F.ramp(p.rest, p.full, 8), ...F.holdDescriptor(p.full, 3)], { t0: 5000 });
      F.replay(engine, toPeak, { smooth: false });
      engine.invalidateCycle?.();
      expect(engine.getRepCount()).toBe(1);
      const after = F.replay(engine, F.renderFrames(id, [...cycle(id, c.partial)], { t0: 9000 }), { smooth: false });
      expect(after.finalRepCount).toBe(1);
      expect(outcomes(after)).toEqual(['incomplete_range']);
    });
  });
});

describe('jumping_jack: partial repetitions (engine level)', () => {
  const id = 'jumping_jack' as const;
  const FULL: F.JackState = { feetRatio: 1.9, arms: 1 };
  const ARMS_ONLY: F.JackState = { feetRatio: 1.3, arms: 1 };
  const FEET_ONLY: F.JackState = { feetRatio: 1.9, arms: 0 };
  const BOTH_SHORT: F.JackState = { feetRatio: 1.52, arms: 0.4 };
  const BORDERLINE: F.JackState = { feetRatio: 1.55, arms: 1 };
  const FIDGET: F.JackState = { feetRatio: 1.42, arms: 0 };

  it('a full jack counts exactly once and reports one completed attempt; repeated closed frames add nothing', () => {
    const r = run(id, [...cycle(id), ...F.holdDescriptor(F.PROFILES[id].rest, 30)]);
    expect(r.finalRepCount).toBe(1);
    expect(outcomes(r)).toEqual(['completed']);
    expect(attemptsOf(r)[0]).toMatchObject({ rangeOfMotion: 'met', movementSequence: 'met', tracking: 'unavailable' });
    expect(run(id, [...cycle(id), ...cycle(id), ...cycle(id)]).finalRepCount).toBe(3);
  });

  it.each([
    ['arms overhead but feet kept narrow', ARMS_ONLY, /feet wider/],
    ['feet wide but arms never raised', FEET_ONLY, /arms overhead/],
    ['arms half way and feet only part way', BOTH_SHORT, /arms overhead, feet wide/],
  ])('%s is NOT counted, and the message names what was short', (_name, extreme, wording) => {
    const r = run(id, cycle(id, extreme));
    expect(r.finalRepCount).toBe(0);
    const found = attemptsOf(r);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ outcome: 'incomplete_range', rangeOfMotion: 'not_met' });
    expect(found[0].message).toMatch(/not counted/i);
    expect(found[0].message).toMatch(wording);
  });

  it('arms overhead with the feet just short of the open position is unconfirmed, not a shortfall, and is not counted', () => {
    const r = run(id, cycle(id, BORDERLINE));
    expect(r.finalRepCount).toBe(0);
    expect(attemptsOf(r)[0]).toMatchObject({ outcome: 'uncertain_range', rangeOfMotion: 'unavailable' });
    expect(attemptsOf(r)[0].message).toMatch(/could not be confirmed/i);
  });

  it('a small feet-only movement is not an attempt: no count, no outcome, and the next full jack counts', () => {
    expect(attemptsOf(run(id, cycle(id, FIDGET)))).toEqual([]);
    const r = run(id, [...cycle(id, FIDGET), ...cycle(id)]);
    expect(r.finalRepCount).toBe(1);
    expect(outcomes(r)).toEqual(['completed']);
  });

  it('a partial jack followed by a full one counts exactly once; the partial never adds to it', () => {
    const r = run(id, [...cycle(id, FEET_ONLY), ...cycle(id, ARMS_ONLY), ...cycle(id)]);
    expect(r.finalRepCount).toBe(1);
    expect(outcomes(r)).toEqual(['incomplete_range', 'incomplete_range', 'completed']);
  });

  it('is not left parked in the opening phase after a partial jack (previously stuck there)', () => {
    const r = run(id, [...cycle(id, FEET_ONLY), ...F.holdDescriptor(F.PROFILES[id].rest, 3)]);
    expect(IN_CYCLE).not.toContain(r.lastPhase);
  });

  it('opening part-way, closing a little, then opening all the way is one continuous jack: counted once', () => {
    const rest = F.PROFILES[id].rest as F.JackState;
    const d: F.Descriptor[] = [rest, ...F.ramp(rest, { feetRatio: 1.45, arms: 0.3 }, 4), ...F.ramp({ feetRatio: 1.45, arms: 0.3 }, { feetRatio: 1.36, arms: 0.2 }, 2), ...F.ramp({ feetRatio: 1.36, arms: 0.2 }, FULL, 6), ...F.ramp(FULL, rest, 8)];
    const r = run(id, d);
    expect(r.finalRepCount).toBe(1);
    expect(outcomes(r)).toEqual(['completed']);
  });
});

describe('quality wording makes no claim the landmarks cannot support', () => {
  const everyMessage = (): string[] => {
    const out: string[] = [];
    for (const id of REP_IDS) {
      const engine = createExerciseEngine(id);
      const p = F.PROFILES[id];
      const partial = id === 'jumping_jack' ? ({ feetRatio: 1.9, arms: 0 } as F.JackState) : (CASES[id as AngleId].partial as F.Descriptor);
      const border = id === 'jumping_jack' ? ({ feetRatio: 1.55, arms: 1 } as F.JackState) : (CASES[id as AngleId].justShort as F.Descriptor);
      const arms = id === 'jumping_jack' ? ({ feetRatio: 1.3, arms: 1 } as F.JackState) : undefined;
      const sequences: F.Descriptor[][] = [cycle(id), cycle(id, partial), cycle(id, border), ...(arms ? [cycle(id, arms)] : [])];
      for (const seq of sequences) {
        engine.reset();
        const r = F.replay(engine, F.renderFrames(id, [...seq, ...F.holdDescriptor(p.rest, 2)]), { smooth: false });
        r.results.forEach((x) => {
          if (x?.attempt?.message) out.push(x.attempt.message);
          x?.observations.forEach((o) => out.push(o.message));
        });
      }
    }
    return out;
  };

  it('no attempt message or positive cue calls a repetition perfect, safe, injury-free, or good/bad form', () => {
    const messages = everyMessage();
    expect(messages.length).toBeGreaterThan(20);
    for (const m of messages) expect(m).not.toMatch(UNSUPPORTED_CLAIM);
  });

  it('every not-counted message says so and never says a repetition was completed or counted', () => {
    for (const id of REP_IDS) {
      const partial = id === 'jumping_jack' ? ({ feetRatio: 1.9, arms: 0 } as F.JackState) : (CASES[id as AngleId].partial as F.Descriptor);
      const found = attemptsOf(run(id, cycle(id, partial)));
      expect(found).toHaveLength(1);
      const m = found[0].message as string;
      expect(m).toMatch(/^Rep not counted/);
      expect(m).not.toMatch(/(?<!not )counted\b.*\b(complete|good|great)/i);
      expect(m).not.toMatch(/nice|well done|good rep/i);
    }
  });

  it('a completed attempt never carries a message: the engine states a fact (the range was reached) and passes no judgement on the repetition', () => {
    for (const id of REP_IDS) {
      expect(attemptsOf(run(id, cycle(id)))[0].message).toBeUndefined();
    }
  });

  it('the positive cues that remain state only what was measured (the range reached)', () => {
    const seen = new Set<string>();
    for (const id of REP_IDS) {
      F.replay(createExerciseEngine(id), F.renderFrames(id, cycle(id)), { smooth: false }).results.forEach((x) =>
        x?.observations.filter((o) => o.category === 'positive').forEach((o) => seen.add(o.message))
      );
    }
    expect(seen.size).toBeGreaterThan(0);
    for (const m of seen) expect(m).toMatch(/reached\.$/);
  });
});

describe('assessments are plain data the engine never lets change a count', () => {
  it('an attempt outcome other than completed never coincides with repCompletedThisFrame or a count change, for every exercise', () => {
    for (const id of REP_IDS) {
      const partial = id === 'jumping_jack' ? ({ feetRatio: 1.9, arms: 0 } as F.JackState) : (CASES[id as AngleId].partial as F.Descriptor);
      const r = run(id, [...cycle(id, partial), ...cycle(id), ...cycle(id, partial)]);
      let previous = 0;
      r.results.forEach((x) => {
        if (!x) return;
        const a: AttemptAssessment | undefined = x.attempt;
        if (a && a.outcome !== 'completed') {
          expect(x.repCompletedThisFrame).toBe(false);
          expect(x.repCount).toBe(previous);
        }
        if (a?.outcome === 'completed') expect(x.repCount).toBe(previous + 1);
        previous = x.repCount;
      });
      expect(r.finalRepCount).toBe(1);
    }
  });
});
