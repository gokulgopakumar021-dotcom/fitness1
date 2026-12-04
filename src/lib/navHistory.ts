/**
 * Tab <-> URL hash mapping for in-app navigation history (U2).
 *
 * Safety rules, enforced here and by navHistory.test.ts:
 *  - Only an EXACT, known tab hash (or a legacy tab id) resolves to a tab. Anything else, including every Supabase auth callback
 *    fragment (access_token, error, type=recovery, ...) and the sign-in / sign-up hashes AuthGate reads, resolves to null and is
 *    never rewritten by navigation code.
 *  - This module is only used by the private app shell, which AuthGate mounts after sign-in. Signed-out users never reach it.
 */
import type { NavTab } from '../components/layout/Navbar';

/** The hash written for each tab. One per tab id, so every destination can be restored from the URL. */
export const TAB_HASH: Record<NavTab, string> = {
  home: 'today',
  workouts: 'train',
  nutrition: 'nutrition',
  dashboard: 'progress',
  trainer: 'coach',
  settings: 'settings',
  mirror: 'mirror',
  videos: 'exercises',
  progression: 'strength',
  body: 'body',
  plans: 'routines',
  reports: 'analytics',
  timeline: 'history'
};

/** Extra hashes that also resolve: the original tab ids (so older links keep working) and the sidebar's names. */
const ALIASES: Record<string, NavTab> = {
  home: 'home',
  dashboard: 'dashboard',
  insights: 'dashboard',
  workouts: 'workouts',
  trainer: 'trainer',
  videos: 'videos',
  progression: 'progression',
  plans: 'plans',
  reports: 'reports',
  timeline: 'timeline'
};

const HASH_TO_TAB: Record<string, NavTab> = (() => {
  const map: Record<string, NavTab> = { ...ALIASES };
  for (const [tab, hash] of Object.entries(TAB_HASH)) map[hash] = tab as NavTab;
  return map;
})();

const normalise = (hash: string): string => hash.replace(/^#/, '').trim().toLowerCase();

/** The tab for a location hash, or null when the hash is not exactly a known tab hash. */
export function tabFromHash(hash: string): NavTab | null {
  const key = normalise(hash);
  return key && Object.prototype.hasOwnProperty.call(HASH_TO_TAB, key) ? HASH_TO_TAB[key] : null;
}

export const hashForTab = (tab: NavTab): string => `#${TAB_HASH[tab]}`;

/**
 * True when the hash looks like an authentication hand-off (Supabase implicit/PKCE fragments, recovery, verification) or the
 * unauthenticated sign-in / sign-up hashes. Navigation code must never overwrite such a hash.
 */
export function isAuthHash(hash: string): boolean {
  const raw = hash.replace(/^#/, '').toLowerCase();
  if (!raw) return false;
  if (/(^|&)(access_token|refresh_token|token_hash|code|error|error_code|error_description|type|provider_token)=/.test(raw)) return true;
  return ['signin', 'login', 'signup', 'register'].some((k) => raw.includes(k));
}
