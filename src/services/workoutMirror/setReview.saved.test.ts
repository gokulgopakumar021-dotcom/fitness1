/**
 * U6-D Phase 4 Stage 5B: saved-session ROM wording comes from the STORED assessment only.
 * Pure tests of the real setReview helpers. The live helpers are asserted unchanged next to them.
 */
import { describe, it, expect } from 'vitest';
import { describeSavedRomMeasure, groupRomFindings, groupSavedRomFindings } from './setReview';
import type { AttemptAssessment, RomAssessment } from './exerciseEngines/types';

const attempt = (rom?: Partial<RomAssessment>): AttemptAssessment =>
  ({
    outcome: 'incomplete_range',
    rangeOfMotion: 'not_met',
    movementSequence: 'met',
    tracking: 'met',
    rom: rom ? { classification: 'limited', message: 'Measured squat depth was limited.', ...rom } : undefined,
  }) as AttemptAssessment;

describe('saved ROM wording (stored data only)', () => {
  it('uses the stored jumping-jack criterion, not the current constant (1.6)', () => {
    const a = attempt({ measure: 'foot_spread_and_arm_height', shortfall: 'feet', measuredValue: 1.2, criterionValue: 1.8, message: 'Measured foot spread was limited.' });
    const [f] = groupSavedRomFindings([a]);
    expect(f.measured).toBe('Widest foot spread measured: 1.2 shoulder widths (recorded target 1.8 or more).');
    expect(f.measured).not.toContain('1.6');
    // The live wording is untouched: it still reads the current rule.
    expect(groupRomFindings('jumping_jack', [a])[0].measured).toContain('target 1.6 or more');
  });

  it('uses the stored criterion for angle exercises and derives the direction from the stored values', () => {
    const squat = attempt({ measure: 'knee_angle', measuredValue: 130, criterionValue: 120 });
    expect(groupSavedRomFindings([squat])[0].measured).toBe('Measured knee angle: 130° (recorded target 120° or less).');
    const press = attempt({ measure: 'elbow_angle', measuredValue: 150, criterionValue: 170, message: 'Measured overhead lockout was limited.' });
    expect(groupSavedRomFindings([press])[0].measured).toBe('Measured elbow angle: 150° (recorded target 170° or more).');
  });

  it('works for an exercise the current rules no longer know (nothing is looked up by exercise)', () => {
    const a = attempt({ measure: 'knee_angle', measuredValue: 111, criterionValue: 100 });
    expect(groupSavedRomFindings([a])[0].measured).toBe('Measured knee angle: 111° (recorded target 100° or less).');
  });

  it('shows a range of measured values and groups attempts with the same recorded message', () => {
    const a = attempt({ measure: 'knee_angle', measuredValue: 130, criterionValue: 98 });
    const b = attempt({ measure: 'knee_angle', measuredValue: 118.5, criterionValue: 98 });
    const findings = groupSavedRomFindings([a, b]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ classification: 'limited', count: 2, measured: 'Measured knee angle: 118.5° to 130° (recorded target 98° or less).' });
  });

  it('labels what the record lacks instead of inventing it', () => {
    expect(groupSavedRomFindings([attempt({ measure: 'knee_angle', measuredValue: 130 })])[0].measured).toBe(
      'Measured knee angle: 130° (the original target was not recorded).'
    );
    expect(groupSavedRomFindings([attempt({ measuredValue: 130, criterionValue: 98 })])[0].measured).toBe(
      'The measurement type was not recorded, so the measured value is not shown.'
    );
    expect(groupSavedRomFindings([attempt({ measure: 'knee_angle', criterionValue: 98 })])[0].measured).toBe('Measured value not recorded.');
  });

  it('gives no direction when the stored value equals the stored target (rounding), rather than guessing one', () => {
    const a = attempt({ measure: 'knee_angle', measuredValue: 98, criterionValue: 98, classification: 'uncertain', message: 'Squat depth could not be confirmed; the measurement was borderline.' });
    expect(groupSavedRomFindings([a])[0].measured).toBe('Measured knee angle: 98° (recorded target 98°).');
  });

  it('adds nothing for sufficient or unavailable results, or for a non-numeric jack shortfall', () => {
    expect(groupSavedRomFindings([attempt({ classification: 'sufficient', measure: 'knee_angle', measuredValue: 90, criterionValue: 98 })])[0].measured).toBeNull();
    expect(groupSavedRomFindings([attempt({ classification: 'unavailable', reason: 'tracking_interrupted' })])[0].measured).toBeNull();
    expect(groupSavedRomFindings([attempt({ measure: 'foot_spread_and_arm_height', shortfall: 'arms', measuredValue: 1.7, criterionValue: 1.6 })])[0].measured).toBeNull();
  });

  it('describes the assessed measurement from the stored records only', () => {
    expect(describeSavedRomMeasure([attempt({ measure: 'knee_angle' })])).toBe('Assessed, as recorded: knee angle.');
    expect(describeSavedRomMeasure([attempt({ measure: 'foot_spread_and_arm_height' })])).toBe('Assessed, as recorded: foot spread and wrist height.');
    expect(describeSavedRomMeasure([attempt({ measure: 'knee_angle' }), attempt({ measure: 'elbow_angle' })])).toBeNull();
    expect(describeSavedRomMeasure([attempt({ classification: 'unavailable', reason: 'tracking_interrupted' }), attempt()])).toBeNull();
  });

  it('keeps the recorded classification order', () => {
    const findings = groupSavedRomFindings([
      attempt({ classification: 'unavailable', reason: 'no_measurement', message: 'ROM could not be assessed for this repetition.' }),
      attempt({ classification: 'sufficient', message: 'Squat depth target reached.' }),
      attempt({ classification: 'limited' }),
    ]);
    expect(findings.map((f) => f.classification)).toEqual(['sufficient', 'limited', 'unavailable']);
  });
});
