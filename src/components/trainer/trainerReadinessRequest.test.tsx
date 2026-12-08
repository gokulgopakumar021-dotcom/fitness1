import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiTrainerView } from './AiTrainerView';
import { FloatingTrainerWidget } from './FloatingTrainerWidget';
import { DEFAULT_PROFILE, db } from '../../storage/db';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { parseCoachReadiness } from '../../utils/adaptiveCoach/coachReadiness';
import type { WorkoutSession } from '../../types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** U6-C R2 Phase 2: both Coach Iron chat clients send the R1 readiness for the stored sessions. */
let container: HTMLDivElement;
let root: Root;
let bodies: any[] = [];
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (el: Element | undefined | null) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await flush(); };

const dayOffset = (n: number): Date => { const d = new Date(); d.setHours(10, 0, 0, 0); d.setDate(d.getDate() - n); return d; };
const real = (id: string, n: number): WorkoutSession => {
  const start = dayOffset(n);
  return {
    id, dayName: 'Push', date: start.toISOString().slice(0, 10), startTime: start.toISOString(), status: 'completed',
    exercises: [{ id: `e-${id}`, name: 'Barbell Bench Press', muscleGroup: 'Chest', equipment: 'barbell', repRange: '8-12', targetRir: 2, restSeconds: 90,
      sets: [1, 2, 3].map((i) => ({ id: `${id}-${i}`, setNumber: i, type: 'working' as const, weight: 60, reps: 10, completed: true, timestamp: '' })) }]
  };
};

const renderTrainer = async () => {
  await act(async () => {
    root.render(<BluetoothGadgetProvider profile={DEFAULT_PROFILE}><AiTrainerView profile={DEFAULT_PROFILE} activeSession={null} onNavigate={vi.fn()} onProfileUpdated={vi.fn()} /></BluetoothGadgetProvider>);
  });
  await click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Optimal rest time for double progression?'));
};
const renderWidget = async () => {
  await act(async () => {
    root.render(<BluetoothGadgetProvider profile={DEFAULT_PROFILE}><FloatingTrainerWidget currentTab="home" onNavigate={vi.fn()} activeSession={null} profile={DEFAULT_PROFILE} /></BluetoothGadgetProvider>);
  });
  await click(container.querySelector('button[aria-label="Ask Coach Iron"]'));
  await click(Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Form check cue'));
};

beforeEach(() => {
  localStorage.clear();
  bodies = [];
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (init?.body) bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ success: true, reply: 'ok' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  act(() => root.unmount());
  container.remove();
});

describe.each([['Coach Iron chat view', renderTrainer], ['Coach quick-assist widget', renderWidget]])('%s sends R1 readiness', (_name, render) => {
  it('with no stored workouts: insufficient data, not available', async () => {
    await render();
    const body = bodies.find((b) => 'userMessage' in b);
    expect(body.recovery).toBeUndefined();
    expect(body.readiness).toMatchObject({ available: false, status: 'insufficient_data', signals: [] });
    expect(parseCoachReadiness(body.readiness)).not.toBeNull();
  });

  it('with three consecutive recent real training days: the R1 signal, valid for the server parser', async () => {
    for (const [i, n] of [[0, 'a'], [1, 'b'], [2, 'c']] as const) db.addOrUpdateSession(real(n, i));
    await render();
    const body = bodies.find((b) => 'userMessage' in b);
    expect(body.readiness).toMatchObject({ available: true, status: 'one_thing_to_watch', consecutiveTrainingDays: 3 });
    expect(body.readiness.signals.map((s: { id: string }) => s.id)).toEqual(['consecutive_training_days']);
    expect(parseCoachReadiness(body.readiness)).not.toBeNull();
  });

  it('demo-only sessions do not make readiness available', async () => {
    db.addOrUpdateSession({ ...real('d1', 0), isDemo: true });
    db.addOrUpdateSession({ ...real('d2', 1), isDemo: true });
    await render();
    expect(bodies.find((b) => 'userMessage' in b).readiness.available).toBe(false);
  });

  it('when sessions cannot be read the client sends no readiness (the server then says "not evaluated")', async () => {
    vi.spyOn(db, 'getSessions').mockImplementation(() => { throw new Error('storage unavailable'); });
    await render();
    const body = bodies.find((b) => 'userMessage' in b);
    expect(body.readiness ?? null).toBeNull();
    expect(body.userMessage).toBeTruthy(); // the chat request itself still goes out
  });
});
