import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WorkoutSessionTracker } from './WorkoutSessionTracker';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { db, DEFAULT_PROFILE } from '../../storage/db';
import type { WorkoutPlan, WorkoutSession } from '../../types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ex = (id: string) => ({
  id, name: `Move ${id}`, muscleGroup: 'Chest', equipment: 'barbell' as const,
  workingSets: 2, repRange: '6-8', targetRir: 2, restSeconds: 90
});
const plan: WorkoutPlan = {
  id: 'p', name: 'Mode Routine', trainingSplit: 'x', createdAt: '2026-01-01', updatedAt: '2026-01-01', isActive: true,
  days: [
    { id: 'p-d1', dayName: 'Day One', dayOrder: 1, exercises: [ex('1')] },
    { id: 'p-d2', dayName: 'Day Two', dayOrder: 2, exercises: [ex('2')] }
  ]
};
const done = (id: string, dayId: string, iso: string, extra: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id, planId: 'p', dayId, dayName: dayId, date: iso.slice(0, 10), startTime: iso, endTime: iso, status: 'completed', exercises: [], ...extra
});

// Real history says Day One was last, so Next Up is Day Two. Demo history says Day Two was last, so Next Up is Day One.
const REAL = done('real', 'p-d1', '2026-12-01T10:00:00Z');
const DEMO = done('demo', 'p-d2', '2026-12-02T10:00:00Z', { isDemo: true });

let container: HTMLDivElement;
let root: Root;
const flush = async () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const nextUpDay = () =>
  Array.from(container.querySelectorAll('[role="button"][aria-pressed]'))
    .find((c) => c.textContent?.includes('Next Up'))?.querySelector('h3')?.textContent ?? null;

const render = async (isDemoMode?: boolean) => {
  await act(async () =>
    root.render(
      <BluetoothGadgetProvider profile={DEFAULT_PROFILE}>
        <WorkoutSessionTracker
          profile={DEFAULT_PROFILE}
          activeSession={null}
          onSessionUpdated={() => {}}
          onNavigateToPlans={() => {}}
          isDemoMode={isDemoMode}
        />
      </BluetoothGadgetProvider>
    )
  );
  await flush();
};

beforeEach(() => {
  localStorage.clear();
  db.savePlans([plan]);
  db.setActivePlanId('p');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('WorkoutSessionTracker follows demo-mode changes while mounted', () => {
  it('Clear demo data on the Workouts screen: Next Up switches to the real history without a remount', async () => {
    db.saveSessions([REAL, DEMO]);
    db.setDemoModeActive(true);
    await render(true);
    expect(nextUpDay()).toBe('Day One'); // demo dataset only
    const deck = container.firstElementChild;

    // What App.handleClearDemoData does: clear storage, then flip its isDemoMode state.
    db.clearDemoData();
    await render(false);

    expect(container.firstElementChild).toBe(deck); // same mounted tree, not remounted
    expect(nextUpDay()).toBe('Day Two'); // real dataset only
    expect(db.getSessions().map((s) => s.id)).toEqual(['real']);
  });

  it('turning demo mode on while mounted switches to demo sessions and leaves storage untouched', async () => {
    db.saveSessions([REAL, DEMO]);
    db.setDemoModeActive(false);
    await render(false);
    expect(nextUpDay()).toBe('Day Two');

    db.setDemoModeActive(true);
    const stored = JSON.stringify(db.getSessions());
    await render(true);
    expect(nextUpDay()).toBe('Day One');
    expect(JSON.stringify(db.getSessions())).toBe(stored);
  });

  it('without the prop (older callers) the tracker still reads the current mode once on mount', async () => {
    db.saveSessions([REAL, DEMO]);
    db.setDemoModeActive(false);
    await render();
    expect(nextUpDay()).toBe('Day Two');
  });
});
