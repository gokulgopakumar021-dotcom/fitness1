/**
 * Numeric entry helpers for set logging (U4-B, UX-010).
 * Storage keeps numbers (`LoggedSet.weight` / `reps`); these helpers only decide what a typed string means.
 */

export interface ParsedEntry {
  /** What to store. Only meaningful when `commit` is true. */
  value: number;
  /** False while the text is an incomplete or invalid in-progress entry (e.g. "-", "2e"): keep typing. */
  commit: boolean;
}

/**
 * `raw` is the input's value; `badInput` is `validity.badInput`. A browser reports "" for text it cannot
 * parse yet, which must not be turned into a stored zero while the person is still typing.
 */
export function parseNumericEntry(raw: string, badInput: boolean, integer = false): ParsedEntry {
  if (raw === '') {
    // Truly empty means cleared (stored as 0 by the existing model); badInput means half-typed.
    return badInput ? { value: 0, commit: false } : { value: 0, commit: true };
  }
  const n = integer ? parseInt(raw, 10) : parseFloat(raw);
  if (!Number.isFinite(n)) return { value: 0, commit: false };
  return { value: n, commit: true };
}

/** Text shown for a stored value. 0 shows empty so a blank field never looks like a typed "0". */
export function displayNumber(stored: number): string {
  return stored ? String(stored) : '';
}

/** A set can be marked complete only when it has at least one rep. Weight 0 is valid (bodyweight). */
export function canCompleteSet(set: { reps: number }): boolean {
  return Number.isFinite(set.reps) && set.reps > 0;
}
