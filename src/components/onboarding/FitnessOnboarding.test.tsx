import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FitnessOnboarding } from './FitnessOnboarding';
import { db, DEFAULT_PROFILE } from '../../storage/db';
import { STARTER_PPL_PLAN, STARTER_UPPER_LOWER_PLAN } from '../../data/starterPlans';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const onConfirmed = vi.fn();
const onSkipped = vi.fn();
const norm = () => (container.textContent ?? '').replace(/\s+/g, ' ');
const btn = (label: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(label)) as HTMLButtonElement | undefined;
const press = async (label: string) => {
  const b = btn(label);
  expect(b, `button "${label}"`).toBeTruthy();
  await act(async () => b!.click());
};
const typeInto = async (id: string, value: string) => {
  const el = container.querySelector(`#${id}`) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const mount = async (onSetTargets?: () => void) =>
  act(async () => root.render(<FitnessOnboarding onConfirmed={onConfirmed} onSkipped={onSkipped} onSetTargets={onSetTargets} />));

const answerAll = async (goal = 'Build muscle', exp = 'Beginner', days = '3 days', unit = 'Kilograms (kg)') => {
  await press(goal); await press('Continue');
  await press(exp); await press('Continue');
  await press(days); await press('Continue');
  await press(unit); await press('Continue');
};

beforeEach(() => {
  localStorage.clear();
  db.saveProfile({ ...DEFAULT_PROFILE, name: 'Sam' });
  onConfirmed.mockClear();
  onSkipped.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('five-question onboarding', () => {
  it('opens as an accessible dialog with the heading, progress and nothing preselected', async () => {
    await mount();
    expect(container.querySelector('[role="dialog"][aria-modal="true"]')).toBeTruthy();
    expect(norm()).toContain("Let's set up your training");
    expect(norm()).toContain('Question 1 of 5');
    expect(container.querySelector('[role="progressbar"]')).toBeTruthy();
    expect(container.querySelectorAll('[role="radio"][aria-checked="true"]').length).toBe(0);
    expect(norm()).toContain('Build muscle');
    expect(norm()).toContain('Improve overall fitness');
  });

  it('requires a choice for questions 1-4 and shows a message', async () => {
    await mount();
    await press('Continue');
    expect(norm()).toContain('Choose one option to continue.');
    expect(norm()).toContain('Question 1 of 5');
  });

  it('Back and Continue move between questions and keep the selection', async () => {
    await mount();
    await press('Lose fat'); await press('Continue');
    expect(norm()).toContain('Question 2 of 5');
    await press('Back');
    expect(norm()).toContain('Question 1 of 5');
    expect(container.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toContain('Lose fat');
  });

  it('measurements are optional: Continue works with both blank', async () => {
    await mount();
    await answerAll();
    expect(norm()).toContain('Question 5 of 5');
    expect(norm()).toContain('optional');
    await press('Continue');
    expect(norm()).toContain('Suggested starter routine');
  });

  it('a typed but invalid measurement blocks Continue; a blank one never does', async () => {
    await mount();
    await answerAll();
    await typeInto('ob-weight', '5');
    await press('Continue');
    expect(norm()).toContain('Question 5 of 5');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('between 30 and 300 kg');
    await typeInto('ob-weight', '');
    await press('Continue');
    expect(norm()).toContain('Suggested starter routine');
  });
});

describe('routine suggestion and confirmation', () => {
  it('suggests Upper/Lower for 3 days, with an honest "closest template" explanation, and activates nothing yet', async () => {
    await mount();
    await answerAll();
    await press('Continue');
    expect(norm()).toContain(STARTER_UPPER_LOWER_PLAN.name);
    expect(norm()).toContain('closest starter template');
    expect(norm()).toContain('not a plan built just for you');
    expect(norm()).toContain('nothing is activated until you confirm');
    expect(db.getActivePlanId()).toBeNull();
    expect(db.getProfile().routineConfirmed).toBeUndefined();
  });

  it('suggests Push/Pull/Legs for 5-6 days', async () => {
    await mount();
    await answerAll('Build muscle', 'Advanced', '6 days');
    await press('Continue');
    expect(container.querySelector('[role="radiogroup"][aria-label="Starter routine"] [aria-checked="true"]')?.textContent).toContain(STARTER_PPL_PLAN.name);
  });

  it('viewing a routine does not select it; only choosing a radio changes the selection', async () => {
    await mount();
    await answerAll('Build muscle', 'Beginner', '3 days');
    await press('Continue');
    await press('View training days');
    expect(container.querySelector('[aria-label$="training days"]')).toBeTruthy();
    expect(container.querySelector('[role="radiogroup"][aria-label="Starter routine"] [aria-checked="true"]')?.textContent).toContain(STARTER_UPPER_LOWER_PLAN.name);
    expect(db.getActivePlanId()).toBeNull();
  });

  it('"Confirm my routine" saves the answers, activates the chosen existing template, and marks only setup + routine confirmed', async () => {
    await mount();
    await answerAll('Lose fat', 'Intermediate', '5 days', 'Pounds (lb)');
    await typeInto('ob-ft', '5');
    await typeInto('ob-in', '10');
    await typeInto('ob-weight', '176');
    await press('Continue');
    await press('Confirm my routine');
    const p = db.getProfile();
    expect(p).toMatchObject({
      primaryGoal: 'fat_loss',
      trainingExperience: 'intermediate',
      trainingDaysPerWeek: 5,
      preferredUnit: 'lbs',
      heightUnit: 'ft_in',
      routineConfirmed: true,
      trainingSplitName: 'Push / Pull / Legs'
    });
    expect(p.setupConfirmedAt).toBeTruthy();
    expect(p.heightCm).toBe(178);
    expect(p.currentWeightKg).toBeCloseTo(79.8, 1);
    expect(p.userSetFields).toEqual(expect.arrayContaining(['heightCm', 'currentWeightKg', 'preferredUnit']));
    expect(db.getActivePlanId()).toBe(STARTER_PPL_PLAN.id);
    // setup is confirmed, but the nutrition targets are NOT: they stay starter values and targetsConfirmed is untouched
    expect(p.onboardingCompleted).toBe(true);
    expect(p.targetsConfirmed).toBeUndefined();
    expect(p.dailyCalorieTarget).toBe(DEFAULT_PROFILE.dailyCalorieTarget);
    expect(norm()).toContain('starter targets');
  });

  it('measurements left blank are not saved as the person\'s: height and weight stay starter values', async () => {
    await mount();
    await answerAll();
    await press('Continue');
    await press('Confirm my routine');
    const p = db.getProfile();
    expect(p.heightCm).toBe(DEFAULT_PROFILE.heightCm);
    expect(p.userSetFields).not.toContain('heightCm');
    expect(p.userSetFields).not.toContain('currentWeightKg');
  });

  it('the person can pick the other template and that is the one activated', async () => {
    await mount();
    await answerAll('Build muscle', 'Beginner', '3 days');
    await press('Continue');
    await press(STARTER_PPL_PLAN.name);
    await press('Confirm my routine');
    expect(db.getActivePlanId()).toBe(STARTER_PPL_PLAN.id);
  });

  it('the done screen offers the existing nutrition wizard route and reports confirmation when leaving', async () => {
    const goTargets = vi.fn();
    await mount(goTargets);
    await answerAll();
    await press('Continue');
    await press('Confirm my routine');
    expect(onConfirmed).not.toHaveBeenCalled();
    await press('Set my nutrition targets');
    expect(goTargets).toHaveBeenCalled();
    expect(onConfirmed).toHaveBeenCalled();
  });
});

describe('Skip for now', () => {
  it('stores only the skip marker: nothing confirmed, no answers saved, no routine activated, onboardingCompleted stays false', async () => {
    await mount();
    await press('Build muscle');
    await press('Skip for now');
    const p = db.getProfile();
    expect(p.setupSkippedAt).toBeTruthy();
    expect(p.setupConfirmedAt).toBeUndefined();
    expect(p.routineConfirmed).toBeUndefined();
    expect(p.targetsConfirmed).toBeUndefined();
    expect(p.onboardingCompleted).toBe(false);
    expect(p.primaryGoal).toBe(DEFAULT_PROFILE.primaryGoal);
    expect(db.getActivePlanId()).toBeNull();
    expect(onSkipped).toHaveBeenCalled();
  });
});

describe('template schedule and frequency are shown before confirmation (U3 refinement)', () => {
  const schedule = () => container.querySelector('[aria-label$="weekly schedule"]');
  const days = () => Array.from(schedule()?.querySelectorAll('li') ?? []).map((li) => li.textContent);

  it('3 days: shows the real Upper/Lower schedule, its 4 days a week, and says plainly that it is not built for 3 days', async () => {
    await mount();
    await answerAll('Build muscle', 'Beginner', '3 days');
    await press('Continue');
    expect(days()).toEqual(STARTER_UPPER_LOWER_PLAN.days.map((d) => d.dayName));
    expect(norm()).toContain(`${STARTER_UPPER_LOWER_PLAN.name}: 4 training days per week`);
    expect(norm()).toContain('You chose 3 days a week, but this template has 4 training days a week');
    expect(norm()).toContain('closest available starter template, not a routine generated for 3 days');
    expect(db.getActivePlanId()).toBeNull(); // viewing the schedule activates nothing
  });

  it('2 days: still the 4-day Upper/Lower template, with the mismatch spelled out', async () => {
    await mount();
    await answerAll('Build muscle', 'Beginner', '2 days');
    await press('Continue');
    expect(norm()).toContain('You chose 2 days a week, but this template has 4 training days a week');
  });

  it('6 days: the real 6-day Push/Pull/Legs schedule; 5 days gets the mismatch note', async () => {
    await mount();
    await answerAll('Build muscle', 'Advanced', '6 days');
    await press('Continue');
    expect(days()).toEqual(STARTER_PPL_PLAN.days.map((d) => d.dayName));
    expect(norm()).toContain('the same as the 6 you chose. It is still a ready-made template, not one generated for you');
  });

  it('5 days: Push/Pull/Legs has 6 training days, so the mismatch is stated', async () => {
    await mount();
    await answerAll('Build muscle', 'Advanced', '5 days');
    await press('Continue');
    expect(norm()).toContain('You chose 5 days a week, but this template has 6 training days a week');
  });

  it('every template option shows its own frequency, and switching template updates the schedule', async () => {
    await mount();
    await answerAll('Build muscle', 'Beginner', '3 days');
    await press('Continue');
    const group = container.querySelector('[role="radiogroup"][aria-label="Starter routine"]')!;
    expect(group.textContent).toContain('4 training days per week');
    expect(group.textContent).toContain('6 training days per week');
    await press(STARTER_PPL_PLAN.name);
    expect(days()).toEqual(STARTER_PPL_PLAN.days.map((d) => d.dayName));
    expect(norm()).toContain('this template has 6 training days a week');
    expect(db.getActivePlanId()).toBeNull();
  });

  it('only training days drive the suggestion, and the copy no longer claims goal or experience do', async () => {
    await mount();
    await answerAll('Lose fat', 'Advanced', '3 days');
    await press('Continue');
    expect(norm()).toContain('Only your training days decide this');
    expect(norm()).not.toContain('Based on your goal');
  });

  it('does not alter the existing templates', async () => {
    const before = JSON.stringify([STARTER_PPL_PLAN, STARTER_UPPER_LOWER_PLAN]);
    await mount();
    await answerAll('Build muscle', 'Beginner', '3 days');
    await press('Continue');
    await press('Confirm my routine');
    expect(JSON.stringify([STARTER_PPL_PLAN, STARTER_UPPER_LOWER_PLAN])).toBe(before);
  });
});

describe('setup and routine confirmation never confirm nutrition (U3 refinement)', () => {
  it('Confirm my routine: setup + routine confirmed, onboardingCompleted true, nutrition targets untouched and still provisional', async () => {
    await mount();
    await answerAll('Build muscle', 'Beginner', '3 days');
    await press('Continue');
    await press('Confirm my routine');
    const p = db.getProfile();
    expect(p.setupConfirmedAt).toBeTruthy();
    expect(p.routineConfirmed).toBe(true);
    expect(p.onboardingCompleted).toBe(true);
    expect(p.targetsConfirmed).toBeUndefined();
    for (const k of ['dailyCalorieTarget', 'dailyProteinTarget', 'dailyCarbsTarget', 'dailyFatTarget'] as const) expect(p[k]).toBe(DEFAULT_PROFILE[k]);
    const { isNutritionConfirmed } = await import('../../utils/nutritionConfirmation');
    const { areTargetsProvisional } = await import('../../utils/firstRun');
    expect(isNutritionConfirmed(p)).toBe(false);
    expect(areTargetsProvisional(p)).toBe(true);
  });

  it('Skip for now sets none of the confirmation markers', async () => {
    await mount();
    await press('Skip for now');
    const p = db.getProfile();
    expect(p.onboardingCompleted).toBe(false);
    expect(p.setupConfirmedAt).toBeUndefined();
    expect(p.routineConfirmed).toBeUndefined();
    expect(p.targetsConfirmed).toBeUndefined();
  });
});
