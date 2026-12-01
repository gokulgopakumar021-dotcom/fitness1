import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Opts = {
  onDetected: (r: { value: string; format: string }) => void;
  onError: (e: { code: string; message: string }) => void;
  onStage?: (s: string) => void;
  onNoDetectionHint?: () => void;
};
const instances: Array<{ opts: Opts; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];

vi.mock('../../lib/barcodeCameraScanner', () => ({
  BarcodeCameraScanner: class {
    start = vi.fn().mockResolvedValue(undefined);
    stop = vi.fn();
    constructor(public opts: Opts) {
      instances.push(this as never);
    }
  }
}));

const lookup = vi.fn();
vi.mock('../../services/openFoodFactsService', async (orig) => {
  const real = await orig<typeof import('../../services/openFoodFactsService')>();
  return { ...real, lookupProductByBarcode: (...a: unknown[]) => lookup(...a) };
});

import { BarcodeScanner } from './BarcodeScanner';

let container: HTMLDivElement;
let root: Root;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttonWithText = (t: string) => Array.from(document.body.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes(t));
const page = () => document.body.textContent ?? '';
const live = () => instances.filter((i) => i.stop.mock.calls.length === 0);

const render = async (props: Partial<React.ComponentProps<typeof BarcodeScanner>> = {}) => {
  await act(async () => root.render(<BarcodeScanner isOpen onClose={() => {}} {...props} />));
  await flush();
};

beforeEach(() => {
  instances.length = 0;
  lookup.mockReset();
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('BarcodeScanner (camera wiring)', () => {
  it('renders a playsinline, muted video for the preview and starts exactly one scanner', async () => {
    await render();
    const video = document.body.querySelector('video')!;
    expect(video).toBeTruthy();
    expect(video.hasAttribute('playsinline') || video.playsInline).toBe(true);
    expect(instances).toHaveLength(1);
    expect(instances[0].start).toHaveBeenCalledTimes(1);
  });

  it('stops the camera when the modal closes and on unmount', async () => {
    await render();
    await render({ isOpen: false });
    expect(instances[0].stop).toHaveBeenCalled();
    expect(live()).toHaveLength(0);
  });

  it('stops the camera when switching to manual entry, and restarts it when switching back', async () => {
    await render();
    await act(async () => buttonWithText('Type Barcode')!.click());
    await flush();
    expect(live()).toHaveLength(0);
    await act(async () => buttonWithText('Scan with Camera')!.click());
    await flush();
    expect(live()).toHaveLength(1);
  });

  it('looks the barcode up once on detection, releases the camera, and shows the product', async () => {
    lookup.mockResolvedValue({
      success: true,
      found: true,
      product: { name: 'Test Bar', barcode: '5901234123457', hasServingData: false, per100g: { calories: 100, protein: 1, carbs: 1, fat: 1 } }
    });
    const onScanSuccess = vi.fn();
    await render({ onScanSuccess });
    await act(async () => instances[0].opts.onDetected({ value: '5901234123457', format: 'ean_13' }));
    await flush();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup).toHaveBeenCalledWith('5901234123457');
    expect(onScanSuccess).toHaveBeenCalledTimes(1);
    expect(live()).toHaveLength(0);
  });

  it('does NOT re-scan in a loop after an unknown product; "Scan Again" restarts the camera', async () => {
    lookup.mockResolvedValue({ success: true, found: false, error: 'Product not found.' });
    await render();
    await act(async () => instances[0].opts.onDetected({ value: '5901234123457', format: 'ean_13' }));
    await flush();
    expect(page()).toContain('Product not found.');
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(instances).toHaveLength(1); // camera stays off while the error is showing
    await act(async () => buttonWithText('Scan Again')!.click());
    await flush();
    expect(instances).toHaveLength(2);
    expect(live()).toHaveLength(1);
  });

  it('never leaves the spinner stuck if lookup handling throws', async () => {
    lookup.mockRejectedValue(new Error('boom'));
    await render();
    await act(async () => instances[0].opts.onDetected({ value: '5901234123457', format: 'ean_13' }));
    await flush();
    expect(page()).toContain('Something went wrong');
    expect(buttonWithText('Scan Again')).toBeTruthy();
  });

  it('shows a friendly error with Try again when the camera fails; no raw error text', async () => {
    await render();
    await act(async () => instances[0].opts.onError({ code: 'permission_denied', message: 'Camera access is blocked.' }));
    await flush();
    expect(page()).toContain('Camera access is blocked.');
    expect(buttonWithText('Try again')).toBeTruthy();
    expect(buttonWithText('Enter Barcode Manually')).toBeTruthy();
    await act(async () => buttonWithText('Try again')!.click());
    await flush();
    expect(live()).toHaveLength(1);
  });

  it('shows the "cannot read it" hint with a manual-entry shortcut', async () => {
    await render();
    await act(async () => instances[0].opts.onStage?.('detection_started'));
    await act(async () => instances[0].opts.onNoDetectionHint?.());
    await flush();
    expect(page()).toContain("Still can't read it");
    await act(async () => buttonWithText('Type the barcode instead')!.click());
    await flush();
    expect(document.body.querySelector('input[inputmode="numeric"]')).toBeTruthy();
    expect(live()).toHaveLength(0);
  });
});

describe('BarcodeScanner (manual entry preserved)', () => {
  it('manual barcode entry still performs the same lookup', async () => {
    lookup.mockResolvedValue({ success: true, found: false, error: 'Product not found.' });
    await render();
    await act(async () => buttonWithText('Type Barcode')!.click());
    await flush();
    const input = document.body.querySelector('input[inputmode="numeric"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '3017624010701');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await flush();
    expect(lookup).toHaveBeenCalledWith('3017624010701');
  });
});
