import type { UserProfile } from '../types';

/**
 * Nutrition-target confirmation: ONE predicate shared by the scorecard and the starter-target banner.
 *
 * This module is deliberately pure (no storage import) so the scorecard engine can use it. The starter values
 * below mirror DEFAULT_PROFILE; a test fails if they ever drift apart.
 *
 * Three different things are tracked separately on the profile and must never stand in for each other:
 *   - setupConfirmedAt / onboardingCompleted : the person confirmed the first-run setup (goal, experience, days, unit, routine)
 *   - routineConfirmed                       : the person explicitly chose a routine
 *   - targetsConfirmed                       : the person explicitly set or confirmed their nutrition targets
 */
export const STARTER_TARGETS = {
  dailyCalorieTarget: 2600,
  dailyProteinTarget: 165,
  dailyCarbsTarget: 300,
  dailyFatTarget: 65
} as const;

export type NutritionConfirmationProfile = Partial<
  Pick<
    UserProfile,
    | 'targetsConfirmed'
    | 'onboardingCompleted'
    | 'setupConfirmedAt'
    | 'dailyCalorieTarget'
    | 'dailyProteinTarget'
    | 'dailyCarbsTarget'
    | 'dailyFatTarget'
  >
>;

/** True when all four targets still equal the app's starter values. */
export function hasStarterTargets(profile: NutritionConfirmationProfile): boolean {
  return (Object.keys(STARTER_TARGETS) as (keyof typeof STARTER_TARGETS)[]).every((k) => profile[k] === STARTER_TARGETS[k]);
}

/**
 * Whether the person's nutrition targets count as theirs.
 *
 * - `targetsConfirmed === true` is the only way an account created or touched by the first-run flow qualifies.
 * - Legacy read-only clause: a profile saved BEFORE the first-run markers existed (no `targetsConfirmed`, no
 *   `setupConfirmedAt`) that already carries `onboardingCompleted === true` was scored by the old rule. It keeps that
 *   behaviour only if its targets differ from the starter values, so untouched defaults are never treated as confirmed.
 *   Nothing is written; the profile is not modified.
 * - `onboardingCompleted` alone never confirms nutrition for any account that has gone through the first-run flow.
 */
export function isNutritionConfirmed(profile: NutritionConfirmationProfile | null | undefined): boolean {
  if (!profile) return false;
  if (profile.targetsConfirmed === true) return true;
  return (
    profile.targetsConfirmed === undefined &&
    !profile.setupConfirmedAt &&
    profile.onboardingCompleted === true &&
    !hasStarterTargets(profile)
  );
}
