import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserProfile } from '../../types';
import { DEFAULT_PROFILE, db } from '../../storage/db';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { OPEN_FIRST_RUN_EVENT } from '../../utils/firstRun';
import { STARTER_PPL_PLAN } from '../../data/starterPlans';
import { DashboardView } from './DashboardView';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const noop = () => {};
const mount = async (profile: UserProfile) =>
  act(async () =>
    root.render(
      <BluetoothGadgetProvider profile={profile}>
        <DashboardView profile={profile} activeSession={null} onNavigate={noop} onResumeActiveSession={noop} isDemoMode={false} onLoadDemoData={noop} />
      </BluetoothGadgetProvider>
    )
  );
const item = (label: string) =>
  [...container.querySelectorAll('[aria-label="Getting started checklist"] li')].find((li) => li.textContent?.includes(label));
const done = (label: string) => item(label)?.textContent?.includes('(done)') ?? null;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('getting started checklist reflects actual actions', () => {
  it('a sign-up name and the first seeded routine do not complete the profile or routine steps', async () => {
    await mount({ ...DEFAULT_PROFILE, name: 'Sam' });
    expect(done('Set up athlete profile')).toBe(false);
    expect(done('Select or upload active workout plan')).toBe(false);
  });

  it('an explicitly confirmed routine and a confirmed setup complete those steps', async () => {
    await mount({ ...DEFAULT_PROFILE, name: 'Sam', setupConfirmedAt: '2026-01-01T00:00:00.000Z', routineConfirmed: true });
    expect(done('Set up athlete profile')).toBe(true);
    expect(done('Select or upload active workout plan')).toBe(true);
  });

  it('a routine the person activated by id counts; a stale unknown id does not', async () => {
    db.getPlans();
    db.setActivePlanId(STARTER_PPL_PLAN.id);
    await mount({ ...DEFAULT_PROFILE, name: 'Sam' });
    expect(done('Select or upload active workout plan')).toBe(true);
    db.setActivePlanId('gone');
    await mount({ ...DEFAULT_PROFILE, name: 'Sam' });
    expect(done('Select or upload active workout plan')).toBe(false);
  });

  it('a profile the person edited (non-default values) counts as set up', async () => {
    await mount({ ...DEFAULT_PROFILE, name: 'Sam', currentWeightKg: 70 });
    expect(done('Set up athlete profile')).toBe(true);
  });

  it('skipped setup does not complete anything, and "Finish setup" reopens the first-run flow', async () => {
    const opened = vi.fn();
    window.addEventListener(OPEN_FIRST_RUN_EVENT, opened);
    await mount({ ...DEFAULT_PROFILE, name: 'Sam', setupSkippedAt: '2026-01-01T00:00:00.000Z' });
    expect(done('Set up athlete profile')).toBe(false);
    const finish = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Finish setup'));
    expect(finish).toBeTruthy();
    await act(async () => finish!.click());
    expect(opened).toHaveBeenCalled();
    window.removeEventListener(OPEN_FIRST_RUN_EVENT, opened);
  });

  it('existing (exempt) accounts and confirmed setups are not shown the Finish setup button', async () => {
    await mount({ ...DEFAULT_PROFILE, name: 'Sam', setupExempt: true });
    expect([...container.querySelectorAll('button')].some((b) => b.textContent?.includes('Finish setup'))).toBe(false);
  });

  it('the Fuel targets tile says the targets are starter targets until confirmed, and not afterwards', async () => {
    await mount({ ...DEFAULT_PROFILE, name: 'Sam' });
    expect(container.textContent).toContain('Starter targets');
    await mount({ ...DEFAULT_PROFILE, name: 'Sam', targetsConfirmed: true });
    expect(container.textContent).not.toContain('Starter targets');
  });
});
