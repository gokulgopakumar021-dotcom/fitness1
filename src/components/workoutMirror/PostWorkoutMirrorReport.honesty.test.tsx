/**
 * U6-D Phase 4 Stage 1: the report states only what was measured and says plainly that it is not saved yet.
 * Render-only tests: no engines, no camera, no storage. They check wording and labels, nothing about real-device behaviour.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PostWorkoutMirrorReport } from './PostWorkoutMirrorReport';
import { EXERCISE_CATALOG } from '../../services/workoutMirror/exerciseCatalog';
import type { MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { activeDurationSec: 20, averageFormScore: 97, reps: [], observationsSummary: {} as Record<string, number> };
const fresh = (detected: number, adj: number, over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  ...base, setNumber: 1, detectedReps: detected, userAdjustedReps: adj, finalReps: Math.max(0, detected + adj), ...over,
});
const legacy = (detected: number, total: number): MirrorSetData =>
  ({ ...base, setNumber: 1, detectedReps: detected, userAdjustedReps: total }) as MirrorSetData;

/** Phrases that claimed form quality, full range, stability or a grade. None may appear in the report. */
const UNSUPPORTED = /strong movement|controlled movement|full range of motion|joints remained|stable during|elite|solid technique|room for form|form consistency|form refinement|sustain this|coach iron|perfect|injur|safe/i;

describe('PostWorkoutMirrorReport: honest copy and labels', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  async function render(exerciseId: 'squat' | 'plank', sets: MirrorSetData[], score = 97, handlers: { save?: () => void } = {}) {
    const session: WorkoutMirrorSession = {
      id: 's', userId: 'u', exerciseId, exerciseName: EXERCISE_CATALOG[exerciseId].name, startedAt: new Date().toISOString(),
      totalDurationSec: 60, overallConsistencyScore: score, primaryObservations: [], feedbackNotes: [], sets,
    };
    await act(async () => {
      root.render(<PostWorkoutMirrorReport exercise={EXERCISE_CATALOG[exerciseId]} session={session} onLogAnotherSet={() => {}} onSaveAndExit={handlers.save ?? (() => {})} onDiscard={() => {}} />);
    });
  }
  const text = () => host.textContent ?? '';
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  describe('no unsupported form claims', () => {
    it.each([97, 92, 88, 75, 40])('with a stored score of %s: no grade headline, no percentage score, no positive form panel', async (score) => {
      await render('squat', [fresh(10, 0)], score);
      expect(text()).not.toMatch(UNSUPPORTED);
      expect(text()).not.toContain(`${score}%`);
      expect(text()).not.toMatch(/Consistency/i);
    });

    it('is also free of those claims for a Plank, for legacy sets and with recorded cues', async () => {
      await render('plank', [fresh(0, 0, { holdSeconds: 40 })]);
      expect(text()).not.toMatch(UNSUPPORTED);
      await render('squat', [legacy(8, 6)]);
      expect(text()).not.toMatch(UNSUPPORTED);
      await render('squat', [fresh(5, 0, { observationsSummary: { 'Knees caving inward! Push knees outward over your toes.': 3 } })]);
      expect(text()).not.toMatch(UNSUPPORTED);
      expect(q('report-no-cues')).toBeNull();
      expect(text()).toContain('Knees caving inward! Push knees outward over your toes.');
      expect(text()).toContain('Most frequent camera cue (3 times)');
      expect(text()).not.toContain('Primary Area for Focus');
    });

    it('with no cues recorded it says so instead of praising', async () => {
      await render('squat', [fresh(5, 0)]);
      expect(q('report-no-cues')).toBe('No camera form cues were recorded for this session.');
    });
  });

  describe('Count Agreement', () => {
    it('is named Count Agreement, never Tracking Quality, and explains what it compares', async () => {
      await render('squat', [fresh(10, -2)]);
      expect(text()).toContain('Count Agreement');
      expect(text()).not.toMatch(/tracking quality/i);
      const explanation = q('report-agreement-explanation')!;
      expect(explanation).toMatch(/camera count/i);
      expect(explanation).toMatch(/corrected final count/i);
      expect(explanation).toMatch(/does not measure tracking or movement quality/i);
      expect(explanation).not.toMatch(/reliab|accura|visib|pose/i);
    });

    it('keeps the same values and captions (calculation unchanged)', async () => {
      await render('squat', [fresh(10, -4)]);
      expect(q('report-agreement-value')).toBe('60%');
      expect(q('report-agreement-caption')).toBe('Adjusted by you');
      await render('squat', [fresh(8, 0)]);
      expect(q('report-agreement-value')).toBe('100%');
      expect(q('report-agreement-caption')).toBe('No manual corrections');
    });

    it('stays N/A where it cannot be calculated (legacy, hold, nothing to compare)', async () => {
      await render('squat', [legacy(8, 6)]);
      expect(q('report-agreement-value')).toBe('N/A');
      await render('plank', [fresh(0, 0, { holdSeconds: 40 })]);
      expect(q('report-agreement-value')).toBe('N/A');
      expect(q('report-agreement-caption')).toBe('Not applicable to holds');
    });
  });

  describe('unsaved state', () => {
    it('says Not saved yet and tells the user to select Save form report; never "Session Complete"', async () => {
      await render('squat', [fresh(5, 0)]);
      expect(q('report-save-status')).toMatch(/Not saved yet/);
      expect(q('report-save-status')).toMatch(/Save form report/);
      expect(text()).not.toMatch(/Session Complete/i);
    });

    it('the save, another-set and discard actions are unchanged', async () => {
      const save = vi.fn();
      await render('squat', [fresh(5, 0)], 90, { save });
      const labels = Array.from(host.querySelectorAll('button')).map((b) => b.textContent?.trim());
      expect(labels).toEqual(expect.arrayContaining(['Discard Session', 'Another set', 'Save form report']));
      await act(async () => {
        Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Save form report'))?.click();
      });
      expect(save).toHaveBeenCalledTimes(1);
    });
  });

  describe('count information stays separate', () => {
    it('shows camera count, the user adjustment and the final count as three distinct statements', async () => {
      await render('squat', [fresh(8, 3)]);
      expect(host.querySelector('.text-2xl.font-bold')?.textContent).toBe('11'); // final
      expect(q('report-total-caption')).toBe('8 counted by camera');
      expect(q('report-adjusted-note')).toBe('Adjusted by you (+3)');
      expect(text()).not.toMatch(/camera-verified|verified by camera/i);
    });

    it('a removal is shown as a removal, not as camera-counted', async () => {
      await render('squat', [fresh(8, -2)]);
      expect(q('report-total-caption')).toBe('8 counted by camera');
      expect(q('report-adjusted-note')).toBe('Adjusted by you (-2)');
    });
  });

  describe('legacy and unverified records keep their labels', () => {
    it('a legacy-only record is labelled legacy and not camera-verified, with no invented camera count', async () => {
      await render('squat', [legacy(30, 12)]);
      expect(q('report-total-caption')).toBe('Legacy count, not camera-verified');
      expect(q('report-agreement-caption')).toBe('Not available for legacy records');
      expect(text()).not.toMatch(/counted by camera/);
    });

    it('a mixed session labels its legacy sets and excludes them from the camera count', async () => {
      await render('squat', [fresh(5, 0), legacy(9, 7)]);
      expect(q('report-total-caption')).toBe('5 counted by camera');
      expect(q('report-legacy-note')).toBe('Includes 1 legacy set, not camera-verified');
      expect(q('report-agreement-caption')).toContain('new sets only');
    });
  });

  describe('camera cue card is neutral', () => {
    const POS = 'Squat depth target reached.';
    const NEG = 'Keep your chest up.';
    const card = () => host.querySelector('[data-testid="report-camera-cue-card"]');
    const heading = () => card()?.querySelector('h4')?.textContent ?? null;
    const message = () => card()?.querySelector('p')?.textContent ?? null;
    const AMBER_OR_WARNING = /amber|yellow|orange|red-|rose-|warning|danger/;
    /** Every class on the card and all its descendants, plus the icon's SVG classes. */
    const classesOf = () =>
      [card(), ...Array.from(card()?.querySelectorAll('*') ?? [])]
        .map((el) => el?.getAttribute('class') ?? '')
        .join(' ');

    it('renders a positive observation in the neutral card', async () => {
      await render('squat', [fresh(10, 0, { observationsSummary: { [POS]: 4 } })]);
      expect(card()).not.toBeNull();
      expect(message()).toBe(POS);
      expect(heading()).toBe('Most frequent camera cue (4 times)');
      expect(classesOf()).not.toMatch(AMBER_OR_WARNING);
      expect(card()?.className).toContain('bg-surface-2');
      expect(card()?.className).toContain('border-line');
    });

    it('renders a negative observation in the same neutral card', async () => {
      await render('squat', [fresh(10, 0, { observationsSummary: { [NEG]: 1 } })]);
      expect(card()).not.toBeNull();
      expect(message()).toBe(NEG);
      expect(heading()).toBe('Most frequent camera cue (1 time)');
      expect(classesOf()).not.toMatch(AMBER_OR_WARNING);
      expect(card()?.className).toContain('bg-surface-2');
      expect(card()?.className).toContain('border-line');
    });

    it('uses identical styling for positive and negative observations', async () => {
      await render('squat', [fresh(10, 0, { observationsSummary: { [POS]: 2 } })]);
      const positiveClasses = classesOf();
      await render('squat', [fresh(10, 0, { observationsSummary: { [NEG]: 2 } })]);
      expect(classesOf()).toBe(positiveClasses);
    });

    it('keeps selection, frequency and wording: the most frequent message across sets wins, counts are summed', async () => {
      await render('squat', [
        fresh(5, 0, { observationsSummary: { [POS]: 2, [NEG]: 1 } }),
        fresh(5, 0, { observationsSummary: { [NEG]: 2 } }),
      ]);
      expect(message()).toBe(NEG);
      expect(heading()).toBe('Most frequent camera cue (3 times)');
      expect(host.querySelectorAll('[data-testid="report-camera-cue-card"]').length).toBe(1);
    });

    it('keeps the no-cues state unchanged and renders no cue card', async () => {
      await render('squat', [fresh(10, 0)]);
      expect(card()).toBeNull();
      expect(q('report-no-cues')).toBe('No camera form cues were recorded for this session.');
      expect(host.querySelector('[data-testid="report-no-cues"]')?.className).toBe('text-xs text-zinc-400');
    });
  });
});
