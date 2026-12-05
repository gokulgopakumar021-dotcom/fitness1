import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./components/common/RestTimer', async (orig) => {
  const real = await orig<typeof import('./components/common/RestTimer')>();
  return { ...real, playTimerChime: () => {} };
});

import { AppShell } from './App';
import { ThemeProvider } from './context/ThemeContext';
import { EntitlementProvider } from './context/EntitlementContext';
import { __resetOverlayHistory } from './lib/overlayHistory';
import { db, DEFAULT_PROFILE } from './storage/db';
import type { BillingStatus } from './lib/billingApi';
import type { DailyNutritionLog, UserProfile } from './types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status = {
  enforcement: 'on', emailVerified: true,
  trial: { eligible: true, days: 3, firstChargePreviewAt: null, verificationDebit: { amountPaise: 0, refundedAmountPaise: 0, refundedAutomatically: false } },
  plans: [], entitlement: { state: 'trialing', hasAccess: true, accessEndsAt: null }, subscription: null
} as unknown as BillingStatus;

let container: HTMLDivElement;
let root: Root;
const tick = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mountApp = async () => {
  await act(async () =>
    root.render(
      <ThemeProvider>
        <EntitlementProvider userId="u1" fetchStatus={async () => status}>
          <AppShell />
        </EntitlementProvider>
      </ThemeProvider>
    )
  );
  await tick();
};
const buttons = () => Array.from(document.querySelectorAll('button'));
const find = (label: string) => buttons().find((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(label)) ?? null;
const press = async (label: string) => {
  const b = find(label);
  expect(b, label).toBeTruthy();
  await act(async () => (b as HTMLButtonElement).click());
  await tick();
};
const scorecardNutritionStatus = () => document.querySelector('[data-testid="scorecard-card-nutrition"]')?.getAttribute('data-status');

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const log = (): DailyNutritionLog =>
  ({
    id: 'n1', date: today(), waterMl: 0, targetCalories: 2600, targetProtein: 165, targetCarbs: 300, targetFat: 65,
    entries: [{ id: 'f1', name: 'Food', mealCategory: 'lunch', quantity: 1, servingUnit: 'g', calories: 2600, protein: 165, carbs: 10, fat: 5 }]
  }) as unknown as DailyNutritionLog;

beforeEach(() => {
  __resetOverlayHistory();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const seed = (p: Partial<UserProfile>) => {
  db.saveProfile({ ...DEFAULT_PROFILE, name: 'Sam', setupSkippedAt: '2026-01-01T00:00:00.000Z', ...p });
  db.saveNutritionLogs([log()]);
};

describe('confirming targets in the real app shell (no reload)', () => {
  it('"Keep these targets" removes the banner immediately and the scorecard starts scoring nutrition', async () => {
    seed({});
    await mountApp();
    await press('Insights');
    expect(scorecardNutritionStatus()).toBe('insufficient_data');
    await press('Nutrition');
    expect(document.body.textContent).toContain('These are starter targets');
    await press('Keep these targets');
    expect(document.body.textContent).not.toContain('These are starter targets');
    expect(find('Keep these targets')).toBeNull();
    expect(db.getProfile()).toEqual({ ...DEFAULT_PROFILE, name: 'Sam', setupSkippedAt: '2026-01-01T00:00:00.000Z', targetsConfirmed: true });
    await press('Insights');
    expect(scorecardNutritionStatus()).toBe('scored');
  });

  it('"Confirm my current targets" removes the notice immediately and the scorecard starts scoring nutrition', async () => {
    seed({ dailyCalorieTarget: 2150, dailyProteinTarget: 180, dailyCarbsTarget: 210, dailyFatTarget: 62 });
    await mountApp();
    await press('Nutrition');
    expect(find('Confirm my current targets')).not.toBeNull();
    await press('Confirm my current targets');
    expect(find('Confirm my current targets')).toBeNull();
    expect(document.body.textContent).not.toContain('not confirmed yet');
    expect(db.getProfile().dailyCalorieTarget).toBe(2150);
    expect(db.getProfile().targetsConfirmed).toBe(true);
    await press('Insights');
    expect(scorecardNutritionStatus()).toBe('scored');
  });
});
