/**
 * U6-D Phase 3 Stage 3: tests of the ROM MEASUREMENT ALGORITHM (romAssessment.ts) in isolation.
 *
 * These feed numbers straight into the classifier. There are no frames, no engines, no gate and no camera here, so they prove only that
 * the rules classify a given measured extremum as designed. They say nothing about how a real camera or MediaPipe measures a person:
 * see romAssessment.engines.test.ts (synthetic frames through the real engines and gate) and the Stage 3 report (real-device checks).
 *
 * The threshold literals below are copied from the engine files on purpose. They pin the Stage 3 rule table to the numbers the engines
 * already used in Stage 2; romAssessment.engines.test.ts then proves the engines and the table still agree.
 */
import { describe, it, expect } from 'vitest';
import { WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import {
  ANGLE_ROM_RULES,
  JACK_ROM_RULE,
  classifyRom,
  hasRomRule,
  romClassLabel,
  romToRangeStatus,
  unavailableRom,
} from './exerciseEngines/romAssessment';
import { completedAttempt, incompleteRangeAttempt, uncertainRangeAttempt, abandonedAttempt } from './exerciseEngines/attemptAssessment';
import type { RomClassification } from './exerciseEngines/types';

type AngleId = 'squat' | 'pushup' | 'forward_lunge' | 'reverse_lunge' | 'bicep_curl' | 'shoulder_press';

/** direction `min`: smaller angle = more range. `max`: larger angle = more range (the press). Values copied from each engine's constants. */
const RULES: Record<AngleId, { dir: 'min' | 'max'; peak: number; borderline: number; measure: string }> = {
  squat: { dir: 'min', peak: 98, borderline: 102, measure: 'knee_angle' },
  pushup: { dir: 'min', peak: 92, borderline: 96, measure: 'elbow_angle' },
  forward_lunge: { dir: 'min', peak: 98, borderline: 105, measure: 'knee_angle' },
  reverse_lunge: { dir: 'min', peak: 98, borderline: 105, measure: 'knee_angle' },
  bicep_curl: { dir: 'min', peak: 60, borderline: 70, measure: 'elbow_angle' },
  shoulder_press: { dir: 'max', peak: 162, borderline: 155, measure: 'elbow_angle' },
};
const ANGLE_IDS = Object.keys(RULES) as AngleId[];
const ALL_IDS: WorkoutMirrorExerciseId[] = [...ANGLE_IDS, 'jumping_jack', 'plank'];
/** Steps `n` degrees toward MORE range (sign-aware). */
const more = (id: AngleId, v: number, n: number) => (RULES[id].dir === 'min' ? v - n : v + n);
/** Steps `n` degrees toward LESS range. */
const less = (id: AngleId, v: number, n: number) => more(id, v, -n);

/** Words that would claim more than a landmark angle can support. No ROM message may contain one. */
const UNSUPPORTED_CLAIM =
  /perfect|flawless|safe|injur|excellent|great|strict|clean|solid|crisp|elite|proper|correct|good form|bad form|poor form|100|recover|healthy|danger|risk|score|%/i;

describe('rule table reuses the existing engine thresholds (no new threshold)', () => {
  it.each(ANGLE_IDS)('%s: criterion and margin equal the engine constants', (id) => {
    const rule = ANGLE_ROM_RULES[id]!;
    expect(rule.direction).toBe(RULES[id].dir);
    expect(rule.sufficient).toBe(RULES[id].peak);
    expect(rule.borderline).toBe(RULES[id].borderline);
    expect(rule.measure).toBe(RULES[id].measure);
  });

  it('jumping jack reuses 1.6 (open) and 1.5 (borderline) shoulder widths', () => {
    expect(JACK_ROM_RULE).toEqual({ sufficientFeetRatio: 1.6, borderlineFeetRatio: 1.5 });
  });

  it('plank has no repetition ROM rule, and every other exercise does', () => {
    expect(hasRomRule('plank')).toBe(false);
    expect(ANGLE_ROM_RULES.plank).toBeUndefined();
    for (const id of ALL_IDS.filter((x) => x !== 'plank')) expect(hasRomRule(id)).toBe(true);
  });
});

describe.each(ANGLE_IDS)('%s: classification of a measured extremum', (id) => {
  const r = RULES[id];

  it('sufficient exactly at the criterion and beyond it', () => {
    for (const v of [r.peak, more(id, r.peak, 1), more(id, r.peak, 25)]) {
      const a = classifyRom(id, { extremeDeg: v });
      expect(a.classification).toBe('sufficient');
      expect(a.measure).toBe(r.measure);
      expect(a.criterionValue).toBe(r.peak);
      expect(a.measuredValue).toBe(v);
    }
  });

  it('uncertain strictly inside the existing cue margin, including its far edge', () => {
    const edge = classifyRom(id, { extremeDeg: r.borderline });
    expect(edge.classification).toBe('uncertain');
    expect(classifyRom(id, { extremeDeg: less(id, r.peak, 1) }).classification).toBe('uncertain');
    expect(classifyRom(id, { extremeDeg: less(id, r.peak, 0.1) }).classification).toBe('uncertain');
    expect(edge.measuredValue).toBe(r.borderline);
  });

  it('limited past the margin (a clear shortfall), however far', () => {
    for (const v of [less(id, r.borderline, 0.1), less(id, r.borderline, 1), less(id, r.borderline, 40)]) {
      expect(classifyRom(id, { extremeDeg: v }).classification).toBe('limited');
    }
  });

  it('uses the raw value, so 98.4 degrees is not rounded up into sufficient', () => {
    const justShort = classifyRom(id, { extremeDeg: less(id, r.peak, 0.4) });
    expect(justShort.classification).toBe('uncertain');
  });

  it.each([undefined, null, NaN, Infinity, -Infinity])('a missing or non-finite extremum (%s) is unavailable, never limited', (bad) => {
    const a = classifyRom(id, { extremeDeg: bad as number });
    expect(a.classification).toBe('unavailable');
    expect(a.reason).toBe('no_measurement');
    expect(a.measuredValue).toBeUndefined();
    expect(a.criterionValue).toBeUndefined();
  });
});

describe('jumping jack classification', () => {
  const sw = (maxFeetRatio: number | null | undefined, armsOverheadSeen: boolean, openPositionSeen: boolean) =>
    classifyRom('jumping_jack', { maxFeetRatio, armsOverheadSeen, openPositionSeen });

  it('sufficient when arms overhead and feet wide were reached in the same frame', () => {
    const a = sw(1.8, true, true);
    expect(a.classification).toBe('sufficient');
    expect(a.measure).toBe('foot_spread_and_arm_height');
    expect(a.criterionValue).toBe(1.6);
  });

  it('uncertain: arms overhead and feet between 1.5 and 1.6 (the existing narrow-feet margin)', () => {
    expect(sw(1.55, true, false).classification).toBe('uncertain');
    expect(sw(1.5, true, false).classification).toBe('uncertain');
    expect(sw(1.599, true, false).classification).toBe('uncertain');
  });

  it('limited, and says which part fell short', () => {
    expect(sw(1.9, false, false)).toMatchObject({ classification: 'limited', shortfall: 'arms' });
    expect(sw(1.3, true, false)).toMatchObject({ classification: 'limited', shortfall: 'feet' });
    expect(sw(1.49, true, false)).toMatchObject({ classification: 'limited', shortfall: 'feet' });
    expect(sw(1.2, false, false)).toMatchObject({ classification: 'limited', shortfall: 'arms_and_feet' });
  });

  it('feet wide and arms overhead at DIFFERENT moments: each range was reached, so the shortfall is the combination, not either range', () => {
    const a = sw(1.9, true, false);
    expect(a).toMatchObject({ classification: 'limited', shortfall: 'combined_position', message: 'Arms and feet did not reach the open position together.' });
    expect(a.message).not.toMatch(/limited|arm height|foot spread/i); // never says either individual range was limited
    expect(sw(1.6, true, false)).toMatchObject({ classification: 'limited', shortfall: 'combined_position' }); // feet exactly at the criterion
  });

  it('the five jack cases are told apart, each with its own wording', () => {
    const cases = [
      { got: sw(1.9, false, false), c: 'limited', s: 'arms', m: 'Measured arm height was limited.' }, // 1. feet wide, arms not overhead
      { got: sw(1.3, true, false), c: 'limited', s: 'feet', m: 'Measured foot spread was limited.' }, // 2. arms overhead, feet not wide
      { got: sw(1.9, true, false), c: 'limited', s: 'combined_position', m: 'Arms and feet did not reach the open position together.' }, // 3. both, never together
      { got: sw(1.9, true, true), c: 'sufficient', s: undefined, m: 'Open position target reached.' }, // 4. together
      { got: sw(1.55, true, false), c: 'uncertain', s: undefined, m: 'Open position could not be confirmed; the measurement was borderline.' }, // 5. borderline feet, arms up
    ];
    for (const x of cases) {
      expect(x.got.classification).toBe(x.c);
      expect(x.got.shortfall).toBe(x.s);
      expect(x.got.message).toBe(x.m);
    }
    expect(new Set(cases.map((x) => x.got.message)).size).toBe(5);
  });

  it('"arms and feet" limited is kept only for when NEITHER range was reached', () => {
    expect(sw(1.2, false, false)).toMatchObject({ shortfall: 'arms_and_feet', message: 'Measured open position was limited (arms and feet).' });
    expect(sw(1.55, false, false)).toMatchObject({ shortfall: 'arms_and_feet' }); // feet short of 1.6, arms never overhead
  });

  it('missing or non-finite feet spread is unavailable, never limited', () => {
    for (const bad of [undefined, null, NaN, Infinity]) {
      expect(sw(bad as number, true, true)).toMatchObject({ classification: 'unavailable', reason: 'no_measurement' });
    }
  });
});

describe('unavailable is not poor range', () => {
  it('a dropped attempt is unavailable with a tracking reason and carries no measurement or shortfall', () => {
    const a = unavailableRom('tracking_interrupted');
    expect(a).toMatchObject({ classification: 'unavailable', reason: 'tracking_interrupted' });
    expect(a.measuredValue).toBeUndefined();
    expect(a.shortfall).toBeUndefined();
    expect(abandonedAttempt().rom).toEqual(a);
  });

  it('plank is unavailable as not applicable (a timed hold), for any input', () => {
    expect(classifyRom('plank', { extremeDeg: 90 })).toMatchObject({ classification: 'unavailable', reason: 'not_applicable' });
    expect(classifyRom('plank', { extremeDeg: 200 })).toMatchObject({ classification: 'unavailable', reason: 'not_applicable' });
    expect(unavailableRom('not_applicable', 'plank').message).toMatch(/timed/i);
  });

  it('the three kinds of "cannot say" and "short" are all different statements', () => {
    const msgs = [
      classifyRom('squat', { extremeDeg: 130 }).message, // limited
      classifyRom('squat', { extremeDeg: 100 }).message, // uncertain
      unavailableRom('tracking_interrupted').message,
      unavailableRom('no_measurement').message,
    ];
    expect(new Set(msgs).size).toBe(4);
    expect(romClassLabel('limited')).not.toBe(romClassLabel('uncertain'));
    expect(romClassLabel('uncertain')).not.toBe(romClassLabel('unavailable'));
  });
});

describe('ROM does not come from the repetition counter (no false positive)', () => {
  it('a COMPLETED attempt whose measured extremum does not meet the criterion is NOT sufficient', () => {
    // The engines cannot produce this today (their peak line is the same line), which is exactly why the factory classifies from the
    // measurement: if it ever diverges, the ROM result stays honest and the count is not touched by it.
    const a = completedAttempt('squat', { extremeDeg: 125 });
    expect(a.outcome).toBe('completed');
    expect(a.rom?.classification).toBe('limited');
    expect(a.rangeOfMotion).toBe('not_met');
    expect(a.movementSequence).toBe('met'); // the sequence result is not overwritten
    expect(a.tracking).toBe('unavailable'); // nor the tracking result
  });

  it('a completed attempt with no usable measurement keeps the uncertainty: not met, not guessed', () => {
    const a = completedAttempt('bicep_curl', { extremeDeg: undefined });
    expect(a.rom).toMatchObject({ classification: 'unavailable', reason: 'no_measurement' });
    expect(a.rangeOfMotion).toBe('unavailable');
    expect(a.outcome).toBe('completed');
  });

  it('a not-counted attempt is never reported sufficient unless its measurement says so', () => {
    expect(incompleteRangeAttempt('pushup', { extremeDeg: 120 }).rom?.classification).toBe('limited');
    expect(uncertainRangeAttempt('pushup', { extremeDeg: 94 }).rom?.classification).toBe('uncertain');
  });
});

describe('rangeOfMotion (Stage 2 dimension) always agrees with the ROM class', () => {
  const table: Array<[RomClassification, 'met' | 'not_met' | 'unavailable']> = [
    ['sufficient', 'met'],
    ['limited', 'not_met'],
    ['uncertain', 'unavailable'],
    ['unavailable', 'unavailable'],
  ];
  it.each(table)('%s -> %s', (c, status) => {
    expect(romToRangeStatus(c)).toBe(status);
  });

  it('through every factory, for every exercise', () => {
    for (const id of ANGLE_IDS) {
      const r = RULES[id];
      for (const v of [r.peak, less(id, r.peak, 1), less(id, r.borderline, 5)]) {
        for (const a of [completedAttempt(id, { extremeDeg: v }), incompleteRangeAttempt(id, { extremeDeg: v }), uncertainRangeAttempt(id, { extremeDeg: v })]) {
          expect(a.rangeOfMotion).toBe(romToRangeStatus(a.rom!.classification));
        }
      }
    }
  });

  it('abandoned: range unavailable, sequence unavailable, tracking not_met (unchanged from Stage 2)', () => {
    expect(abandonedAttempt()).toMatchObject({ outcome: 'abandoned_tracking', rangeOfMotion: 'unavailable', movementSequence: 'unavailable', tracking: 'not_met' });
  });
});

describe('feedback wording is generated from the classification', () => {
  const EXPECTED: Record<AngleId, { sufficient: string; limited: string; uncertain: string }> = {
    squat: { sufficient: 'Squat depth target reached.', limited: 'Measured squat depth was limited.', uncertain: 'Squat depth could not be confirmed; the measurement was borderline.' },
    pushup: { sufficient: 'Push-up elbow range target reached.', limited: 'Push-up elbow range was not fully reached.', uncertain: 'Push-up elbow range could not be confirmed; the measurement was borderline.' },
    forward_lunge: { sufficient: 'Lunge depth target reached.', limited: 'Measured lunge depth was limited.', uncertain: 'Lunge depth could not be confirmed; the measurement was borderline.' },
    reverse_lunge: { sufficient: 'Lunge depth target reached.', limited: 'Measured lunge depth was limited.', uncertain: 'Lunge depth could not be confirmed; the measurement was borderline.' },
    bicep_curl: { sufficient: 'Curl range target reached.', limited: 'Measured curl range was limited.', uncertain: 'Curl range could not be confirmed; the measurement was borderline.' },
    shoulder_press: { sufficient: 'Overhead lockout target reached.', limited: 'Measured overhead lockout was limited.', uncertain: 'Overhead lockout could not be confirmed; the measurement was borderline.' },
  };

  it.each(ANGLE_IDS)('%s: exact wording per class', (id) => {
    const r = RULES[id];
    expect(classifyRom(id, { extremeDeg: r.peak }).message).toBe(EXPECTED[id].sufficient);
    expect(classifyRom(id, { extremeDeg: less(id, r.peak, 1) }).message).toBe(EXPECTED[id].uncertain);
    expect(classifyRom(id, { extremeDeg: less(id, r.borderline, 5) }).message).toBe(EXPECTED[id].limited);
    expect(classifyRom(id, { extremeDeg: NaN }).message).toBe('ROM could not be assessed for this repetition.');
  });

  it('jumping jack: exact wording per class and per shortfall', () => {
    const j = (f: number, arms: boolean, open: boolean) => classifyRom('jumping_jack', { maxFeetRatio: f, armsOverheadSeen: arms, openPositionSeen: open }).message;
    expect(j(1.8, true, true)).toBe('Open position target reached.');
    expect(j(1.55, true, false)).toBe('Open position could not be confirmed; the measurement was borderline.');
    expect(j(1.9, false, false)).toBe('Measured arm height was limited.');
    expect(j(1.3, true, false)).toBe('Measured foot spread was limited.');
    expect(j(1.2, false, false)).toBe('Measured open position was limited (arms and feet).');
  });

  it('unavailable reasons have their own wording', () => {
    expect(unavailableRom('tracking_interrupted').message).toBe('Range could not be assessed: tracking was interrupted.');
    expect(unavailableRom('no_measurement').message).toBe('ROM could not be assessed for this repetition.');
    expect(unavailableRom('not_applicable', 'plank').message).toBe('Plank is timed; range of motion is not assessed.');
  });

  it('no message, for any exercise and class, makes a form, safety, medical or numerical-score claim', () => {
    const all: string[] = [];
    for (const id of ANGLE_IDS) {
      const r = RULES[id];
      for (const v of [r.peak, less(id, r.peak, 1), less(id, r.borderline, 5), NaN]) all.push(classifyRom(id, { extremeDeg: v }).message);
    }
    for (const [f, a, o] of [[1.8, true, true], [1.55, true, false], [1.9, false, false], [1.3, true, false], [1.2, false, false], [NaN, true, true]] as const) {
      all.push(classifyRom('jumping_jack', { maxFeetRatio: f, armsOverheadSeen: a, openPositionSeen: o }).message);
    }
    all.push(unavailableRom('tracking_interrupted').message, unavailableRom('no_measurement').message, unavailableRom('not_applicable', 'plank').message);
    expect(all.length).toBeGreaterThan(30);
    for (const m of all) {
      expect(m).not.toMatch(UNSUPPORTED_CLAIM);
      expect(m).not.toMatch(/\d/); // no number in the sentence: nothing that reads as a score or percentage
    }
  });

  it('only an actually-met criterion produces the positive "target reached" wording', () => {
    for (const id of ANGLE_IDS) {
      const r = RULES[id];
      expect(classifyRom(id, { extremeDeg: less(id, r.peak, 0.5) }).message).not.toMatch(/target reached/);
      expect(classifyRom(id, { extremeDeg: less(id, r.borderline, 1) }).message).not.toMatch(/target reached/);
    }
    expect(classifyRom('squat', { extremeDeg: undefined }).message).not.toMatch(/target reached/);
  });
});

describe('purity: repeated assessments do not leak state', () => {
  it('the same input always gives an equal result, and a different input in between changes nothing', () => {
    const first = classifyRom('squat', { extremeDeg: 100 });
    classifyRom('squat', { extremeDeg: 90 });
    classifyRom('shoulder_press', { extremeDeg: 170 });
    classifyRom('jumping_jack', { maxFeetRatio: 1.9, armsOverheadSeen: true, openPositionSeen: true });
    const again = classifyRom('squat', { extremeDeg: 100 });
    expect(again).toEqual(first);
    expect(again).not.toBe(first);
  });

  it('does not mutate its input and returns fresh objects every time', () => {
    const input = Object.freeze({ extremeDeg: 120 });
    const a = classifyRom('bicep_curl', input);
    const b = classifyRom('bicep_curl', input);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(input).toEqual({ extremeDeg: 120 });
    expect(unavailableRom('tracking_interrupted')).not.toBe(unavailableRom('tracking_interrupted'));
  });

  it('exercises do not share thresholds: the same angle is classified per exercise', () => {
    // 100 degrees: sufficient is <=98 for squat, so uncertain; pushup needs <=92 and 96, so limited; curl needs <=60/70, so limited.
    expect(classifyRom('squat', { extremeDeg: 100 }).classification).toBe('uncertain');
    expect(classifyRom('pushup', { extremeDeg: 100 }).classification).toBe('limited');
    expect(classifyRom('bicep_curl', { extremeDeg: 100 }).classification).toBe('limited');
    // 104 degrees: lunge margin runs to 105, squat's to 102.
    expect(classifyRom('forward_lunge', { extremeDeg: 104 }).classification).toBe('uncertain');
    expect(classifyRom('squat', { extremeDeg: 104 }).classification).toBe('limited');
    // The press runs the other way: 160 is short of 162 but inside 155.
    expect(classifyRom('shoulder_press', { extremeDeg: 160 }).classification).toBe('uncertain');
    expect(classifyRom('shoulder_press', { extremeDeg: 100 }).classification).toBe('limited');
  });
});
