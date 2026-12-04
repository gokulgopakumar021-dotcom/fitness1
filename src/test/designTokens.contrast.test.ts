import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Reads the real tokens from src/index.css and asserts WCAG 2.x AA, so a palette edit that breaks contrast fails `npm test`. */
const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');

function block(selector: RegExp): Record<string, string> {
  const m = css.match(selector);
  if (!m) throw new Error(`block not found: ${selector}`);
  const out: Record<string, string> = {};
  for (const [, k, v] of m[1].matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[k] = v;
  return out;
}
const dark = block(/:root,\s*\.dark\s*\{([\s\S]*?)\n\}/);
const light = block(/\n\.light\s*\{([\s\S]*?)\n\}/);

function lum(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ['bg-canvas', 'bg-surface', 'bg-surface-elevated'];
const TEXT = ['text-primary', 'text-secondary', 'text-muted'];
const STATUS = ['success', 'warning', 'danger', 'info'];

describe.each([['dark', dark], ['light', light]] as const)('%s theme contrast', (_name, t) => {
  it.each(TEXT.flatMap((tx) => SURFACES.map((s) => [tx, s] as const)))('%s on %s is at least 4.5:1', (tx, s) => {
    expect(ratio(t[tx], t[s])).toBeGreaterThanOrEqual(4.5);
  });
  it.each(STATUS.flatMap((c) => SURFACES.map((s) => [c, s] as const)))('status %s on %s is at least 4.5:1', (c, s) => {
    expect(ratio(t[c], t[s])).toBeGreaterThanOrEqual(4.5);
  });
  it('accent text is readable on every surface', () => {
    for (const s of SURFACES) expect(ratio(t['accent-text'], t[s])).toBeGreaterThanOrEqual(4.5);
  });
  it('primary button label is readable on its background and hover', () => {
    expect(ratio(t['btn-primary-ink'], t['btn-primary-bg'])).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t['btn-primary-ink'], t['btn-primary-bg-hover'])).toBeGreaterThanOrEqual(4.5);
  });
  it('accent button label (accent-ink on accent) is readable', () => {
    expect(ratio(t['accent-ink'], t['accent'])).toBeGreaterThanOrEqual(4.5);
  });
  it.each(['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5'])('%s graphic is at least 3:1 on the card surface', (c) => {
    expect(ratio(t[c], t['bg-surface'])).toBeGreaterThanOrEqual(3);
  });
  it('volt fill carries ink text', () => {
    expect(ratio(t['accent-fill-ink'], t['accent-fill'])).toBeGreaterThanOrEqual(4.5);
  });
});
