/**
 * U6-D Phase 4 Stage 5A: read-only saved history reader.
 * Real reader, real mirrorStorage, real localStorage (jsdom). Nothing here proves real-device behaviour.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readMirrorHistory, formatActiveTime, readSavedSetFigures } from './mirrorHistory';
import { getMirrorSessions, saveMirrorSessionChecked } from './mirrorStorage';
import { sumFinalReps, sumHoldSeconds } from './repCount';
import { getFormInsights } from './mirrorStorage';
import { setStorageScope } from '../../storage/storageScope';
import type { MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';

const KEY = 'ironlog_mirror_sessions_v1';

const set = (over: Partial<MirrorSetData> = {}): MirrorSetData => ({
  setNumber: 1, detectedReps: 8, userAdjustedReps: 2, finalReps: 10, activeDurationSec: 30, averageFormScore: 90, reps: [], observationsSummary: {}, ...over,
});
const session = (id: string, over: Partial<WorkoutMirrorSession> = {}): WorkoutMirrorSession => ({
  id, userId: 'u', exerciseId: 'squat', exerciseName: 'Bodyweight Squat',
  startedAt: '2026-03-05T10:00:00.000Z', endedAt: '2026-03-05T10:05:00.000Z', totalDurationSec: 300,
  sets: [set()], overallConsistencyScore: 90, primaryObservations: [], feedbackNotes: [], ...over,
});
const seed = (entries: unknown[]) => localStorage.setItem(KEY, JSON.stringify(entries));

describe('readMirrorHistory', () => {
  beforeEach(() => { localStorage.clear(); setStorageScope(null); });
  afterEach(() => { setStorageScope(null); vi.restoreAllMocks(); });

  it('1. empty history', () => {
    expect(readMirrorHistory()).toEqual({ items: [], skippedCount: 0 });
  });

  it('2. one valid saved session', () => {
    seed([session('a')]);
    const { items, skippedCount } = readMirrorHistory();
    expect(skippedCount).toBe(0);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'a', exerciseName: 'Bodyweight Squat', sessionDate: '2026-03-05T10:05:00.000Z', activeSec: 300, setCount: 1,
      isHold: false, totalReps: 10, totalHoldSeconds: null, legacySetCount: 0,
    });
  });

  it('3. several sessions keep the stored (newest-saved-first) order', () => {
    seed([session('c'), session('b'), session('a')]);
    expect(readMirrorHistory().items.map((i) => i.id)).toEqual(['c', 'b', 'a']);
  });

  it('4. the 50-session retention behaviour is unchanged', () => {
    for (let i = 0; i < 52; i++) expect(saveMirrorSessionChecked(session(`s${i}`)).ok).toBe(true);
    const { items } = readMirrorHistory();
    expect(items).toHaveLength(50);
    expect(items[0].id).toBe('s51');
    expect(items[49].id).toBe('s2');
  });

  it('5. legacy sessions stay readable and are flagged, never treated as recorded counts', () => {
    const legacy = session('old', { sets: [{ ...set(), finalReps: undefined, userAdjustedReps: 12, detectedReps: 20 }, set()] });
    seed([legacy]);
    const [item] = readMirrorHistory().items;
    expect(item.legacySetCount).toBe(1);
    expect(item.totalReps).toBe(12 + 10); // legacy total comes from userAdjustedReps, not the inflated detected count
  });

  it('5b. a legacy Plank keeps its seconds in detectedReps and is flagged', () => {
    seed([session('p', { exerciseId: 'plank', exerciseName: 'Forearm Plank', sets: [{ ...set({ detectedReps: 40, userAdjustedReps: 0 }), finalReps: undefined, holdSeconds: undefined }] })]);
    const [item] = readMirrorHistory().items;
    expect(item).toMatchObject({ isHold: true, totalHoldSeconds: 40, totalReps: null, legacySetCount: 1 });
  });

  it('5c. a Plank uses stored holdSeconds and never shows repetitions', () => {
    seed([session('p', { exerciseId: 'plank', exerciseName: 'Forearm Plank', sets: [set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 45 }), set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0, holdSeconds: 30 })] })]);
    const [item] = readMirrorHistory().items;
    expect(item).toMatchObject({ isHold: true, totalHoldSeconds: 75, totalReps: null, legacySetCount: 0 });
  });

  it('6. missing attemptAssessments is valid', () => {
    seed([session('a', { sets: [set()] })]);
    expect(readMirrorHistory().items).toHaveLength(1);
  });

  it('7. malformed attemptAssessments does not crash history and is left untouched', () => {
    const bad = session('a', { sets: [set({ attemptAssessments: 'nope' as never }), set({ attemptAssessments: [null, 5, { x: 1 }] as never })] });
    seed([bad]);
    const raw = localStorage.getItem(KEY);
    const { items, skippedCount } = readMirrorHistory();
    expect(skippedCount).toBe(0);
    expect(items[0].totalReps).toBe(20);
    expect(localStorage.getItem(KEY)).toBe(raw);
  });

  it('8. null and other non-object entries are skipped and counted', () => {
    seed([null, session('a'), 7, 'text', [], session('b')]);
    const { items, skippedCount } = readMirrorHistory();
    expect(items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(skippedCount).toBe(4);
  });

  it('9. non-array sets (and non-object sets) are skipped', () => {
    seed([session('a', { sets: 'x' as never }), session('b', { sets: { length: 1 } as never }), session('c', { sets: [null] as never }), session('ok')]);
    const { items, skippedCount } = readMirrorHistory();
    expect(items.map((i) => i.id)).toEqual(['ok']);
    expect(skippedCount).toBe(3);
  });

  it('10. invalid dates and durations are handled safely', () => {
    seed([
      session('badStart', { startedAt: 'not a date' }),
      session('noStart', { startedAt: undefined as never }),
      session('negDur', { totalDurationSec: -5 }),
      session('nanDur', { totalDurationSec: NaN as never }),
      session('badEnd', { endedAt: 'garbage' }),
    ]);
    const { items, skippedCount } = readMirrorHistory();
    expect(skippedCount).toBe(4);
    // An unusable endedAt falls back to the (valid) derived startedAt instead of showing a broken date.
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'badEnd', sessionDate: '2026-03-05T10:00:00.000Z' });
  });

  it('11. an unknown exercise id does not crash and shows no invented total', () => {
    seed([session('u', { exerciseId: 'mystery_move' as never, exerciseName: 'Mystery Move' })]);
    const [item] = readMirrorHistory().items;
    expect(item).toMatchObject({ exerciseName: 'Mystery Move', exerciseKnown: false, totalReps: null, totalHoldSeconds: null, setCount: 1 });
  });

  it('11b. missing identifiers or names are skipped', () => {
    seed([session('', {}), session('a', { exerciseName: '' }), session('b', { exerciseId: undefined as never })]);
    expect(readMirrorHistory()).toEqual({ items: [], skippedCount: 3 });
  });

  it('12. unusable set values never produce a fabricated count', () => {
    const garbage = { setNumber: 1, detectedReps: 'x', userAdjustedReps: null, finalReps: 'y', reps: [] } as unknown as MirrorSetData;
    seed([session('a', { sets: [set(), garbage] })]);
    const [item] = readMirrorHistory().items;
    expect(item.setCount).toBe(2);
    expect(item.totalReps).toBeNull(); // not 10, not 10 + 0
    expect(item.legacySetCount).toBe(1);
  });

  it('13. malformed records are neither rewritten nor deleted by reading', () => {
    seed([null, session('a', { sets: 3 as never }), session('ok')]);
    const raw = localStorage.getItem(KEY);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    readMirrorHistory();
    readMirrorHistory();
    expect(localStorage.getItem(KEY)).toBe(raw);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });

  it('keeps the account scope: a signed-in account never sees unscoped legacy history', () => {
    seed([session('legacy-unscoped')]);
    setStorageScope('11111111-1111-4111-8111-111111111111');
    expect(readMirrorHistory()).toEqual({ items: [], skippedCount: 0 });
    setStorageScope(null);
    expect(readMirrorHistory().items.map((i) => i.id)).toEqual(['legacy-unscoped']);
  });

  it('does not change the Coach figures source (getMirrorSessions still returns raw stored entries)', () => {
    seed([session('a'), session('b')]);
    expect(getMirrorSessions()).toHaveLength(2);
    expect(getFormInsights()[0].sessionCount).toBe(2);
  });

  it('formats active time', () => {
    expect(formatActiveTime(125.9)).toBe('2m 5s');
    expect(formatActiveTime(0)).toBe('0m 0s');
  });
});

describe('history totals need a trustworthy value in every set (Stage 5A Correction 1)', () => {
  beforeEach(() => { localStorage.clear(); setStorageScope(null); });
  afterEach(() => { setStorageScope(null); vi.restoreAllMocks(); });
  const only = () => readMirrorHistory().items[0];
  const plank = (sets: MirrorSetData[]) => session('p', { exerciseId: 'plank', exerciseName: 'Forearm Plank', sets });
  const hold = (holdSeconds: unknown, over: Partial<MirrorSetData> = {}) =>
    ({ ...set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0 }), holdSeconds, ...over }) as MirrorSetData;

  it('4. one invalid non-legacy repetition set makes the total unavailable (a negative count is not clamped to 0)', () => {
    seed([session('a', { sets: [set(), set({ finalReps: -2 })] })]);
    expect(only().totalReps).toBeNull();
    expect(only().setCount).toBe(2);
  });

  it('4b. a non-legacy set is judged on its own finalReps, so unusable side fields do not matter', () => {
    seed([session('a', { sets: [set({ finalReps: 6, detectedReps: 'x' as never, userAdjustedReps: null as never })] })]);
    expect(only().totalReps).toBe(6);
  });

  it('5. one invalid legacy repetition set makes the total unavailable', () => {
    const legacy = (over: Record<string, unknown>) => ({ ...set(), finalReps: undefined, ...over }) as unknown as MirrorSetData;
    seed([session('neg', { sets: [set(), legacy({ userAdjustedReps: -3, detectedReps: 5 })] })]);
    expect(only().totalReps).toBeNull(); // the old total is -3, not a trustworthy 0
    expect(only().legacySetCount).toBe(1);
    seed([session('none', { sets: [legacy({ userAdjustedReps: null, detectedReps: 'x' })] })]);
    expect(only().totalReps).toBeNull();
    seed([session('negDetected', { sets: [legacy({ userAdjustedReps: null, detectedReps: -1 })] })]);
    expect(only().totalReps).toBeNull();
  });

  it('6. one invalid Plank hold set makes the total unavailable', () => {
    seed([session('p', { exerciseId: 'plank', exerciseName: 'Forearm Plank', sets: [hold(45), hold(-10)] })]);
    expect(only()).toMatchObject({ isHold: true, totalHoldSeconds: null, totalReps: null });
    seed([plank([hold(45), hold('x', { detectedReps: 'y' as never })])]);
    expect(only().totalHoldSeconds).toBeNull();
    seed([plank([hold(45), hold(null, { detectedReps: -4 })])]); // legacy Plank whose old seconds are negative
    expect(only().totalHoldSeconds).toBeNull();
  });

  it('7. valid mixed legacy and current sets keep the existing resolution rules', () => {
    const legacyTotal = { ...set(), finalReps: undefined, userAdjustedReps: 12, detectedReps: 20 } as unknown as MirrorSetData;
    const legacyDetectedOnly = { ...set(), finalReps: undefined, userAdjustedReps: null, detectedReps: 7 } as unknown as MirrorSetData;
    const sets = [legacyTotal, legacyDetectedOnly, set({ finalReps: 10 })];
    seed([session('m', { sets })]);
    expect(only().totalReps).toBe(12 + 7 + 10);
    expect(only().totalReps).toBe(sumFinalReps(sets, 'squat')); // identical to the single count model
    expect(only().legacySetCount).toBe(2);
    // detected reps and manual adjustments never replace a recorded final count
    seed([session('d', { sets: [set({ detectedReps: 8, userAdjustedReps: -3, finalReps: 5 })] })]);
    expect(only().totalReps).toBe(5);
  });

  it('7b. a valid legacy Plank keeps its seconds in detectedReps and matches the existing helper', () => {
    const sets = [hold(30), hold(undefined, { detectedReps: 40 })];
    seed([plank(sets)]);
    expect(only().totalHoldSeconds).toBe(70);
    expect(only().totalHoldSeconds).toBe(sumHoldSeconds(sets, 'plank'));
    expect(only().legacySetCount).toBe(1);
  });

  it('8. a real zero stays distinct from an unavailable count', () => {
    seed([session('zero', { sets: [set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0 })] })]);
    expect(only().totalReps).toBe(0);
    seed([session('legacyZero', { sets: [{ ...set(), finalReps: undefined, userAdjustedReps: 0, detectedReps: 9 } as unknown as MirrorSetData] })]);
    expect(only().totalReps).toBe(0);
    seed([plank([hold(0)])]);
    expect(only().totalHoldSeconds).toBe(0);
    seed([session('bad', { sets: [set({ finalReps: -1 })] })]);
    expect(only().totalReps).toBeNull();
  });

  it('8b. a session with no sets has no figure to add up, so its total is zero rather than invented', () => {
    seed([session('empty', { sets: [] })]);
    expect(only()).toMatchObject({ setCount: 0, totalReps: 0 });
  });

  it('9. reading history with invalid sets leaves the raw stored string untouched and writes nothing', () => {
    seed([session('a', { sets: [set({ finalReps: -2 })] }), plank([hold(-1)]), null]);
    const raw = localStorage.getItem(KEY);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    readMirrorHistory();
    expect(localStorage.getItem(KEY)).toBe(raw);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });
});

describe('session date semantics (Stage 5A Correction 1)', () => {
  beforeEach(() => { localStorage.clear(); setStorageScope(null); });
  const date = () => readMirrorHistory().items[0].sessionDate;

  it('1. uses a valid endedAt', () => {
    seed([session('a')]);
    expect(date()).toBe('2026-03-05T10:05:00.000Z');
  });

  it('2. falls back to a valid startedAt when endedAt is absent or invalid', () => {
    seed([session('a', { endedAt: undefined })]);
    expect(date()).toBe('2026-03-05T10:00:00.000Z');
    seed([session('b', { endedAt: 'garbage' })]);
    expect(date()).toBe('2026-03-05T10:00:00.000Z');
  });

  it('introduces no new timestamp field', () => {
    seed([session('a')]);
    expect(Object.keys(readMirrorHistory().items[0])).not.toContain('savedAt');
  });
});

describe('readSavedSetFigures (Stage 5B)', () => {
  beforeEach(() => { localStorage.clear(); setStorageScope(null); });
  const rep = { exerciseKnown: true, isHold: false };
  const holdItem = { exerciseKnown: true, isHold: true };
  const legacySet = (over: Record<string, unknown> = {}) => ({ ...set(), finalReps: undefined, ...over }) as unknown as MirrorSetData;

  it('current rep sets: camera, adjustment and final stay separate', () => {
    expect(readSavedSetFigures(set({ detectedReps: 8, userAdjustedReps: 2, finalReps: 10 }), rep)).toEqual({
      kind: 'reps', legacy: false, camera: 8, adjustment: 2, final: 10, holdSeconds: null,
    });
    expect(readSavedSetFigures(set({ detectedReps: 5, userAdjustedReps: -1, finalReps: 4 }), rep)).toMatchObject({ camera: 5, adjustment: -1, final: 4 });
    expect(readSavedSetFigures(set({ detectedReps: 0, userAdjustedReps: 0, finalReps: 0 }), rep)).toMatchObject({ camera: 0, adjustment: 0, final: 0 });
  });

  it('legacy rep sets have no camera count or adjustment and keep the existing resolution', () => {
    expect(readSavedSetFigures(legacySet({ userAdjustedReps: 12, detectedReps: 20 }), rep)).toEqual({
      kind: 'reps', legacy: true, camera: null, adjustment: null, final: 12, holdSeconds: null,
    });
    expect(readSavedSetFigures(legacySet({ userAdjustedReps: null, detectedReps: 7 }), rep).final).toBe(7);
  });

  it('untrusted values are null, never clamped or turned into zero', () => {
    expect(readSavedSetFigures(set({ finalReps: -2 }), rep)).toMatchObject({ final: null, adjustment: null });
    expect(readSavedSetFigures(set({ finalReps: 6, detectedReps: -1 }), rep)).toMatchObject({ final: 6, camera: null, adjustment: null });
    expect(readSavedSetFigures(set({ finalReps: 6, detectedReps: 'x' as never }), rep)).toMatchObject({ final: 6, camera: null });
    expect(readSavedSetFigures(legacySet({ userAdjustedReps: -3, detectedReps: 5 }), rep).final).toBeNull();
  });

  it('holds use holdSeconds, flag legacy holds and never invent a time', () => {
    expect(readSavedSetFigures(set({ holdSeconds: 45 }), holdItem)).toMatchObject({ kind: 'hold', legacy: false, holdSeconds: 45, final: null, camera: null });
    expect(readSavedSetFigures(set({ holdSeconds: undefined, detectedReps: 40 }), holdItem)).toMatchObject({ legacy: true, holdSeconds: 40 });
    expect(readSavedSetFigures(set({ holdSeconds: -5 }), holdItem).holdSeconds).toBeNull();
    expect(readSavedSetFigures(set({ holdSeconds: 0 }), holdItem).holdSeconds).toBe(0);
  });

  it('an unknown exercise exposes no counts', () => {
    expect(readSavedSetFigures(set(), { exerciseKnown: false, isHold: false })).toEqual({
      kind: 'unknown', legacy: false, camera: null, adjustment: null, final: null, holdSeconds: null,
    });
  });

  it('readMirrorHistory exposes the stored sets without copying or changing them', () => {
    seed([session('a', { sets: [set({ attemptAssessments: 'nope' as never })] })]);
    const raw = localStorage.getItem(KEY);
    const [item] = readMirrorHistory().items;
    expect(item.sets).toHaveLength(1);
    expect((item.sets[0] as { attemptAssessments: unknown }).attemptAssessments).toBe('nope');
    expect(localStorage.getItem(KEY)).toBe(raw);
  });
});

describe('saveMirrorSessionChecked with malformed stored entries', () => {
  beforeEach(() => { localStorage.clear(); setStorageScope(null); });
  afterEach(() => vi.restoreAllMocks());

  it('31. a null entry cannot prevent a new valid session from being saved, and is preserved', () => {
    seed([null, session('old')]);
    expect(saveMirrorSessionChecked(session('new'))).toEqual({ ok: true });
    const stored = JSON.parse(localStorage.getItem(KEY) as string) as unknown[];
    expect(stored).toHaveLength(3);
    expect((stored[0] as { id: string }).id).toBe('new');
    expect(stored).toContain(null); // malformed entry kept exactly as it was
    expect((stored[2] as { id: string }).id).toBe('old');
  });

  it('31b. other malformed values (numbers, strings, id-less objects) are preserved too', () => {
    seed([7, 'x', {}, session('old')]);
    expect(saveMirrorSessionChecked(session('new')).ok).toBe(true);
    const stored = JSON.parse(localStorage.getItem(KEY) as string) as unknown[];
    expect(stored.slice(1)).toEqual([7, 'x', {}, expect.objectContaining({ id: 'old' })]);
  });

  it('30. replace-by-id, readback verification and the 50 cap still work alongside a malformed entry', () => {
    seed([null]);
    for (let i = 0; i < 52; i++) expect(saveMirrorSessionChecked(session(`s${i}`))).toEqual({ ok: true });
    expect(saveMirrorSessionChecked(session('s10'))).toEqual({ ok: true });
    const stored = JSON.parse(localStorage.getItem(KEY) as string) as { id: string }[];
    expect(stored).toHaveLength(50);
    expect(stored[0].id).toBe('s10');
    expect(stored.filter((s) => s?.id === 's10')).toHaveLength(1);
  });

  it('30b. a write that does not stick is still reported as verify_failed, and a failing write as write_failed', () => {
    seed([null]);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
    expect(saveMirrorSessionChecked(session('a'))).toEqual({ ok: false, reason: 'verify_failed' });
    setItem.mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(saveMirrorSessionChecked(session('a'))).toEqual({ ok: false, reason: 'write_failed' });
  });
});

describe('history sources stay clear of the camera, pose and engine code', () => {
  it('25-27. none of the history files imports the live view, calibration, engines, pose service or camera', async () => {
    const { readFileSync } = await import('node:fs');
    const forbidden = /LiveMirrorView|PreWorkoutCalibration|exerciseEngines|mirrorPoseService|services\/camera|CameraController|getUserMedia|@mediapipe/;
    for (const file of ['src/services/workoutMirror/mirrorHistory.ts', 'src/components/workoutMirror/MirrorHistoryList.tsx', 'src/components/workoutMirror/MirrorHistoryDetail.tsx']) {
      const imports = readFileSync(file, 'utf8').split('\n').filter((l) => /^\s*(import|export)\b.*from|import\(/.test(l)).join('\n');
      expect(imports, file).not.toMatch(forbidden);
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/getUserMedia|localStorage|setItem|removeItem/);
    }
  });
});
