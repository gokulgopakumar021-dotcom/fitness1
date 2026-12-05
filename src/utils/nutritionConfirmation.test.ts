import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../storage/db';
import { STARTER_TARGETS, hasStarterTargets, isNutritionConfirmed } from './nutritionConfirmation';
import { areTargetsProvisional } from './firstRun';
import { evaluateDailyScorecard } from './scorecard/scoring';
import type { DailyNutritionLog, UserProfile } from '../types';

const p = (over: Partial<UserProfile> = {}): UserProfile => ({ ...DEFAULT_PROFILE, ...over });

describe('starter target constants', () => {
  it('mirror DEFAULT_PROFILE exactly (they are one source of truth)', () => {
    for (const [k, v] of Object.entries(STARTER_TARGETS)) expect(DEFAULT_PROFILE[k as keyof typeof STARTER_TARGETS]).toBe(v);
  });
  it('hasStarterTargets is true only when all four targets are the starter values', () => {
    expect(hasStarterTargets(p())).toBe(true);
    expect(hasStarterTargets(p({ dailyFatTarget: 70 }))).toBe(false);
  });
});

describe('isNutritionConfirmed: the three first-run states are independent', () => {
  it('setup confirmation alone does not confirm nutrition', () => {
    const profile = p({ setupConfirmedAt: '2026-12-05T10:00:00Z', onboardingCompleted: true });
    expect(isNutritionConfirmed(profile)).toBe(false);
    expect(areTargetsProvisional(profile)).toBe(true);
  });
  it('routine confirmation alone does not confirm nutrition', () => {
    expect(isNutritionConfirmed(p({ routineConfirmed: true }))).toBe(false);
    expect(isNutritionConfirmed(p({ routineConfirmed: true, setupConfirmedAt: 'x', onboardingCompleted: true }))).toBe(false);
  });
  it('even changed targets do not count for an account that went through the first-run flow, unless explicitly confirmed', () => {
    const profile = p({ setupConfirmedAt: 'x', onboardingCompleted: true, dailyCalorieTarget: 2200 });
    expect(isNutritionConfirmed(profile)).toBe(false);
    expect(isNutritionConfirmed({ ...profile, targetsConfirmed: true })).toBe(true);
  });
  it('explicit confirmation confirms nutrition regardless of the other states', () => {
    expect(isNutritionConfirmed(p({ targetsConfirmed: true }))).toBe(true);
    expect(isNutritionConfirmed(p({ targetsConfirmed: true, onboardingCompleted: false }))).toBe(true);
    expect(areTargetsProvisional(p({ targetsConfirmed: true }))).toBe(false);
  });
  it('a skipped setup confirms nothing', () => {
    expect(isNutritionConfirmed(p({ setupSkippedAt: 'x' }))).toBe(false);
  });
});

describe('isNutritionConfirmed: accounts saved before U3', () => {
  it('customised targets with the old onboardingCompleted flag keep their scorecard behaviour', () => {
    expect(isNutritionConfirmed(p({ onboardingCompleted: true, dailyCalorieTarget: 2300 }))).toBe(true);
  });
  it('untouched starter targets are never treated as confirmed, even with the old flag', () => {
    const profile = p({ onboardingCompleted: true });
    expect(isNutritionConfirmed(profile)).toBe(false);
    expect(areTargetsProvisional(profile)).toBe(true);
  });
  it('customised targets WITHOUT the old flag were never scored and still are not (no silent promotion)', () => {
    expect(isNutritionConfirmed(p({ dailyCalorieTarget: 2300 }))).toBe(false);
  });
  it('an explicit targetsConfirmed:false is respected', () => {
    expect(isNutritionConfirmed(p({ onboardingCompleted: true, dailyCalorieTarget: 2300, targetsConfirmed: false }))).toBe(false);
  });
  it('null / undefined profiles are not confirmed', () => {
    expect(isNutritionConfirmed(null)).toBe(false);
    expect(isNutritionConfirmed(undefined)).toBe(false);
  });
});

describe('scorecard engine matches the shared predicate for every case', () => {
  const log = {
    id: 'n1', date: '2026-10-25', waterMl: 0, targetCalories: 2600, targetProtein: 165, targetCarbs: 300, targetFat: 65,
    entries: [{ id: 'f', name: 'Food', mealCategory: 'lunch', quantity: 1, servingUnit: 'g', carbs: 10, fat: 5, calories: 2600, protein: 165 }]
  } as unknown as DailyNutritionLog;
  const scored = (profile: UserProfile) =>
    evaluateDailyScorecard({ evaluationDate: '2026-10-25', today: '2026-10-26', dataset: 'real', sessions: [], plans: [], nutritionLogs: [log], sleepLogs: [], profile })
      .categories.nutrition.status === 'scored';

  const cases: [string, UserProfile][] = [
    ['untouched defaults', p()],
    ['setup confirmed only', p({ setupConfirmedAt: 'x', onboardingCompleted: true, routineConfirmed: true })],
    ['setup skipped', p({ setupSkippedAt: 'x' })],
    ['setup confirmed, then targets edited and confirmed', p({ setupConfirmedAt: 'x', onboardingCompleted: true, targetsConfirmed: true, dailyCalorieTarget: 2300 })],
    ['targets confirmed with starter values', p({ targetsConfirmed: true })],
    ['legacy: old flag + customised targets', p({ onboardingCompleted: true, dailyCalorieTarget: 2300 })],
    ['legacy: old flag + untouched starter targets', p({ onboardingCompleted: true })],
    ['legacy: customised targets, no old flag', p({ dailyCalorieTarget: 2300 })],
    ['explicit false', p({ targetsConfirmed: false, onboardingCompleted: true, dailyCalorieTarget: 2300 })]
  ];
  it.each(cases)('%s', (_name, profile) => {
    expect(scored(profile)).toBe(isNutritionConfirmed(profile));
  });

  it('expected outcomes, stated plainly', () => {
    const outcome = Object.fromEntries(cases.map(([n, pr]) => [n, scored(pr)]));
    expect(outcome).toEqual({
      'untouched defaults': false,
      'setup confirmed only': false,
      'setup skipped': false,
      'setup confirmed, then targets edited and confirmed': true,
      'targets confirmed with starter values': true,
      'legacy: old flag + customised targets': true,
      'legacy: old flag + untouched starter targets': false,
      'legacy: customised targets, no old flag': false,
      'explicit false': false
    });
  });
});
