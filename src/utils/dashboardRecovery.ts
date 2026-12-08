import { UserProfile, WorkoutPlan, WorkoutSession } from '../types';
import { toCoachReadiness } from './adaptiveCoach/coachReadiness';
import { addDays, compareSessionsChronologically, sessionDayKey, todayKey } from './localDate';
import { MAX_EXERCISES, MAX_NAME, MAX_SESSIONS, MAX_SETS, PayloadSession, hasUsableNumbers, isUsableName } from './recoveryPayload';
import { isDemoRecord } from './demoRecord';
import { RECENT_HISTORY_DAYS, ReadinessResult, isQualifyingSet, sessionHasQualifyingSet } from './readiness';

/** Real, completed, qualifying sessions from the R1 window, newest first, whatever the storage order. */
export function selectRecentSessions(sessions: readonly WorkoutSession[], now: Date = new Date(), max = 10): WorkoutSession[] {
  const today = todayKey(now);
  const oldest = addDays(today, -(RECENT_HISTORY_DAYS - 1));
  return (Array.isArray(sessions) ? sessions : [])
    .filter((s) => {
      if (!s || typeof s !== 'object' || isDemoRecord(s) || s.status !== 'completed' || !sessionHasQualifyingSet(s)) return false;
      const day = sessionDayKey(s);
      return !!day && day >= oldest && day <= today;
    })
    .sort((a, b) => compareSessionsChronologically(b, a))
    .slice(0, max);
}

// A safety net for wording we never show. Not a guarantee: the server prompt still needs its own rewrite.
const UNSUPPORTED = /\d\s*%|\bCNS\b|nervous system|\bHRV\b|heart rate|DOMS|regenerat|fully (recovered|primed)|protein synthesis|hormon|myofibril|microtrauma|overtrain|ready to train|readiness/i;

/** Only `explanation` and `suggestions` are read. Everything else in the response is ignored. */
export function parseAiSupplement(response: unknown): { explanation: string; suggestions: string[] } {
  const r = response as { insights?: { explanation?: unknown; suggestions?: unknown } } | null;
  const safe = (t: unknown, max: number): t is string => typeof t === 'string' && t.trim().length > 0 && t.length <= max && !UNSUPPORTED.test(t);
  const list = r?.insights?.suggestions;
  return {
    explanation: safe(r?.insights?.explanation, 400) ? (r!.insights!.explanation as string) : '',
    suggestions: Array.isArray(list) ? list.filter((t): t is string => safe(t, 240)).slice(0, 3) : []
  };
}

const text = (v: unknown, max: number): string | undefined => (isUsableName(v) ? v.slice(0, max) : undefined);

/** Enforces its own boundary: pass any stored sessions. Unusable sets, exercises and sessions are left out. */
export function buildRecoverySessions(sessions: readonly WorkoutSession[], now: Date = new Date()): PayloadSession[] {
  return selectRecentSessions(sessions, now, Infinity)
    .map((s) => ({
      date: sessionDayKey(s)!,
      exercises: s.exercises
        .filter((e) => isUsableName(e?.name) && Array.isArray(e.sets))
        .map((e) => ({
          name: e.name.slice(0, MAX_NAME),
          sets: e.sets.filter((x) => isQualifyingSet(x) && hasUsableNumbers(x)).slice(0, MAX_SETS).map((x) => ({ weight: x.weight, reps: x.reps }))
        }))
        .filter((e) => e.sets.length > 0)
        .slice(0, MAX_EXERCISES)
    }))
    .filter((s) => s.exercises.length > 0)
    .slice(0, MAX_SESSIONS);
}

/** Allow-listed request body. No profile or plan objects, names, notes or body measurements. */
export function buildRecoveryRequest(readiness: ReadinessResult, sessions: readonly WorkoutSession[], profile: UserProfile, plan: WorkoutPlan | null, now: Date = new Date()) {
  return {
    readiness: { ...toCoachReadiness(readiness), explanation: '', limitations: [] },
    sessions: buildRecoverySessions(sessions, now),
    goal: text(profile?.primaryGoal, 100),
    experience: text(profile?.trainingExperience, 50),
    planDays: (Array.isArray(plan?.days) ? plan!.days : []).map((d) => text(d?.dayName, 80)).filter((d): d is string => !!d).slice(0, 14)
  };
}

/** General guidance, plus suggestions only for signals R1 actually found. */
export function localTips(r: ReadinessResult): string[] {
  const has = (id: string) => r.signals.some((s) => s.id === id);
  const tips: string[] = [];
  if (has('consecutive_training_days')) tips.push('You have trained several days in a row. Consider a rest day or a lighter session.');
  if (has('heavier_than_usual_load')) tips.push('Some areas had more sets than usual. Consider fewer sets for them next session.');
  if (r.status === 'insufficient_data') tips.push('Log completed workouts with working sets to get an estimate.');
  tips.push('General habit: keep a regular sleep schedule.', 'General habit: drink water through the day.');
  return tips.slice(0, 3);
}
