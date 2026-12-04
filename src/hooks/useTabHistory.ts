import { useCallback, useEffect, useRef, useState } from 'react';
import type { NavTab } from '../components/layout/Navbar';
import { hashForTab, isAuthHash, tabFromHash } from '../lib/navHistory';
import { consumeOverlayEntry, openOverlay } from '../lib/overlayHistory';

const urlFor = (tab: NavTab) => `${window.location.pathname}${window.location.search}${hashForTab(tab)}`;

/**
 * The selected tab, kept in step with the URL hash so Back / Forward (and Android Back) move between destinations.
 * Only ever used inside the private app shell (mounted by AuthGate after sign-in), so an authentication hash is never touched:
 * a hash that is not exactly a known tab hash is left alone on load, and only ever replaced by a later, deliberate navigation.
 *
 * `canEnter(tab)` lets the caller refuse a tab reached through Back / Forward (a premium tab while locked); the URL is then put back.
 */
export function useTabHistory(initial: NavTab, canEnter: (tab: NavTab) => boolean = () => true) {
  const [tab, setTab] = useState<NavTab>(() =>
    typeof window === 'undefined' ? initial : (tabFromHash(window.location.hash) ?? initial)
  );
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const canEnterRef = useRef(canEnter);
  canEnterRef.current = canEnter;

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
      tabRef.current = next;
      setTab(next);
    };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  /** Select a tab. Selecting the active tab does nothing (no duplicate history entry). */
  const goTo = useCallback((next: NavTab, options?: { replace?: boolean }) => {
    if (next === tabRef.current) return;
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

  return [tab, goTo] as const;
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
