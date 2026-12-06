import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProgressSectionNav, isProgressTab } from './ProgressSectionNav';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const render = (props: Partial<React.ComponentProps<typeof ProgressSectionNav>> = {}) => {
  const onNavigate = vi.fn();
  const onClear = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<ProgressSectionNav currentTab="home" onNavigate={onNavigate} isDemoMode={false} onClearDemoData={onClear} {...props} />);
  });
  return { onNavigate, onClear };
};
const btn = (label: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;

describe('ProgressSectionNav', () => {
  it('has Today, Insights, Strength and History with the current one marked', () => {
    render({ currentTab: 'progression' });
    expect(['Today', 'Insights', 'Strength', 'History'].every((l) => !!btn(l))).toBe(true);
    expect(btn('Strength').getAttribute('aria-current')).toBe('page');
    expect(btn('Today').getAttribute('aria-current')).toBeNull();
  });
  it('navigates using the existing tab ids', () => {
    const { onNavigate } = render();
    act(() => btn('Insights').click());
    act(() => btn('History').click());
    expect(onNavigate.mock.calls.map((c) => c[0])).toEqual(['dashboard', 'timeline']);
  });
  it('keeps Charts & records under Insights and shows Insights as active', () => {
    const { onNavigate } = render({ currentTab: 'reports' });
    expect(btn('Insights').getAttribute('aria-current')).toBe('page');
    expect(btn('Charts & records').getAttribute('aria-pressed')).toBe('true');
    act(() => btn('Overview').click());
    expect(onNavigate).toHaveBeenCalledWith('dashboard');
  });
  it('shows an unmistakable demo banner only in demo mode, with a clear action', () => {
    render();
    expect(host!.querySelector('[data-testid="demo-banner"]')).toBeNull();
    act(() => root!.unmount());
    host!.remove();
    const { onClear } = render({ isDemoMode: true });
    const banner = host!.querySelector('[data-testid="demo-banner"]')!;
    expect(banner.textContent).toContain('sample data');
    act(() => btn('Clear demo data').click());
    expect(onClear).toHaveBeenCalled();
  });
  it('covers exactly the five progress tabs', () => {
    expect(['home', 'dashboard', 'reports', 'progression', 'timeline'].every(isProgressTab)).toBe(true);
    expect(isProgressTab('workouts')).toBe(false);
  });
  it('offers exactly one Clear action in demo mode', () => {
    render({ isDemoMode: true });
    const clears = [...host!.querySelectorAll('button')].filter((b) => /clear demo data/i.test(b.textContent ?? ''));
    expect(clears).toHaveLength(1);
  });
});
