import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/barcodeCameraScanner', () => ({
  BarcodeCameraScanner: class {
    start = vi.fn().mockResolvedValue(undefined);
    stop = vi.fn();
  }
}));
const lookup = vi.fn();
vi.mock('../../services/openFoodFactsService', async (orig) => {
  const real = await orig<typeof import('../../services/openFoodFactsService')>();
  return { ...real, lookupProductByBarcode: (...a: unknown[]) => lookup(...a) };
});

import { BarcodeScanner } from './BarcodeScanner';
import { mealForTime } from './NutritionView';
import { calculatePortionNutrients, canUseServing, normalizeOpenFoodFactsProduct } from '../../services/openFoodFactsService';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const product = (nutriments: Record<string, number>, extra: Record<string, unknown> = {}) =>
  normalizeOpenFoodFactsProduct({ product_name: 'Test Bar', brands: 'Acme', nutriments, ...extra }, '5901234123457');
const FULL = { 'energy-kcal_100g': 400, proteins_100g: 20, carbohydrates_100g: 40, fat_100g: 10, fiber_100g: 5 };

let container: HTMLDivElement;
let root: Root;
const onAdd = vi.fn();
const onClose = vi.fn();
const onManual = vi.fn();
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const page = () => container.textContent ?? '';
const button = (t: string) => Array.from(container.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes(t)) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined | null) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const type = async (label: string, value: string) => {
  const input = container.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

/** Looks a barcode up through the manual entry form, like a person would. */
const scan = async () => {
  await act(async () =>
    root.render(
      <BarcodeScanner isOpen onClose={onClose} onAddFoodEntry={onAdd} onOpenManualCustomFood={onManual} defaultMealCategory="breakfast" dateLabel="Today" />
    )
  );
  await click(button('Type Barcode'));
  await click(button('Nutella'));
};

beforeEach(() => {
  lookup.mockReset();
  onAdd.mockReset();
  onClose.mockReset();
  onManual.mockReset();
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const found = (p: ReturnType<typeof product>) => lookup.mockResolvedValue({ success: true, found: true, product: p });

describe('U4-C barcode review and confirm', () => {
  it('shows the product, meal and day, logs nothing until confirmed, and only once', async () => {
    found(product(FULL, { serving_size: '30 g', serving_quantity: 30 }));
    await scan();
    for (const t of ['Test Bar', 'Acme', 'Listed serving size: 30 g', 'Today', 'Add to Breakfast']) expect(page()).toContain(t);
    expect(onAdd).not.toHaveBeenCalled();
    const add = button('Add to Breakfast')!;
    await act(async () => { add.click(); add.click(); });
    await act(async () => add.click());
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0]).toMatchObject({ mealCategory: 'breakfast', calories: 120, protein: 6, fiber: 1.5, notes: undefined });
  });

  it('lets a decimal portion be typed and blocks an empty or zero amount', async () => {
    found(product(FULL, { serving_size: '30 g', serving_quantity: 30 }));
    await scan();
    await type('Number of portions', '0');
    expect(button('Add to Breakfast')!.disabled).toBe(true);
    await type('Number of portions', '');
    expect(button('Add to Breakfast')!.disabled).toBe(true);
    await type('Number of portions', '0.5');
    await click(button('Add to Breakfast'));
    expect(onAdd.mock.calls[0][0]).toMatchObject({ quantity: 0.5, calories: 60 });
  });

  it('shows missing values as not listed, and records that on the entry', async () => {
    found(product({ 'energy-kcal_100g': 100, carbohydrates_100g: 0 }));
    await scan();
    expect(page()).toContain('not listed (not zero): protein, fat, fiber');
    expect(page()).toContain('Serving size not listed');
    expect(page()).not.toContain('Per Serving');
    expect(page()).not.toContain('0gProtein');
    expect(page()).toContain('0g'); // carbs is a real zero
    await click(button('Add to Breakfast'));
    const entry = onAdd.mock.calls[0][0];
    expect(entry.fiber).toBeUndefined();
    expect(entry.notes).toBe('Not listed by Open Food Facts: protein, fat, fiber. Counted as 0 in totals.');
  });

  it('records fiber alone as not listed and invents no value for it', async () => {
    const { fiber_100g: _omitted, ...noFiber } = FULL;
    found(product(noFiber));
    await scan();
    expect(page()).toContain('not listed (not zero): fiber.');
    await click(button('Add to Breakfast'));
    const entry = onAdd.mock.calls[0][0];
    expect(entry).toMatchObject({ calories: 400, protein: 20, carbs: 40, fat: 10 });
    expect(entry.fiber).toBeUndefined();
    expect(entry.notes).toBe('Not listed by Open Food Facts: fiber. Counted as 0 in totals.');
  });

  it('requires an explicit choice when calories are not listed, and offers manual entry', async () => {
    found(product({ proteins_100g: 5 }));
    await scan();
    expect(button('Add to Breakfast')!.disabled).toBe(true);
    await click(button('Enter the values yourself'));
    expect(onManual).toHaveBeenCalledWith({ name: 'Test Bar', barcode: '5901234123457', mealCategory: 'breakfast' });
    await click(container.querySelector('input[type="checkbox"]'));
    await click(button('Add to Breakfast'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0].notes).toContain('calories');
  });

  it('handles an unknown barcode without logging anything', async () => {
    lookup.mockResolvedValue({ success: true, found: false, error: 'Product not found.' });
    await scan();
    expect(page()).toContain('Product not found.');
    expect(button('Log as Custom Food')).toBeTruthy();
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe('U4-C portion basis and default meal', () => {
  it('does not offer a serving that would silently be calculated per 100 g', () => {
    expect(canUseServing(product(FULL, { serving_size: '1 biscuit' }))).toBe(false);
    const perServingOnly = product({ proteins_serving: 8 }, { serving_size: '1 pot' });
    expect(canUseServing(perServingOnly)).toBe(true);
    const r = calculatePortionNutrients(perServingOnly, 'serving', 2);
    expect(r.protein).toBe(16);
    expect(r.unavailable).toContain('calories');
  });

  it('suggests a meal by time of day for the header scan button', () => {
    const at = (h: number) => mealForTime(new Date(2026, 0, 1, h));
    expect([at(7), at(12), at(17), at(19), at(23), at(2)]).toEqual(['breakfast', 'lunch', 'snacks', 'dinner', 'snacks', 'snacks']);
  });
});
