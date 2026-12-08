import { isValidDayKey } from './localDate';

/**
 * Shape and limits of the training log sent for AI suggestions, shared by client and server.
 * Checking it proves structure only. History lives on the device, so the server cannot verify it happened.
 */
export const MAX_SESSIONS = 10;
export const MAX_EXERCISES = 20;
export const MAX_SETS = 12;
export const MAX_NAME = 100;

export type PayloadSet = { weight: number; reps: number };
export type PayloadSession = { date: string; exercises: { name: string; sets: PayloadSet[] }[] };

export const isUsableName = (n: unknown): n is string => typeof n === 'string' && n.trim().length > 0;
/** Numbers are never coerced: a missing weight or rep count is not zero. */
export const hasUsableNumbers = (s: any): boolean => Number.isFinite(s?.weight) && s.weight >= 0 && Number.isInteger(s?.reps) && s.reps > 0;

const only = (o: any, keys: string[]) => !!o && typeof o === 'object' && Object.keys(o).every((k) => keys.includes(k));
const sized = (a: unknown, max: number): a is any[] => Array.isArray(a) && a.length > 0 && a.length <= max;

/** Strict: any malformed, empty, oversized or unexpected part rejects the whole log. */
export function parseRecoverySessions(raw: unknown): PayloadSession[] | null {
  const ok = sized(raw, MAX_SESSIONS) && raw.every((s) =>
    only(s, ['date', 'exercises']) && isValidDayKey(s.date) && sized(s.exercises, MAX_EXERCISES) &&
    s.exercises.every((e: any) =>
      only(e, ['name', 'sets']) && isUsableName(e.name) && e.name.length <= MAX_NAME && sized(e.sets, MAX_SETS) &&
      e.sets.every((x: any) => only(x, ['weight', 'reps']) && hasUsableNumbers(x))));
  return ok ? (raw as PayloadSession[]) : null;
}
