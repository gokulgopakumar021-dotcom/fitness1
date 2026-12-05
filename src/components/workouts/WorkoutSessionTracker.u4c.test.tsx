import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const chime = vi.fn();
vi.mock('../common/RestTimer', async (orig) => {
  const real = await orig<typeof import('../common/RestTimer')>();
  return { ...real, playTimerChime: () => chime() };
});

import { WorkoutSessionTracker } from './WorkoutSessionTracker';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { db, DEFAULT_PROFILE } from '../../storage/db';
import type { LoggedSet, UserProfile, WorkoutSession } from '../../types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OLD = '2020-01-01T00:00:00.000Z';
const mk = (id: string, n: number, type: LoggedSet['type'], weight: number, reps: number, completed: boolean): LoggedSet => ({
  id, setNumber: n, type, weight, reps, rir: 2, completed, timestamp: OLD
});

const makeSession = (): WorkoutSession => ({
  id: 's1',
  dayName: 'Push A',
  date: '2026-11-02',
  startTime: new Date().toISOString(),
  status: 'in_progress',
  exercises: [
    {
      id: 'e1', name: 'Barbell Bench Press', muscleGroup: 'chest', equipment: 'barbell', repRange: '6-8', targetRir: 2, restSeconds: 120,
      sets: [mk('w1', 1, 'warmup', 40, 10, true), mk('a1', 2, 'working', 80, 8, true), mk('a2', 3, 'working', 80, 0, false)]
    }
  ]
});

let latest: WorkoutSession | null = null;
let initial: WorkoutSession | null = null;
let profile: UserProfile = DEFAULT_PROFILE;
const Harness: React.FC = () => {
  const [s, setS] = React.useState<WorkoutSession | null>(initial);
  latest = s;
  return (
    <BluetoothGadgetProvider profile={profile}>
      <WorkoutSessionTracker profile={profile} activeSession={s} onSessionUpdated={setS} onNavigateToPlans={() => {}} />
    </BluetoothGadgetProvider>
  );
};

let container: HTMLDivElement;
let root: Root;
const text = () => container.textContent ?? '';
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (session: WorkoutSession) => {
  initial = session;
  db.saveActiveSession(session);
  await act(async () => root.render(<Harness />));
  await flush();
};
const byLabel = (label: string) => container.querySelector(`[aria-label="${label}"]`) as HTMLElement;
const btn = (label: string) =>
  Array.from(container.querySelectorAll('button')).filter((b) => (b.textContent ?? '').trim() === label || b.getAttribute('aria-label') === label);
const click = async (el: Element | undefined | null) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await flush();
};
beforeEach(() => {
  localStorage.clear();
  latest = null;
  chime.mockClear();
  profile = DEFAULT_PROFILE;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const dialog = () => container.querySelector('[role="dialog"]') as HTMLElement | null;
const twoOpenSets = (): WorkoutSession => {
  const s = makeSession();
  s.exercises[0].sets = [mk('a1', 1, 'working', 80, 8, false), mk('a2', 2, 'working', 80, 8, false)];
  return s;
};
const timer = () => container.querySelector('section[aria-label="Rest timer"]');
const timers = () => container.querySelectorAll('section[aria-label="Rest timer"]').length;
const clock = () => timer()!.querySelector('[role="timer"]')!.textContent;
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const tap = async (label: string) => { await act(async () => byLabel(label).click()); };

describe('U4-C auto-start rest timer', () => {
  afterEach(() => vi.useRealTimers());
  const start = async (autoStartRestTimer?: boolean) => {
    vi.useFakeTimers();
    profile = autoStartRestTimer === undefined ? DEFAULT_PROFILE : { ...DEFAULT_PROFILE, autoStartRestTimer };
    initial = twoOpenSets();
    db.saveActiveSession(initial);
    await act(async () => root.render(<Harness />));
  };

  it('is on for a profile saved before the preference existed', async () => {
    await start();
    expect(timer()).toBeNull();
    await tap('Complete set 1');
    expect(clock()).toBe('02:00');
    expect(chime).toHaveBeenCalledTimes(1);
  });

  it('does not start or chime when off, and a manual start still uses the exercise rest time', async () => {
    await start(false);
    await tap('Complete set 1');
    expect(timer()).toBeNull();
    expect(chime).not.toHaveBeenCalled();
    expect(latest!.exercises[0].sets[0].completed).toBe(true);
    await tap('Open rest timer');
    expect(clock()).toBe('02:00');
    await advance(10_000);
    await tap('Open rest timer');
    await tap('Complete set 2');
    expect(clock()).toBe('01:50');
    expect(timers()).toBe(1);
  });

  it('keeps one running timer through repeat taps, another completion, editing and deleting', async () => {
    await start(true);
    await tap('Complete set 1');
    await advance(100);
    await tap('Set 1 complete. Mark incomplete'); // fast double tap is ignored
    await advance(10_000);
    await tap('Complete set 2');
    expect(timers()).toBe(1);
    expect(clock()).toBe('01:50');
    await tap('Set 1, working. Switch to warm-up set');
    await tap('Delete set 2');
    expect(clock()).toBe('01:50');
  });

  it('does not reopen after Skip when a set is edited', async () => {
    await start(true);
    await tap('Complete set 1');
    await tap('Close Timer');
    await tap('Set 1, working. Switch to warm-up set');
    expect(timer()).toBeNull();
  });

  it('starts a fresh countdown when the previous one had finished and was left open', async () => {
    await start(true);
    await tap('Complete set 1');
    for (let i = 0; i < 121; i++) await advance(1000);
    expect(clock()).toBe('00:00');
    await tap('Complete set 2');
    expect(clock()).toBe('02:00');
  });

  it('restoring a workout with completed sets does not start a timer', async () => {
    await mount(makeSession());
    expect(timer()).toBeNull();
  });
});

describe('U4-C workout recap', () => {
  const finish = async () => {
    await click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.startsWith('Finish')));
    const confirm = btn('Confirm & Save')[0] as HTMLButtonElement;
    await act(async () => { confirm.click(); confirm.click(); });
    await flush();
  };

  it('shows the saved session once, closes the rest timer, and leaves with Done', async () => {
    await mount(twoOpenSets());
    await tap('Complete set 1');
    const saves = vi.spyOn(db, 'addOrUpdateSession');
    await finish();
    expect(saves).toHaveBeenCalledTimes(1);
    saves.mockRestore();
    expect(db.getSessions()).toHaveLength(1);
    expect(db.getActiveSession()).toBeNull();
    expect(timer()).toBeNull();
    expect(dialog()!.textContent).toContain('Workout saved');
    expect(dialog()!.textContent).toContain('1 of 2');
    expect(dialog()!.textContent).toContain('640');
    await click(btn('Done')[0]);
    expect(dialog()).toBeNull();
    expect(text()).toContain('Recent Completed Sessions (1)');
  });

  it('shows no set or volume figures when nothing was completed', async () => {
    await mount(twoOpenSets());
    await finish();
    expect(dialog()!.textContent).toContain('No sets were marked complete');
    expect(dialog()!.textContent).not.toContain('Working volume');
    expect(dialog()!.textContent).not.toContain('Sets completed');
  });

  it('does not claim the workout was saved when storage rejects it', async () => {
    await mount(twoOpenSets());
    const saves = vi.spyOn(db, 'addOrUpdateSession').mockImplementation(() => {});
    await finish();
    saves.mockRestore();
    expect(dialog()!.textContent).toContain('could not be saved');
    expect(dialog()!.textContent).not.toContain('Workout saved');
  });

  it('shows no recap after discarding', async () => {
    await mount(twoOpenSets());
    await click(btn('Discard workout')[0]);
    await click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Yes, Discard')));
    expect(dialog()).toBeNull();
    expect(db.getSessions()).toHaveLength(0);
  });
});
