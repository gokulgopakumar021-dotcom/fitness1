import { useCallback, useEffect, useRef, useState } from 'react';
import type { NavTab } from '../components/layout/Navbar';
import { hashForTab, isAuthHash, tabFromHash } from '../lib/navHistory';
import { consumeOverlayEntry, openOverlay } from '../lib/overlayHistory';

const urlFor = (tab: NavTab) => `${window.location.pathname}${window.location.search}${hashForTab(tab)}`;

/** A navigation held back until the person chooses. `history` = it came from Back / Forward / a hash edit. */
type HeldNavigation = { tab: NavTab; via: 'history' } | { tab: NavTab; via: 'select'; replace?: boolean };

export interface LeaveGuard {
  /** The destination waiting for a decision, or null. */
  pending: NavTab | null;
  /** Complete the held navigation. Does nothing if there is none, so a repeated click cannot navigate twice. */
  confirm: () => void;
  /** Stay where you are. */
  cancel: () => void;
}

/**
 * The selected tab, kept in step with the URL hash so Back / Forward (and Android Back) move between destinations.
 * Only ever used inside the private app shell (mounted by AuthGate after sign-in), so an authentication hash is never touched:
 * a hash that is not exactly a known tab hash is left alone on load, and only ever replaced by a later, deliberate navigation.
 *
 * `canEnter(tab)` lets the caller refuse a tab reached through Back / Forward (a premium tab while locked); the URL is then put back.
 *
 * `isGuarded()` is true while the current screen holds unsaved work. Any tab change is then held BEFORE the screen changes and
 * reported through the returned LeaveGuard. For Back / Forward the browser has already moved, so the current screen's entry is pushed
 * back on top: the screen stays mounted, and the requested destination is exactly one entry below, so confirming is a single Back.
 */
export function useTabHistory(
  initial: NavTab,
  canEnter: (tab: NavTab) => boolean = () => true,
  isGuarded: () => boolean = () => false
) {
  const [tab, setTab] = useState<NavTab>(() =>
    typeof window === 'undefined' ? initial : (tabFromHash(window.location.hash) ?? initial)
  );
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const canEnterRef = useRef(canEnter);
  canEnterRef.current = canEnter;
  const isGuardedRef = useRef(isGuarded);
  isGuardedRef.current = isGuarded;
  // The ref is the source of truth (consumed synchronously); the state only drives rendering.
  const heldRef = useRef<HeldNavigation | null>(null);
  const [pending, setPending] = useState<NavTab | null>(null);
  /** Set for the one history traversal that completes a confirmed navigation. */
  const allowRef = useRef(false);

  const hold = useCallback((held: HeldNavigation | null) => {
    heldRef.current = held;
    setPending(held?.tab ?? null);
  }, []);

  // First entry: make the URL describe the screen, without adding history. Never rewrites an authentication-looking hash.
  useEffect(() => {
    const { hash } = window.location;
    if (tabFromHash(hash) === null && !isAuthHash(hash)) {
      window.history.replaceState(window.history.state, '', urlFor(tabRef.current));
    }
  }, []);

  useEffect(() => {
    const sync = () => {
      const next = tabFromHash(window.location.hash);
      if (!next || next === tabRef.current) return; // unknown hash (skip link, overlay entry): leave the screen alone
      if (!canEnterRef.current(next)) {
        window.history.replaceState(window.history.state, '', urlFor(tabRef.current));
        return;
      }
      if (!allowRef.current && isGuardedRef.current()) {
        window.history.pushState(null, '', urlFor(tabRef.current));
        hold({ tab: next, via: 'history' });
        return;
      }
      allowRef.current = false;
      hold(null);
      tabRef.current = next;
      setTab(next);
    };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, [hold]);

  const commit = useCallback((next: NavTab, options?: { replace?: boolean }) => {
    tabRef.current = next;
    setTab(next);
    // An open sheet owns the top history entry: replace it so Back returns to where the person was, not to the sheet.
    const replace = options?.replace || consumeOverlayEntry();
    try {
      if (replace) window.history.replaceState(null, '', urlFor(next));
      else window.history.pushState(null, '', urlFor(next));
    } catch {
      /* history unavailable: the screen still changes */
    }
  }, []);

  /** Select a tab. Selecting the active tab does nothing (no duplicate history entry). */
  const goTo = useCallback(
    (next: NavTab, options?: { replace?: boolean }) => {
      if (next === tabRef.current) return;
      if (isGuardedRef.current()) {
        hold({ tab: next, via: 'select', replace: options?.replace });
        return;
      }
      hold(null);
      commit(next, options);
    },
    [commit, hold]
  );

  const confirm = useCallback(() => {
    const held = heldRef.current;
    if (!held) return;
    hold(null);
    if (held.via === 'history') {
      allowRef.current = true;
      window.history.back();
    } else {
      commit(held.tab, { replace: held.replace });
    }
  }, [commit, hold]);

  const cancel = useCallback(() => hold(null), [hold]);

  const leaveGuard: LeaveGuard = { pending, confirm, cancel };
  return [tab, goTo, leaveGuard] as const;
}

/** While `open`, Back closes the sheet (instead of leaving the screen) and closing it any other way leaves history unchanged. */
export function useBackToClose(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    return openOverlay(() => closeRef.current());
  }, [open]);
}
