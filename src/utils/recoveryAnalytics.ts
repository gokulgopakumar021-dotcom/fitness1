import { MuscleGroupRecovery, SystemicRecoveryData, UserProfile, WorkoutPlan, WorkoutSession } from '../types';
import { addDays, compareSessionsChronologically, dayKeyToLocalDate, sessionDayKey, sessionStartInstantMs, todayKey } from './localDate';
import { isDemoRecord } from './demoRecord';
import { RECENT_HISTORY_DAYS, calculateReadiness, countConsecutiveTrainingDays, isQualifyingSet, sessionHasQualifyingSet } from './readiness';

// Map common exercises to muscle groups if not explicitly marked
export function inferMuscleGroup(exerciseName: string, explicitMuscle?: string): string {
  if (explicitMuscle && explicitMuscle.trim().length > 0 && explicitMuscle !== 'General') {
    const norm = explicitMuscle.toLowerCase();
    if (norm.includes('chest') || norm.includes('pec')) return 'Chest';
    if (norm.includes('back') || norm.includes('lat') || norm.includes('trap') || norm.includes('rhomboid')) return 'Back / Lats';
    if (norm.includes('quad') || norm.includes('thigh')) return 'Quads';
    if (norm.includes('hamstring') || norm.includes('glute') || norm.includes('posterior')) return 'Hamstrings & Glutes';
    if (norm.includes('shoulder') || norm.includes('delt')) return 'Shoulders';
    if (norm.includes('bicep') || norm.includes('tricep') || norm.includes('arm')) return 'Arms (Biceps & Triceps)';
    if (norm.includes('core') || norm.includes('ab') || norm.includes('erector') || norm.includes('lower back')) return 'Core & Lower Back';
    return explicitMuscle;
  }

  const name = exerciseName.toLowerCase();
  if (name.includes('bench') || name.includes('push-up') || name.includes('fly') || name.includes('pec') || name.includes('dip')) {
    return 'Chest';
  }
  if (name.includes('row') || name.includes('pulldown') || name.includes('pull-up') || name.includes('chin-up') || name.includes('deadlift') || name.includes('lat') || name.includes('shrug')) {
    return 'Back / Lats';
  }
  if (name.includes('squat') || name.includes('leg press') || name.includes('lunge') || name.includes('leg extension') || name.includes('quad')) {
    return 'Quads';
  }
  if (name.includes('romanian') || name.includes('rdl') || name.includes('curl') && name.includes('leg') || name.includes('hip thrust') || name.includes('glute')) {
    return 'Hamstrings & Glutes';
  }
  if (name.includes('overhead') || name.includes('press') && (name.includes('shoulder') || name.includes('military') || name.includes('arnold')) || name.includes('lateral raise') || name.includes('delt')) {
    return 'Shoulders';
  }
  if (name.includes('curl') || name.includes('tricep') || name.includes('skull crusher') || name.includes('pushdown')) {
    return 'Arms (Biceps & Triceps)';
  }
  if (name.includes('plank') || name.includes('crunch') || name.includes('ab') || name.includes('hanging leg') || name.includes('hyper')) {
    return 'Core & Lower Back';
  }

  return 'Chest'; // Fallback
}

const TRACKED_MUSCLE_GROUPS = [
  'Chest',
  'Back / Lats',
  'Quads',
  'Hamstrings & Glutes',
  'Shoulders',
  'Arms (Biceps & Triceps)',
  'Core & Lower Back'
];

export interface RecoveryInsightOptions {
  /**
   * Which records to use. 'real' (default) ignores demo sessions; 'demo' uses only demo sessions. The two are never
   * mixed, matching the muscle map. Added in U6-C R1: before it, demo sessions were included in real calculations.
   */
  dataset?: 'real' | 'demo';
}

/**
 * Calculates evidence-based muscle recovery trends, systemic fatigue, and optimal rest days.
 *
 * U6-C R1: consecutive training days are distinct local days ending today or yesterday; sessions and training days
 * are counted separately; skipped and warm-up sets do not count towards sets or volume; demo sessions are excluded
 * by default; and the calendar weekday no longer makes a rest day "recommended" (`recommendedRestDays` is still
 * returned as a schedule suggestion, but it is not a recovery signal). `overallReadiness` and the other fields keep
 * their shape for existing consumers; the status-based model lives in `readiness.ts`.
 */
export function calculateLocalRecoveryInsights(
  sessions: WorkoutSession[],
  profile: UserProfile,
  activePlan: WorkoutPlan | null,
  options: RecoveryInsightOptions = {}
): SystemicRecoveryData {
  const now = new Date();
  // The 7-day window is whole local calendar days: today and the six days before it.
  const today = todayKey(now);

  // When each session happened. A real start instant gives exact elapsed time; a record with only a calendar day
  // (legacy) gives a day, never a made-up time. Sessions that cannot be placed, or that sit in the future, are
  // left out so they cannot produce negative elapsed time or false fatigue.
  const FUTURE_TOLERANCE_MS = 5 * 60 * 1000; // absorbs small clock differences for a workout finished just now
  const timingOf = (s: WorkoutSession): { day: string; startMs: number | null } | null => {
    const day = sessionDayKey(s);
    if (!day) return null;
    const startMs = sessionStartInstantMs(s);
    if (startMs !== null) return startMs > now.getTime() + FUTURE_TOLERANCE_MS ? null : { day, startMs };
    return day > today ? null : { day, startMs: null };
  };
  const timings = new Map<WorkoutSession, { day: string; startMs: number | null }>();
  const wantDemo = options.dataset === 'demo';
  const completedSessions = sessions
    .filter((s) => {
      if (isDemoRecord(s) !== wantDemo) return false;
      if (s.status !== 'completed') return false;
      const t = timingOf(s);
      if (t) timings.set(s, t);
      return t !== null;
    })
    .sort((a, b) => compareSessionsChronologically(b, a));
  const windowStartKey = addDays(today, -6);
  const inLast7Days = (s: WorkoutSession): boolean => {
    const day = sessionDayKey(s);
    return day !== null && day >= windowStartKey;
  };

  // Analyze each muscle group
  const muscleRecovery: MuscleGroupRecovery[] = TRACKED_MUSCLE_GROUPS.map((group) => {
    let lastTrainedTime: number | null = null;
    let lastTrainedExact = false;
    let lastTrainedDateStr: string | undefined = undefined;
    let totalSets7d = 0;
    const exercisesFound = new Set<string>();

    for (const session of completedSessions) {
      const timing = timings.get(session)!;
      let sessionHitGroup = false;

      for (const ex of session.exercises || []) {
        const assignedGroup = inferMuscleGroup(ex.name, ex.muscleGroup);
        if (assignedGroup === group) {
          const completedWorkingSets = (ex.sets || []).filter((s) => isQualifyingSet(s)).length;
          if (completedWorkingSets > 0) {
            // Only exercises with at least one qualifying working set are reported as trained.
            exercisesFound.add(ex.name);
            sessionHitGroup = true;
            if (inLast7Days(session)) {
              totalSets7d += completedWorkingSets;
            }
          }
        }
      }

      if (sessionHitGroup && lastTrainedTime === null) {
        if (timing.startMs !== null) {
          lastTrainedTime = timing.startMs;
          lastTrainedExact = true;
        } else {
          // Date only: assume the workout ended at the end of that local day. That is the shortest elapsed time
          // the record allows, so recovery is never overstated and no exact hours are claimed.
          const nextDay = dayKeyToLocalDate(addDays(timing.day, 1)) as Date;
          nextDay.setHours(0, 0, 0, 0);
          lastTrainedTime = nextDay.getTime();
        }
        lastTrainedDateStr = timing.day;
      }
    }

    if (lastTrainedTime === null) {
      return {
        muscleGroup: group,
        recoveryPercentage: 100,
        status: 'fresh',
        hoursSinceLastTrained: undefined,
        totalSetsLast7Days: 0,
        recoveryTrend: 'stable',
        recoveryHoursRemaining: 0,
        exercisesTrained: []
      };
    }

    const hoursSince = Math.max(1, Math.round((now.getTime() - lastTrainedTime) / (1000 * 60 * 60)));
    // Standard recovery window is 48-72 hours depending on volume
    const fullRecoveryWindow = totalSets7d > 12 ? 72 : totalSets7d > 6 ? 60 : 48;
    const recoveryFraction = Math.min(1, hoursSince / fullRecoveryWindow);
    const recoveryPercentage = Math.round(recoveryFraction * 100);

    const hoursRemaining = Math.max(0, fullRecoveryWindow - hoursSince);
    const status: 'fresh' | 'recovering' | 'fatigued' =
      recoveryPercentage >= 85 ? 'fresh' : recoveryPercentage >= 45 ? 'recovering' : 'fatigued';

    const recoveryTrend: 'improving' | 'stable' | 'needs_rest' =
      status === 'fatigued' ? 'needs_rest' : status === 'recovering' ? 'improving' : 'stable';

    return {
      muscleGroup: group,
      recoveryPercentage,
      status,
      lastTrainedDate: lastTrainedDateStr,
      hoursSinceLastTrained: lastTrainedExact ? hoursSince : undefined,
      timingPrecision: lastTrainedExact ? 'exact' : 'date-only',
      totalSetsLast7Days: totalSets7d,
      recoveryTrend,
      recoveryHoursRemaining: hoursRemaining,
      exercisesTrained: Array.from(exercisesFound)
    };
  });

  // Calculate Systemic Fatigue
  const recentSessions7d = completedSessions.filter(inLast7Days);
  const totalVolume7d = recentSessions7d.reduce((sum, s) => {
    return (
      sum +
      (s.exercises || []).reduce((eSum, e) => {
        return (
          eSum +
          (e.sets || []).reduce((sSum, st) => {
            if (!isQualifyingSet(st)) return sSum;
            return sSum + (st.weight || 0) * (st.reps || 0);
          }, 0)
        );
      }, 0)
    );
  }, 0);

  // Consecutive training days: distinct local days with real training, ending today or yesterday, so a rest day
  // today does not erase the streak. A day only counts when the session has at least one qualifying set.
  const trainedDays = new Set<string>();
  for (const s of completedSessions) {
    const day = sessionDayKey(s);
    if (day && sessionHasQualifyingSet(s)) trainedDays.add(day);
  }
  const consecutiveDays = countConsecutiveTrainingDays(trainedDays, today, 7);

  const daysPerWeek = profile.trainingDaysPerWeek || 4;
  // Sessions and training days are different things: two workouts on one day are one training day. The weekly
  // target is a number of days, so it is compared with distinct training days; the session count is kept for text.
  const sessionsThisWeek = recentSessions7d.length;
  const trainingDaysThisWeek = new Set(
    recentSessions7d.filter((s) => sessionHasQualifyingSet(s)).map((s) => sessionDayKey(s) as string)
  ).size;

  let systemicFatigueScore = 20; // baseline
  if (consecutiveDays >= 3) systemicFatigueScore += 35;
  else if (consecutiveDays >= 2) systemicFatigueScore += 20;

  if (trainingDaysThisWeek >= daysPerWeek) systemicFatigueScore += 25;
  if (totalVolume7d > 25000) systemicFatigueScore += 20;
  else if (totalVolume7d > 15000) systemicFatigueScore += 10;

  systemicFatigueScore = Math.min(100, Math.max(5, systemicFatigueScore));

  const systemicFatigueLevel: 'Low' | 'Optimal' | 'Elevated' | 'High' =
    systemicFatigueScore < 30
      ? 'Low'
      : systemicFatigueScore < 60
      ? 'Optimal'
      : systemicFatigueScore < 80
      ? 'Elevated'
      : 'High';

  const overallReadiness = Math.round(100 - systemicFatigueScore * 0.7);

  // Optimal Rest Days
  const daysOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const todayDayName = daysOfWeek[now.getDay()];

  // Recommended rest days based on frequency
  let recommendedRestDays: string[] = [];
  if (daysPerWeek <= 3) {
    recommendedRestDays = ['Tuesday', 'Thursday', 'Saturday', 'Sunday'];
  } else if (daysPerWeek === 4) {
    recommendedRestDays = ['Wednesday', 'Saturday', 'Sunday'];
  } else if (daysPerWeek === 5) {
    recommendedRestDays = ['Thursday', 'Sunday'];
  } else {
    recommendedRestDays = ['Sunday'];
  }

  // The calendar weekday is deliberately not a signal: a fixed weekday list says nothing about how much was trained.
  const isRestRecommendedToday = consecutiveDays >= 3 || (systemicFatigueScore >= 70 && consecutiveDays >= 2);

  // Evidence check (Correction 4): with no real training day in the recent window there is nothing to base a
  // readiness statement on, so no text may say the person is primed, recovered or ready. The numeric fields above
  // are kept only for existing consumers; they are not evidence. The status-based model decides the wording so the
  // two cannot contradict each other (demo data is not part of the real-data model, so it only gets the evidence check).
  const recentWindowStart = addDays(today, -(RECENT_HISTORY_DAYS - 1));
  const readiness = wantDemo ? null : calculateReadiness(sessions, now);
  const insufficientEvidence = readiness
    ? readiness.status === 'insufficient_data'
    : ![...trainedDays].some((d) => d >= recentWindowStart);
  const NOT_ENOUGH_DATA_ADVICE =
    'Not enough recent training data to estimate readiness. Log a workout and an estimate from your logs will appear here.';

  let todayAdvice = '';
  if (insufficientEvidence) {
    todayAdvice = NOT_ENOUGH_DATA_ADVICE;
  } else if (isRestRecommendedToday) {
    todayAdvice = `Optimal Rest Day (${todayDayName}) — Prioritize sleep, light active recovery walking, and ${profile.dailyProteinTarget || 160}g protein to consolidate muscle tissue adaptations.`;
  } else if (readiness && readiness.signals.length > 0) {
    todayAdvice = `${readiness.label} — ${readiness.signals.map((sig) => sig.detail).join(' ')} This is an estimate from your logs, not a measurement of recovery.`;
  } else if (readiness) {
    todayAdvice = `${readiness.label}. This is an estimate from your logs, not a measurement of recovery.${readiness.provisional ? ' It is provisional because some information is missing.' : ''}`;
  } else {
    todayAdvice = 'Demo data: no strain signals are evaluated for demo sessions.';
  }

  const rationale = insufficientEvidence
    ? `No completed workout was found in the last ${RECENT_HISTORY_DAYS} days, so no readiness estimate is made. The numeric fields in this result are placeholders for older screens, not measurements.`
    : `Based on your ${daysPerWeek}-day target split, ${consecutiveDays} consecutive training days, and ${sessionsThisWeek} sessions completed over the last 7 days. Muscle protein synthesis peaks 24-36h post-workout, requiring designated non-lifting rest periods for CNS recovery and joint deloading.`;

  // Suggested next workout based on muscle group freshness
  let suggestedNextWorkout: { splitDay: string; reasoning: string } | undefined;
  if (activePlan && activePlan.days && activePlan.days.length > 0) {
    // Pick the plan day whose exercises have the highest average recovery percentage
    let bestDay = activePlan.days[0];
    let bestScore = -1;

    for (const day of activePlan.days) {
      let dayRecoverySum = 0;
      let count = 0;
      for (const ex of day.exercises || []) {
        const group = inferMuscleGroup(ex.name, ex.muscleGroup);
        const rec = muscleRecovery.find((m) => m.muscleGroup === group);
        dayRecoverySum += rec ? rec.recoveryPercentage : 100;
        count++;
      }
      const avg = count > 0 ? dayRecoverySum / count : 100;
      if (avg > bestScore) {
        bestScore = avg;
        bestDay = day;
      }
    }

    suggestedNextWorkout = {
      splitDay: bestDay.dayName,
      reasoning: `Targeted muscles (${bestDay.exercises?.slice(0, 3).map((e) => inferMuscleGroup(e.name, e.muscleGroup)).join(', ')}) average ${Math.round(bestScore)}% recovery readiness.`
    };
  }

  const headline = insufficientEvidence
    ? 'Not enough data to estimate readiness'
    : isRestRecommendedToday
      ? 'Muscle Recovery In Progress — Strategic Rest Day Recommended'
      : readiness
        ? `Training estimate: ${readiness.label}`
        : 'Demo training data';

  const recoveryTips = [
    `Ensure 1.6-2.2g of protein per kg of bodyweight (${profile.dailyProteinTarget || 160}g) to support myofibrillar repair.`,
    'Aim for 7-9 hours of consolidated sleep to maximize growth hormone release and CNS restoration.',
    'Hydrate with electrolytes and engage in 15-20 minutes of zone-1 walking or soft tissue mobility on rest days.'
  ];

  return {
    systemicFatigueScore,
    systemicFatigueLevel,
    overallReadiness,
    headline,
    muscleRecovery,
    optimalRestDays: {
      recommendedRestDays,
      isRestRecommendedToday,
      todayAdvice,
      rationale
    },
    suggestedNextWorkout,
    recoveryTips,
    lastCalculated: new Date().toISOString()
  };
}
