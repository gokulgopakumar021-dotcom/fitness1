/**
 * U5-D: one rule for demo vs real data, shared by every progress surface.
 *
 * Demo records are stored beside real ones with `isDemo: true`. While demo mode is on, only demo
 * records are shown; otherwise only real ones. Nothing is deleted or modified.
 */
export function pickDataset<T extends { isDemo?: boolean }>(records: readonly T[], isDemoMode: boolean): T[] {
  return records.filter((r) => (isDemoMode ? !!r.isDemo : !r.isDemo));
}
