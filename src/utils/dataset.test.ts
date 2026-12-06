import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../storage/db';
import { isDemoRecord, loadSessionsForMode, pickDataset } from './dataset';
import { extractExerciseHistory } from './progressionEngine';
import { getPreviousPerformance } from './previousPerformance';
import type { WorkoutSession } from '../types';

const rows = [{ id: 'legacy' }, { id: 'demo', isDemo: true }, { id: 'false', isDemo: false }];

describe('pickDataset', () => {
  it('returns only real records outside demo mode, keeping legacy records without the flag', () => {
    expect(pickDataset(rows, false).map((r) => r.id)).toEqual(['legacy', 'false']);
  });
  it('returns only explicitly flagged demo records in demo mode', () => {
    expect(pickDataset(rows, true).map((r) => r.id)).toEqual(['demo']);
  });
  it('never classifies ambiguous flag values as demo', () => {
    const odd = [{ id: 'a', isDemo: 'true' }, { id: 'b', isDemo: 1 }, { id: 'c', isDemo: null }] as never[];
    expect(pickDataset(odd, true)).toEqual([]);
    expect(pickDataset(odd, false)).toHaveLength(3);
    expect(isDemoRecord(undefined)).toBe(false);
  });
  it('does not mutate the source array or its records, and switching modes is repeatable', () => {
    const src = Object.freeze(rows.map((r) => Object.freeze({ ...r })));
    const snapshot = JSON.stringify(src);
    const a = pickDataset(src, true);
    const b = pickDataset(src, false);
    const c = pickDataset(src, true);
    expect(JSON.stringify(src)).toBe(snapshot);
    expect(a).toEqual(c);
    expect(a.length + b.length).toBe(src.length);
    expect(a[0]).toBe(src[1]);
  });
});

const set = (weight: number, reps: number, i = 1) => ({
  id: 's' + i + weight, setNumber: i, type: 'working', weight, reps, completed: true, timestamp: '2026-11-01T10:00:00Z'
});
const session = (id: string, date: string, weight: number, extra: Partial<WorkoutSession> = {}) =>
  ({
    id, dayName: 'Push', date, startTime: date + 'T08:00:00Z', status: 'completed',
    exercises: [{ id: id + 'e', name: 'Bench Press', muscleGroup: 'chest', equipment: 'barbell', repRange: '8-12', targetRir: 2, restSeconds: 90, sets: [set(weight, 8)] }],
    ...extra
  }) as unknown as WorkoutSession;

describe('workout tracking uses the shared rule (U5 Correction 1)', () => {
  beforeEach(() => {
    localStorage.clear();
    db.saveSessions([
      session('legacy-real', '2026-10-01', 80), // no isDemo field: a legacy real session
      session('real', '2026-10-15', 85, { isDemo: false }),
      session('demo', '2026-11-01', 999, { isDemo: true })
    ]);
  });

  it('real mode: previous performance and history exclude demo and keep real sessions', () => {
    db.setDemoModeActive(false);
    const sessions = loadSessionsForMode();
    expect(sessions.map((s) => s.id).sort()).toEqual(['legacy-real', 'real']);
    expect(getPreviousPerformance(sessions, 'bench press')?.topWeight).toBe(85);
    const hist = extractExerciseHistory(sessions, 'Bench Press');
    expect(hist?.sessions.map((s) => s.topWeight)).toEqual([80, 85]);
  });

  it('real mode: sample performance never prefills a real workout', () => {
    const sessions = loadSessionsForMode(false);
    expect(JSON.stringify(sessions)).not.toContain('999');
  });

  it('demo mode: only demo sessions are returned, so no real performance mixes into samples', () => {
    db.setDemoModeActive(true);
    expect(loadSessionsForMode().map((s) => s.id)).toEqual(['demo']);
  });

  it('legacy sessions without isDemo are handled as real', () => {
    expect(loadSessionsForMode(false).some((s) => s.id === 'legacy-real')).toBe(true);
    expect(loadSessionsForMode(true).some((s) => s.id === 'legacy-real')).toBe(false);
  });

  it('switching modes does not mutate or delete stored sessions', () => {
    const before = localStorage.getItem('ironlog_sessions') ?? JSON.stringify(db.getSessions());
    const snapshot = JSON.stringify(db.getSessions());
    loadSessionsForMode(true);
    loadSessionsForMode(false);
    db.setDemoModeActive(true);
    db.setDemoModeActive(false);
    expect(JSON.stringify(db.getSessions())).toBe(snapshot);
    expect(db.getSessions()).toHaveLength(3);
    expect(before).toBeTruthy();
  });

  it('clearing demo data removes only demo records and keeps legacy real ones', () => {
    db.setDemoModeActive(true);
    db.clearDemoData();
    expect(db.isDemoModeActive()).toBe(false);
    expect(db.getSessions().map((s) => s.id).sort()).toEqual(['legacy-real', 'real']);
  });
});
