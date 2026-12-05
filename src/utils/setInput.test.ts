import { describe, expect, it } from 'vitest';
import { canCompleteSet, displayNumber, parseNumericEntry } from './setInput';
import { formatHistoryDate, getPreviousPerformance, summarizeSets } from './previousPerformance';
import type { LoggedExercise, LoggedSet, WorkoutSession } from '../types';
import { RIR_GUIDANCE_INTRO, RIR_GUIDANCE_LEVELS, rirTargetLine } from './rirGuidance';

describe('numeric entry', () => {
  it('keeps decimal weights exactly as typed', () => {
    expect(parseNumericEntry('82.5', false)).toEqual({ value: 82.5, commit: true });
    expect(parseNumericEntry('0.5', false)).toEqual({ value: 0.5, commit: true });
  });
  it('does not commit half-typed text as a zero', () => {
    expect(parseNumericEntry('', true)).toEqual({ value: 0, commit: false });
  });
  it('treats a cleared field as cleared (existing storage model), and shows it blank', () => {
    expect(parseNumericEntry('', false)).toEqual({ value: 0, commit: true });
    expect(displayNumber(0)).toBe('');
    expect(displayNumber(42.5)).toBe('42.5');
  });
  it('parses reps as whole numbers', () => {
    expect(parseNumericEntry('8', false, true)).toEqual({ value: 8, commit: true });
    expect(parseNumericEntry('8.7', false, true).value).toBe(8);
  });
  it('requires at least one rep to complete, but allows weight 0', () => {
    expect(canCompleteSet({ reps: 0 })).toBe(false);
    expect(canCompleteSet({ reps: 1 })).toBe(true);
  });
});

const ls = (id: string, type: LoggedSet['type'], weight: number, reps: number, completed = true): LoggedSet => ({ id, setNumber: 1, type, weight, reps, completed, timestamp: '' });
const ex = (sets: LoggedSet[], name = 'Bench'): LoggedExercise => ({ id: 'e', name, muscleGroup: 'chest', equipment: 'barbell', repRange: '8-12', targetRir: 2, restSeconds: 90, sets });
const sess = (id: string, status: WorkoutSession['status'], date: string, exercises: LoggedExercise[]): WorkoutSession => ({ id, dayName: 'D', date, startTime: `${date}T09:00:00.000Z`, status, exercises });

describe('previous performance', () => {
  it('returns null with no history, never zeros', () => {
    expect(getPreviousPerformance([], 'Bench')).toBeNull();
    expect(getPreviousPerformance([sess('a', 'completed', '2026-10-01', [ex([ls('1', 'working', 60, 8)], 'Squat')])], 'Bench')).toBeNull();
  });
  it('ignores abandoned and in-progress sessions', () => {
    const s = [sess('a', 'abandoned', '2026-10-05', [ex([ls('1', 'working', 100, 5)])]), sess('b', 'in_progress', '2026-10-06', [ex([ls('2', 'working', 110, 5)])])];
    expect(getPreviousPerformance(s, 'Bench')).toBeNull();
  });
  it('uses the most recent completed session with working sets and skips warm-up-only sessions', () => {
    const s = [
      sess('old', 'completed', '2026-10-01', [ex([ls('1', 'working', 70, 8), ls('2', 'working', 70, 7)])]),
      sess('new', 'completed', '2026-10-10', [ex([ls('3', 'warmup', 40, 10)])])
    ];
    const p = getPreviousPerformance(s, ' bench ');
    expect(p?.date).toBe('2026-10-01');
    expect(p?.workingSets).toEqual([{ weight: 70, reps: 8 }, { weight: 70, reps: 7 }]);
  });
  it('ignores incomplete and skipped sets', () => {
    const s = [sess('a', 'completed', '2026-10-01', [ex([ls('1', 'working', 70, 8, false), { ...ls('2', 'working', 90, 3), skipped: true }])])];
    expect(getPreviousPerformance(s, 'Bench')).toBeNull();
  });
  it('formats dates and set summaries compactly', () => {
    expect(formatHistoryDate('2026-10-22', 'en-GB')).toBe('22 Oct 2026');
    expect(summarizeSets([{ weight: 80, reps: 8 }, { weight: 77.5, reps: 6 }], true)).toBe('80 × 8, 77.5 × 6');
    expect(summarizeSets([{ weight: 0, reps: 12 }], false)).toBe('12');
    expect(summarizeSets(Array.from({ length: 7 }, () => ({ weight: 10, reps: 5 })), true)).toContain('+2 more');
  });
});

describe('RIR guidance wording', () => {
  it('explains 0, 1, 2 and higher RIR and says it is the user estimate', () => {
    expect(RIR_GUIDANCE_INTRO).toMatch(/your own estimate, not a measured value/);
    expect(RIR_GUIDANCE_LEVELS.map((l) => l.rir)).toEqual(['RIR 0', 'RIR 1', 'RIR 2', 'Higher RIR']);
    expect(RIR_GUIDANCE_LEVELS[0].text).toMatch(/could not have done another rep/);
    expect(RIR_GUIDANCE_LEVELS[3].text).toMatch(/more reps were left in reserve/i);
    expect(rirTargetLine(3)).toBe('Target for this exercise: 3 RIR.');
  });
});
