import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getMirrorSessions, saveMirrorSession, saveMirrorSessionChecked } from './mirrorStorage';
import type { WorkoutMirrorSession } from '../../types/workoutMirror';

const session = (id: string): WorkoutMirrorSession => ({
  id, userId: 'u', exerciseId: 'squat', exerciseName: 'Bodyweight Squat', startedAt: new Date().toISOString(),
  totalDurationSec: 10, overallConsistencyScore: 90, primaryObservations: [], feedbackNotes: [], sets: [],
});

describe('saveMirrorSessionChecked', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('reports ok only when the record is really stored, newest first, replace-by-id, capped at 50', () => {
    for (let i = 0; i < 52; i++) expect(saveMirrorSessionChecked(session(`s${i}`))).toEqual({ ok: true });
    expect(saveMirrorSessionChecked(session('s10'))).toEqual({ ok: true });
    const all = getMirrorSessions();
    expect(all).toHaveLength(50);
    expect(all[0].id).toBe('s10');
    expect(all.filter((s) => s.id === 's10')).toHaveLength(1);
  });

  it('reports write_failed when storage throws (quota, private mode)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(saveMirrorSessionChecked(session('a'))).toEqual({ ok: false, reason: 'write_failed' });
  });

  it('reports verify_failed when the write was accepted but is not there afterwards', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
    expect(saveMirrorSessionChecked(session('a'))).toEqual({ ok: false, reason: 'verify_failed' });
  });

  it('the legacy saveMirrorSession keeps its void, never-throwing behaviour', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('x'); });
    expect(() => saveMirrorSession(session('a'))).not.toThrow();
    expect(saveMirrorSession(session('a'))).toBeUndefined();
  });
});
