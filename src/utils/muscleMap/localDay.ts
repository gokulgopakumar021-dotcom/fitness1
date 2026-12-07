/**
 * Local calendar-day helpers for the muscle map.
 *
 * The implementation moved to the shared `src/utils/localDate.ts` in U6-B so every screen uses one
 * definition of a local day. This module keeps its original exports so existing imports keep working.
 */
export {
  isValidDayKey,
  dayNumber,
  dayKeyFromNumber,
  addDays,
  localDayKey,
  getSessionDay,
  type DayPrecision,
  type SessionDay
} from '../localDate';
