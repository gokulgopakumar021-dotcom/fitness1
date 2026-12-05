import type { BodyMetricEntry, DailyNutritionLog, UserProfile, WorkoutPlan, WorkoutSession } from '../types';
import { db, DEFAULT_PROFILE } from '../storage/db';
import { isPristineStarter } from '../sync/localAdapter';
import { hasStarterTargets, isNutritionConfirmed } from './nutritionConfirmation';
import { STARTER_PPL_PLAN, STARTER_UPPER_LOWER_PLAN } from '../data/starterPlans';

/**
 * First-run setup: who needs it, and which stored values are only starter values.
 *
 * Existing-account detection (idempotent, read-only except the single exemption marker):
 *   1. If the profile already carries setupConfirmedAt, setupSkippedAt or setupExempt, the question is settled
 *      and nothing is evaluated again. Skipping is remembered, so onboarding never nags on every launch.
 *   2. Otherwise the account is "in use" if ANY of these is true (demo records never count):
 *        - a saved or in-progress workout session
 *        - a plan that is not a pristine seeded starter (custom, imported, or edited)
 *        - a nutrition log with at least one entry
 *        - a body-metric entry
 *        - a profile whose body, goal, schedule or nutrition fields differ from DEFAULT_PROFILE
 *   3. In use -> only the `setupExempt` marker is added to the stored profile (a merge; nothing else is touched).
 *      Not in use -> the account genuinely needs first-run setup.
 * A seeded plan, a stored active-plan id, a name, a chosen unit and the sign-up itself are NOT evidence of use.
 */

export type FirstRunStatus = 'settled' | 'exempt' | 'needs';

export interface FirstRunSnapshot {
  profile: UserProfile;
  sessions: WorkoutSession[];
  activeSession: WorkoutSession | null;
  plans: WorkoutPlan[];
  nutritionLogs: DailyNutritionLog[];
  bodyMetrics: BodyMetricEntry[];
}

/** Profile fields that are compared against the defaults. preferredUnit and name are deliberately not here. */
const COMPARED_FIELDS = [
  'age',
  'sex',
  'heightCm',
  'currentWeightKg',
  'goalWeightKg',
  'primaryGoal',
  'trainingExperience',
  'trainingDaysPerWeek',
  'dailyCalorieTarget',
  'dailyProteinTarget',
  'dailyCarbsTarget',
  'dailyFatTarget',
  'trainingSplitName'
] as const;

/** The four body fields that can be labelled "Starter value". */
export const STARTER_LABEL_FIELDS = ['age', 'heightCm', 'currentWeightKg', 'goalWeightKg'] as const;
export type StarterLabelField = (typeof STARTER_LABEL_FIELDS)[number];

export function isProfileDefault(profile: UserProfile): boolean {
  for (const f of COMPARED_FIELDS) {
    if (profile[f] !== DEFAULT_PROFILE[f]) return false;
  }
  return profile.bodyFatPercentage === undefined && !profile.targetDate;
}

const notDemo = (x: unknown): boolean => !(x as { isDemo?: boolean } | null)?.isDemo;

/** The reasons an account counts as already in use. Empty = no evidence. */
export function priorUseEvidence(s: FirstRunSnapshot): string[] {
  const reasons: string[] = [];
  if (s.sessions.some(notDemo) || (s.activeSession && notDemo(s.activeSession))) reasons.push('workout-sessions');
  if (s.plans.some((p) => notDemo(p) && !isPristineStarter(p))) reasons.push('custom-or-edited-plan');
  if (s.nutritionLogs.some((l) => notDemo(l) && Array.isArray(l.entries) && l.entries.length > 0)) reasons.push('nutrition-logs');
  if (s.bodyMetrics.some(notDemo)) reasons.push('body-metrics');
  if (!isProfileDefault(s.profile) || s.profile.onboardingCompleted === true) reasons.push('non-default-profile');
  return reasons;
}

export function resolveFirstRunStatus(s: FirstRunSnapshot): FirstRunStatus {
  const p = s.profile;
  if (p.setupConfirmedAt || p.setupSkippedAt || p.setupExempt) return 'settled';
  return priorUseEvidence(s).length > 0 ? 'exempt' : 'needs';
}

export function readFirstRunSnapshot(): FirstRunSnapshot {
  return {
    profile: db.getProfile(),
    sessions: db.getSessions(),
    activeSession: db.getActiveSession(),
    plans: db.getPlans(),
    nutritionLogs: db.getNutritionLogs(),
    bodyMetrics: db.getBodyMetrics()
  };
}

/**
 * Evaluates the stored account and, for an account already in use, writes ONLY the exemption marker onto the
 * stored profile. Safe to call any number of times. Returns the resulting status.
 */
export function evaluateFirstRun(): FirstRunStatus {
  const snap = readFirstRunSnapshot();
  const status = resolveFirstRunStatus(snap);
  if (status === 'exempt') db.saveProfile({ ...db.getProfile(), setupExempt: true });
  return status;
}

// ---- What counts as personal, and what is only a starter value ------------------------------------------------------

/** True when the person has actually told the app about themselves (setup confirmed, a field entered, or any non-default value). */
export function isProfileUserSet(profile: UserProfile): boolean {
  return !!profile.setupConfirmedAt || (profile.userSetFields?.length ?? 0) > 0 || !isProfileDefault(profile);
}

/** A body field still holding the app's starter value, for an account that has not entered it. Exempt (existing) accounts are never labelled. */
export function isStarterValue(profile: UserProfile, field: StarterLabelField): boolean {
  if (profile.setupExempt) return false;
  if (profile.userSetFields?.includes(field)) return false;
  return profile[field] === DEFAULT_PROFILE[field];
}

export const hasStarterTargetValues = (profile: UserProfile): boolean => hasStarterTargets(profile);

/** Nutrition targets are provisional until explicitly confirmed. Targets that differ from the starter values were set by the person (or a pre-existing wizard run), so they are not provisional. */
export function areTargetsProvisional(profile: UserProfile): boolean {
  return !isNutritionConfirmed(profile) && hasStarterTargetValues(profile);
}

/**
 * Explicit "keep my targets" confirmation. Sets ONLY `targetsConfirmed: true` on the profile it is given: it never
 * recalculates targets and never touches any other field, body-metric entry or nutrition log.
 *
 * - Idempotent: a profile that is already explicitly confirmed is returned as is and nothing is written.
 * - Returns the saved profile, or null if the write failed (the caller must then not report success).
 * Pass the SAVED profile (not unsaved form edits), so exactly the values the person last saved are confirmed.
 */
export function confirmCurrentTargets(profile: UserProfile): UserProfile | null {
  if (profile.targetsConfirmed === true) return profile;
  const next: UserProfile = { ...profile, targetsConfirmed: true };
  return db.saveProfile(next) ? next : null;
}

/** A routine counts as chosen only after an explicit action: onboarding confirmation, or an active-plan id the person set (never the first-seeded fallback). */
export function isRoutineChosen(profile: UserProfile, activePlanId: string | null, plans: WorkoutPlan[], demoMode = false): boolean {
  if (profile.routineConfirmed === true) return true;
  if (demoMode || !activePlanId) return false;
  return plans.some((p) => p.id === activePlanId);
}

// ---- Starter routine suggestion (existing templates only) ----------------------------------------------------------

export const STARTER_TEMPLATES: readonly WorkoutPlan[] = [STARTER_UPPER_LOWER_PLAN, STARTER_PPL_PLAN];

/** 2-4 days -> Upper/Lower, 5-6 days -> Push/Pull/Legs. These are the closest existing templates, not generated plans. */
export function suggestStarterTemplate(daysPerWeek: number): WorkoutPlan {
  return daysPerWeek >= 5 ? STARTER_PPL_PLAN : STARTER_UPPER_LOWER_PLAN;
}

export const toNow = (): string => new Date().toISOString();

/** Lets any screen (e.g. the getting-started checklist) reopen the first-run setup. App listens for it. */
export const OPEN_FIRST_RUN_EVENT = 'ironlog:open-first-run';
export const requestFirstRun = (): void => {
  window.dispatchEvent(new Event(OPEN_FIRST_RUN_EVENT));
};
