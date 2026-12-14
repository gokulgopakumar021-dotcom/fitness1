/**
 * U6-D Phase 4 Stage 2 Correction 2: a cloud-sync view refresh waits for an unsaved Mirror report, then happens.
 * Real AppShell, SyncProvider, sync controller, tab history, Mirror container, report and localStorage. Only the sync
 * engine (what a download returns), sign-in, camera screens, camera and pose model are replaced.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  live: null as null | { onSetCompleted: (s: unknown) => void },
  cal: null as null | { onReadyToStart: (f: 'user') => void },
  pulled: 0,
  unmounts: 0,
}));

vi.mock('./components/common/RestTimer', async (orig) => ({ ...(await orig<object>()), playTimerChime: () => {} }));
vi.mock('./components/workoutMirror/LiveMirrorView', () => ({
  LiveMirrorView: (props: NonNullable<typeof h.live>) => {
    h.live = props;
    return <div />;
  },
}));
vi.mock('./components/workoutMirror/PreWorkoutCalibration', () => ({
  PreWorkoutCalibration: (props: NonNullable<typeof h.cal>) => {
    h.cal = props;
    return <div />;
  },
}));
vi.mock('./services/camera', () => ({ CameraController: class { stop() {} } }));
// The container disposes the pose model when it unmounts, so this counts Mirror unmounts.
vi.mock('./services/workoutMirror/mirrorPoseService', () => ({ mirrorPoseService: { dispose: () => { h.unmounts += 1; } } }));
vi.mock('./context/AuthContext', async (orig) => {
  const auth = { status: 'authenticated', user: { id: 'u1', email: 'u1@example.com' } };
  return { ...(await orig<object>()), useAuth: () => auth };
});
vi.mock('./lib/supabase', async (orig) => ({ ...(await orig<object>()), getSupabase: () => ({}) }));
vi.mock('./sync/remoteAdapter', () => ({ createSupabaseRemote: () => ({}) }));
vi.mock('./sync/syncEngine', () => ({
  createSyncEngine: () => ({
    syncOnce: async () => {
      const pulled = h.pulled;
      h.pulled = 0;
      return { ok: true, pulled, pushed: 0, conflicts: 0, pending: 0 };
    },
    reconcileLocal: () => 0,
    pendingCount: () => 0,
    getMeta: () => ({ lastSyncAt: '2026-01-01T00:00:00.000Z' }),
  }),
}));

import { AppShell } from './App';
import { db, DEFAULT_PROFILE } from './storage/db';
import { ThemeProvider } from './context/ThemeContext';
import { EntitlementProvider } from './context/EntitlementContext';
import { SyncProvider } from './sync/SyncProvider';
import { __resetOverlayHistory } from './lib/overlayHistory';
import { hashForTab } from './lib/navHistory';
import { getMirrorSessions } from './services/workoutMirror/mirrorStorage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
const norm = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => (el as HTMLElement).click()); await tick(); };
const nav = (label: string) => Array.from(host.querySelectorAll('nav.lg\\:hidden button')).find((b) => norm(b).startsWith(label));
const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => norm(b) === label);
const screen = () => host.querySelector('#main-content')!.firstElementChild!;
/** The key React holds for the views' wrapper, i.e. the sync version the screen was last refreshed with. */
const viewKey = () => {
  const node = screen() as unknown as Record<string, unknown>;
  let fiber = node[Object.keys(node).find((k) => k.startsWith('__reactFiber$'))!] as { key: string | null; return: unknown } | null;
  while (fiber && fiber.key === null) fiber = fiber.return as typeof fiber;
  return fiber?.key;
};
/** One sync cycle that downloads changes, driven through the real controller. */
const download = async () => {
  h.pulled = 1;
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await tick();
};
const reportOpen = () => norm(host).includes('Not saved yet');
const set = { setNumber: 1, detectedReps: 3, userAdjustedReps: 1, finalReps: 4, activeDurationSec: 20, averageFormScore: 90, reps: [], observationsSummary: {} };

async function mount() {
  await act(async () =>
    root.render(
      <ThemeProvider>
        <SyncProvider>
          <EntitlementProvider userId="u1" fetchStatus={async () => { throw new Error('offline'); }}>
            <AppShell />
          </EntitlementProvider>
        </SyncProvider>
      </ThemeProvider>
    )
  );
  await tick();
}
async function toReport() {
  await mount();
  await press(nav('Train'));
  await press(Array.from(host.querySelectorAll('button')).find((b) => /mirror/i.test(norm(b))));
  await press(button('Launch Mirror'));
  await act(async () => h.cal!.onReadyToStart('user'));
  await act(async () => h.live!.onSetCompleted(set));
  expect(reportOpen()).toBe(true);
  h.unmounts = 0;
}

beforeEach(() => {
  __resetOverlayHistory();
  h.pulled = 0;
  h.unmounts = 0;
  localStorage.clear();
  db.saveProfile({ ...DEFAULT_PROFILE, setupSkippedAt: '2026-01-01T00:00:00.000Z' });
  window.history.replaceState(null, '', '/');
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

describe('cloud-sync refresh and an unsaved Mirror report', () => {
  it('does not remount while the report is unsaved', async () => {
    await toReport();
    const before = screen();
    const text = norm(before);
    await download();
    expect(screen()).toBe(before);
    expect(norm(screen())).toBe(text);
    expect(viewKey()).toBe('0');
    expect(h.unmounts).toBe(0);
  });

  it('applies the deferred version once after Save', async () => {
    await toReport();
    await download();
    await press(button('Save form report'));
    expect(getMirrorSessions()).toHaveLength(1);
    expect(viewKey()).toBe('1');
    expect(h.unmounts).toBe(1);
  });

  it('applies it after the report is discarded in place', async () => {
    await toReport();
    await download();
    await press(button('Discard Session'));
    await press(button('Discard report'));
    expect(viewKey()).toBe('1');
    expect(h.unmounts).toBe(1);
    expect(getMirrorSessions()).toHaveLength(0);
  });

  it('applies it when discarding to navigate by tab, and lands on that tab', async () => {
    await toReport();
    await download();
    await press(nav('Today'));
    await press(button('Discard report and leave'));
    expect(window.location.hash).toBe(hashForTab('home'));
    expect(viewKey()).toBe('1');
  });

  it('applies it when discarding to navigate with Back, and lands there', async () => {
    await toReport();
    await download();
    await act(async () => window.history.back());
    await tick();
    expect(viewKey()).toBe('0');
    await press(button('Discard report and leave'));
    expect(window.location.hash).toBe(hashForTab('workouts'));
    expect(viewKey()).toBe('1');
  });

  it('applies only the latest of several deferred versions, once', async () => {
    await toReport();
    await download();
    await download();
    await download();
    expect(h.unmounts).toBe(0);
    await press(button('Save form report'));
    expect(viewKey()).toBe('3');
    expect(h.unmounts).toBe(1);
    await press(nav('Today'));
    expect(viewKey()).toBe('3');
  });

  it.each(['Save', 'Discard'])('%s without any sync update causes no remount', async (how) => {
    await toReport();
    const before = screen();
    if (how === 'Save') await press(button('Save form report'));
    else {
      await press(button('Discard Session'));
      await press(button('Discard report'));
    }
    expect(viewKey()).toBe('0');
    expect(h.unmounts).toBe(0);
    expect(screen()).toBe(before);
  });

  it('after an applied refresh, a later report without a sync update is not remounted again', async () => {
    await toReport();
    await download();
    await press(button('Save form report'));
    await press(button('Launch Mirror'));
    await act(async () => h.cal!.onReadyToStart('user'));
    await act(async () => h.live!.onSetCompleted(set));
    h.unmounts = 0;
    await press(button('Save form report'));
    expect(h.unmounts).toBe(0);
  });

  it('without a report, a download refreshes the screen immediately', async () => {
    await mount();
    const before = screen();
    await download();
    expect(viewKey()).toBe('1');
    expect(screen()).not.toBe(before);
  });

  it('still never remounts the workout screen mid-workout', async () => {
    db.saveActiveSession({ id: 's1', name: 'Legs', date: '2026-01-01', startTime: new Date().toISOString(), status: 'active', exercises: [] } as never);
    await mount();
    await press(nav('Train'));
    const before = screen();
    await download();
    expect(screen()).toBe(before);
    expect(viewKey()).toBe('0');
  });
});
