/**
 * Lets sheets (More, premium preview) close on the browser / Android Back button instead of navigating away.
 *
 * While at least one overlay is open there is exactly ONE extra history entry (same URL) on top of the stack:
 *  - Back pops that entry and every open overlay is closed; the screen underneath is unchanged.
 *  - Closing the overlay any other way (Not now, Escape, backdrop) pops the entry again, so history stays clean.
 *  - Navigating from inside an overlay (tab selected, "See plans") REPLACES the entry instead of pushing a second one
 *    (see consumeOverlayEntry), so Back afterwards goes to the screen the person was on.
 * Settling is deferred one tick so an overlay that hands over to another (More -> preview) keeps the same entry.
 */
const OVERLAY_STATE = { ilOverlay: true };

let openCount = 0;
let entryActive = false;
let ignoredPops = 0;
let listening = false;
const closers = new Set<() => void>();

function onPop(): void {
  if (ignoredPops > 0) {
    ignoredPops -= 1;
    return;
  }
  if (!entryActive) return;
  entryActive = false;
  [...closers].forEach((close) => close());
}

function settle(): void {
  setTimeout(() => {
    if (openCount === 0 && entryActive) {
      entryActive = false;
      ignoredPops += 1;
      window.history.back();
    }
  }, 0);
}

/** Registers an open overlay. Returns the release function to call when it closes. */
export function openOverlay(close: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  if (!listening) {
    window.addEventListener('popstate', onPop);
    listening = true;
  }
  closers.add(close);
  openCount += 1;
  if (!entryActive) {
    window.history.pushState(OVERLAY_STATE, '', window.location.href);
    entryActive = true;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    closers.delete(close);
    openCount -= 1;
    settle();
  };
}

/** True (once) when an overlay entry sits on top of history. The caller then replaces that entry rather than pushing a new one. */
export function consumeOverlayEntry(): boolean {
  if (!entryActive) return false;
  entryActive = false;
  return true;
}

/** Test helper: forget all state. */
export function __resetOverlayHistory(): void {
  openCount = 0;
  entryActive = false;
  ignoredPops = 0;
  closers.clear();
}
