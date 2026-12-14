/**
 * U6-D Phase 4 Stage 2 Correction 1: an unsaved Mirror report survives in-app navigation until the person decides.
 * Real AppShell, tab history, navigation bars, container, report, Modal, browser history and localStorage. Only the camera
 * screens, camera, pose model, sync state and premium flag are replaced. jsdom history is not a phone's Back button.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  live: null as null | { onSetCompleted: (s: unknown) => void; isHeld?: boolean },
  cal: null as null | { onReadyToStart: (f: 'user') => void },
  locked: false,
  dataVersion: 0,
}));

vi.mock('./components/common/RestTimer', async (orig) => ({ ...(await orig<object>()), playTimerChime: () => {} }));
vi.mock('./components/workoutMirror/LiveMirrorView', () => ({
  LiveMirrorView: (props: NonNullable<typeof h.live>) => {
    h.live = props;
    return <div data-testid="live" />;
  },
}));
vi.mock('./components/workoutMirror/PreWorkoutCalibration', () => ({
  PreWorkoutCalibration: (props: NonNullable<typeof h.cal>) => {
    h.cal = props;
    return <div data-testid="calibration" />;
  },
}));
vi.mock('./services/camera', () => ({ CameraController: class { stop() {} } }));
vi.mock('./services/workoutMirror/mirrorPoseService', () => ({ mirrorPoseService: { dispose: () => {} } }));
vi.mock('./context/EntitlementContext', async (orig) => ({
  ...(await orig<object>()),
  usePremiumAccess: () => ({ locked: h.locked }),
}));
vi.mock('./sync/SyncProvider', async (orig) => ({
  ...(await orig<object>()),
  useSync: () => ({ enabled: false, state: { dataVersion: h.dataVersion } }),
}));

import { AppShell } from './App';
import { db, DEFAULT_PROFILE } from './storage/db';
import { ThemeProvider } from './context/ThemeContext';
import { EntitlementProvider } from './context/EntitlementContext';
import { __resetOverlayHistory } from './lib/overlayHistory';
import { hashForTab } from './lib/navHistory';
import { getMirrorSessions } from './services/workoutMirror/mirrorStorage';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
const norm = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const app = () => (
  <ThemeProvider>
    <EntitlementProvider userId="u1" fetchStatus={async () => { throw new Error('offline'); }}>
      <AppShell />
    </EntitlementProvider>
  </ThemeProvider>
);
const render = async () => { await act(async () => root.render(app())); await tick(); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => (el as HTMLElement).click()); await tick(); };
const nav = (label: string) =>
  Array.from(host.querySelectorAll('nav.lg\\:hidden button')).find((b) => norm(b).startsWith(label));
const button = (label: string, scope: ParentNode = host) =>
  Array.from(scope.querySelectorAll('button')).find((b) => norm(b) === label);
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const dialogs = () => document.querySelectorAll('[role="dialog"]').length;
const back = async () => { await act(async () => window.history.back()); await tick(); };
const forward = async () => { await act(async () => window.history.forward()); await tick(); };
const reportOpen = () => norm(host).includes('Not saved yet');
const hash = () => window.location.hash;
const MIRROR = hashForTab('mirror');
const TRAIN = hashForTab('workouts');

const set = { setNumber: 1, detectedReps: 3, userAdjustedReps: 1, finalReps: 4, activeDurationSec: 20, averageFormScore: 90, reps: [], observationsSummary: {} };

/** Today -> Train -> Mirror, then pick Squat (calibration screen). History: today, train, mirror. */
async function openMirror() {
  await render();
  await press(nav('Train'));
  await press(Array.from(host.querySelectorAll('button')).find((b) => /mirror/i.test(norm(b))));
  expect(hash()).toBe(MIRROR);
  await press(button('Launch Mirror'));
  expect(h.cal).not.toBeNull();
}
async function toReport() {
  await openMirror();
  await act(async () => h.cal!.onReadyToStart('user'));
  await act(async () => h.live!.onSetCompleted(set));
  expect(reportOpen()).toBe(true);
}

beforeEach(() => {
  __resetOverlayHistory();
  h.live = null;
  h.cal = null;
  h.locked = false;
  h.dataVersion = 0;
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

describe('unsaved Mirror report and in-app navigation', () => {
  it('with no completed sets, tab change and Back are immediate', async () => {
    await openMirror();
    await back();
    expect(hash()).toBe(TRAIN);
    expect(dialog()).toBeNull();
    await forward();
    await press(nav('Today'));
    expect(hash()).toBe(hashForTab('home'));
    expect(dialog()).toBeNull();
  });

  it('tab change asks BEFORE leaving; Stay keeps the same report and adds no history', async () => {
    await toReport();
    const before = norm(host.querySelector('#main-content'));
    const length = window.history.length;
    await press(nav('Today'));
    expect(dialog()).toBeTruthy();
    expect(hash()).toBe(MIRROR);
    expect(reportOpen()).toBe(true);
    await press(button('Stay', dialog()!));
    expect(dialog()).toBeNull();
    expect(norm(host.querySelector('#main-content'))).toBe(before);
    expect(window.history.length).toBe(length);
    expect(getMirrorSessions()).toHaveLength(0);
    // Still guarded the next time.
    await press(nav('Today'));
    expect(dialog()).toBeTruthy();
  });

  it('confirming a tab change discards, then completes that navigation once', async () => {
    await toReport();
    await press(nav('Today'));
    const push = vi.spyOn(window.history, 'pushState');
    const confirm = button('Discard report and leave', dialog()!)!;
    await act(async () => { confirm.click(); confirm.click(); });
    await tick();
    expect(push).toHaveBeenCalledTimes(1);
    expect(hash()).toBe(hashForTab('home'));
    expect(dialog()).toBeNull();
    expect(getMirrorSessions()).toHaveLength(0);
    await back();
    expect(hash()).toBe(MIRROR);
    expect(reportOpen()).toBe(false);
  });

  it('browser Back keeps the report on screen; Stay (repeatedly) preserves it and the history', async () => {
    await toReport();
    const length = window.history.length;
    for (let i = 0; i < 2; i++) {
      await back();
      expect(dialog()).toBeTruthy();
      expect(hash()).toBe(MIRROR);
      expect(reportOpen()).toBe(true);
      await press(button('Stay', dialog()!));
      expect(window.history.length).toBe(length);
    }
    await back();
    await back(); // Back again while the question is open
    expect(dialogs()).toBe(1);
    expect(reportOpen()).toBe(true);
  });

  it('browser Back then discard lands on the previous destination with a single traversal', async () => {
    await toReport();
    await back();
    const goBack = vi.spyOn(window.history, 'back');
    const confirm = button('Discard report and leave', dialog()!)!;
    await act(async () => { confirm.click(); confirm.click(); });
    await tick();
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(hash()).toBe(TRAIN);
    expect(dialog()).toBeNull();
    goBack.mockRestore();
    await back();
    expect(hash()).toBe(hashForTab('home'));
  });

  it('a typed or linked hash change is held too', async () => {
    await toReport();
    await act(async () => { window.location.hash = hashForTab('nutrition'); });
    await tick();
    expect(dialog()).toBeTruthy();
    expect(hash()).toBe(MIRROR);
    expect(reportOpen()).toBe(true);
    await press(button('Discard report and leave', dialog()!));
    expect(hash()).toBe(hashForTab('nutrition'));
  });

  it('the More sheet route is guarded, and Escape means stay', async () => {
    await toReport();
    await press(nav('More'));
    await press(Array.from(dialog()!.querySelectorAll('button')).find((b) => norm(b).startsWith('Settings')));
    expect(dialogs()).toBe(1);
    expect(norm(dialog())).toContain('Leave without saving?');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await tick();
    expect(dialog()).toBeNull();
    expect(hash()).toBe(MIRROR);
    expect(reportOpen()).toBe(true);
  });

  it('after Save there is no prompt', async () => {
    await toReport();
    await press(button('Save form report'));
    expect(getMirrorSessions()).toHaveLength(1);
    await press(nav('Today'));
    expect(dialog()).toBeNull();
    expect(hash()).toBe(hashForTab('home'));
  });

  it('a failed Save stays guarded', async () => {
    await toReport();
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    await press(button('Save form report'));
    spy.mockRestore();
    await press(nav('Today'));
    expect(dialog()).toBeTruthy();
    expect(reportOpen()).toBe(true);
  });

  it('a navigation request during a further live set holds that view', async () => {
    await toReport();
    await press(button('Another set'));
    await act(async () => h.cal!.onReadyToStart('user'));
    expect(h.live!.isHeld).toBe(false);
    await back();
    expect(h.live!.isHeld).toBe(true);
    await press(button('Stay', dialog()!));
    expect(h.live!.isHeld).toBe(false);
  });

  it('a cloud-sync download does not remount the screen under an unsaved report', async () => {
    await toReport();
    h.dataVersion = 1;
    await render();
    expect(reportOpen()).toBe(true);
  });

  it('access ending waits for the report to be saved, then leaves the premium screen', async () => {
    await toReport();
    h.locked = true;
    await render();
    expect(hash()).toBe(MIRROR);
    expect(reportOpen()).toBe(true);
    await press(button('Save form report'));
    expect(getMirrorSessions()).toHaveLength(1);
    expect(hash()).toBe(hashForTab('home'));
  });
});
