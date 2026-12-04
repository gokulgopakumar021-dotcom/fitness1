import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PremiumPreviewSheet } from './PremiumPreviewSheet';
import { PREMIUM_FEATURES } from '../../lib/premiumFeatures';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const render = (node: React.ReactNode) => act(async () => root.render(node));
const dialogText = () => (document.querySelector('[role="dialog"]')?.textContent ?? '').replace(/\s+/g, ' ');
const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.style.overflow = '';
});

describe('PremiumPreviewSheet', () => {
  it('Workout Mirror: shows its title, what it does, the plan wording and both actions', async () => {
    await render(<PremiumPreviewSheet open featureId="workout-mirror" onClose={() => {}} onSeePlans={() => {}} />);
    const t = dialogText();
    expect(t).toContain('Workout Mirror');
    expect(t).toContain('Use your camera to check exercise form and count repetitions during supported movements.');
    expect(t).toContain('Available through the applicable Iron Log AI trial or subscription.');
    expect(button('See plans')).toBeTruthy();
    expect(button('Not now')).toBeTruthy();
  });

  it('"Not now" only closes the sheet; "See plans" only reports that the person wants plans', async () => {
    const onClose = vi.fn();
    const onSeePlans = vi.fn();
    await render(<PremiumPreviewSheet open featureId="ai-coach" onClose={onClose} onSeePlans={onSeePlans} />);
    await act(async () => button('Not now').click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSeePlans).not.toHaveBeenCalled();
    await act(async () => button('See plans').click());
    expect(onSeePlans).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when closed', async () => {
    await render(<PremiumPreviewSheet open={false} featureId="ai-coach" onClose={() => {}} onSeePlans={() => {}} />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('every premium feature has a plain summary, and no summary or sheet states a price, discount, trial length or currency', async () => {
    for (const f of PREMIUM_FEATURES) {
      expect(f.summary.length, f.id).toBeGreaterThan(20);
      expect(f.summary, f.id).not.toMatch(/[₹$€£%]|\d|free trial|discount|per month|per year|off\b/i);
      await render(<PremiumPreviewSheet open featureId={f.id} onClose={() => {}} onSeePlans={() => {}} />);
      expect(dialogText(), f.id).not.toMatch(/[₹$€£%]|\d|discount|per month|per year/i);
    }
  });

  it('Coach and Exercises use the names people see in the app; an unknown feature still gets an accurate generic sheet', async () => {
    await render(<PremiumPreviewSheet open featureId="ai-coach" onClose={() => {}} onSeePlans={() => {}} />);
    expect(document.querySelector('h2')?.textContent).toBe('Coach');
    await render(<PremiumPreviewSheet open featureId="video-library" onClose={() => {}} onSeePlans={() => {}} />);
    expect(document.querySelector('h2')?.textContent).toBe('Exercises');
    await render(<PremiumPreviewSheet open featureId="does-not-exist" onClose={() => {}} onSeePlans={() => {}} />);
    expect(document.querySelector('h2')?.textContent).toBe('Premium feature');
    expect(button('See plans')).toBeTruthy();
  });
});
