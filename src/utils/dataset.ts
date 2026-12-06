import type { WorkoutSession } from '../types';
import { db } from '../storage/db';
import { isDemoRecord } from './demoRecord';

export { isDemoRecord };

/**
 * U5-D: the one rule for demo vs real data, shared by every progress and tracking surface.
 *
 * - A record is DEMO only when it is explicitly flagged `isDemo === true`.
 * - Everything else (flag missing, false, or any other value) is REAL. Legacy records written before the
 *   flag existed therefore stay visible as real data, and ambiguous records are never treated as demo.
 * - While demo mode is on, only demo records are returned; otherwise only real ones.
 * - The predicate itself lives in ./demoRecord and is also what db.clearDemoData() deletes by.
 * - Pure: returns a new array, never mutates, rewrites or deletes the stored records.
 */

export function pickDataset<T extends { isDemo?: boolean }>(records: readonly T[], isDemoMode: boolean): T[] {
  return records.filter((r) => isDemoRecord(r) === isDemoMode);
}

/** Stored sessions for the current mode. Used by workout tracking (prefill, previous performance, history). */
export function loadSessionsForMode(isDemoMode: boolean = db.isDemoModeActive()): WorkoutSession[] {
  const all = db.getSessions();
  return pickDataset(Array.isArray(all) ? all : [], isDemoMode);
}
