import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROFILE } from '../../storage/db';
import { StarterTargetsBanner } from './StarterTargetsBanner';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const mount = (profile = DEFAULT_PROFILE, onUpdate = () => {}) =>
  act(async () => root.render(<StarterTargetsBanner profile={profile} onUpdate={onUpdate} />));

describe('StarterTargetsBanner', () => {
  it('shows the starter-target copy and a route to update while targets are provisional', async () => {
    const onUpdate = vi.fn();
    await mount(DEFAULT_PROFILE, onUpdate);
    expect(container.textContent).toContain('These are starter targets. Update them to match your goals.');
    expect(container.textContent).toContain('not advice tailored to you');
    await act(async () => (container.querySelector('button') as HTMLButtonElement).click());
    expect(onUpdate).toHaveBeenCalled();
  });

  it('disappears once targets are explicitly confirmed', async () => {
    await mount({ ...DEFAULT_PROFILE, targetsConfirmed: true });
    expect(container.textContent).toBe('');
  });

  it('is not shown for targets that differ from the starter values (set before this change)', async () => {
    await mount({ ...DEFAULT_PROFILE, dailyCalorieTarget: 2100 });
    expect(container.textContent).toBe('');
  });

  it('confirming the setup or routine does not hide it', async () => {
    await mount({ ...DEFAULT_PROFILE, setupConfirmedAt: 'x', routineConfirmed: true });
    expect(container.textContent).toContain('starter targets');
  });
});
