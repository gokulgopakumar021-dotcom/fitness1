/**
 * Test-only barcode fixtures: encoders for the retail symbologies and a renderer that produces a luminance frame like
 * a camera would see (paper/ink contrast, quiet zones, light blur and noise). Used to prove the scanner's decoder
 * really reads each supported format; nothing here ships to production.
 */

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const EAN13_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
// UPC-E parity by check digit for number system 0 (O = L-code, E = G-code); number system 1 uses the inverse.
const UPCE_PARITY_NS0 = ['EEEOOO', 'EEOEOO', 'EEOOEO', 'EEOOOE', 'EOEEOO', 'EOOEEO', 'EOOOEE', 'EOEOEO', 'EOEOOE', 'EOOEOE'];

export function encodeEan13(code: string): string {
  const d = [...code].map(Number);
  const parity = EAN13_PARITY[d[0]];
  let m = '101';
  for (let i = 0; i < 6; i++) m += (parity[i] === 'L' ? L : G)[d[i + 1]];
  m += '01010';
  for (let i = 7; i < 13; i++) m += R[d[i]];
  return m + '101';
}

export function encodeEan8(code: string): string {
  const d = [...code].map(Number);
  let m = '101';
  for (let i = 0; i < 4; i++) m += L[d[i]];
  m += '01010';
  for (let i = 4; i < 8; i++) m += R[d[i]];
  return m + '101';
}

/** UPC-A is EAN-13 with an implied leading zero. */
export function encodeUpcA(code: string): string {
  return encodeEan13('0' + code);
}

export function encodeUpcE(code: string): string {
  const d = [...code].map(Number);
  const numberSystem = d[0];
  const check = d[7];
  const base = UPCE_PARITY_NS0[check];
  const parity = numberSystem === 0 ? base : [...base].map((c) => (c === 'E' ? 'O' : 'E')).join('');
  let m = '101';
  for (let i = 0; i < 6; i++) m += (parity[i] === 'O' ? L : G)[d[i + 1]];
  return m + '010101';
}

/** Module patterns produced by the Python `python-barcode` reference encoder (independent of this file's tables). */
export const CODE128_MODULES: Record<string, string> = {
  'ITEM-4821':
    '110100100001100010001011011100010100011010001011101100010011011100101110111101110111011011011100100111010001101100011101011',
  '5901234123457':
    '110100111001110001101011001101100111011011101100010001011101101110101110110001011110111011101101110110010011101100011101011'
};

export interface RenderedFrame {
  luminance: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface RenderOptions {
  /** Width of one bar module in pixels. This is the number that decides whether a decoder can read the code. */
  modulePx: number;
  barHeightPx?: number;
  quietModules?: number;
  /** Final frame size; the barcode is centred in it. Defaults to the barcode plus margin. */
  frameWidth?: number;
  frameHeight?: number;
  blurRadius?: number;
  /** Rotate the frame 90 degrees (a barcode held vertically). */
  rotate90?: boolean;
}

export function renderBarcode(modules: string, opts: RenderOptions): RenderedFrame {
  const quiet = opts.quietModules ?? 12;
  const barW = Math.round((modules.length + quiet * 2) * opts.modulePx);
  const barH = opts.barHeightPx ?? Math.round(opts.modulePx * 40);
  const W = opts.frameWidth ?? barW + 40;
  const H = opts.frameHeight ?? barH + 40;
  const PAPER = 225;
  const INK = 35;

  // One row, then repeat it vertically (bars are constant top to bottom).
  const row = new Float32Array(W).fill(PAPER);
  const left = Math.round((W - barW) / 2) + Math.round(quiet * opts.modulePx);
  for (let i = 0; i < modules.length; i++) {
    if (modules[i] !== '1') continue;
    const x0 = Math.round(left + i * opts.modulePx);
    const x1 = Math.round(left + (i + 1) * opts.modulePx);
    for (let x = x0; x < x1 && x < W; x++) row[x] = INK;
  }
  let blurred = row;
  const r = opts.blurRadius ?? 0;
  if (r > 0) {
    blurred = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      let sum = 0;
      let n = 0;
      for (let k = -r; k <= r; k++) {
        sum += row[Math.min(W - 1, Math.max(0, x + k))];
        n++;
      }
      blurred[x] = sum / n;
    }
  }

  const top = Math.round((H - barH) / 2);
  const luminance = new Uint8ClampedArray(W * H).fill(PAPER);
  let seed = 12345; // deterministic noise
  for (let y = top; y < top + barH && y < H; y++) {
    for (let x = 0; x < W; x++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      luminance[y * W + x] = blurred[x] + ((seed / 4294967296) - 0.5) * 10;
    }
  }

  if (!opts.rotate90) return { luminance, width: W, height: H };
  const rotated = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rotated[x * H + (H - 1 - y)] = luminance[y * W + x];
  return { luminance: rotated, width: H, height: W };
}
