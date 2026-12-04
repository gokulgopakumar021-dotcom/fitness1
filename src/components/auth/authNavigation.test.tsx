import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  listeners: new Set<(event: string, session: unknown) => void>(),
  client: null as any
}));

vi.mock('../../lib/billingApi', async (orig) => ({ ...(await orig<typeof import('../../lib/billingApi')>()), attributeReferral: vi.fn() }));
vi.mock('../../lib/supabase', async (orig) => {
  const real = await orig<typeof import('../../lib/supabase')>();
  return { ...real, getSupabase: () => h.client, getSupabaseConfigStatus: () => ({ ok: true }) };
});
vi.mock('../common/RestTimer', async (orig) => {
  const real = await orig<typeof import('../common/RestTimer')>();
  return { ...real, playTimerChime: () => {} };
});

import { AuthProvider } from '../../context/AuthContext';
import { AuthGate } from './AuthGate';
import { AppShell } from '../../App';
import { ThemeProvider } from '../../context/ThemeContext';
import { setStorageScope } from '../../storage/storageScope';
import { __resetOverlayHistory } from '../../lib/overlayHistory';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const session = (id = A) => ({ user: { id, email: 'a@example.com', email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: { full_name: 'Alice' } } });

let container: HTMLDivElement;
let root: Root;
let appMounted = 0;

const Shell: React.FC = () => {
  React.useEffect(() => { appMounted++; }, []);
  return <AppShell />;
};
const emit = (event: string, s: unknown) => act(async () => { h.listeners.forEach((cb) => cb(event, s)); await new Promise((r) => setTimeout(r, 40)); });
const mount = async (initial: 'home' | 'signin' | 'signup' = 'signin') => {
  await act(async () =>
    root.render(
      <ThemeProvider>
        <AuthProvider>
          <AuthGate initialUnauthScreen={initial}>
            <Shell />
          </AuthGate>
        </AuthProvider>
      </ThemeProvider>
    )
  );
};
const text = () => container.textContent ?? '';

beforeEach(() => {
  __resetOverlayHistory();
  localStorage.clear();
  setStorageScope(null);
  appMounted = 0;
  h.listeners.clear();
  h.client = {
    auth: {
      onAuthStateChange: vi.fn((cb: any) => {
        h.listeners.add(cb);
        return { data: { subscription: { unsubscribe: () => h.listeners.delete(cb) } } };
      }),
      signInWithPassword: vi.fn(async () => ({ error: null })),
      signUp: vi.fn(async () => ({ data: { session: null }, error: null })),
      resend: vi.fn(async () => ({ error: null })),
      resetPasswordForEmail: vi.fn(async () => ({ error: null })),
      updateUser: vi.fn(async () => ({ error: null })),
      signOut: vi.fn(async () => ({ error: null }))
    }
  };
  window.history.replaceState(null, '', '/');
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setStorageScope(null);
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('authentication links are untouched by tab navigation', () => {
  it('signed out: the private app and its navigation never start, and the #signin / #signup hashes are left as they are', async () => {
    window.history.replaceState(null, '', '/#signin');
    await mount();
    await emit('INITIAL_SESSION', null);
    expect(text()).toContain('Welcome back');
    expect(appMounted).toBe(0);
    expect(window.location.hash).toBe('#signin');
    await act(async () => root.unmount());
    root = createRoot(container);
    window.history.replaceState(null, '', '/#signup');
    await mount();
    await emit('INITIAL_SESSION', null);
    expect(appMounted).toBe(0);
    expect(window.location.hash).toBe('#signup');
  });

  it('password-reset link: only the new-password form shows, the app does not mount, and the callback hash is not overwritten', async () => {
    window.history.replaceState(null, '', '/#access_token=tok&refresh_token=ref&type=recovery');
    await mount();
    await emit('PASSWORD_RECOVERY', session());
    expect(appMounted).toBe(0);
    expect(window.location.hash).toBe('#access_token=tok&refresh_token=ref&type=recovery');
    expect(text().toLowerCase()).toContain('password');
  });

  it('expired or invalid email link: the existing message still appears and the app does not mount', async () => {
    window.history.replaceState(null, '', '/#error=access_denied&error_code=otp_expired');
    await mount();
    await emit('INITIAL_SESSION', null);
    expect(appMounted).toBe(0);
    expect(text()).toContain('expired or was already used');
  });

  it('PKCE callback (?code=...) while signed out: the query string and app state are untouched', async () => {
    window.history.replaceState(null, '', '/?code=pkce-code');
    await mount();
    await emit('INITIAL_SESSION', null);
    expect(appMounted).toBe(0);
    expect(window.location.search).toBe('?code=pkce-code');
  });

  it('email-verification link: once the session arrives the app opens; navigation only then starts and keeps the query string', async () => {
    window.history.replaceState(null, '', '/?ref=creator20');
    await mount();
    await emit('INITIAL_SESSION', null);
    expect(window.location.hash).toBe('');
    await emit('SIGNED_IN', session());
    expect(appMounted).toBe(1);
    expect(window.location.hash).toBe('#today');
    expect(window.location.search).toBe('?ref=creator20');
  });

  it('sign-in: the app opens on Today, and a direct #coach link opens Coach', async () => {
    await mount();
    await emit('INITIAL_SESSION', session());
    expect(appMounted).toBe(1);
    expect(window.location.hash).toBe('#today');
    await act(async () => root.unmount());
    root = createRoot(container);
    appMounted = 0;
    window.history.replaceState(null, '', '/#coach');
    await mount();
    await emit('INITIAL_SESSION', session());
    expect(appMounted).toBe(1);
    expect(window.location.hash).toBe('#coach');
    expect(container.querySelector('aside button[aria-current="page"]')?.textContent).toContain('Coach');
  });

  it('a leftover authentication-style hash after sign-in is not rewritten on load', async () => {
    window.history.replaceState(null, '', '/#type=signup');
    await mount();
    await emit('INITIAL_SESSION', session());
    expect(appMounted).toBe(1);
    expect(window.location.hash).toBe('#type=signup');
  });
});
