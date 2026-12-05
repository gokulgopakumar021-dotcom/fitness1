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
import { STARTER_UPPER_LOWER_PLAN } from './data/starterPlans';
import type { BillingStatus } from './lib/billingApi';
import type { WorkoutSession } from './types';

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
const remount = async () => {
  await act(async () => root.unmount());
  root = createRoot(container);
  await mountApp();
};
const onboarding = () => document.querySelector('[role="dialog"][aria-labelledby="first-run-title"]');
const press = async (label: string) => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(label));
  expect(b, label).toBeTruthy();
  await act(async () => (b as HTMLButtonElement).click());
};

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

describe('first-run setup in the app', () => {
  it('a new account (just signed up, default profile) sees the setup once the app opens', async () => {
    db.initProfileIfAbsent('Sam');
    await mountApp();
    expect(onboarding()).toBeTruthy();
    expect(document.body.textContent).toContain("Let's set up your training");
  });

  it('after "Confirm my routine" it is not shown again, even after a reload', async () => {
    db.initProfileIfAbsent('Sam');
    await mountApp();
    await press('Build muscle'); await press('Continue');
    await press('Beginner'); await press('Continue');
    await press('3 days'); await press('Continue');
    await press('Kilograms'); await press('Continue');
    await press('Continue');
    await press('Confirm my routine');
    await press('Start training');
    expect(onboarding()).toBeNull();
    expect(db.getActivePlanId()).toBe(STARTER_UPPER_LOWER_PLAN.id);
    await remount();
    expect(onboarding()).toBeNull();
  });

  it('after "Skip for now" it does not reappear on reload, and nothing is marked complete', async () => {
    db.initProfileIfAbsent('Sam');
    await mountApp();
    await press('Skip for now');
    expect(onboarding()).toBeNull();
    await remount();
    expect(onboarding()).toBeNull();
    const p = db.getProfile();
    expect(p.onboardingCompleted).toBe(false);
    expect(p.routineConfirmed).toBeUndefined();
    expect(p.setupConfirmedAt).toBeUndefined();
  });

  it('an existing account with workout history never sees it, its data is untouched, and only the exemption marker is added', async () => {
    const stored = { ...DEFAULT_PROFILE, name: 'Sam', age: 33, heightCm: 183, trainingSplitName: 'Upper / Lower' };
    db.saveProfile(stored);
    db.saveSessions([{ id: 's1', dayName: 'D', date: '2026-01-02', startTime: '2026-01-02T10:00:00.000Z', status: 'completed', exercises: [] } as WorkoutSession]);
    const plansBefore = JSON.stringify(db.getPlans());
    await mountApp();
    expect(onboarding()).toBeNull();
    expect(db.getProfile()).toEqual({ ...stored, setupExempt: true });
    expect(JSON.stringify(db.getPlans())).toBe(plansBefore);
    expect(db.getSessions()).toHaveLength(1);
    expect(db.getActivePlanId()).toBeNull();
    await remount();
    expect(onboarding()).toBeNull();
  });

  it('an existing account with only an edited profile (no workouts yet) is also exempt', async () => {
    db.saveProfile({ ...DEFAULT_PROFILE, name: 'Sam', currentWeightKg: 90 });
    await mountApp();
    expect(onboarding()).toBeNull();
  });
});
