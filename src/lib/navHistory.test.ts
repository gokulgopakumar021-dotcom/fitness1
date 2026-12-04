import { describe, expect, it } from 'vitest';
import { hashForTab, isAuthHash, tabFromHash, TAB_HASH } from './navHistory';
import { NAV_ITEMS } from '../components/layout/Navbar';

describe('tab hashes', () => {
  it('every existing tab id has a hash that resolves back to it, and each hash is unique', () => {
    const hashes = new Set<string>();
    for (const { id } of NAV_ITEMS) {
      expect(tabFromHash(hashForTab(id))).toBe(id);
      hashes.add(TAB_HASH[id]);
    }
    expect(hashes.size).toBe(NAV_ITEMS.length);
  });

  it('still resolves the original tab ids as hashes, and the names used in the navigation', () => {
    for (const { id } of NAV_ITEMS) expect(tabFromHash(`#${id}`)).toBe(id);
    expect(tabFromHash('#today')).toBe('home');
    expect(tabFromHash('#train')).toBe('workouts');
    expect(tabFromHash('#progress')).toBe('dashboard');
    expect(tabFromHash('#coach')).toBe('trainer');
    expect(tabFromHash('#Settings')).toBe('settings');
  });

  it('does not resolve unknown hashes, the skip link, or anything that only contains a tab name', () => {
    for (const h of ['', '#', '#main-content', '#nope', '#today/extra', '#coach=1', '#x&coach']) expect(tabFromHash(h)).toBeNull();
  });
});

describe('authentication hashes', () => {
  const authHashes = [
    '#access_token=abc&refresh_token=def&type=recovery',
    '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid',
    '#type=signup',
    '#code=pkce-code',
    '#signin',
    '#login',
    '#signup',
    '#register'
  ];
  it('recognises every authentication hand-off and sign-in / sign-up hash', () => {
    for (const h of authHashes) expect(isAuthHash(h), h).toBe(true);
  });
  it('never resolves an authentication hash to a tab, so navigation cannot act on or overwrite one', () => {
    for (const h of authHashes) expect(tabFromHash(h), h).toBeNull();
  });
  it('does not treat a tab hash as an authentication hash', () => {
    for (const { id } of NAV_ITEMS) expect(isAuthHash(hashForTab(id))).toBe(false);
    expect(isAuthHash('')).toBe(false);
  });
});
