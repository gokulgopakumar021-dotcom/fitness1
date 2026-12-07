import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../common/RestTimer', async (orig) => {
  const real = await orig<typeof import('../common/RestTimer')>();
  return { ...real, playTimerChime: () => {} };
});

import { WorkoutSessionTracker } from './WorkoutSessionTracker';
import { BluetoothGadgetProvider } from '../../context/BluetoothGadgetContext';
import { db, DEFAULT_PROFILE } from '../../storage/db';
import type { LoggedSet, WorkoutSession } from '../../types';
import { sessionDayKey } from '../../utils/localDate';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ts = () => new Date().toISOString();
const set = (id: string, n: number, type: 'working' | 'warmup', weight: number, reps: number, completed: boolean): LoggedSet => ({
  id, setNumber: n, type, weight, reps, rir: 2, completed, timestamp: ts()
});

const makeSession = (over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: 's1',
  dayName: 'Push A',
  date: '2026-10-29',
  startTime: new Date(Date.now() - 23 * 60000).toISOString(),
  status: 'in_progress',
  exercises: [
    {
      id: 'e1',
      name: 'Barbell Bench Press',
      muscleGroup: 'chest',
      equipment: 'barbell',
      repRange: '6-8',
      targetRir: 2,
      restSeconds: 120,
      notes: 'Pause on chest',
      sets: [
        set('a0', 1, 'warmup', 40, 10, true),
        set('a1', 2, 'working', 80, 8, true),
        set('a2', 3, 'working', 80, 8, true),
        set('a3', 4, 'working', 80, 0, false)
      ]
    },
    {
      id: 'e2',
      name: 'Rope Triceps Pushdown',
      muscleGroup: 'triceps',
      equipment: 'cable',
      repRange: '10-15',
      targetRir: 2,
      restSeconds: 60,
      sets: [set('b1', 1, 'working', 0, 0, false)]
    }
  ],
  ...over
});

let latest: WorkoutSession | null = null;
let initial: WorkoutSession | null = null;
const Harness: React.FC = () => {
  const [s, setS] = React.useState<WorkoutSession | null>(initial);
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
const mount = async (session: WorkoutSession | null) => {
  initial = session;
  if (session) db.saveActiveSession(session);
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
const type = async (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
};
const dialog = () => container.querySelector('[role="dialog"]') as HTMLElement | null;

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


// U6-B correction 1: resetting or resuming the workout clock re-anchors startTime, which must not move the
// session's calendar day. Asia/Kolkata (UTC+5:30); only Date is faked so React timers keep working.
const ORIGINAL_TZ = process.env.TZ;
const START = '2026-12-06T18:20:00.000Z'; // 23:50 IST on 6 Dec
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const clock = () => byLabel('Elapsed workout time').textContent;

beforeEach(() => {
  process.env.TZ = 'Asia/Kolkata';
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-12-06T18:40:00.000Z'); // 00:10 IST on 7 Dec
});
afterEach(() => {
  vi.useRealTimers();
  if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;
});

const resetClock = async () => {
  await click(byLabel('Reset workout clock'));
  await click(btn('Reset to 00:00')[0]);
};

describe('timer reset keeps the session day', () => {
  it('starts before midnight, resets after midnight: clock shows 00:00 and the day stays 6 Dec', async () => {
    await mount(makeSession({ date: '2026-12-06', startTime: START }));
    expect(sessionDayKey(latest!)).toBe('2026-12-06');
    await resetClock();
    expect(latest!.startTime).toBe('2026-12-06T18:40:00.000Z'); // clock anchor moved to now
    expect(latest!.originalStartTime).toBe(START);
    expect(clock()).toBe('00:00');
    expect(sessionDayKey(latest!)).toBe('2026-12-06'); // would have been 7 Dec without originalStartTime
    expect(db.getActiveSession()!.originalStartTime).toBe(START);
  });

  it('repeated resets keep the very first start', async () => {
    await mount(makeSession({ date: '2026-12-06', startTime: START }));
    await resetClock();
    at('2026-12-06T19:10:00.000Z');
    await resetClock();
    at('2026-12-06T20:00:00.000Z');
    await resetClock();
    expect(latest!.originalStartTime).toBe(START);
    expect(latest!.startTime).toBe('2026-12-06T20:00:00.000Z');
    expect(sessionDayKey(latest!)).toBe('2026-12-06');
    expect(clock()).toBe('00:00');
  });

  it('pause and resume after a reset keep working and keep the day', async () => {
    await mount(makeSession({ date: '2026-12-06', startTime: START }));
    await resetClock();
    at('2026-12-06T18:45:00.000Z'); // 5 minutes later
    await click(btn('Pause')[0]);
    expect(latest!.isPaused).toBe(true);
    const frozen = latest!.pausedElapsedSeconds ?? 0;
    at('2026-12-06T19:30:00.000Z'); // paused for a long time, now well past midnight
    await click(btn('Resume')[0]);
    expect(latest!.isPaused).toBe(false);
    expect(new Date(latest!.startTime).getTime()).toBe(new Date('2026-12-06T19:30:00.000Z').getTime() - frozen * 1000);
    expect(latest!.originalStartTime).toBe(START);
    expect(sessionDayKey(latest!)).toBe('2026-12-06');
  });

  it('resume alone (no reset) also keeps the day when the pause spans midnight', async () => {
    at('2026-12-06T18:25:00.000Z');
    await mount(makeSession({ date: '2026-12-06', startTime: START }));
    await click(btn('Pause')[0]);
    at('2026-12-06T19:00:00.000Z'); // 00:30 IST
    await click(btn('Resume')[0]);
    expect(latest!.originalStartTime).toBe(START);
    expect(sessionDayKey(latest!)).toBe('2026-12-06');
  });

  it('finishing after a reset saves the session on its original day, with a real end time', async () => {
    await mount(makeSession({ date: '2026-12-06', startTime: START }));
    await resetClock();
    at('2026-12-06T19:00:00.000Z');
    await click(btn('Finish Session')[0]);
    await click(btn('Confirm & Save')[0]);
    const saved = db.getSessions().find((s) => s.id === 's1')!;
    expect(saved.status).toBe('completed');
    expect(saved.endTime).toBe('2026-12-06T19:00:00.000Z');
    expect(saved.originalStartTime).toBe(START);
    expect(sessionDayKey(saved)).toBe('2026-12-06');
    expect(saved.date).toBe('2026-12-06'); // stored date untouched
  });

  it('a session that was never reset does not get an originalStartTime and keeps its local day', async () => {
    await mount(makeSession({ date: '2026-12-06', startTime: '2026-12-06T20:00:00.000Z' })); // 01:30 IST on the 7th
    expect(latest!.originalStartTime).toBeUndefined();
    expect(sessionDayKey(latest!)).toBe('2026-12-07'); // legacy UTC-stamped date still resolves to its local day
  });
});
