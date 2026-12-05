import type { LoggedSet, WorkoutPlan, WorkoutSession } from '../types';
import { calculateVolumeLoad } from './calculations';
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
  /** Completed working-set volume, the same figure the finish dialog shows. */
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
 * Returns null for anything that is not a completed session.
 * `allSessions` may or may not already contain `session`; it is excluded from "earlier" history by id.
 */
export function buildWorkoutRecap(
  session: WorkoutSession,
  allSessions: WorkoutSession[],
  plans: WorkoutPlan[]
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

    // A record needs an earlier logged weight to beat: a first-ever log is not one.
    const now = extractExerciseHistory([current], exercise.name);
    const before = extractExerciseHistory(earlier, exercise.name);
    const weight = now?.sessions[0]?.topWeight ?? 0;
    const previousBest = before ? Math.max(0, ...before.sessions.map((s) => s.topWeight)) : 0;
    if (previousBest > 0 && weight > previousBest) {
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
    volume: calculateVolumeLoad(allSets.filter((s) => s.completed && s.type === 'working'), false),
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
