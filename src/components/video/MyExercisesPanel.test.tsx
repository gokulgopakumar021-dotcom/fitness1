import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../posture/ExercisePostureModal', () => ({
  ExercisePostureModal: (p: { exerciseName: string; isOpen: boolean }) =>
    p.isOpen ? <div role="dialog">Guide: {p.exerciseName}</div> : null
}));
vi.mock('../../storage/db', () => ({ db: { getPlans: vi.fn(), getSessions: vi.fn(), isDemoModeActive: vi.fn() } }));

import { db } from '../../storage/db';
import { MyExercisesPanel } from './MyExercisesPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ex = (name: string, muscleGroup: string, equipment: string, sets: Array<[number, number]> = []) => ({
  id: name, name, muscleGroup, equipment, repRange: '8-12', targetRir: 2, restSeconds: 90,
  sets: sets.map(([weight, reps], i) => ({ id: `${name}${i}`, weight, reps, setNumber: i + 1, type: 'working', completed: true, timestamp: '2026-11-01T10:00:00Z' }))
});
const plans = [{ id: 'p', name: 'P', days: [{ id: 'd', name: 'D', exercises: [ex('Bench Press', 'chest', 'barbell'), ex('Goblet Squat', 'quads', 'dumbbell')] }] }];
const session = (id: string, isDemo: boolean, name: string, w: number) => ({
  id, date: '2026-11-01', status: 'completed', isDemo, exercises: [ex(name, 'chest', 'barbell', [[w, 8]])]
});

let root: Root; let host: HTMLElement;
const mount = () => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); act(() => root.render(<MyExercisesPanel />)); };
const setInput = (el: HTMLInputElement, v: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => { set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); });
};
beforeEach(() => {
  vi.mocked(db.getPlans).mockReturnValue(plans as never);
  vi.mocked(db.isDemoModeActive).mockReturnValue(false);
  vi.mocked(db.getSessions).mockReturnValue([session('s1', false, 'Bench Press', 80), session('s2', true, 'Bench Press', 999)] as never);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('MyExercisesPanel', () => {
  it('lists each exercise once, with last real performance and no demo values', () => {
    mount();
    expect(host.querySelectorAll('li')).toHaveLength(2);
    expect(host.textContent).toContain('80');
    expect(host.textContent).not.toContain('999');
    expect(host.textContent).toContain('Not logged yet');
  });
  it('searches case-insensitively and filters by muscle and equipment', () => {
    mount();
    setInput(host.querySelector('input[type="search"]') as HTMLInputElement, '  BENCH ');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    setInput(host.querySelector('input[type="search"]') as HTMLInputElement, '');
    const [muscle, equip] = host.querySelectorAll('select');
    act(() => { muscle.value = 'quads'; muscle.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(host.querySelector('li')!.textContent).toContain('Goblet Squat');
    act(() => { equip.value = 'barbell'; equip.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(host.textContent).toContain('No exercises match');
  });
  it('opens the form guide for the chosen exercise', () => {
    mount();
    act(() => (host.querySelector('[aria-label="Form guide for Bench Press"]') as HTMLElement).click());
    expect(host.querySelector('[role="dialog"]')!.textContent).toContain('Bench Press');
  });
  it('explains what to do when there are no exercises', () => {
    vi.mocked(db.getPlans).mockReturnValue([] as never);
    vi.mocked(db.getSessions).mockReturnValue([] as never);
    mount();
    expect(host.textContent).toContain('Create a routine or finish a workout');
  });
});
