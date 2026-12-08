import { db } from '../../storage/db';
import { calculateReadiness } from '../readiness';
import { toCoachReadiness, type CoachReadiness } from './coachReadiness';

/**
 * Client side of the Coach Iron chat: the U6-C R1 readiness result for the stored sessions, in the compact shape the
 * server validates. Returns null when sessions cannot be read; the server then states "not evaluated" and never
 * assumes the athlete is ready. R1 itself ignores demo, old, empty, warm-up-only, skipped-only and incomplete sessions.
 */
export function getChatReadiness(now: Date = new Date()): CoachReadiness | null {
  try {
    return toCoachReadiness(calculateReadiness(db.getSessions(), now));
  } catch {
    return null;
  }
}
