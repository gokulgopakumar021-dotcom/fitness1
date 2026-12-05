import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WorkoutSessionTracker } from './WorkoutSessionTracker';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { db, DEFAULT_PROFILE } from '../../storage/db';
import { formatSessionDate } from '../../utils/workoutSelection';
import type { WorkoutPlan, WorkoutSession } from '../../types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ex = (id: string, name: string) => ({
  id,
  name,
  muscleGroup: 'Chest',
  equipment: 'barbell' as const,
  workingSets: 2,
  repRange: '6-8',
  targetRir: 2,
  restSeconds: 90
});

const plan: WorkoutPlan = {
  id: 'plan-a',
  name: 'PPL',
  trainingSplit: 'PPL',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  isActive: true,
  days: [
    { id: 'd-push', dayName: 'Push', dayOrder: 1, exercises: [ex('p1', 'Bench Press')] },
    { id: 'd-pull', dayName: 'Pull', dayOrder: 2, exercises: [ex('p2', 'Barbell Row')] },
    { id: 'd-legs', dayName: 'Legs', dayOrder: 3, exercises: [ex('p3', 'Squat')] }
  ]
};

const done = (id: string, dayId: string, iso: string, over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id,
  planId: 'plan-a',
  dayId,
  dayName: dayId,
  date: iso.slice(0, 10),
  startTime: iso,
  endTime: iso,
  status: 'completed',
  exercises: [
    {
      id: `le-${id}`,
      name: 'Bench Press',
      muscleGroup: 'Chest',
      equipment: 'barbell',
      repRange: '6-8',
      targetRir: 2,
      restSeconds: 90,
      sets: [{ id: `ls-${id}`, setNumber: 1, type: 'working', weight: 80, reps: 8, completed: true, timestamp: iso }]
    }
  ],
  ...over
});

let latest: WorkoutSession | null = null;
const Harness: React.FC = () => {
  const [s, setS] = React.useState<WorkoutSession | null>(db.getActiveSession());
  latest = s;
  return (
    <BluetoothGadgetProvider profile={DEFAULT_PROFILE}>
      <WorkoutSessionTracker profile={DEFAULT_PROFILE} activeSession={s} onSessionUpdated={setS} onNavigateToPlans={() => {}} />
    </BluetoothGadgetProvider>
  );
};

let container: HTMLDivElement;
let root: Root;
const text = () => container.textContent ?? '';
const flush = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};
const mount = async (sessions: WorkoutSession[]) => {
  db.savePlans([plan]);
  db.setActivePlanId('plan-a');
  db.saveSessions(sessions);
  await act(async () => root.render(<Harness />));
  await flush();
};
const cards = () => Array.from(container.querySelectorAll('[role="button"][aria-pressed]')) as HTMLElement[];
const card = (dayName: string) => cards().find((c) => c.textContent?.includes(dayName))!;
const button = (label: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined | null) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await flush();
};

beforeEach(() => {
  localStorage.clear();
  latest = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('Session Deck: Next Up', () => {
  it('preselects and labels the first day when nothing is completed', async () => {
    await mount([]);
    expect(card('Push').getAttribute('aria-pressed')).toBe('true');
    expect(card('Push').textContent).toContain('Next Up');
    expect(text().match(/Next Up/g)).toHaveLength(1);
  });

  it('suggests the second day after a completed first day', async () => {
    await mount([done('s1', 'd-push', '2026-12-01T10:00:00Z')]);
    expect(card('Pull').getAttribute('aria-pressed')).toBe('true');
    expect(card('Pull').textContent).toContain('Next Up');
    expect(card('Push').textContent).not.toContain('Next Up');
  });

  it('cycles back to the first day after the final day', async () => {
    await mount([done('s1', 'd-legs', '2026-12-01T10:00:00Z')]);
    expect(card('Push').textContent).toContain('Next Up');
    expect(card('Push').getAttribute('aria-pressed')).toBe('true');
  });

  it('is decided by the most recent valid session, ignoring discarded, in-progress and other-routine sessions', async () => {
    await mount([
      done('a', 'd-push', '2026-11-20T10:00:00Z'),
      done('b', 'd-pull', '2026-12-01T10:00:00Z'),
      done('gone', 'd-legs', '2026-12-04T10:00:00Z', { status: 'abandoned' }),
      done('live', 'd-legs', '2026-12-04T11:00:00Z', { status: 'in_progress' }),
      done('other', 'd-push', '2026-12-04T12:00:00Z', { planId: 'plan-other' })
    ]);
    expect(card('Legs').textContent).toContain('Next Up');
    expect(card('Legs').getAttribute('aria-pressed')).toBe('true');
  });

  it('lets the person pick a different day without being overridden', async () => {
    await mount([done('s1', 'd-push', '2026-12-01T10:00:00Z')]);
    await click(card('Legs'));
    expect(card('Legs').getAttribute('aria-pressed')).toBe('true');
    expect(card('Pull').textContent).toContain('Next Up'); // the label stays on the suggestion
  });
});

describe('Session Deck: Last done', () => {
  it('shows a local date for days that were completed and "Not completed yet" for the rest', async () => {
    const pushDone = done('s1', 'd-push', '2026-12-01T10:00:00Z');
    await mount([pushDone, done('gone', 'd-pull', '2026-12-02T10:00:00Z', { status: 'abandoned' })]);
    expect(card('Push').textContent).toContain(`Last done: ${formatSessionDate(pushDone)}`);
    expect(card('Pull').textContent).toContain('Not completed yet'); // abandoned does not count
    expect(card('Legs').textContent).toContain('Not completed yet');
  });

  it('uses the most recent matching session for a day', async () => {
    const older = done('old', 'd-push', '2026-11-01T10:00:00Z');
    const newer = done('new', 'd-push', '2026-12-01T10:00:00Z');
    await mount([newer, older]);
    expect(card('Push').textContent).toContain(formatSessionDate(newer));
    expect(card('Push').textContent).not.toContain(formatSessionDate(older));
  });
});

describe('Session Deck: Repeat last workout', () => {
  it('is disabled with an explanation when there is no completed workout', async () => {
    await mount([done('gone', 'd-push', '2026-12-01T10:00:00Z', { status: 'abandoned' })]);
    const b = button('Repeat last workout')!;
    expect(b.disabled).toBe(true);
    expect(text()).toContain('Complete a workout from this routine first');
    await click(b);
    expect(latest).toBeNull();
    expect(db.getActiveSession()).toBeNull();
  });

  it('starts a new session for the last completed day through the normal start pathway', async () => {
    const last = done('s-last', 'd-pull', '2026-12-03T10:00:00Z');
    await mount([done('s-old', 'd-push', '2026-12-01T10:00:00Z'), last]);
    expect(text()).toContain('Last workout:');
    await click(button('Repeat last workout'));

    expect(latest).not.toBeNull();
    expect(latest!.status).toBe('in_progress');
    expect(latest!.planId).toBe('plan-a');
    expect(latest!.dayId).toBe('d-pull');
    expect(latest!.id).not.toBe('s-last');
    // The same recovery storage the normal start uses.
    expect(db.getActiveSession()?.id).toBe(latest!.id);
    expect(db.getActiveSession()?.dayId).toBe('d-pull');
    // Prefilled exactly like any other start: the day's own programmed exercises.
    expect(latest!.exercises.map((e) => e.name)).toEqual(['Barbell Row']);
  });

  it('does not modify or duplicate the original completed record', async () => {
    const sessions = [done('s-old', 'd-push', '2026-12-01T10:00:00Z'), done('s-last', 'd-pull', '2026-12-03T10:00:00Z')];
    await mount(sessions);
    const before = JSON.stringify(db.getSessions());
    await click(button('Repeat last workout'));
    expect(JSON.stringify(db.getSessions())).toBe(before);
    expect(db.getSessions()).toHaveLength(2);
  });

  it('starts the same session as selecting that day and pressing Start Workout Now', async () => {
    const sessions = [done('s-last', 'd-pull', '2026-12-03T10:00:00Z')];
    await mount(sessions);
    await click(card('Pull'));
    await click(button('Start Workout Now'));
    const viaStart = latest!;
    expect({ planId: viaStart.planId, dayId: viaStart.dayId, dayName: viaStart.dayName }).toEqual({
      planId: 'plan-a',
      dayId: 'd-pull',
      dayName: 'Pull'
    });
  });
});

describe('Session Deck: existing behaviour', () => {
  it('still shows the Next Up deck only when no workout is active (recovery path untouched)', async () => {
    db.saveActiveSession({
      id: 'live',
      planId: 'plan-a',
      dayId: 'd-push',
      dayName: 'Push',
      date: '2026-12-05',
      startTime: new Date().toISOString(),
      status: 'in_progress',
      exercises: []
    });
    await mount([done('s1', 'd-push', '2026-12-01T10:00:00Z')]);
    expect(latest?.id).toBe('live');
    expect(text()).not.toContain('Repeat last workout');
  });
});

const dialog = () => container.querySelector('[role="dialog"]') as HTMLElement | null;
const btns = (label: string) =>
  Array.from(container.querySelectorAll('button')).filter(
    (b) => (b.textContent ?? '').trim() === label || b.getAttribute('aria-label') === label
  );
const liveSession = (dayId: string, dayName: string): WorkoutSession => ({
  id: 'live-1',
  planId: 'plan-a',
  dayId,
  dayName,
  date: '2026-12-05',
  startTime: new Date(Date.now() - 20 * 60000).toISOString(),
  status: 'in_progress',
  exercises: []
});

describe('Session Deck: history refresh without remounting', () => {
  it('completing a workout updates Next Up, Last done and Repeat immediately', async () => {
    // Legs is the latest completed day, so Push is Next Up. The live session is Push.
    db.saveActiveSession(liveSession('d-push', 'Push'));
    await mount([done('s-legs', 'd-legs', '2026-12-01T10:00:00Z')]);
    expect(latest?.id).toBe('live-1');
    expect(text()).not.toContain('Repeat last workout'); // deck is not shown while a workout is active

    await click(btns('Finish Session')[0]);
    await click(btns('Confirm & Save')[0]);

    const saved = db.getSessions().find((s) => s.id === 'live-1')!;
    expect(saved.status).toBe('completed');
    expect(latest).toBeNull();
    // Same mounted component: Push is now the latest completed day, so Pull is Next Up.
    expect(card('Pull').textContent).toContain('Next Up');
    expect(card('Pull').getAttribute('aria-pressed')).toBe('true');
    expect(card('Push').textContent).not.toContain('Next Up');
    expect(card('Push').textContent).toContain(`Last done: ${formatSessionDate(saved)}`);
    expect(text()).toContain('Recent Completed Sessions (2)');
    expect(text()).toContain('Last workout: Push');

    // Repeat uses the newly completed session.
    await click(button('Repeat last workout'));
    expect(latest?.dayId).toBe('d-push');
    expect(latest?.id).not.toBe('live-1');
  });

  it('discarding a workout does not change Next Up, Last done or history', async () => {
    db.saveActiveSession(liveSession('d-legs', 'Legs'));
    await mount([done('s-push', 'd-push', '2026-12-01T10:00:00Z')]);
    const before = JSON.stringify(db.getSessions());

    await click(btns('Discard workout')[0]);
    await click(btns('Yes, Discard')[0]);

    expect(latest).toBeNull();
    expect(db.getActiveSession()).toBeNull();
    expect(JSON.stringify(db.getSessions())).toBe(before);
    expect(card('Pull').textContent).toContain('Next Up'); // still based on the completed Push only
    expect(card('Legs').textContent).toContain('Not completed yet');
    expect(text()).toContain('Last workout: Push');
  });

  it('keeping a workout from the finish dialog changes nothing', async () => {
    db.saveActiveSession(liveSession('d-push', 'Push'));
    await mount([]);
    await click(btns('Finish Session')[0]);
    await click(btns('Back to Workout')[0]);
    expect(dialog()).toBeNull();
    expect(latest?.id).toBe('live-1');
    expect(db.getSessions()).toHaveLength(0);
  });
});
