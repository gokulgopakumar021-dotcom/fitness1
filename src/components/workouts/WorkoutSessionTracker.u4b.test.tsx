import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../common/RestTimer', async (orig) => {
  const real = await orig<typeof import('../common/RestTimer')>();
  return { ...real, playTimerChime: () => {} };
});

import { WorkoutSessionTracker } from './WorkoutSessionTracker';
import { ExercisePicker } from './ExercisePicker';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { db, DEFAULT_PROFILE } from '../../storage/db';
import type { LoggedSet, UserProfile, WorkoutPlan, WorkoutSession } from '../../types';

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

const planWith = (names: Array<[string, string, 'barbell' | 'dumbbell' | 'cable']>): WorkoutPlan => ({
  id: 'plan-u4b', name: 'U4B Plan', trainingSplit: 'x', createdAt: OLD, updatedAt: OLD, isActive: true,
  days: [{
    id: 'day1', dayName: 'Day 1', dayOrder: 1,
    exercises: names.map(([name, muscleGroup, equipment], i) => ({
      id: `pe${i}`, name, muscleGroup, equipment, workingSets: 3, repRange: '8-12', targetRir: 2, restSeconds: 90
    }))
  }]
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
const type = async (el: HTMLElement, value: string) => {
  const input = el as HTMLInputElement | HTMLSelectElement;
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
};
const dialog = () => container.querySelector('[role="dialog"]') as HTMLElement | null;
const rows = () => Array.from(dialog()!.querySelectorAll('ul[aria-label="Exercises"] > li')) as HTMLElement[];
const rowNames = () => rows().map((r) => r.querySelector('p')!.textContent);

beforeEach(() => {
  localStorage.clear();
  latest = null;
  profile = DEFAULT_PROFILE;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('exercise picker', () => {
  const setup = async () => {
    db.savePlans([planWith([
      ['Barbell Bench Press', 'chest', 'barbell'],
      ['Incline Dumbbell Press', 'chest', 'dumbbell'],
      ['Barbell Back Squat', 'quads', 'barbell'],
      ['Cable Fly', 'chest', 'cable']
    ])]);
    await mount(makeSession());
    await click(btn('Add Exercise')[0]);
  };

  it('opens on a search-first list of known exercises', async () => {
    await setup();
    expect(byLabel('Search exercises')).toBeTruthy();
    expect(rowNames()).toContain('Incline Dumbbell Press');
    expect(text()).toContain('exercises');
  });

  it('searches by name, case-insensitively, and ignores extra whitespace', async () => {
    await setup();
    await type(byLabel('Search exercises'), '  INCLINE   dumbbell ');
    expect(rowNames()).toEqual(['Incline Dumbbell Press']);
  });

  it('combines search with the muscle and equipment filters, then clears them all', async () => {
    await setup();
    const before = rows().length;
    await type(byLabel('Filter by muscle group'), 'chest');
    await type(byLabel('Filter by equipment'), 'cable');
    expect(rowNames()).toEqual(['Cable Fly']);
    await type(byLabel('Search exercises'), 'squat');
    expect(dialog()!.textContent).toContain('No exercises match');
    await click(btn('Clear search and filters')[0]);
    expect(rows()).toHaveLength(before);
    expect((byLabel('Search exercises') as HTMLInputElement).value).toBe('');
  });

  it('clears just the search with the clear button', async () => {
    await setup();
    await type(byLabel('Search exercises'), 'fly');
    expect(rows()).toHaveLength(1);
    await click(byLabel('Clear search'));
    expect(rows().length).toBeGreaterThan(1);
    expect(byLabel('Clear search')).toBeNull();
  });

  it('marks exercises already in the workout and blocks adding them again', async () => {
    await setup();
    const bench = rows().find((r) => r.textContent!.includes('Barbell Bench Press'))!;
    expect(bench.getAttribute('data-added')).toBe('true');
    expect(bench.textContent).toContain('Added');
    expect(byLabel('Add Barbell Bench Press')).toBeNull();
    expect(latest!.exercises).toHaveLength(1);
  });

  it('adds several exercises in one visit, keeps identity, shows Added immediately and persists', async () => {
    await setup();
    await click(byLabel('Add Incline Dumbbell Press'));
    expect(dialog()).not.toBeNull(); // stays open
    expect(byLabel('Add Incline Dumbbell Press')).toBeNull();
    await click(byLabel('Add Cable Fly'));
    expect(latest!.exercises.map((e) => e.name)).toEqual(['Barbell Bench Press', 'Incline Dumbbell Press', 'Cable Fly']);
    const added = latest!.exercises[1];
    expect(added).toMatchObject({ muscleGroup: 'chest', equipment: 'dumbbell', repRange: '8-12', targetRir: 2 });
    expect(added.sets).toHaveLength(3);
    expect(db.getActiveSession()!.exercises.map((e) => e.name)).toEqual(['Barbell Bench Press', 'Incline Dumbbell Press', 'Cable Fly']);
    expect(btn('Done (2 added)')).toHaveLength(1);
    await click(btn('Done (2 added)')[0]);
    expect(dialog()).toBeNull();
  });

  it('prefills weight only from real matching history', async () => {
    db.addOrUpdateSession({
      id: 'past', dayName: 'x', date: '2026-10-20', startTime: OLD, endTime: OLD, status: 'completed',
      exercises: [{ id: 'p', name: 'Cable Fly', muscleGroup: 'chest', equipment: 'cable', repRange: '8-12', targetRir: 2, restSeconds: 90, sets: [mk('h', 1, 'working', 22.5, 12, true)] }]
    });
    await setup();
    await click(byLabel('Add Cable Fly'));
    await click(byLabel('Add Incline Dumbbell Press'));
    expect(latest!.exercises[1].sets.every((s) => s.weight === 22.5)).toBe(true);
    expect(latest!.exercises[2].sets.every((s) => s.weight === 0)).toBe(true);
  });

  it('prefills from the FIRST previous working set, and not at all when that first weight is zero', async () => {
    const hist = (name: string, sets: LoggedSet[], id: string) =>
      db.addOrUpdateSession({
        id, dayName: 'x', date: '2026-10-20', startTime: OLD, endTime: OLD, status: 'completed',
        exercises: [{ id: `p-${id}`, name, muscleGroup: 'chest', equipment: 'cable', repRange: '8-12', targetRir: 2, restSeconds: 90, sets }]
      });
    // first working weight 30, later heavier set 40: uses 30 (same as the previous-performance display)
    hist('Cable Fly', [mk('h1', 1, 'working', 30, 12, true), mk('h2', 2, 'working', 40, 10, true)], 'pa');
    // first working weight 0, later positive: no prefill (never silently switches to the heaviest set)
    hist('Incline Dumbbell Press', [mk('h3', 1, 'working', 0, 12, true), mk('h4', 2, 'working', 25, 10, true)], 'pb');
    await setup();
    await click(byLabel('Add Cable Fly'));
    await click(byLabel('Add Incline Dumbbell Press'));
    expect(latest!.exercises[1].sets.every((s) => s.weight === 30)).toBe(true);
    expect(latest!.exercises[2].sets.every((s) => s.weight === 0)).toBe(true);
  });

  it('rejects a custom movement whose name is already in the workout', async () => {
    await setup();
    await click(btn('Create custom')[0]);
    await type(dialog()!.querySelector('input') as HTMLInputElement, '  barbell bench PRESS ');
    expect(dialog()!.textContent).toContain('already in your workout');
    await click(btn('Insert Movement')[0]);
    expect(latest!.exercises).toHaveLength(1);
  });

  it('shows an empty state when there are no known exercises', async () => {
    await act(async () => root.render(<ExercisePicker catalog={[]} addedKeys={new Set()} onAdd={() => {}} />));
    expect(text()).toContain('No saved exercises yet');
  });
});

describe('set logging', () => {
  it('stores decimal weights and shows a blank field for a cleared weight (no typed zero)', async () => {
    await mount(makeSession());
    const w = byLabel('Set 3 weight (kg)') as HTMLInputElement;
    await type(w, '82.5');
    expect(latest!.exercises[0].sets[2].weight).toBe(82.5);
    expect(w.value).toBe('82.5');
    await type(w, '');
    expect(latest!.exercises[0].sets[2].weight).toBe(0);
    expect(w.value).toBe('');
  });

  it('does not overwrite what is being typed', async () => {
    await mount(makeSession());
    const w = byLabel('Set 3 weight (kg)') as HTMLInputElement;
    await type(w, '8');
    await type(w, '82');
    await type(w, '82.5');
    expect(w.value).toBe('82.5');
  });

  it('follows the unit label without converting what was typed (kg/lb behaviour unchanged)', async () => {
    profile = { ...DEFAULT_PROFILE, preferredUnit: 'lbs' };
    await mount(makeSession());
    const w = byLabel('Set 3 weight (lbs)') as HTMLInputElement;
    expect(w).toBeTruthy();
    await type(w, '185');
    expect(latest!.exercises[0].sets[2].weight).toBe(185);
  });

  it('will not complete a set with no reps, and says why', async () => {
    await mount(makeSession());
    await click(byLabel('Complete set 3'));
    expect(latest!.exercises[0].sets[2].completed).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Add reps');
    await type(byLabel('Set 3 reps'), '6');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await click(byLabel('Complete set 3'));
    expect(latest!.exercises[0].sets[2].completed).toBe(true);
    expect(db.getActiveSession()!.exercises[0].sets[2].completed).toBe(true);
  });

  it('allows weight 0 (bodyweight) as long as there are reps', async () => {
    const s = makeSession();
    s.exercises[0].sets[2] = mk('a2', 3, 'working', 0, 12, false);
    await mount(s);
    await click(byLabel('Complete set 3'));
    expect(latest!.exercises[0].sets[2].completed).toBe(true);
  });

  it('ignores a fast double tap instead of completing and un-completing', async () => {
    const s = makeSession();
    s.exercises[0].sets[2] = mk('a2', 3, 'working', 80, 8, false);
    await mount(s);
    await click(byLabel('Complete set 3'));
    await click(byLabel('Set 3 complete. Mark incomplete'));
    expect(latest!.exercises[0].sets[2].completed).toBe(true);
  });

  it('stamps the time on completion only, and keeps ids and timestamps when editing a completed set', async () => {
    const s = makeSession();
    s.exercises[0].sets[2] = mk('a2', 3, 'working', 80, 8, false);
    await mount(s);
    await type(byLabel('Set 3 weight (kg)'), '82.5');
    expect(latest!.exercises[0].sets[2].timestamp).toBe(OLD); // editing an open set keeps it
    await click(byLabel('Complete set 3'));
    const completedAt = latest!.exercises[0].sets[2].timestamp;
    expect(completedAt).not.toBe(OLD);
    await type(byLabel('Set 3 reps'), '9');
    const after = latest!.exercises[0].sets[2];
    expect(after.timestamp).toBe(completedAt);
    expect(after.id).toBe('a2');
    expect(after.completed).toBe(true);
    expect(after.reps).toBe(9);
    // an already completed set from before keeps its original timestamp when edited
    await type(byLabel('Set 2 reps'), '7');
    expect(latest!.exercises[0].sets[1].timestamp).toBe(OLD);
  });

  it('keeps warm-up versus working type, and toggling does not touch ids or order', async () => {
    await mount(makeSession());
    expect(latest!.exercises[0].sets.map((x) => x.type)).toEqual(['warmup', 'working', 'working']);
    await click(byLabel('Set 3, working. Switch to warm-up set'));
    expect(latest!.exercises[0].sets.map((x) => x.id)).toEqual(['w1', 'a1', 'a2']);
    expect(latest!.exercises[0].sets[2].type).toBe('warmup');
  });

  it('asks before deleting a completed set and deletes an empty one straight away', async () => {
    await mount(makeSession());
    await click(byLabel('Delete set 2'));
    expect(dialog()?.textContent).toContain('Delete this completed set?');
    expect(latest!.exercises[0].sets).toHaveLength(3);
    await click(btn('Keep Set')[0]);
    expect(latest!.exercises[0].sets).toHaveLength(3);
    await click(byLabel('Delete set 2'));
    await click(btn('Delete Set')[0]);
    expect(latest!.exercises[0].sets.map((x) => x.id)).toEqual(['w1', 'a2']);
    await click(byLabel('Delete set 3'));
    expect(dialog()).toBeNull(); // incomplete: removed without a prompt
    expect(latest!.exercises[0].sets.map((x) => x.id)).toEqual(['w1']);
  });

  it('never repeats a set number after a set is deleted', async () => {
    await mount(makeSession());
    await click(byLabel('Delete set 3'));
    await click(btn('Add Set')[0]);
    const nums = latest!.exercises[0].sets.map((x) => x.setNumber);
    expect(new Set(nums).size).toBe(nums.length);
  });
});

describe('previous performance and RIR', () => {
  const past = (status: WorkoutSession['status'], sets: LoggedSet[], date = '2026-10-20'): WorkoutSession => ({
    id: `past-${status}-${date}`, dayName: 'x', date, startTime: OLD, endTime: OLD, status,
    exercises: [{ id: 'p', name: 'Barbell Bench Press', muscleGroup: 'chest', equipment: 'barbell', repRange: '6-8', targetRir: 2, restSeconds: 120, sets }]
  });

  it('shows the real previous sets compactly with a readable date', async () => {
    db.addOrUpdateSession(past('completed', [mk('h1', 1, 'working', 75, 8, true), mk('h2', 2, 'working', 72.5, 7, true)]));
    await mount(makeSession());
    expect(text()).toContain('Last session (');
    expect(text()).toContain('75 × 8, 72.5 × 7 kg');
  });

  it('shows the first-time message, not zeros, when there is no history', async () => {
    await mount(makeSession());
    expect(text()).toContain('First logged session for this movement');
    expect(text()).not.toContain('Last session');
  });

  it('does not use an abandoned session as previous performance', async () => {
    db.addOrUpdateSession(past('abandoned', [mk('h1', 1, 'working', 120, 5, true)]));
    await mount(makeSession());
    expect(text()).toContain('First logged session for this movement');
    expect(text()).not.toContain('120 ×');
    expect(text()).not.toContain('120 kg');
  });

  it('does not show "0 kg × [] reps" when the last session only had warm-ups', async () => {
    db.addOrUpdateSession(past('completed', [mk('h1', 1, 'warmup', 40, 10, true)]));
    await mount(makeSession());
    expect(text()).toContain('First logged session for this movement');
    expect(text()).not.toContain('Last session');
  });

  it('says no weight was logged instead of showing 0 and offers no weight shortcut', async () => {
    db.addOrUpdateSession(past('completed', [mk('h1', 1, 'working', 0, 12, true)]));
    await mount(makeSession());
    expect(text()).toContain('no weight logged');
    expect(btn('Use 0 kg')).toHaveLength(0);
  });

  it('explains RIR and shows the exercise target RIR without changing it', async () => {
    const s = makeSession();
    s.exercises[0].targetRir = 3;
    await mount(s);
    expect(text()).toContain('What does RIR mean?');
    expect(text()).toContain('RIR 0:');
    expect(text()).toContain('RIR 1:');
    expect(text()).toContain('RIR 2:');
    expect(text()).toContain('Higher RIR:');
    expect(text()).toContain('your own estimate, not a measured value');
    expect(text()).toContain('Target for this exercise: 3 RIR.');
    expect(latest!.exercises[0].targetRir).toBe(3);
  });
});
