import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBackToClose, useTabHistory } from './useTabHistory';
import { __resetOverlayHistory } from '../lib/overlayHistory';
import type { NavTab } from '../components/layout/Navbar';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let api: { tab: NavTab; goTo: (t: NavTab, o?: { replace?: boolean }) => void };
let canEnter: (t: NavTab) => boolean;
let sheetOpen = false;
let setSheet: (v: boolean) => void;

const Harness: React.FC = () => {
  const [tab, goTo] = useTabHistory('home', (t) => canEnter(t));
  const [open, setOpen] = React.useState(false);
  useBackToClose(open, () => setOpen(false));
  api = { tab, goTo };
  sheetOpen = open;
  setSheet = setOpen;
  return <div data-tab={tab}>{tab}</div>;
};

const wait = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const back = async () => { await act(async () => { window.history.back(); await new Promise((r) => setTimeout(r, 40)); }); };
const forward = async () => { await act(async () => { window.history.forward(); await new Promise((r) => setTimeout(r, 40)); }); };
const mount = async () => { await act(async () => root.render(<Harness />)); await wait(); };
const go = async (t: NavTab) => { await act(async () => api.goTo(t)); };

beforeEach(() => {
  __resetOverlayHistory();
  canEnter = () => true;
  window.history.replaceState(null, '', '/');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.history.replaceState(null, '', '/');
});

describe('tab history', () => {
  it('starts on the tab named by the hash, and on Today when there is none (writing #today without adding history)', async () => {
    window.history.replaceState(null, '', '/#coach');
    await mount();
    expect(api.tab).toBe('trainer');
    await act(async () => root.unmount());
    root = createRoot(container);
    window.history.replaceState(null, '', '/');
    const before = window.history.length;
    await mount();
    expect(api.tab).toBe('home');
    expect(window.location.hash).toBe('#today');
    expect(window.history.length).toBe(before);
  });

  it('selecting a destination adds a history entry, and the URL follows the tab', async () => {
    await mount();
    const before = window.history.length;
    await go('workouts');
    expect(window.location.hash).toBe('#train');
    expect(window.history.length).toBe(before + 1);
    await go('progression');
    expect(window.location.hash).toBe('#strength');
    expect(api.tab).toBe('progression');
  });

  it('selecting the active tab again does not add a duplicate entry', async () => {
    await mount();
    await go('nutrition');
    const length = window.history.length;
    await go('nutrition');
    await go('nutrition');
    expect(window.history.length).toBe(length);
  });

  it('Back returns to the previous destination and Forward restores the next one', async () => {
    await mount();
    await go('workouts');
    await go('nutrition');
    await back();
    expect(api.tab).toBe('workouts');
    expect(window.location.hash).toBe('#train');
    await back();
    expect(api.tab).toBe('home');
    await forward();
    expect(api.tab).toBe('workouts');
    await forward();
    expect(api.tab).toBe('nutrition');
  });

  it('a hash that is not a tab (the skip link, an unknown value) never changes the screen', async () => {
    await mount();
    await go('body');
    await act(async () => { window.location.hash = '#main-content'; await new Promise((r) => setTimeout(r, 40)); });
    expect(api.tab).toBe('body');
  });

  it('Back into a tab the caller refuses (a locked premium tab) keeps the screen and puts the URL back', async () => {
    await mount();
    await go('trainer');
    await go('workouts');
    canEnter = (t) => t !== 'trainer';
    await back();
    expect(api.tab).toBe('workouts');
    expect(window.location.hash).toBe('#train');
  });

  it('leaves an authentication hash alone on load (it is never rewritten to a tab hash)', async () => {
    window.history.replaceState(null, '', '/#access_token=abc&type=recovery');
    await mount();
    expect(window.location.hash).toBe('#access_token=abc&type=recovery');
    expect(api.tab).toBe('home');
  });
});

describe('sheets and Back', () => {
  it('Back closes an open sheet and does not change the screen', async () => {
    await mount();
    await go('workouts');
    await act(async () => setSheet(true));
    expect(sheetOpen).toBe(true);
    await back();
    expect(sheetOpen).toBe(false);
    expect(api.tab).toBe('workouts');
    // and one more Back now moves to the previous destination
    await back();
    expect(api.tab).toBe('home');
  });

  it('closing a sheet any other way leaves history exactly as it was', async () => {
    await mount();
    await go('workouts');
    const hash = window.location.hash;
    await act(async () => setSheet(true));
    await act(async () => setSheet(false));
    await wait(50);
    expect(window.location.hash).toBe(hash);
    await back();
    expect(api.tab).toBe('home'); // one Back moved one destination: no stray sheet entry was left
  });

  it('choosing a destination from an open sheet replaces the sheet entry, so Back returns to where the person was', async () => {
    await mount();
    await go('workouts');
    await act(async () => setSheet(true));
    await act(async () => { setSheet(false); api.goTo('trainer'); });
    await wait(50);
    expect(api.tab).toBe('trainer');
    expect(window.location.hash).toBe('#coach');
    await back();
    expect(api.tab).toBe('workouts');
  });

  it('handing over from one sheet to another keeps a single entry', async () => {
    await mount();
    await go('workouts');
    await act(async () => setSheet(true));
    await act(async () => setSheet(false));
    await act(async () => setSheet(true));
    await wait(50);
    expect(sheetOpen).toBe(true);
    await back();
    expect(sheetOpen).toBe(false);
    expect(api.tab).toBe('workouts');
  });
});
