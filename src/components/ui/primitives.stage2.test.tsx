import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Card, Button, Expander, StatNumber, PageHeader } from './index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const render = async (node: React.ReactNode) => {
  await act(async () => {
    root.render(node);
  });
};
const q = <T extends Element = HTMLElement>(sel: string) => container.querySelector(sel) as T;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('Stage 2.0 primitives', () => {
  it('Card default is borderless; outline keeps a visible edge', async () => {
    await render(<Card data-testid="c">x</Card>);
    expect(q('[data-testid="c"]').className).toContain('border-transparent');
    expect(q('[data-testid="c"]').className).not.toContain('border-line');
    await render(<Card tone="outline" data-testid="c">x</Card>);
    expect(q('[data-testid="c"]').className).toContain('border-line');
  });

  it('interactive Card keeps a visible border at rest', async () => {
    await render(<Card interactive data-testid="c">x</Card>);
    expect(q('[data-testid="c"]').className).toContain('border-line');
    expect(q('[data-testid="c"]').className).not.toContain('border-transparent');
  });

  it('every Button size opts into the 44px coarse-pointer target', async () => {
    for (const size of ['sm', 'md', 'lg'] as const) {
      await render(<Button size={size}>Go</Button>);
      expect(q('button').className).toContain('touch-target');
    }
    await render(<Button size="sm" iconOnly aria-label="Close">x</Button>);
    expect(q('button').className).toContain('touch-target');
  });

  it('primary Button uses the theme-aware primary tokens', async () => {
    await render(<Button>Save</Button>);
    expect(q('button').className).toContain('bg-primary');
    expect(q('button').className).toContain('text-primary-ink');
  });

  it('PageHeader title uses the display face', async () => {
    await render(<PageHeader title="Today" />);
    expect(q('h1').className).toContain('font-display');
  });

  it('Expander toggles aria-expanded and hides content when closed', async () => {
    await render(<Expander title="How billing works">Details</Expander>);
    const trigger = q('button');
    const region = q('[role="region"]');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(region.hasAttribute('hidden')).toBe(true);
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(region.hasAttribute('hidden')).toBe(false);
    expect(trigger.getAttribute('aria-controls')).toBe(region.id);
  });

  it('Expander supports controlled mode', async () => {
    let open = false;
    const ui = (o: boolean) => (
      <Expander title="T" open={o} onOpenChange={(v) => { open = v; }}>
        Body
      </Expander>
    );
    await render(ui(open));
    await act(async () => {
      q('button').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(open).toBe(true);
    await render(ui(open));
    expect(q('button').getAttribute('aria-expanded')).toBe('true');
  });

  it('StatNumber renders value, unit, label and a text delta', async () => {
    await render(<StatNumber label="Bench 1RM" value="102.5" unit="kg" delta="+2.5 kg" deltaTone="positive" />);
    const text = container.textContent ?? '';
    for (const part of ['Bench 1RM', '102.5', 'kg', '+2.5 kg']) expect(text).toContain(part);
    expect(Array.from(container.querySelectorAll('p')).find((p) => p.textContent === '+2.5 kg')!.className).toContain('text-success');
  });
});
