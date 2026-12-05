import type { LoggedSet, WorkoutSession } from '../types';
import { extractExerciseHistory } from './progressionEngine';

/**
 * Previous performance for one exercise (U4-B, UX-012).
 * Built on `extractExerciseHistory`, so matching (name, trim + lowercase) and the completed-only rule are
 * exactly the ones progression already uses. A session that only has warm-ups is skipped: it is not a
 * previous working performance, and must never render as "0 kg x [] reps".
 */
export interface PreviousPerformance {
  /** YYYY-MM-DD as stored on the session. */
  date: string;
  workingSets: Array<Pick<LoggedSet, 'weight' | 'reps'>>;
  /** Heaviest logged working weight. 0 means no weight was logged (bodyweight or left blank). */
  topWeight: number;
}

export function getPreviousPerformance(sessions: WorkoutSession[], exerciseName: string): PreviousPerformance | null {
  const history = extractExerciseHistory(sessions, exerciseName);
  if (!history) return null;
  for (let i = history.sessions.length - 1; i >= 0; i--) {
    const s = history.sessions[i];
    if (s.workingSets.length === 0) continue;
    return {
      date: s.date,
      workingSets: s.workingSets.map((w) => ({ weight: w.weight, reps: w.reps })),
      topWeight: s.topWeight
    };
  }
  return null;
}

/** "29 Oct 2026" from a stored YYYY-MM-DD, in local terms. Falls back to the raw text. */
export function formatHistoryDate(date: string, locale?: string): string {
  const [y, m, d] = (date || '').split('-').map(Number);
  if (y && m && d) return new Date(y, m - 1, d).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  return date || '';
}

/** Compact "80 x 8, 80 x 8, 77.5 x 6" (max five sets shown, then "+N more"). */
export function summarizeSets(sets: Array<Pick<LoggedSet, 'weight' | 'reps'>>, hasWeight: boolean): string {
  const shown = sets.slice(0, 5).map((s) => (hasWeight ? `${s.weight} × ${s.reps}` : `${s.reps}`));
  const extra = sets.length - shown.length;
  return shown.join(', ') + (extra > 0 ? ` +${extra} more` : '');
}
