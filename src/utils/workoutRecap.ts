import type { LoggedSet, PreferredUnit, WorkoutPlan, WorkoutSession } from '../types';
import { calculateVolumeLoad, kgToLbs, lbsToKg } from './calculations';
import { extractExerciseHistory } from './progressionEngine';
import { getPreviousPerformance, type PreviousPerformance } from './previousPerformance';
import { suggestNextUp } from './workoutSelection';

/**
 * Workout completion recap (U4-C). Pure and read-only: everything is derived from the saved session and the
 * history the app already holds, with the same rules the rest of the app uses. Nothing is stored.
 */
export interface RecapExercise {
  name: string;
  completedWorkingSets: Array<Pick<LoggedSet, 'weight' | 'reps'>>;
  completedWarmupSets: number;
  /** The last earlier completed performance, or null when there is none. */
  previous: PreviousPerformance | null;
}

export interface RecapRecord {
  exerciseName: string;
  weight: number;
  previousBest: number;
}

export interface WorkoutRecapData {
  dayName: string;
  routineName: string | null;
  /** ISO finish time, or null when the session has no usable one. */
  finishedAt: string | null;
  durationSeconds: number | null;
  /** Only exercises with at least one completed set. */
  exercises: RecapExercise[];
  totalExercises: number;
  completedSets: number;
  completedWarmupSets: number;
  totalSets: number;
  /** Volume of working sets that are completed and not skipped. */
  volume: number;
  records: RecapRecord[];
  nextUpDayName: string | null;
}

const parseTime = (iso: string | undefined): number | null => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** A session finished while paused keeps its frozen clock; otherwise finish minus start (resume shifts start). */
export function sessionDurationSeconds(session: WorkoutSession): number | null {
  if (session.isPaused && typeof session.pausedElapsedSeconds === 'number') {
    return Math.max(0, Math.floor(session.pausedElapsedSeconds));
  }
  const start = parseTime(session.startTime);
  const end = parseTime(session.endTime);
  if (start === null || end === null || end < start) return null;
  return Math.floor((end - start) / 1000);
}

const done = (s: LoggedSet) => s.completed && !s.skipped;

/**
 * The unit a session's weights were logged in, when it is actually known. Sessions do not store one today, and the
 * current profile preference says nothing about older entries, so by default every unit is unknown.
 */
export type SessionUnitResolver = (session: WorkoutSession) => PreferredUnit | undefined;
const unknownUnit: SessionUnitResolver = () => undefined;

const convert = (weight: number, from: PreferredUnit, to: PreferredUnit): number =>
  from === to ? weight : to === 'lbs' ? kgToLbs(weight) : lbsToKg(weight);

/**
 * Heaviest earlier working weight for an exercise, expressed in `unit`. Null when there is nothing to beat, or when
 * any earlier weight has an unknown unit (the heaviest one cannot then be established).
 */
function previousBestIn(
  unit: PreferredUnit,
  exerciseName: string,
  earlier: WorkoutSession[],
  unitOf: SessionUnitResolver
): number | null {
  let best = 0;
  for (const s of earlier) {
    const top = extractExerciseHistory([s], exerciseName)?.sessions[0]?.topWeight ?? 0;
    if (top <= 0) continue;
    const from = unitOf(s);
    if (!from) return null;
    best = Math.max(best, convert(top, from, unit));
  }
  return best > 0 ? best : null;
}

/**
 * Returns null for anything that is not a completed session.
 * `allSessions` may or may not already contain `session`; it is excluded from "earlier" history by id.
 */
export function buildWorkoutRecap(
  session: WorkoutSession,
  allSessions: WorkoutSession[],
  plans: WorkoutPlan[],
  unitOf: SessionUnitResolver = unknownUnit
): WorkoutRecapData | null {
  if (session.status !== 'completed') return null;

  const logged = (session.exercises ?? []).filter((e) => e && typeof e.name === 'string');
  // Demo records never count as someone's earlier performance.
  const earlier = allSessions.filter(
    (s) => s.id !== session.id && !s.isDemo && Array.isArray(s.exercises)
  );
  const current: WorkoutSession = {
    ...session,
    exercises: logged.map((e) => ({ ...e, sets: e.sets ?? [] }))
  };

  const exercises: RecapExercise[] = [];
  const records: RecapRecord[] = [];
  const seen = new Set<string>();
  const allSets = current.exercises.flatMap((e) => e.sets);

  for (const exercise of current.exercises) {
    const completed = exercise.sets.filter(done);
    if (completed.length === 0) continue;
    const working = completed.filter((s) => s.type === 'working');
    exercises.push({
      name: exercise.name,
      completedWorkingSets: working.map((s) => ({ weight: Number(s.weight) || 0, reps: Number(s.reps) || 0 })),
      completedWarmupSets: completed.filter((s) => s.type === 'warmup').length,
      previous: getPreviousPerformance(earlier, exercise.name)
    });

    const key = exercise.name.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    // A record needs an earlier logged weight to beat (a first-ever log is not one), in a known, comparable unit.
    const unit = unitOf(session);
    if (!unit) continue;
    const weight = extractExerciseHistory([current], exercise.name)?.sessions[0]?.topWeight ?? 0;
    const previousBest = previousBestIn(unit, exercise.name, earlier, unitOf);
    if (previousBest !== null && weight > previousBest) {
      records.push({ exerciseName: exercise.name, weight, previousBest });
    }
  }

  const plan = session.planId ? plans.find((p) => p.id === session.planId) : undefined;
  const dayInPlan = !!plan && plan.days.some((d) => d.id === session.dayId);
  const history = [...allSessions.filter((s) => s.id !== session.id), session];

  return {
    dayName: session.dayName || 'Workout',
    routineName: plan?.name ?? null,
    finishedAt: parseTime(session.endTime) === null ? null : (session.endTime as string),
    durationSeconds: sessionDurationSeconds(session),
    exercises,
    totalExercises: current.exercises.length,
    completedSets: allSets.filter(done).length,
    completedWarmupSets: allSets.filter((s) => done(s) && s.type === 'warmup').length,
    totalSets: allSets.length,
    volume: calculateVolumeLoad(allSets.filter((s) => done(s) && s.type === 'working'), false),
    records,
    nextUpDayName: dayInPlan ? suggestNextUp(history, plan)?.day.dayName ?? null : null
  };
}

/** "45 min", "1 h 05 min", "40 sec". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}
