import { WorkoutSession } from '../types';
import { addDays, compareSessionsChronologically, sessionDayKey, todayKey } from './localDate';
import { isDemoRecord } from './demoRecord';
import { RECENT_HISTORY_DAYS, ReadinessResult, sessionHasQualifyingSet } from './readiness';

/** Real, completed, qualifying sessions from the R1 window, newest first, whatever the storage order. */
export function selectRecentSessions(sessions: readonly WorkoutSession[], now: Date = new Date(), max = 10): WorkoutSession[] {
  const today = todayKey(now);
  const oldest = addDays(today, -(RECENT_HISTORY_DAYS - 1));
  return sessions
    .filter((s) => {
      if (isDemoRecord(s) || s.status !== 'completed' || !sessionHasQualifyingSet(s)) return false;
      const day = sessionDayKey(s);
      return !!day && day >= oldest && day <= today;
    })
    .sort((a, b) => compareSessionsChronologically(b, a))
    .slice(0, max);
}

// A safety net for wording we never show. Not a guarantee: the server prompt still needs its own rewrite.
const UNSUPPORTED = /\d\s*%|\bCNS\b|nervous system|\bHRV\b|heart rate|DOMS|regenerat|fully (recovered|primed)|protein synthesis|hormon|myofibril|microtrauma|overtrain|ready to train|readiness/i;

/** Only short tip strings are ever taken from the AI response. Every other field is ignored. */
export function parseAiTips(response: unknown): string[] {
  const tips = (response as { recovery?: { recoveryTips?: unknown } } | null)?.recovery?.recoveryTips;
  if (!Array.isArray(tips)) return [];
  return tips
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && t.length <= 240 && !UNSUPPORTED.test(t))
    .slice(0, 3);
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
