// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
vi.mock('../../lib/apiFetch', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));
vi.mock('../../context/EntitlementContext', () => ({ usePremiumGate: () => ({ guard: (f: () => void) => f }) }));
vi.mock('../billing/PremiumLock', () => ({ PremiumMark: () => null }));

import { AiRecoveryInsightsPanel } from './AiRecoveryInsightsPanel';
import { ReadinessTile } from './ReadinessTile';
import { calculateReadiness } from '../../utils/readiness';
import { todayKey } from '../../utils/localDate';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const trained = { id: 't', dayName: 'Push', date: todayKey(), startTime: new Date().toISOString(), status: 'completed', exercises: [{ name: 'Bench Press', sets: [{ completed: true, type: 'working', weight: 60, reps: 8 }] }] } as any;
const mount = async (node: React.ReactElement) => {
  const el = document.createElement('div');
  await act(async () => createRoot(el).render(node));
  return el;
};
const panel = (sessions: any[]) => <AiRecoveryInsightsPanel profile={{} as any} recentSessions={sessions} activePlan={null} onNavigate={() => {}} />;
const run = async (el: HTMLElement) => act(async () => el.querySelector('button')!.click());

describe('Dashboard recovery integrity', () => {
  it('AI output cannot replace or remove anything from R1', async () => {
    apiFetch.mockResolvedValue({ json: async () => ({ insights: { headline: 'FAKE HEADLINE', status: 'FAKE STATUS', provisional: false, suggestions: ['Take a short walk.'] } }) });
    const el = await mount(panel([trained]));
    const r1 = el.querySelector('h3')!.parentElement!.textContent;
    await run(el);
    expect(el.querySelector('h3')!.parentElement!.textContent).toBe(r1);
    expect(el.textContent).toContain('Take a short walk.');
    expect(el.textContent).not.toContain('FAKE');
  });
  it('keeps the R1 result when the request fails', async () => {
    apiFetch.mockRejectedValue(new Error('timeout'));
    const el = await mount(panel([trained]));
    const r1 = el.querySelector('h3')!.textContent;
    await run(el);
    expect(el.querySelector('h3')!.textContent).toBe(r1);
    expect(el.textContent).toContain('unavailable');
  });
  it('disables AI with no history', async () => {
    const el = await mount(panel([]));
    expect(el.querySelector('button')!.disabled).toBe(true);
    expect(el.textContent).toContain('not personalised');
  });
  it('the tile shows the R1 status and no score', async () => {
    const r = calculateReadiness([trained]);
    const el = await mount(<ReadinessTile readiness={r} isDemoMode={false} className="" onClick={() => {}} />);
    expect(el.textContent).toContain(r.label);
    expect(el.textContent).not.toMatch(/\d|%/);
  });
});

describe('obsolete score', () => {
  it('is neither calculated nor rendered by the Dashboard', async () => {
    const source = (await import('./DashboardView.tsx?raw')).default;
    expect(source).not.toMatch(/readinessScore|Math\.max\(72/);
  });
});
