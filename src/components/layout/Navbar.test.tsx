import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesktopSidebar, MobileBottomNav, NAV_GROUPS, NAV_ITEMS, TopHeader, type NavTab } from './Navbar';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { ThemeProvider } from '../../context/ThemeContext';
import { EntitlementProvider } from '../../context/EntitlementContext';
import { OPEN_BILLING_EVENT } from '../../lib/billingGate';
import { DEFAULT_PROFILE } from '../../storage/db';
import type { BillingStatus } from '../../lib/billingApi';
import { __resetOverlayHistory } from '../../lib/overlayHistory';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const render = async (node: React.ReactNode) => { await act(async () => root.render(node)); await flush(); };
const norm = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const buttonsIn = (scope: ParentNode) => Array.from(scope.querySelectorAll('button'));
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => (el as HTMLElement).click()); await flush(); };

const statusOf = (hasAccess: boolean, state: string, accessEndsAt: string | null = null): BillingStatus => ({
  enforcement: 'on', emailVerified: true,
  trial: { eligible: true, days: 3, firstChargePreviewAt: null, verificationDebit: { amountPaise: 0, refundedAutomatically: false } },
  plans: [], entitlement: { state, hasAccess, accessEndsAt }, subscription: null
} as BillingStatus);

const withProviders = (ui: React.ReactElement, status?: BillingStatus) => (
  <ThemeProvider>
    <BluetoothGadgetProvider profile={DEFAULT_PROFILE}>
      {status ? <EntitlementProvider userId="u1" fetchStatus={async () => status}>{ui}</EntitlementProvider> : ui}
    </BluetoothGadgetProvider>
  </ThemeProvider>
);

beforeEach(() => {
  __resetOverlayHistory();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.style.overflow = '';
});

describe('mobile bottom navigation', () => {
  const mobile = (currentTab: NavTab, onSelectTab: (t: NavTab) => void = () => {}) =>
    withProviders(<MobileBottomNav currentTab={currentTab} onSelectTab={onSelectTab} activeSession={null} />);
  const bar = () => container.querySelector('nav[aria-label="Primary"]') as HTMLElement;

  it('has exactly five items: Today, Train, Nutrition, Progress, More', async () => {
    await render(mobile('home'));
    expect(buttonsIn(bar()).map(norm)).toEqual(['Today', 'Train', 'Nutrition', 'Progress', 'More']);
  });

  it('each of the first four opens the existing destination', async () => {
    const onSelect = vi.fn();
    await render(mobile('home', onSelect));
    for (const label of ['Today', 'Train', 'Nutrition', 'Progress']) await click(buttonsIn(bar()).find((b) => norm(b) === label));
    expect(onSelect.mock.calls.map((c) => c[0])).toEqual(['home', 'workouts', 'nutrition', 'dashboard']);
  });

  it('marks exactly one item as current for every destination', async () => {
    const expected: Record<NavTab, string> = {
      home: 'Today', workouts: 'Train', nutrition: 'Nutrition',
      dashboard: 'Progress', progression: 'Progress', reports: 'Progress', timeline: 'Progress',
      trainer: 'More', mirror: 'More', videos: 'More', plans: 'More', body: 'More', settings: 'More'
    };
    for (const { id } of NAV_ITEMS) {
      await render(mobile(id));
      const current = buttonsIn(bar()).filter((b) => b.getAttribute('aria-current') === 'page').map(norm);
      expect(current, id).toEqual([expected[id]]);
    }
  });

  it('More opens a sheet with Coach, Workout Mirror, Exercises, Routines, Body and Settings, each with a description', async () => {
    await render(mobile('home'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click(buttonsIn(bar()).find((b) => norm(b) === 'More'));
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    const rows = buttonsIn(dialog).filter((b) => !b.getAttribute('aria-label'));
    const text = rows.map(norm);
    for (const [label, desc] of [
      ['Coach', 'Get guidance from Coach Iron.'],
      ['Workout Mirror', 'Check your form and count repetitions with your camera.'],
      ['Exercises', 'Browse exercise videos and form guides.'],
      ['Routines', 'Manage your workout plans.'],
      ['Body', 'Track weight and body measurements.'],
      ['Settings', 'Manage your profile, preferences and account.']
    ]) expect(text.some((t) => t.includes(label) && t.includes(desc)), label).toBe(true);
    expect(text.find((t) => t.includes('Workout Mirror'))).toContain('Form Check');
  });

  it('More keeps the existing progress screens reachable (Strength, Analytics, History) without duplicating entries', async () => {
    const onSelect = vi.fn();
    await render(mobile('home', onSelect));
    await click(buttonsIn(bar()).find((b) => norm(b) === 'More'));
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    const names = buttonsIn(dialog).map(norm).filter((t) => !/^Close$/.test(t));
    for (const n of ['Strength', 'Analytics', 'History']) expect(names.filter((t) => t.startsWith(n)).length, n).toBe(1);
  });

  it('choosing from More opens that existing destination, closes the sheet, and records one navigation', async () => {
    const onSelect = vi.fn();
    await render(mobile('home', onSelect));
    await click(buttonsIn(bar()).find((b) => norm(b) === 'More'));
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    await click(buttonsIn(dialog).find((b) => norm(b).startsWith('Workout Mirror')));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('mirror');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('More closes with its close button', async () => {
    await render(mobile('home'));
    await click(buttonsIn(bar()).find((b) => norm(b) === 'More'));
    await click(document.querySelector('[role="dialog"] button[aria-label="Close"]'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('More closes on the browser Back button without changing the screen', async () => {
    const onSelect = vi.fn();
    await render(mobile('home', onSelect));
    await click(buttonsIn(bar()).find((b) => norm(b) === 'More'));
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    await act(async () => { window.history.back(); await new Promise((r) => setTimeout(r, 40)); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows the workout-in-progress dot on Train only while a workout is active', async () => {
    await render(withProviders(<MobileBottomNav currentTab="home" onSelectTab={() => {}} activeSession={{ id: 's' } as any} />));
    expect(buttonsIn(bar()).find((b) => norm(b) === 'Train')!.querySelector('[aria-label="Workout in progress"]')).toBeTruthy();
  });
});

describe('desktop sidebar', () => {
  it('groups the existing destinations by task, every destination once', () => {
    const label = (id: NavTab) => NAV_ITEMS.find((i) => i.id === id)!.label;
    expect(NAV_GROUPS.map((g) => [g.label, g.items.map(label)])).toEqual([
      ['Today', ['Today']],
      ['Train', ['Workouts', 'Routines', 'Exercises', 'Workout Mirror']],
      ['Nutrition', ['Nutrition']],
      ['Progress', ['Strength', 'Body', 'Insights', 'History', 'Analytics']],
      ['Coach', ['Coach']],
      ['Settings', ['Settings']]
    ]);
  });

  it('maps the new names onto the existing tab ids (no tab ids changed)', () => {
    const idOf = (label: string) => NAV_ITEMS.find((i) => i.label === label)!.id;
    expect(idOf('Today')).toBe('home');
    expect(idOf('Exercises')).toBe('videos');
    expect(idOf('Strength')).toBe('progression');
    expect(idOf('Insights')).toBe('dashboard');
    expect(idOf('History')).toBe('timeline');
    expect(idOf('Analytics')).toBe('reports');
    expect(idOf('Routines')).toBe('plans');
    expect(idOf('Coach')).toBe('trainer');
    expect(NAV_ITEMS.map((i) => i.id).sort()).toEqual(
      ['body', 'dashboard', 'home', 'mirror', 'nutrition', 'plans', 'progression', 'reports', 'settings', 'timeline', 'trainer', 'videos', 'workouts']
    );
  });

  it('renders group headings and each item opens its destination; the active item is current; Workout Mirror shows Form Check', async () => {
    const onSelect = vi.fn();
    await render(withProviders(<DesktopSidebar currentTab="body" onSelectTab={onSelect} activeSession={null} />));
    const headings = Array.from(container.querySelectorAll('aside p')).map(norm);
    expect(headings).toEqual(['Today', 'Train', 'Nutrition', 'Progress', 'Coach', 'Settings']);
    const current = buttonsIn(container).filter((b) => b.getAttribute('aria-current') === 'page').map(norm);
    expect(current).toEqual(['Body']);
    for (const b of buttonsIn(container)) await click(b);
    expect(onSelect.mock.calls.map((c) => c[0]).sort()).toEqual(NAV_ITEMS.map((i) => i.id).sort());
    expect(norm(buttonsIn(container).find((b) => norm(b).startsWith('Workout Mirror'))!)).toContain('Form Check');
  });
});

describe('header and account menu', () => {
  const header = (extra: Partial<React.ComponentProps<typeof TopHeader>> = {}, status?: BillingStatus) =>
    withProviders(
      <TopHeader currentTab="home" onSelectTab={() => {}} activeSession={null} onResumeActiveSession={() => {}} profile={{ ...DEFAULT_PROFILE, name: 'Gokul' }} isDemoMode={false} onClearDemoData={() => {}} onToggleUnit={() => {}} {...extra} />,
      status
    );
  const avatar = () => container.querySelector('button[aria-haspopup="true"]') as HTMLButtonElement;

  it('U5 Correction 1: header Clear appears off progress pages only, where the banner owns it', async () => {
    const clearIn = () => buttonsIn(container).filter((b) => norm(b) === 'Clear');
    await render(header({ isDemoMode: true, currentTab: 'nutrition' }));
    expect(clearIn()).toHaveLength(1);
    await render(header({ isDemoMode: true, currentTab: 'timeline' }));
    expect(clearIn()).toHaveLength(0);
  });

  it('keeps only sync status, the return-to-workout pill and the avatar in the header (no unit, theme or Bluetooth buttons)', async () => {
    await render(header({ activeSession: { id: 's', dayName: 'Push A', isPaused: false } as any, currentTab: 'nutrition' }));
    const names = buttonsIn(container).map((b) => b.getAttribute('aria-label') ?? norm(b));
    expect(names.some((n) => /return to active workout push a/i.test(n))).toBe(true);
    expect(names.some((n) => /^Unit:/i.test(n))).toBe(false);
    expect(names.some((n) => /theme/i.test(n))).toBe(false);
    expect(names.some((n) => /bluetooth/i.test(n))).toBe(false);
    expect(avatar()).toBeTruthy();
  });

  it('the avatar menu holds Account (Manage plan), Preferences (Units, Theme, Bluetooth gadgets) and Settings', async () => {
    await render(header());
    expect(container.querySelector('[role="group"][aria-label="Account and preferences"]')).toBeNull();
    await click(avatar());
    expect(avatar().getAttribute('aria-expanded')).toBe('true');
    const panel = container.querySelector('[role="group"][aria-label="Account and preferences"]') as HTMLElement;
    const text = norm(panel);
    for (const t of ['Account', 'Manage plan', 'Preferences', 'Units', 'Bluetooth gadgets', 'Settings']) expect(text).toContain(t);
    expect(text).toMatch(/Dark theme|Light theme/);
  });

  it('Units uses the existing toggle handler', async () => {
    const onToggleUnit = vi.fn();
    await render(header({ onToggleUnit }));
    await click(avatar());
    await click(buttonsIn(container).find((b) => /^Unit:/.test(b.getAttribute('aria-label') ?? '')));
    expect(onToggleUnit).toHaveBeenCalledTimes(1);
  });

  it('Theme still switches the theme', async () => {
    await render(header());
    await click(avatar());
    const themeButton = () => buttonsIn(container).find((b) => /Switch to (light|dark) theme/.test(b.getAttribute('aria-label') ?? ''))!;
    const before = themeButton().getAttribute('aria-label');
    await click(themeButton());
    expect(themeButton().getAttribute('aria-label')).not.toBe(before);
  });

  it('Bluetooth gadgets opens the existing gadget modal and closes the menu', async () => {
    await render(header());
    await click(avatar());
    await click(buttonsIn(container).find((b) => (b.getAttribute('aria-label') ?? '').includes('Bluetooth')));
    expect(container.querySelector('[role="group"][aria-label="Account and preferences"]')).toBeNull();
  });

  it('shows the plan from the real billing status, and nothing when none is known', async () => {
    await render(header({}, statusOf(true, 'active')));
    await click(avatar());
    expect(container.querySelector('[data-plan-status]')?.textContent).toBe('Subscription active');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(header());
    await click(avatar());
    expect(container.querySelector('[data-plan-status]')).toBeNull();
  });

  it('shows a different plan line when the account state differs (nothing is hardcoded)', async () => {
    await render(header({}, statusOf(false, 'trial_expired')));
    await click(avatar());
    expect(container.querySelector('[data-plan-status]')?.textContent).toBe('Trial ended');
  });

  it('Manage plan opens the existing billing screen (same event as before) and closes the menu', async () => {
    const opened = vi.fn();
    window.addEventListener(OPEN_BILLING_EVENT, opened);
    await render(header());
    await click(avatar());
    await click(buttonsIn(container).find((b) => norm(b) === 'Manage plan'));
    window.removeEventListener(OPEN_BILLING_EVENT, opened);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="group"][aria-label="Account and preferences"]')).toBeNull();
  });

  it('Settings in the menu opens the Settings destination', async () => {
    const onSelectTab = vi.fn();
    await render(header({ onSelectTab }));
    await click(avatar());
    await click(buttonsIn(container).find((b) => norm(b) === 'Settings'));
    expect(onSelectTab).toHaveBeenCalledWith('settings');
  });

  it('Escape closes the menu and returns focus to the avatar', async () => {
    await render(header());
    await click(avatar());
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(container.querySelector('[role="group"][aria-label="Account and preferences"]')).toBeNull();
    expect(document.activeElement).toBe(avatar());
  });
});
