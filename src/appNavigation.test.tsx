import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./components/common/RestTimer', async (orig) => {
  const real = await orig<typeof import('./components/common/RestTimer')>();
  return { ...real, playTimerChime: () => {} };
});

import { AppShell } from './App';
import { db, DEFAULT_PROFILE } from './storage/db';
import { ThemeProvider } from './context/ThemeContext';
import { EntitlementProvider } from './context/EntitlementContext';
import { __resetOverlayHistory } from './lib/overlayHistory';
import { OPEN_BILLING_EVENT } from './lib/billingGate';
import type { BillingStatus } from './lib/billingApi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status = (hasAccess: boolean, state = hasAccess ? 'trialing' : 'none'): BillingStatus => ({
  enforcement: 'on', emailVerified: true,
  trial: { eligible: true, days: 3, firstChargePreviewAt: null, verificationDebit: { amountPaise: 0, refundedAmountPaise: 0, refundedAutomatically: false } },
  plans: [], entitlement: { state, hasAccess, accessEndsAt: null }, subscription: null
} as unknown as BillingStatus);

let container: HTMLDivElement;
let root: Root;
const tick = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const norm = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const mountApp = async (s: BillingStatus) => {
  await act(async () =>
    root.render(
      <ThemeProvider>
        <EntitlementProvider userId="u1" fetchStatus={async () => s}>
          <AppShell />
        </EntitlementProvider>
      </ThemeProvider>
    )
  );
  await tick();
};
const mobileNav = () => container.querySelector('nav.lg\\:hidden') as HTMLElement;
const sidebar = () => container.querySelector('aside') as HTMLElement;
const inScope = (scope: ParentNode, label: string) =>
  Array.from(scope.querySelectorAll('button')).find((b) => norm(b).replace(/Premium|Live|Form Check/g, '').trim() === label || norm(b).startsWith(label)) as HTMLButtonElement | undefined;
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => (el as HTMLElement).click()); await tick(); };
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const dialogButton = (label: string) => Array.from(dialog()?.querySelectorAll('button') ?? []).find((b) => norm(b) === label || norm(b).startsWith(label)) as HTMLButtonElement | undefined;
const dialogTitle = () => dialog()?.querySelector('h2')?.textContent;
const goBack = async () => { await act(async () => { window.history.back(); await new Promise((r) => setTimeout(r, 40)); }); };
const goForward = async () => { await act(async () => { window.history.forward(); await new Promise((r) => setTimeout(r, 40)); }); };
const main = () => norm(container.querySelector('#main-content'));

beforeEach(() => {
  __resetOverlayHistory();
  localStorage.clear();
  // These tests are about navigation: the first-run setup (covered in firstRunApp.test.tsx) has already been answered.
  db.saveProfile({ ...DEFAULT_PROFILE, setupSkippedAt: '2026-01-01T00:00:00.000Z' });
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

describe('navigation history in the app', () => {
  it('writes #today on load and records each destination; Back and Forward move between them', async () => {
    await mountApp(status(true));
    expect(window.location.hash).toBe('#today');
    await press(inScope(mobileNav(), 'Train'));
    expect(window.location.hash).toBe('#train');
    await press(inScope(mobileNav(), 'Nutrition'));
    expect(window.location.hash).toBe('#nutrition');
    await goBack();
    expect(window.location.hash).toBe('#train');
    expect(inScope(mobileNav(), 'Train')!.getAttribute('aria-current')).toBe('page');
    await goBack();
    expect(inScope(mobileNav(), 'Today')!.getAttribute('aria-current')).toBe('page');
    await goForward();
    expect(window.location.hash).toBe('#train');
  });

  it('selecting the active destination again does not add history', async () => {
    await mountApp(status(true));
    await press(inScope(mobileNav(), 'Train'));
    const length = window.history.length;
    await press(inScope(mobileNav(), 'Train'));
    await press(inScope(sidebar(), 'Workouts'));
    expect(window.history.length).toBe(length);
  });

  it('opens on the destination named by the URL (a supported direct link)', async () => {
    window.history.replaceState(null, '', '/#settings');
    await mountApp(status(true));
    expect(inScope(sidebar(), 'Settings')!.getAttribute('aria-current')).toBe('page');
  });

  it('More -> Coach records Coach; Back returns to the previous destination', async () => {
    await mountApp(status(true));
    await press(inScope(mobileNav(), 'Train'));
    await press(inScope(mobileNav(), 'More'));
    await press(dialogButton('Coach'));
    expect(dialog()).toBeNull();
    expect(window.location.hash).toBe('#coach');
    await goBack();
    expect(window.location.hash).toBe('#train');
  });

  it('Back with the More sheet open closes the sheet and keeps the screen', async () => {
    await mountApp(status(true));
    await press(inScope(mobileNav(), 'Train'));
    await press(inScope(mobileNav(), 'More'));
    expect(dialog()).toBeTruthy();
    await goBack();
    expect(dialog()).toBeNull();
    expect(window.location.hash).toBe('#train');
  });

  it('the skip link moves focus without changing the URL', async () => {
    await mountApp(status(true));
    const skip = container.querySelector('a[href="#main-content"]') as HTMLAnchorElement;
    await press(skip);
    expect(window.location.hash).toBe('#today');
    expect(document.activeElement?.id).toBe('main-content');
  });
});

describe('premium preview in the app', () => {
  it('locked: tapping Coach in More shows the preview, keeps the person where they were, and opens no billing', async () => {
    const billing = vi.fn();
    window.addEventListener(OPEN_BILLING_EVENT, billing);
    await mountApp(status(false));
    await press(inScope(mobileNav(), 'Train'));
    await press(inScope(mobileNav(), 'More'));
    await press(dialogButton('Coach'));
    window.removeEventListener(OPEN_BILLING_EVENT, billing);
    expect(norm(dialog())).toContain('Available through the applicable Iron Log AI trial or subscription.');
    expect(dialogButton('See plans')).toBeTruthy();
    expect(billing).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#train');
  });

  it('locked: "Not now" closes the preview, returns to the same screen and leaves Coach locked', async () => {
    await mountApp(status(false));
    await press(inScope(sidebar(), 'Workouts'));
    await press(inScope(sidebar(), 'Coach'));
    expect(dialog()).toBeTruthy();
    expect(dialogTitle()).toBe('Coach');
    await press(dialogButton('Not now'));
    expect(dialog()).toBeNull();
    expect(window.location.hash).toBe('#train');
    expect(inScope(sidebar(), 'Workouts')!.getAttribute('aria-current')).toBe('page');
    expect(inScope(sidebar(), 'Coach')!.getAttribute('aria-current')).toBeNull();
    // history is clean: one Back goes to Today, not to a leftover preview entry
    await goBack();
    expect(window.location.hash).toBe('#today');
  });

  it('locked: Workout Mirror and Exercises each show their own preview', async () => {
    await mountApp(status(false));
    await press(inScope(sidebar(), 'Workout Mirror'));
    expect(norm(dialog())).toContain('Use your camera to check exercise form and count repetitions during supported movements.');
    await press(dialogButton('Not now'));
    await press(inScope(sidebar(), 'Exercises'));
    expect(dialogTitle()).toBe('Exercises');
  });

  it('locked: "See plans" opens the existing billing screen (Settings) and does not unlock anything', async () => {
    await mountApp(status(false));
    await press(inScope(sidebar(), 'Coach'));
    await press(dialogButton('See plans'));
    expect(dialog()).toBeNull();
    expect(inScope(sidebar(), 'Settings')!.getAttribute('aria-current')).toBe('page');
    expect(window.location.hash).toBe('#settings');
    // closing billing (leaving Settings) does not grant access: Coach still shows the preview
    await press(inScope(sidebar(), 'Coach'));
    expect(dialog()).toBeTruthy();
    expect(inScope(sidebar(), 'Coach')!.getAttribute('aria-current')).toBeNull();
  });

  it('locked: Back with the preview open closes it and keeps the screen', async () => {
    await mountApp(status(false));
    await press(inScope(sidebar(), 'Workouts'));
    await press(inScope(sidebar(), 'Coach'));
    expect(dialog()).toBeTruthy();
    await goBack();
    expect(dialog()).toBeNull();
    expect(window.location.hash).toBe('#train');
  });

  it('locked: Back / Forward cannot enter a locked premium tab; the preview shows instead', async () => {
    window.history.replaceState(null, '', '/#today');
    await mountApp(status(false));
    await press(inScope(sidebar(), 'Workouts'));
    // a history entry for #coach exists (as if made before access ended), then the person goes Back to it
    window.history.pushState(null, '', '/#coach');
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await tick();
    expect(dialog()).toBeTruthy();
    expect(inScope(sidebar(), 'Workouts')!.getAttribute('aria-current')).toBe('page');
  });

  it('entitled: Coach opens normally with no preview', async () => {
    await mountApp(status(true));
    await press(inScope(sidebar(), 'Coach'));
    expect(dialog()).toBeNull();
    expect(window.location.hash).toBe('#coach');
    expect(inScope(sidebar(), 'Coach')!.getAttribute('aria-current')).toBe('page');
  });

  it('a person with no billing status yet is not locked (the server still decides)', async () => {
    await act(async () => root.render(<ThemeProvider><AppShell /></ThemeProvider>));
    await tick();
    await press(inScope(sidebar(), 'Workout Mirror'));
    expect(dialog()).toBeNull();
    expect(window.location.hash).toBe('#mirror');
  });
});
