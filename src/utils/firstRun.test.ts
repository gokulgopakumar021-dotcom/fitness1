import { beforeEach, describe, expect, it } from 'vitest';
import { db, DEFAULT_PROFILE } from '../storage/db';
import { STARTER_PPL_PLAN, STARTER_UPPER_LOWER_PLAN } from '../data/starterPlans';
import type { UserProfile, WorkoutPlan, WorkoutSession } from '../types';
import {
  areTargetsProvisional,
  evaluateFirstRun,
  isProfileDefault,
  isProfileUserSet,
  isRoutineChosen,
  isStarterValue,
  priorUseEvidence,
  readFirstRunSnapshot,
  resolveFirstRunStatus,
  suggestStarterTemplate
} from './firstRun';

const fresh = (extra: Partial<UserProfile> = {}): UserProfile => ({ ...DEFAULT_PROFILE, name: 'Sam', ...extra });
const session = (extra: Record<string, unknown> = {}) =>
  ({ id: 's1', status: 'completed', date: '2026-01-02', exercises: [], ...extra }) as unknown as WorkoutSession;

beforeEach(() => localStorage.clear());

describe('existing-account detection', () => {
  it('a brand-new account (default profile, seeded plans, nothing logged) needs setup', () => {
    db.saveProfile(fresh());
    expect(resolveFirstRunStatus(readFirstRunSnapshot())).toBe('needs');
    expect(evaluateFirstRun()).toBe('needs');
    expect(db.getProfile().setupExempt).toBeUndefined();
  });

  it('a stored active-plan id, a chosen unit and the name are NOT evidence of use', () => {
    db.saveProfile(fresh({ preferredUnit: 'lbs' }));
    db.setActivePlanId(STARTER_PPL_PLAN.id);
    expect(priorUseEvidence(readFirstRunSnapshot())).toEqual([]);
    expect(evaluateFirstRun()).toBe('needs');
  });

  it('a saved workout session makes the stored account exempt', () => {
    db.saveProfile(fresh());
    db.saveSessions([session()]);
    expect(evaluateFirstRun()).toBe('exempt');
    expect(db.getProfile().setupExempt).toBe(true);
  });

  const base = () => ({
    profile: fresh(),
    sessions: [] as WorkoutSession[],
    activeSession: null,
    plans: [STARTER_PPL_PLAN, STARTER_UPPER_LOWER_PLAN] as WorkoutPlan[],
    nutritionLogs: [],
    bodyMetrics: []
  });

  it('flags each kind of prior use', () => {
    expect(priorUseEvidence({ ...base(), sessions: [session()] })).toContain('workout-sessions');
    expect(priorUseEvidence({ ...base(), activeSession: session({ status: 'active' }) })).toContain('workout-sessions');
    expect(priorUseEvidence({ ...base(), plans: [{ ...STARTER_PPL_PLAN, name: 'My PPL' }] })).toContain('custom-or-edited-plan');
    expect(priorUseEvidence({ ...base(), plans: [{ ...STARTER_PPL_PLAN, id: 'mine', isStarter: false } as WorkoutPlan] })).toContain('custom-or-edited-plan');
    expect(
      priorUseEvidence({ ...base(), nutritionLogs: [{ date: '2026-01-02', entries: [{ id: 'e' }] } as never] })
    ).toContain('nutrition-logs');
    expect(priorUseEvidence({ ...base(), bodyMetrics: [{ id: 'm', date: '2026-01-02', weightKg: 80 } as never] })).toContain('body-metrics');
    expect(priorUseEvidence({ ...base(), profile: fresh({ age: 31 }) })).toContain('non-default-profile');
    expect(priorUseEvidence({ ...base(), profile: fresh({ onboardingCompleted: true }) })).toContain('non-default-profile');
  });

  it('an empty nutrition log and demo records are not evidence', () => {
    const b = base();
    expect(priorUseEvidence({ ...b, nutritionLogs: [{ date: 'd', entries: [] } as never] })).toEqual([]);
    expect(priorUseEvidence({ ...b, sessions: [session({ isDemo: true })] })).toEqual([]);
    expect(priorUseEvidence({ ...b, bodyMetrics: [{ id: 'm', isDemo: true } as never] })).toEqual([]);
  });

  it('marks an account in use as exempt, touching only that marker, and is idempotent', () => {
    const stored = fresh({ age: 34, heightCm: 181, trainingExperience: 'advanced' });
    db.saveProfile(stored);
    expect(evaluateFirstRun()).toBe('exempt');
    const after = db.getProfile();
    expect(after).toEqual({ ...stored, setupExempt: true });
    expect(evaluateFirstRun()).toBe('settled');
    expect(evaluateFirstRun()).toBe('settled');
    expect(db.getProfile()).toEqual(after);
  });

  it('an existing profile with no new fields (stored before this change) loads and is evaluated normally', () => {
    localStorage.setItem(
      'ironlog_profile_v1',
      JSON.stringify({ ...DEFAULT_PROFILE, name: 'Old', age: 40 })
    );
    expect(db.getProfile().setupConfirmedAt).toBeUndefined();
    expect(evaluateFirstRun()).toBe('exempt');
  });

  it('skipped, confirmed and exempt accounts are settled and never re-evaluated', () => {
    for (const marker of [{ setupSkippedAt: 'x' }, { setupConfirmedAt: 'x' }, { setupExempt: true }]) {
      expect(resolveFirstRunStatus({ ...base(), profile: fresh(marker) })).toBe('settled');
    }
  });
});

describe('starter values and confirmations', () => {
  it('default body values are labelled as starter values until entered; exempt accounts are never labelled', () => {
    expect(isStarterValue(fresh(), 'heightCm')).toBe(true);
    expect(isStarterValue(fresh({ userSetFields: ['heightCm'] }), 'heightCm')).toBe(false);
    expect(isStarterValue(fresh({ heightCm: 170 }), 'heightCm')).toBe(false);
    expect(isStarterValue(fresh({ setupExempt: true }), 'heightCm')).toBe(false);
  });

  it('targets are provisional only while they equal the starter values and are unconfirmed', () => {
    expect(areTargetsProvisional(fresh())).toBe(true);
    expect(areTargetsProvisional(fresh({ targetsConfirmed: true }))).toBe(false);
    expect(areTargetsProvisional(fresh({ dailyCalorieTarget: 2200 }))).toBe(false);
    expect(areTargetsProvisional(fresh({ setupConfirmedAt: 'x', routineConfirmed: true }))).toBe(true); // routine/setup never confirm targets
  });

  it('a name alone does not make the profile user-set; confirmation or a changed value does', () => {
    expect(isProfileUserSet(fresh())).toBe(false);
    expect(isProfileUserSet(fresh({ setupConfirmedAt: 'x' }))).toBe(true);
    expect(isProfileUserSet(fresh({ currentWeightKg: 70 }))).toBe(true);
    expect(isProfileDefault(fresh({ name: 'Anything' }))).toBe(true);
  });

  it('the first-seeded fallback routine is not a chosen routine', () => {
    const plans = [STARTER_PPL_PLAN, STARTER_UPPER_LOWER_PLAN] as WorkoutPlan[];
    expect(isRoutineChosen(fresh(), null, plans)).toBe(false);
    expect(isRoutineChosen(fresh(), 'unknown', plans)).toBe(false);
    expect(isRoutineChosen(fresh(), STARTER_PPL_PLAN.id, plans)).toBe(true);
    expect(isRoutineChosen(fresh(), STARTER_PPL_PLAN.id, plans, true)).toBe(false); // demo mode
    expect(isRoutineChosen(fresh({ routineConfirmed: true }), null, plans)).toBe(true);
  });

  it('suggests Upper/Lower for 2-4 days and Push/Pull/Legs for 5-6 days', () => {
    for (const d of [2, 3, 4]) expect(suggestStarterTemplate(d).id).toBe(STARTER_UPPER_LOWER_PLAN.id);
    for (const d of [5, 6]) expect(suggestStarterTemplate(d).id).toBe(STARTER_PPL_PLAN.id);
  });
});
