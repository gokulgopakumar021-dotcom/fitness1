import { describe, expect, it } from 'vitest';
import type { LoggedExercise, PlannedExercise, WorkoutPlan, WorkoutSession } from '../types';
import {
  NO_FILTERS,
  buildLoggedExerciseFromPicker,
  buildPickerCatalog,
  equipmentOptions,
  exerciseKey,
  filterPickerCatalog,
  hasActiveFilters,
  muscleOptions,
  sessionExerciseKeys
} from './exercisePicker';
import { extractExerciseHistory } from './progressionEngine';

const planned = (id: string, name: string, muscleGroup: string, equipment: PlannedExercise['equipment'], extra: Partial<PlannedExercise> = {}): PlannedExercise => ({
  id, name, muscleGroup, equipment, workingSets: 3, repRange: '8-12', targetRir: 2, restSeconds: 90, ...extra
});
const plan = (exercises: PlannedExercise[]): WorkoutPlan => ({
  id: 'p1', name: 'Plan', trainingSplit: 'x', createdAt: '', updatedAt: '', isActive: true,
  days: [{ id: 'd1', dayName: 'Day', dayOrder: 1, exercises }]
});
const logged = (name: string, over: Partial<LoggedExercise> = {}): LoggedExercise => ({
  id: `l-${name}`, name, muscleGroup: 'Back', equipment: 'cable', repRange: '10-12', targetRir: 1, restSeconds: 60, sets: [], ...over
});
const session = (id: string, status: WorkoutSession['status'], date: string, exercises: LoggedExercise[]): WorkoutSession => ({
  id, dayName: 'D', date, startTime: `${date}T10:00:00.000Z`, status, exercises
});

const PLANS = [plan([
  planned('a', 'Barbell Bench Press', 'chest', 'barbell', { workingSets: 4, repRange: '6-8', targetRir: 1 }),
  planned('b', 'Incline Dumbbell Press', 'Chest', 'dumbbell'),
  planned('c', 'Barbell Back Squat', 'quads', 'barbell')
])];

describe('picker catalog', () => {
  it('is derived from routines and completed history, never invented', () => {
    const c = buildPickerCatalog(PLANS, [session('s1', 'completed', '2026-10-01', [logged('Lat Pulldown')])]);
    expect(c.map((e) => e.name)).toEqual(['Barbell Back Squat', 'Barbell Bench Press', 'Incline Dumbbell Press', 'Lat Pulldown']);
    expect(c.find((e) => e.name === 'Lat Pulldown')?.source).toBe('history');
    expect(c.find((e) => e.name === 'Barbell Bench Press')).toMatchObject({ workingSets: 4, repRange: '6-8', targetRir: 1, source: 'routine' });
  });

  it('ignores abandoned and in-progress sessions', () => {
    const c = buildPickerCatalog([], [
      session('a', 'abandoned', '2026-10-01', [logged('Ghost Row')]),
      session('b', 'in_progress', '2026-10-02', [logged('Half Done Curl')])
    ]);
    expect(c).toEqual([]);
  });

  it('merges the same exercise by the history identity rule and keeps the routine metadata', () => {
    const c = buildPickerCatalog(PLANS, [session('s', 'completed', '2026-10-01', [logged('  barbell BENCH press ', { muscleGroup: 'Back' })])]);
    expect(c.filter((e) => exerciseKey(e.name) === 'barbell bench press')).toHaveLength(1);
    expect(c.find((e) => e.key === 'barbell bench press')?.muscleGroup).toBe('chest');
  });

  it('uses exactly the key extractExerciseHistory matches on', () => {
    const s = session('s', 'completed', '2026-10-01', [logged('Lat Pulldown', { sets: [{ id: 'x', setNumber: 1, type: 'working', weight: 50, reps: 10, completed: true, timestamp: '' }] })]);
    expect(extractExerciseHistory([s], '  LAT PULLDOWN ')).not.toBeNull();
    expect(exerciseKey('  LAT PULLDOWN ')).toBe(exerciseKey('Lat Pulldown'));
  });
});

describe('search and filters', () => {
  const catalog = buildPickerCatalog(PLANS, []);

  it('searches by name, case-insensitively, ignoring extra whitespace', () => {
    expect(filterPickerCatalog(catalog, { ...NO_FILTERS, query: 'BENCH' }).map((e) => e.name)).toEqual(['Barbell Bench Press']);
    expect(filterPickerCatalog(catalog, { ...NO_FILTERS, query: '   barbell    press  ' }).map((e) => e.name)).toEqual(['Barbell Bench Press']);
  });

  it('combines search with muscle and equipment filters', () => {
    expect(filterPickerCatalog(catalog, { query: 'press', muscle: 'chest', equipment: 'dumbbell' }).map((e) => e.name)).toEqual(['Incline Dumbbell Press']);
    expect(filterPickerCatalog(catalog, { query: 'squat', muscle: 'chest', equipment: '' })).toEqual([]);
  });

  it('treats differently-cased muscle groups as one option and only lists real values', () => {
    expect(muscleOptions(catalog)).toEqual([
      { value: 'chest', label: 'Chest', count: 2 },
      { value: 'quads', label: 'Quads', count: 1 }
    ]);
    expect(equipmentOptions(catalog).map((o) => o.value)).toEqual(['barbell', 'dumbbell']);
  });

  it('restores the full list when search and filters are cleared and never drops exercises silently', () => {
    expect(filterPickerCatalog(catalog, { query: 'zzz', muscle: 'chest', equipment: '' })).toEqual([]);
    expect(hasActiveFilters({ query: 'zzz', muscle: '', equipment: '' })).toBe(true);
    expect(hasActiveFilters({ ...NO_FILTERS, query: '   ' })).toBe(false);
    expect(filterPickerCatalog(catalog, NO_FILTERS)).toHaveLength(catalog.length);
  });
});

describe('adding from the picker', () => {
  const catalog = buildPickerCatalog(PLANS, []);
  const bench = catalog.find((e) => e.key === 'barbell bench press')!;

  it('detects exercises already in the workout by the shared identity rule', () => {
    const keys = sessionExerciseKeys([{ name: ' barbell bench PRESS' }]);
    expect(keys.has(bench.key)).toBe(true);
    expect(keys.has('barbell back squat')).toBe(false);
  });

  it('keeps the exercise identity and builds sets from the routine definition', () => {
    const ex = buildLoggedExerciseFromPicker(bench, { previousWeight: 80, nowIso: '2026-10-30T10:00:00.000Z', stamp: 1 });
    expect(ex).toMatchObject({ name: 'Barbell Bench Press', muscleGroup: 'chest', equipment: 'barbell', repRange: '6-8', targetRir: 1 });
    expect(ex.exercisePlanId).toBeUndefined();
    expect(ex.sets).toHaveLength(4);
    expect(ex.sets.every((s) => s.type === 'working' && !s.completed && s.weight === 80 && s.reps === 6 && s.rir === 1)).toBe(true);
    expect(new Set(ex.sets.map((s) => s.id)).size).toBe(4);
  });

  it('never invents a previous weight', () => {
    expect(buildLoggedExerciseFromPicker(bench, { previousWeight: null, nowIso: '', stamp: 1 }).sets.every((s) => s.weight === 0)).toBe(true);
    expect(buildLoggedExerciseFromPicker(bench, { previousWeight: 0, nowIso: '', stamp: 1 }).sets[0].weight).toBe(0);
  });
});
