/**
 * U6-D Phase 4 Stage 2: safe save and leave.
 * Real container, real report, real Modal and real localStorage-backed storage. Only the camera views are replaced
 * (they only hand callbacks to the container). Nothing here proves real-device behaviour.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { WorkoutMirrorContainer } from './WorkoutMirrorContainer';
import { getMirrorSessions, saveMirrorSessionChecked } from '../../services/workoutMirror/mirrorStorage';
import type { MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  live: null as null | { onSetCompleted: (s: unknown) => void; onCancelSession: () => void },
  cal: null as null | { onReadyToStart: (f: 'user') => void; onCancel: () => void },
  stop: vi.fn(),
}));

vi.mock('./LiveMirrorView', () => ({
  LiveMirrorView: (props: { onSetCompleted: (s: unknown) => void; onCancelSession: () => void }) => {
    h.live = props;
    return <div data-testid="live" />;
  },
}));
vi.mock('./PreWorkoutCalibration', () => ({
  PreWorkoutCalibration: (props: { onReadyToStart: (f: 'user') => void; onCancel: () => void }) => {
    h.cal = props;
    return <div data-testid="calibration" />;
  },
}));
vi.mock('../../services/camera', () => ({
  CameraController: class {
    stop = h.stop;
  },
}));
vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({ mirrorPoseService: { dispose: vi.fn() } }));

const set = (over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  setNumber: 1, detectedReps: 3, userAdjustedReps: 1, finalReps: 4, activeDurationSec: 20, averageFormScore: 90, reps: [], observationsSummary: {}, ...over,
});

describe('WorkoutMirrorContainer: safe save and leave', () => {
  let host: HTMLDivElement;
  let root: Root;
  let onExit: Mock<() => void>;

  beforeEach(() => {
    localStorage.clear();
    h.live = null;
    h.cal = null;
    h.stop.mockClear();
    onExit = vi.fn<() => void>();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    host.remove();
  });

  const text = () => host.textContent ?? '';
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
  const btn = (label: string) =>
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const click = (label: string) => act(async () => btn(label)?.click());
  const startLive = async () => {
    await act(async () => {
      root.render(<WorkoutMirrorContainer initialExerciseId="squat" onExit={onExit} />);
    });
    await act(async () => h.cal?.onReadyToStart('user'));
  };
  const complete = (s: MirrorSetData = set()) => act(async () => h.live?.onSetCompleted(s));
  /** Report screen with one completed set. */
  const toReport = async () => {
    await startLive();
    await complete();
  };
  const failWrites = () => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });

  describe('save', () => {
    it('a successful save persists exactly once and then leaves', async () => {
      await toReport();
      await click('Save form report');
      const saved = getMirrorSessions();
      expect(saved).toHaveLength(1);
      expect(saved[0].sets).toHaveLength(1);
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('a failed save keeps the report and completed sets, shows an error, does not navigate and persists nothing', async () => {
      await toReport();
      failWrites();
      await click('Save form report');
      expect(q('report-save-error')?.textContent).toContain('could not be stored');
      expect(text()).toContain('1 Set Completed');
      expect(btn('Save form report')).toBeDefined();
      expect(onExit).not.toHaveBeenCalled();
      expect(text()).not.toContain('AI Workout Mirror'); // not bounced to the exercise list
      vi.restoreAllMocks();
      expect(getMirrorSessions()).toHaveLength(0);
    });

    it('a write the storage layer accepted but did not keep is reported as failure, not success', async () => {
      await toReport();
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {}); // silently drops the write
      await click('Save form report');
      expect(q('report-save-error')).not.toBeNull();
      expect(onExit).not.toHaveBeenCalled();
      expect(text()).toContain('Not saved yet');
    });

    it('retry after a failure succeeds, saves once, clears the error and leaves', async () => {
      await toReport();
      const spy = failWrites();
      await click('Save form report');
      await click('Save form report'); // second failure releases the guard again
      expect(q('report-save-error')).not.toBeNull();
      spy.mockRestore();
      await click('Save form report');
      expect(getMirrorSessions()).toHaveLength(1);
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('a failed attempt followed by another set saves one record containing both sets', async () => {
      await toReport();
      const spy = failWrites();
      await click('Save form report');
      spy.mockRestore();
      await click('Another set');
      await act(async () => h.cal?.onReadyToStart('user'));
      await complete(set({ setNumber: 2 }));
      expect(q('report-save-error')).toBeNull(); // stale error is cleared when the report changes
      await click('Save form report');
      const saved = getMirrorSessions();
      expect(saved).toHaveLength(1);
      expect(saved[0].sets).toHaveLength(2);
    });

    it('double-clicking Save in the same tick creates one record and one exit', async () => {
      await toReport();
      const b = btn('Save form report')!;
      const writes = vi.spyOn(Storage.prototype, 'setItem');
      await act(async () => {
        b.click();
        b.click();
        b.click();
      });
      expect(writes).toHaveBeenCalledTimes(1); // one storage write, not three
      expect(getMirrorSessions()).toHaveLength(1);
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('a re-entrant Save fired during the write does not create a second record', async () => {
      await toReport();
      const real = Storage.prototype.setItem;
      let reentered = false;
      const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
        if (!reentered) {
          reentered = true;
          btn('Save form report')?.click(); // second callback while the first save is still in flight
        }
        real.call(this, k, v);
      });
      await click('Save form report');
      expect(writes).toHaveBeenCalledTimes(1); // the re-entrant click never reached storage
      expect(getMirrorSessions()).toHaveLength(1);
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('after leaving, a brand-new report in the same mount can be saved again (guards do not stick)', async () => {
      let t = 1_700_000_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => (t += 1000)); // distinct ids even within one millisecond
      await toReport();
      await click('Save form report');
      expect(getMirrorSessions()).toHaveLength(1);
      await act(async () => h.cal?.onReadyToStart('user')); // next live set of a fresh report
      await complete(set());
      await click('Save form report');
      const saved = getMirrorSessions();
      expect(saved).toHaveLength(2);
      expect(new Set(saved.map((r) => r.id)).size).toBe(2);
    });

    it('a record id is reused: writing the same session twice replaces it (storage format unchanged)', () => {
      const s: WorkoutMirrorSession = {
        id: 'mirror-fixed', userId: 'u', exerciseId: 'squat', exerciseName: 'Bodyweight Squat', startedAt: new Date().toISOString(),
        totalDurationSec: 1, overallConsistencyScore: 90, primaryObservations: [], feedbackNotes: [], sets: [set()],
      };
      expect(saveMirrorSessionChecked(s)).toEqual({ ok: true });
      expect(saveMirrorSessionChecked(s)).toEqual({ ok: true });
      expect(getMirrorSessions()).toHaveLength(1);
      expect(Object.keys(JSON.parse(localStorage.getItem('ironlog_mirror_sessions_v1')!)[0]).sort()).toEqual(Object.keys(s).sort());
    });
  });

  describe('discard and leave', () => {
    it('with no completed sets, Discard on the live view still goes straight back (no dialog)', async () => {
      await startLive();
      await act(async () => h.live?.onCancelSession());
      expect(q('mirror-leave-description')).toBeNull();
      expect(host.textContent).toContain('AI Workout Mirror');
    });

    it('discarding the live set while sets are completed asks first and distinguishes set-only from whole report', async () => {
      await toReport();
      await click('Another set');
      await act(async () => h.cal?.onReadyToStart('user'));
      await act(async () => h.live?.onCancelSession());
      expect(q('mirror-leave-description')?.textContent).toContain('Only the set in progress is discarded');
      expect(q('mirror-leave-description')?.textContent).toContain('1 completed set stay');
      expect(btn('Discard this set only')).toBeDefined();
      expect(btn('Discard whole report')).toBeDefined();
      expect(btn('Keep recording')).toBeDefined();
      expect(onExit).not.toHaveBeenCalled();
    });

    it('"Discard this set only" returns to the report with completed sets intact; nothing is saved for the abandoned attempt', async () => {
      await toReport();
      await click('Another set');
      await act(async () => h.cal?.onReadyToStart('user'));
      await act(async () => h.live?.onCancelSession());
      await click('Discard this set only');
      expect(text()).toContain('1 Set Completed');
      expect(q('mirror-leave-description')).toBeNull();
      expect(getMirrorSessions()).toHaveLength(0);
      expect(onExit).not.toHaveBeenCalled();
      await click('Save form report');
      expect(getMirrorSessions()[0].sets).toHaveLength(1); // the abandoned attempt is not in the record
    });

    it('"Keep recording" cancels the warning and leaves the live set and completed sets alone', async () => {
      await toReport();
      await click('Another set');
      await act(async () => h.cal?.onReadyToStart('user'));
      await act(async () => h.live?.onCancelSession());
      await click('Keep recording');
      expect(q('live')).not.toBeNull();
      expect(q('mirror-leave-description')).toBeNull();
      await complete(set({ setNumber: 2 }));
      expect(text()).toContain('2 Sets Completed');
    });

    it('"Discard whole report" removes everything only after that explicit choice, and saves nothing', async () => {
      await toReport();
      await click('Another set');
      await act(async () => h.cal?.onReadyToStart('user'));
      await act(async () => h.live?.onCancelSession());
      await click('Discard whole report');
      expect(onExit).toHaveBeenCalledTimes(1);
      expect(getMirrorSessions()).toHaveLength(0);
    });

    it('Discard Session on the report asks first; cancelling keeps the report', async () => {
      await toReport();
      await click('Discard Session');
      expect(q('mirror-leave-description')?.textContent).toContain('1 completed set has not been saved');
      expect(onExit).not.toHaveBeenCalled();
      await click('Keep report');
      expect(text()).toContain('1 Set Completed');
      expect(q('mirror-leave-description')).toBeNull();
      expect(onExit).not.toHaveBeenCalled();
    });

    it('Escape on the warning counts as cancel', async () => {
      await toReport();
      await click('Discard Session');
      await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      expect(text()).toContain('1 Set Completed');
      expect(onExit).not.toHaveBeenCalled();
    });

    it('confirming Discard report leaves once, saves nothing, and a repeated confirm does nothing more', async () => {
      await toReport();
      await click('Discard Session');
      const confirm = btn('Discard report')!;
      await act(async () => {
        confirm.click();
        confirm.click();
      });
      expect(onExit).toHaveBeenCalledTimes(1);
      expect(getMirrorSessions()).toHaveLength(0);
    });

    it('Back to Exercises on a further set warns; "Back to report" keeps the report, "Stay here" keeps the screen', async () => {
      await toReport();
      await click('Another set');
      await act(async () => h.cal?.onCancel());
      expect(btn('Back to report')).toBeDefined();
      await click('Stay here');
      expect(q('calibration')).not.toBeNull();
      await act(async () => h.cal?.onCancel());
      await click('Back to report');
      expect(text()).toContain('1 Set Completed');
      expect(onExit).not.toHaveBeenCalled();
    });

    it('Back to Exercises: "Discard report and leave" is the only choice that deletes', async () => {
      await toReport();
      await click('Another set');
      await act(async () => h.cal?.onCancel());
      await click('Discard report and leave');
      expect(onExit).toHaveBeenCalledTimes(1);
      expect(getMirrorSessions()).toHaveLength(0);
    });

    it('set numbering has no gap after a discarded live set', async () => {
      await toReport();
      await click('Another set');
      await act(async () => h.cal?.onReadyToStart('user'));
      await act(async () => h.live?.onCancelSession());
      await click('Discard this set only');
      await click('Another set');
      await act(async () => h.cal?.onReadyToStart('user'));
      expect((h.live as unknown as { initialSetNumber: number }).initialSetNumber).toBe(2);
      await complete(set({ setNumber: 2 }));
      expect(text()).toContain('2 Sets Completed');
    });
  });

  describe('lifecycle', () => {
    const fireUnload = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };

    it('reload or tab close is warned about only while completed sets are unsaved', async () => {
      await startLive();
      expect(fireUnload()).toBe(false); // nothing completed yet
      await complete();
      expect(fireUnload()).toBe(true);
      await click('Save form report');
      expect(fireUnload()).toBe(false); // saved and cleared: guard removed
    });

    it('the reload warning is removed after a confirmed discard', async () => {
      await toReport();
      expect(fireUnload()).toBe(true);
      await click('Discard Session');
      await click('Discard report');
      expect(fireUnload()).toBe(false);
    });

    it('a failed save keeps the reload warning (the report is still unsaved)', async () => {
      await toReport();
      failWrites();
      await click('Save form report');
      expect(fireUnload()).toBe(true);
    });

    it('unmounting with unsaved sets releases the camera but never writes storage and leaves no listener behind', async () => {
      await toReport();
      const writes = vi.spyOn(Storage.prototype, 'setItem');
      await act(async () => root.render(<div />)); // tab switch: the container unmounts
      expect(h.stop).toHaveBeenCalled();
      expect(writes).not.toHaveBeenCalled(); // no silent save, no silent half-save
      expect(fireUnload()).toBe(false);
      expect(getMirrorSessions()).toHaveLength(0);
      root = createRoot(host); // afterEach unmounts a live root
    });

    it('a camera stop (interruption) does not clear the report or save it', async () => {
      await toReport();
      h.stop(); // what an interruption or error does to the controller; the container holds no camera state
      expect(text()).toContain('1 Set Completed');
      expect(getMirrorSessions()).toHaveLength(0);
    });
  });
});
