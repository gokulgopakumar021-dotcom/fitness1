import {
  EquipmentType,
  LoggedExercise,
  LoggedSet,
  ProgressiveOverloadRecommendation,
  ProgressionStrategy,
  TrainingPhase,
  UserProfile,
  WorkoutSession
} from '../types';
import { calculateEpley1RM, calculateVolumeLoad } from './calculations';
import { assessProgression } from './progressionAssessment';
import { compareSessionsChronologically, sessionDayKey } from './localDate';

export interface ExerciseHistorySummary {
  exerciseName: string;
  equipment: EquipmentType;
  repRange: string;
  targetRir: number;
  sessions: {
    sessionId: string;
    date: string;
    workingSets: LoggedSet[];
    warmupSets: LoggedSet[];
    totalVolume: number;
    topWeight: number;
    avgRir?: number;
    estimated1RM: number;
  }[];
}

export interface OverloadAnalyticsConfig {
  planId?: string;
  planName?: string;
  prescribedRepRange?: string; // e.g. "8-12", "6-8", "5x5", "10-15"
  prescribedSets?: number;
  prescribedRir?: number;
  progressionStrategy?: ProgressionStrategy;
  customIncrement?: number;
  trainingPhase?: TrainingPhase;
}

/**
 * Extracts and groups workout history for a specific exercise across all completed sessions.
 */
export function extractExerciseHistory(
  sessions: WorkoutSession[],
  exerciseName: string
): ExerciseHistorySummary | null {
  const normalizedTarget = exerciseName.trim().toLowerCase();
  const matchingSessions: ExerciseHistorySummary['sessions'] = [];
  let foundEquipment: EquipmentType = 'barbell';
  let foundRepRange: string = '8-12';
  let foundRir: number = 2;

  // Filter completed sessions, sort chronologically ascending
  const sortedSessions = [...sessions]
    .filter((s) => s.status === 'completed')
    .sort(compareSessionsChronologically);

  for (const session of sortedSessions) {
    const exercise = session.exercises.find(
      (e) => e.name.trim().toLowerCase() === normalizedTarget
    );
    if (!exercise) continue;

    foundEquipment = exercise.equipment || foundEquipment;
    if (exercise.repRange) foundRepRange = exercise.repRange;
    if (exercise.targetRir !== undefined) foundRir = exercise.targetRir;

    const workingSets = exercise.sets.filter((s) => s.completed && !s.skipped && s.type === 'working');
    const warmupSets = exercise.sets.filter((s) => s.completed && !s.skipped && s.type === 'warmup');

    if (workingSets.length === 0 && warmupSets.length === 0) continue;

    const totalVolume = calculateVolumeLoad(workingSets, false);
    const topWeight = Math.max(...workingSets.map((s) => Number(s.weight) || 0), 0);

    // Calculate best estimated 1RM among working sets
    let best1RM = 0;
    for (const s of workingSets) {
      const e1rm = calculateEpley1RM(Number(s.weight) || 0, Number(s.reps) || 0);
      if (e1rm > best1RM) best1RM = e1rm;
    }

    // Average logged RIR
    const rirList = workingSets.filter((s) => s.rir !== undefined).map((s) => s.rir as number);
    const avgRir = rirList.length > 0 ? rirList.reduce((a, b) => a + b, 0) / rirList.length : undefined;

    matchingSessions.push({
      sessionId: session.id,
      date: sessionDayKey(session) ?? session.date,
      workingSets,
      warmupSets,
      totalVolume,
      topWeight,
      avgRir,
      estimated1RM: best1RM
    });
  }

  if (matchingSessions.length === 0) return null;

  return {
    exerciseName,
    equipment: foundEquipment,
    repRange: foundRepRange,
    targetRir: foundRir,
    sessions: matchingSessions
  };
}

/**
 * Deterministic Double Progression Engine.
 * U6-A: the decision logic now lives in `progressionAssessment.ts` (`assessProgression`), which also reports a
 * recommendation state. This wrapper keeps the original signature and return type for existing callers
 * (Coach context, Home, tests); `ProgressionRuleCode` values are unchanged.
 */
export function generateProgressionRecommendation(
  history: ExerciseHistorySummary | null,
  profile: UserProfile,
  exerciseName: string,
  equipment: EquipmentType,
  prescribedRepRange: string = '8-12',
  prescribedRir: number = 2,
  planConfig?: OverloadAnalyticsConfig
): ProgressiveOverloadRecommendation {
  return assessProgression(history, profile, exerciseName, equipment, prescribedRepRange, prescribedRir, planConfig)
    .recommendation;
}
