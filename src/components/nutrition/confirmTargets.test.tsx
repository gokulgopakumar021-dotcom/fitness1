import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, DEFAULT_PROFILE } from '../../storage/db';
import { confirmCurrentTargets } from '../../utils/firstRun';
import { isNutritionConfirmed } from '../../utils/nutritionConfirmation';
import type { UserProfile } from '../../types';
import { StarterTargetsBanner } from './StarterTargetsBanner';
import { ConfirmCurrentTargetsNotice } from './ConfirmCurrentTargetsNotice';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CUSTOM: UserProfile = {
  ...DEFAULT_PROFILE,
  name: 'Alex',
  age: 33,
  heightCm: 180,
  currentWeightKg: 84.2,
  primaryGoal: 'fat_loss',
  dailyCalorieTarget: 2150,
  dailyProteinTarget: 180,
  dailyCarbsTarget: 210,
  dailyFatTarget: 62,
  userSetFields: ['age']
};

const snapshotStorage = () => JSON.stringify(Object.entries(localStorage).sort());

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});
const buttonNamed = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) ?? null;

describe('confirmCurrentTargets', () => {
  it('A: confirms customised targets, changing only targetsConfirmed', () => {
    db.saveProfile(CUSTOM);
    expect(isNutritionConfirmed(CUSTOM)).toBe(false);
    const next = confirmCurrentTargets(CUSTOM)!;
    expect(next).toEqual({ ...CUSTOM, targetsConfirmed: true });
    expect(db.getProfile()).toEqual({ ...CUSTOM, targetsConfirmed: true });
    expect(isNutritionConfirmed(next)).toBe(true);
    // Every target and every other field is byte-for-byte what it was.
    for (const k of Object.keys(CUSTOM) as (keyof UserProfile)[]) expect(next[k]).toEqual(CUSTOM[k]);
    expect(Object.keys(next).sort()).toEqual([...Object.keys(CUSTOM), 'targetsConfirmed'].sort());
  });

  it('B: keeps untouched starter targets, removes the provisional state and enables scoring', () => {
    db.saveProfile(DEFAULT_PROFILE);
    const next = confirmCurrentTargets(DEFAULT_PROFILE)!;
    expect(next).toEqual({ ...DEFAULT_PROFILE, targetsConfirmed: true });
    expect(
      [next.dailyCalorieTarget, next.dailyProteinTarget, next.dailyCarbsTarget, next.dailyFatTarget]
    ).toEqual([2600, 165, 300, 65]);
    expect(isNutritionConfirmed(next)).toBe(true);
  });

  it('does not touch the first-run markers, routine, body metrics, nutrition logs or other storage', () => {
    db.saveProfile(CUSTOM);
    const profileKey = Object.keys(localStorage).find((k) => localStorage.getItem(k) === JSON.stringify(CUSTOM))!;
    const before = Object.fromEntries(Object.entries(localStorage).filter(([k]) => k !== profileKey));
    const metrics = db.getBodyMetrics().length;
    const next = confirmCurrentTargets(CUSTOM)!;
    expect(next.onboardingCompleted).toBe(CUSTOM.onboardingCompleted);
    expect(next.setupConfirmedAt).toBeUndefined();
    expect(next.setupSkippedAt).toBeUndefined();
    expect(next.routineConfirmed).toBeUndefined();
    expect(next.userSetFields).toEqual(['age']);
    expect(Object.fromEntries(Object.entries(localStorage).filter(([k]) => k !== profileKey))).toEqual(before);
    expect(db.getBodyMetrics().length).toBe(metrics);
  });

  it('is idempotent: a second confirmation writes nothing and changes nothing', () => {
    db.saveProfile(CUSTOM);
    const first = confirmCurrentTargets(CUSTOM)!;
    const stored = snapshotStorage();
    const save = vi.spyOn(db, 'saveProfile');
    const second = confirmCurrentTargets(first)!;
    expect(second).toBe(first);
    expect(save).not.toHaveBeenCalled();
    expect(snapshotStorage()).toBe(stored);
  });

  it('returns null and does not report success when the write fails', () => {
    vi.spyOn(db, 'saveProfile').mockReturnValue(false);
    expect(confirmCurrentTargets(CUSTOM)).toBeNull();
  });
});

describe('StarterTargetsBanner "Keep these targets"', () => {
  it('calls onKeep (not onUpdate) and keeps "Update my targets" as the first button', async () => {
    const onKeep = vi.fn();
    const onUpdate = vi.fn();
    await act(async () => root.render(<StarterTargetsBanner profile={DEFAULT_PROFILE} onUpdate={onUpdate} onKeep={onKeep} />));
    expect(container.querySelector('button')?.textContent).toBe('Update my targets');
    await act(async () => buttonNamed('Keep these targets')!.click());
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('is hidden after confirmation, and has no Keep button when onKeep is not supplied', async () => {
    await act(async () => root.render(<StarterTargetsBanner profile={{ ...DEFAULT_PROFILE, targetsConfirmed: true }} onUpdate={() => {}} onKeep={() => {}} />));
    expect(container.textContent).toBe('');
    await act(async () => root.render(<StarterTargetsBanner profile={DEFAULT_PROFILE} onUpdate={() => {}} />));
    expect(buttonNamed('Keep these targets')).toBeNull();
  });
});

describe('ConfirmCurrentTargetsNotice', () => {
  it('shows for customised, unconfirmed targets and calls onConfirm', async () => {
    const onConfirm = vi.fn();
    await act(async () => root.render(<ConfirmCurrentTargetsNotice profile={CUSTOM} onConfirm={onConfirm} />));
    await act(async () => buttonNamed('Confirm my current targets')!.click());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('is hidden for starter targets (the banner covers those) and for confirmed targets', async () => {
    await act(async () => root.render(<ConfirmCurrentTargetsNotice profile={DEFAULT_PROFILE} onConfirm={() => {}} />));
    expect(container.textContent).toBe('');
    await act(async () => root.render(<ConfirmCurrentTargetsNotice profile={{ ...CUSTOM, targetsConfirmed: true }} onConfirm={() => {}} />));
    expect(container.textContent).toBe('');
  });
});
