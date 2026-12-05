import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WorkoutSessionTracker } from './WorkoutSessionTracker';
import { HomeView } from '../home/HomeView';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { db, DEFAULT_PROFILE } from '../../storage/db';
import type { WorkoutPlan, WorkoutSession } from '../../types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ex = (id: string) => ({
  id,
  name: `Move ${id}`,
  muscleGroup: 'Chest',
  equipment: 'barbell' as const,
  workingSets: 2,
  repRange: '6-8',
  targetRir: 2,
  restSeconds: 90
});

const makePlan = (id: string, name: string, isActive: boolean): WorkoutPlan => ({
  id,
  name,
  trainingSplit: name,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  isActive,
  days: [
    { id: `${id}-d1`, dayName: `${name} Day One`, dayOrder: 1, exercises: [ex(`${id}1`)] },
    { id: `${id}-d2`, dayName: `${name} Day Two`, dayOrder: 2, exercises: [ex(`${id}2`)] }
  ]
});

// "First" is stored first but NOT marked active; "Marked" is the one marked isActive.
const first = makePlan('plan-first', 'First Routine', false);
const marked = makePlan('plan-marked', 'Marked Routine', true);

const done = (id: string, plan: WorkoutPlan, dayId: string, iso: string): WorkoutSession => ({
  id,
  planId: plan.id,
  dayId,
  dayName: dayId,
  date: iso.slice(0, 10),
  startTime: iso,
  endTime: iso,
  status: 'completed',
  exercises: []
});

let container: HTMLDivElement;
let root: Root;
const text = () => container.textContent ?? '';
const flush = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

const renderTracker = async () => {
  await act(async () =>
    root.render(
      <BluetoothGadgetProvider profile={DEFAULT_PROFILE}>
        <WorkoutSessionTracker profile={DEFAULT_PROFILE} activeSession={null} onSessionUpdated={() => {}} onNavigateToPlans={() => {}} />
      </BluetoothGadgetProvider>
    )
  );
  await flush();
};
const renderHome = async () => {
  await act(async () =>
    root.render(
      <HomeView
        profile={DEFAULT_PROFILE}
        activeSession={null}
        onNavigate={vi.fn() as never}
        onResumeActiveSession={vi.fn()}
        isDemoMode={false}
        onLoadDemoData={vi.fn()}
        onClearDemoData={vi.fn()}
      />
    )
  );
  await flush();
};

/** The routine name and Next Up day each screen shows. */
const deckView = () => {
  const planName = text().match(/Plan:\s*(.+?)Select|Plan:\s*([A-Za-z ]+Routine)/)?.[0] ?? '';
  const nextCard = Array.from(container.querySelectorAll('[role="button"][aria-pressed]')).find((c) =>
    c.textContent?.includes('Next Up')
  );
  return { planName, nextUpDay: nextCard?.querySelector('h3')?.textContent ?? null };
};
const homeView = () => {
  const heading = container.querySelector('#home-workout-heading')?.textContent ?? '';
  const nextUpDay = Array.from(container.querySelectorAll('button'))
    .map((b) => b.textContent ?? '')
    .find((t) => t.includes('Go to Next Up:'))
    ?.replace('Go to Next Up: ', '')
    .trim();
  return { heading, nextUpDay };
};

beforeEach(() => {
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('Home and Session Deck resolve the same active routine', () => {
  it('no active-plan id stored: both use the routine marked isActive, not the first plan', async () => {
    db.savePlans([first, marked]);
    db.setActivePlanId(null);
    db.saveSessions([done('s1', marked, 'plan-marked-d1', '2026-12-01T10:00:00Z')]);

    await renderHome();
    const home = homeView();
    expect(home.heading).toBe('Marked Routine');
    expect(home.nextUpDay).toBe('Marked Routine Day Two');

    await renderTracker();
    expect(text()).toContain('Marked Routine');
    expect(text()).not.toContain('First Routine');
    expect(deckView().nextUpDay).toBe(home.nextUpDay);
  });

  it('a stored id that matches no plan falls back the same way in both places', async () => {
    db.savePlans([first, marked]);
    db.setActivePlanId('plan-deleted');
    await renderHome();
    const home = homeView();
    await renderTracker();
    expect(home.heading).toBe('Marked Routine');
    expect(text()).toContain('Marked Routine Day One');
    expect(deckView().nextUpDay).toBe(home.nextUpDay);
  });

  it('an explicitly stored active-plan id still wins over isActive in both places', async () => {
    db.savePlans([first, marked]);
    db.setActivePlanId('plan-first');
    await renderHome();
    const home = homeView();
    await renderTracker();
    expect(home.heading).toBe('First Routine');
    expect(text()).toContain('First Routine Day One');
    expect(text()).not.toContain('Marked Routine');
    expect(deckView().nextUpDay).toBe(home.nextUpDay);
  });

  it('with no stored id and no isActive plan both use the first plan', async () => {
    db.savePlans([{ ...first, isActive: false }, { ...marked, isActive: false }]);
    db.setActivePlanId(null);
    await renderHome();
    expect(homeView().heading).toBe('First Routine');
    await renderTracker();
    expect(text()).toContain('First Routine Day One');
  });
});
