import type { EquipmentType, LoggedExercise, LoggedSet, WorkoutPlan, WorkoutSession } from '../types';

/**
 * Exercise picker data (U4-B, UX-009).
 *
 * There is no separate exercise database in Iron Log AI. The picker is DERIVED from exercises that already
 * exist: the user's routines, the starter routines, and exercises in completed sessions (which includes
 * custom movements added during earlier workouts). Nothing is invented, renamed or stored here.
 *
 * Identity: an exercise is the same exercise when its name is equal after trim + lowercase. That is exactly
 * the rule `extractExerciseHistory` uses for previous performance, so "already added" and "has history"
 * can never disagree with each other.
 */

export interface PickerExercise {
  /** Identity key: name.trim().toLowerCase(). Shared with history matching. */
  key: string;
  /** Name exactly as it is stored on the source exercise. */
  name: string;
  muscleGroup: string;
  equipment: EquipmentType;
  repRange: string;
  targetRir: number;
  restSeconds: number;
  isUnilateral: boolean;
  /** Planned working sets when the source is a routine; undefined for history-only exercises. */
  workingSets?: number;
  source: 'routine' | 'history';
}

export interface PickerFilters {
  query: string;
  /** Lowercased muscle group, or '' for all. */
  muscle: string;
  /** Equipment value, or '' for all. */
  equipment: string;
}

export interface FilterOption {
  value: string;
  label: string;
  count: number;
}

export const NO_FILTERS: PickerFilters = { query: '', muscle: '', equipment: '' };

/** Identity key. Must stay in step with `extractExerciseHistory`. */
export function exerciseKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Search text normalisation: case-insensitive, surrounding and repeated whitespace ignored. */
export function normalizeSearch(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

const titleCase = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Routines win over history; the first occurrence of a key keeps its metadata. */
export function buildPickerCatalog(plans: WorkoutPlan[], sessions: WorkoutSession[]): PickerExercise[] {
  const byKey = new Map<string, PickerExercise>();

  for (const plan of plans) {
    for (const day of plan.days) {
      for (const ex of day.exercises) {
        const key = exerciseKey(ex.name);
        if (!key || byKey.has(key)) continue;
        byKey.set(key, {
          key,
          name: ex.name.trim(),
          muscleGroup: ex.muscleGroup,
          equipment: ex.equipment,
          repRange: ex.repRange,
          targetRir: ex.targetRir ?? 2,
          restSeconds: ex.restSeconds || 90,
          isUnilateral: !!ex.isUnilateral,
          workingSets: ex.workingSets || undefined,
          source: 'routine'
        });
      }
    }
  }

  // Only completed sessions: abandoned and in-progress sessions are not performance history.
  const completed = sessions
    .filter((s) => s.status === 'completed')
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // newest first
  for (const session of completed) {
    for (const ex of session.exercises) {
      const key = exerciseKey(ex.name);
      if (!key || byKey.has(key)) continue;
      byKey.set(key, {
        key,
        name: ex.name.trim(),
        muscleGroup: ex.muscleGroup,
        equipment: ex.equipment,
        repRange: ex.repRange,
        targetRir: ex.targetRir ?? 2,
        restSeconds: ex.restSeconds || 90,
        isUnilateral: !!ex.isUnilateral,
        source: 'history'
      });
    }
  }

  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Muscle options that really exist in the catalog (no invented categories), with counts. */
export function muscleOptions(catalog: PickerExercise[]): FilterOption[] {
  const map = new Map<string, FilterOption>();
  for (const e of catalog) {
    const value = e.muscleGroup.trim().toLowerCase();
    if (!value) continue;
    const cur = map.get(value);
    if (cur) cur.count += 1;
    else map.set(value, { value, label: titleCase(e.muscleGroup.trim()), count: 1 });
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function equipmentOptions(catalog: PickerExercise[]): FilterOption[] {
  const map = new Map<string, FilterOption>();
  for (const e of catalog) {
    if (!e.equipment) continue;
    const cur = map.get(e.equipment);
    if (cur) cur.count += 1;
    else map.set(e.equipment, { value: e.equipment, label: titleCase(e.equipment), count: 1 });
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** Search (every word must appear in the name) combined with the muscle and equipment filters. */
export function filterPickerCatalog(catalog: PickerExercise[], filters: PickerFilters): PickerExercise[] {
  const words = normalizeSearch(filters.query).split(' ').filter(Boolean);
  return catalog.filter((e) => {
    if (filters.muscle && e.muscleGroup.trim().toLowerCase() !== filters.muscle) return false;
    if (filters.equipment && e.equipment !== filters.equipment) return false;
    if (words.length === 0) return true;
    const hay = normalizeSearch(e.name);
    return words.every((w) => hay.includes(w));
  });
}

export function hasActiveFilters(f: PickerFilters): boolean {
  return normalizeSearch(f.query) !== '' || f.muscle !== '' || f.equipment !== '';
}

/** Keys of exercises already in the workout, by the shared identity rule. */
export function sessionExerciseKeys(exercises: Array<Pick<LoggedExercise, 'name'>>): Set<string> {
  return new Set(exercises.map((e) => exerciseKey(e.name)));
}

interface BuildOptions {
  /** Last real working weight for this exercise, if matching history exists. */
  previousWeight?: number | null;
  nowIso: string;
  /** Unique token for ids (e.g. Date.now()). */
  stamp: number;
}

const DEFAULT_WORKING_SETS = 3;

/**
 * Creates the exercise to insert into an active session. Same shape the start pathway produces, minus
 * `exercisePlanId` (this is not a routine day exercise). Weight is only prefilled from real history.
 */
export function buildLoggedExerciseFromPicker(entry: PickerExercise, opts: BuildOptions): LoggedExercise {
  const firstRep = parseInt(entry.repRange?.split('-')[0] || '10', 10);
  const reps = Number.isFinite(firstRep) && firstRep > 0 ? firstRep : 10;
  const count = entry.workingSets && entry.workingSets > 0 ? entry.workingSets : DEFAULT_WORKING_SETS;
  const weight = opts.previousWeight && opts.previousWeight > 0 ? opts.previousWeight : 0;
  const sets: LoggedSet[] = [];
  for (let i = 1; i <= count; i++) {
    sets.push({
      id: `set-${opts.stamp}-${entry.key.replace(/\s+/g, '-')}-${i}`,
      setNumber: i,
      type: 'working',
      weight,
      reps,
      rir: entry.targetRir,
      completed: false,
      timestamp: opts.nowIso
    });
  }
  return {
    id: `lex-${opts.stamp}-${entry.key.replace(/\s+/g, '-')}`,
    name: entry.name,
    muscleGroup: entry.muscleGroup,
    equipment: entry.equipment,
    repRange: entry.repRange,
    targetRir: entry.targetRir,
    restSeconds: entry.restSeconds,
    notes: 'Added during session',
    isUnilateral: entry.isUnilateral,
    sets
  };
}
