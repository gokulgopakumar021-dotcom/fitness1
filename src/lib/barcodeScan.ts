/**
 * Barcode decoding for the nutrition scanner.
 *
 * Why this exists instead of html5-qrcode's camera pipeline: on iOS Safari (no native `BarcodeDetector`) that pipeline
 * decoded a canvas the size of its CSS-pixel scan box (260x160), from a stream it never asked a resolution for
 * (iOS defaults to ~640x480), with ZXing's TRY_HARDER hard-coded off. A retail barcode held at a distance an iPhone
 * can focus from covers only ~25-35% of the frame, which left ~1-2 px per bar: below what any decoder can resolve.
 * Here the frame is cropped at the video's native resolution and decoded with TRY_HARDER on.
 *
 * Decoder order: native `BarcodeDetector` when the browser really supports the retail formats (Chrome/Android),
 * otherwise the ZXing build that already ships inside the `html5-qrcode` dependency (lazy-loaded, so no new package
 * and no cost until the scanner opens).
 *
 * Nothing here logs barcode values.
 */

export type BarcodeFormatName = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e' | 'code_128';

/** Retail formats supported by the scanner. CODE_39 (previously enabled) is dropped: it has no check digit, so with
 * TRY_HARDER on it produces false positives, and no food product in Open Food Facts is keyed by it. */
export const SUPPORTED_BARCODE_FORMATS: readonly BarcodeFormatName[] = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];

export interface DecodedBarcode {
  /** Sanitized, validated value (the same alphanumeric form `sanitizeBarcode` produces). */
  value: string;
  format: BarcodeFormatName;
}

// ---------------------------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------------------------

/** GS1 mod-10 check: the last digit must equal the check digit computed from the preceding ones. */
export function hasValidGs1CheckDigit(digits: string): boolean {
  if (!/^\d{8,14}$/.test(digits)) return false;
  const body = digits.slice(0, -1);
  let sum = 0;
  // Weights alternate 3,1,3,1 starting from the digit next to the check digit.
  for (let i = body.length - 1, weight = 3; i >= 0; i--, weight = weight === 3 ? 1 : 3) {
    sum += Number(body[i]) * weight;
  }
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/** Expands an 8-digit UPC-E (number system + 6 digits + check) to its 12-digit UPC-A equivalent. */
export function expandUpcE(upcE: string): string | null {
  if (!/^[01]\d{7}$/.test(upcE)) return null;
  const ns = upcE[0];
  const d = upcE.slice(1, 7);
  const check = upcE[7];
  let body: string;
  switch (d[5]) {
    case '0':
    case '1':
    case '2':
      body = ns + d.slice(0, 2) + d[5] + '0000' + d.slice(2, 5);
      break;
    case '3':
      body = ns + d.slice(0, 3) + '00000' + d.slice(3, 5);
      break;
    case '4':
      body = ns + d.slice(0, 4) + '00000' + d[4];
      break;
    default:
      body = ns + d.slice(0, 5) + '0000' + d[5];
  }
  return body + check;
}

/**
 * Accepts a raw decoder result only if it is a plausible product code for its format. EAN/UPC values must pass the
 * GS1 check digit (this is what makes a single read trustworthy). Returns the cleaned value or null.
 */
export function validateDecodedBarcode(raw: string, format: BarcodeFormatName): string | null {
  const value = (raw ?? '').trim().replace(/[^0-9a-zA-Z]/g, '');
  if (!value) return null;
  switch (format) {
    case 'ean_13':
      return /^\d{13}$/.test(value) && hasValidGs1CheckDigit(value) ? value : null;
    case 'ean_8':
      return /^\d{8}$/.test(value) && hasValidGs1CheckDigit(value) ? value : null;
    case 'upc_a':
      return /^\d{12}$/.test(value) && hasValidGs1CheckDigit(value) ? value : null;
    case 'upc_e': {
      const expanded = expandUpcE(value);
      return expanded && hasValidGs1CheckDigit(expanded) ? value : null;
    }
    case 'code_128':
      // Same bounds the lookup API enforces (4-20 alphanumerics).
      return value.length >= 4 && value.length <= 20 ? value : null;
    default:
      return null;
  }
}

/**
 * Requires the same value on two reads close together before a detection is accepted.
 *
 * A single check digit is not enough on its own: a misread digit string passes a mod-10 check roughly one time in ten
 * (observed in testing: a UPC-E frame misread as another valid UPC-E), and Code 128 has no GS1 check digit at all. Two
 * agreeing reads cost ~0.3 s and remove almost all wrong-product lookups.
 */
export class DetectionConfirmer {
  private last: { value: string; at: number } | null = null;

  constructor(private readonly windowMs = 1500) {}

  /** Returns the decoded barcode once it has been read twice in a row, otherwise null. */
  accept(candidate: DecodedBarcode, now: number): DecodedBarcode | null {
    const prev = this.last;
    if (prev && prev.value === candidate.value && now - prev.at <= this.windowMs) {
      this.last = null;
      return candidate;
    }
    this.last = { value: candidate.value, at: now };
    return null;
  }

  reset(): void {
    this.last = null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Scan region
// ---------------------------------------------------------------------------------------------------------------

export interface ScanRegion {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Size to draw the region at: native resolution, only capped to bound CPU. */
  dw: number;
  dh: number;
}

/** Wide centre band (what the on-screen reticle shows) or the whole visible area (catches vertical barcodes). */
export type ScanRegionMode = 'band' | 'full';

export const MAX_DECODE_WIDTH = 1600;
const BAND_WIDTH_FRACTION = 0.9;
const BAND_HEIGHT_FRACTION = 0.45;

/**
 * Computes the source rectangle to decode, in the video's own pixel coordinates.
 * The viewfinder shows the video with `object-fit: cover`, so only part of the frame is visible when the aspect
 * ratios differ; the region is taken from that visible part so what the user aligns is what gets decoded.
 */
export function computeScanRegion(
  videoWidth: number,
  videoHeight: number,
  viewWidth: number,
  viewHeight: number,
  mode: ScanRegionMode = 'band',
  maxWidth: number = MAX_DECODE_WIDTH
): ScanRegion | null {
  if (!(videoWidth > 0) || !(videoHeight > 0)) return null;

  let visW = videoWidth;
  let visH = videoHeight;
  if (viewWidth > 0 && viewHeight > 0) {
    const videoAspect = videoWidth / videoHeight;
    const viewAspect = viewWidth / viewHeight;
    if (videoAspect > viewAspect) visW = videoHeight * viewAspect; // sides cropped by object-fit: cover
    else visH = videoWidth / viewAspect; // top/bottom cropped
  }
  const visX = (videoWidth - visW) / 2;
  const visY = (videoHeight - visH) / 2;

  const sw = Math.floor(mode === 'band' ? visW * BAND_WIDTH_FRACTION : visW);
  const sh = Math.floor(mode === 'band' ? visH * BAND_HEIGHT_FRACTION : visH);
  const sx = Math.floor(visX + (visW - sw) / 2);
  const sy = Math.floor(visY + (visH - sh) / 2);
  if (sw < 16 || sh < 16) return null;

  const scale = sw > maxWidth ? maxWidth / sw : 1;
  return { sx, sy, sw, sh, dw: Math.max(1, Math.round(sw * scale)), dh: Math.max(1, Math.round(sh * scale)) };
}

// ---------------------------------------------------------------------------------------------------------------
// Decoders
// ---------------------------------------------------------------------------------------------------------------

export type DecoderKind = 'native' | 'zxing';

export interface DecodeOptions {
  tryRotated?: boolean;
}

export interface BarcodeDecoder {
  readonly kind: DecoderKind;
  /**
   * Decodes one frame; resolves null when no (valid) barcode is present. Rejects only on decoder failure.
   * `tryRotated` also tries the frame turned 90 degrees (vertical barcodes) for decoders that cannot do it themselves.
   */
  decode(canvas: HTMLCanvasElement, options?: DecodeOptions): Promise<DecodedBarcode | null>;
  dispose(): void;
}

const NATIVE_TO_FORMAT: Record<string, BarcodeFormatName> = {
  ean_13: 'ean_13',
  ean_8: 'ean_8',
  upc_a: 'upc_a',
  upc_e: 'upc_e',
  code_128: 'code_128'
};

interface NativeBarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string; format: string }>>;
}
interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

/** The retail formats a native detector must support for us to prefer it over the ZXing fallback. */
const REQUIRED_NATIVE_FORMATS: readonly BarcodeFormatName[] = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

/** Returns a native detector only if it exists AND reports support for the retail formats. */
export async function createNativeDecoder(win: Window & typeof globalThis = window): Promise<BarcodeDecoder | null> {
  const Ctor = (win as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }).BarcodeDetector;
  if (typeof Ctor !== 'function') return null;
  try {
    const supported = (await Ctor.getSupportedFormats?.()) ?? [];
    if (!REQUIRED_NATIVE_FORMATS.every((f) => supported.includes(f))) return null;
    const formats = SUPPORTED_BARCODE_FORMATS.filter((f) => supported.includes(f));
    const detector = new Ctor({ formats });
    return {
      kind: 'native',
      async decode(canvas) {
        const found = await detector.detect(canvas);
        for (const item of found) {
          const format = NATIVE_TO_FORMAT[item.format];
          if (!format) continue;
          const value = validateDecodedBarcode(item.rawValue, format);
          if (value) return { value, format };
        }
        return null;
      },
      dispose() {}
    };
  } catch {
    return null;
  }
}

/** Minimal typed surface of the ZXing UMD bundle (its shipped typings only cover part of it). */
interface ZXingModule {
  BarcodeFormat: Record<string, number>;
  DecodeHintType: { POSSIBLE_FORMATS: number; TRY_HARDER: number };
  MultiFormatReader: new (verbose: boolean, hints: Map<number, unknown>) => { decode(bitmap: unknown): { text: string; format: number } };
  RGBLuminanceSource: new (luminances: Uint8ClampedArray, width: number, height: number) => unknown;
  HybridBinarizer: new (source: unknown) => unknown;
  BinaryBitmap: new (binarizer: unknown) => unknown;
}

const ZXING_FORMAT_NAMES: Record<BarcodeFormatName, string> = {
  ean_13: 'EAN_13',
  ean_8: 'EAN_8',
  upc_a: 'UPC_A',
  upc_e: 'UPC_E',
  code_128: 'CODE_128'
};

/** Converts RGBA pixels to 8-bit luminance (integer Rec.601 weights). */
export function rgbaToLuminance(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) {
    out[p] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  }
  return out;
}

/**
 * ZXing decoder over raw luminance (no canvas needed, so it is unit-testable). Throws `NotFoundException`-style
 * errors internally; those mean "no barcode in this frame" and are mapped to null.
 */
export function createZxingLuminanceDecoder(ZXing: ZXingModule) {
  const formats = SUPPORTED_BARCODE_FORMATS.map((f) => ZXing.BarcodeFormat[ZXING_FORMAT_NAMES[f]]);
  const hints = new Map<number, unknown>();
  hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, formats);
  // On: samples ~8x more scanlines and also tries the image rotated 90 degrees (vertical barcodes).
  hints.set(ZXing.DecodeHintType.TRY_HARDER, true);

  const reverse = new Map<number, BarcodeFormatName>();
  for (const f of SUPPORTED_BARCODE_FORMATS) reverse.set(ZXing.BarcodeFormat[ZXING_FORMAT_NAMES[f]], f);

  const decodeOnce = (luminance: Uint8ClampedArray, width: number, height: number): DecodedBarcode | null => {
    // A fresh reader per decode: ZXing readers keep state between calls that can corrupt later results.
    const reader = new ZXing.MultiFormatReader(false, hints);
    try {
      const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.RGBLuminanceSource(luminance, width, height)));
      const result = reader.decode(bitmap);
      const format = reverse.get(result.format);
      if (!format) return null;
      const value = validateDecodedBarcode(result.text, format);
      return value ? { value, format } : null;
    } catch {
      return null; // NotFound / Checksum / Format exceptions: nothing decodable in this frame.
    }
  };

  return function decodeLuminance(
    luminance: Uint8ClampedArray,
    width: number,
    height: number,
    options: DecodeOptions = {}
  ): DecodedBarcode | null {
    const upright = decodeOnce(luminance, width, height);
    if (upright || !options.tryRotated) return upright;
    // ZXing's own TRY_HARDER rotation needs a rotatable luminance source, which RGBLuminanceSource is not
    // (isRotateSupported() is false), so a vertically held barcode is tried by rotating the pixels here.
    return decodeOnce(rotateLuminance90(luminance, width, height), height, width);
  };
}

/** Rotates an 8-bit luminance image 90 degrees clockwise. The result is `height` wide and `width` tall. */
export function rotateLuminance90(src: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < height; y++) {
    const rowStart = y * width;
    const destCol = height - 1 - y;
    for (let x = 0; x < width; x++) out[x * height + destCol] = src[rowStart + x];
  }
  return out;
}

/**
 * Works around an upstream bug in the bundled ZXing-js: `UPCEANReader.decodeRow` validates the result with the static
 * `UPCEANReader.checkChecksum(...)` instead of the UPC-E override, so an 8-digit UPC-E value is checked as if it were an
 * EAN-8 (without first expanding it to UPC-A). A genuine UPC-E passes that wrong check only about one time in ten,
 * which made most UPC-E barcodes unreadable (and let garbled frames through as wrong-but-"valid" UPC-E values).
 *
 * The fix scopes a correct UPC-E check (expand to UPC-A, then GS1 check digit) to the UPC-E reader's `decodeRow`
 * calls only; EAN-13/EAN-8/UPC-A keep ZXing's original check. The UPC-E class is not exported, so it is reached through a
 * reader instance. Defensive on purpose: if the internals are not shaped as expected it changes nothing and returns false.
 * Returns true only when it applied the patch.
 */
export function patchZxingUpcEChecksum(ZXing: ZXingModule): boolean {
  try {
    const Z = ZXing as unknown as {
      MultiFormatOneDReader?: new (hints: Map<number, unknown>) => { readers?: Array<{ readers?: unknown[] }> };
      DecodeHintType: { POSSIBLE_FORMATS: number };
      BarcodeFormat: Record<string, number>;
    };
    const hints = new Map<number, unknown>([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.UPC_E]]]);
    const upceanReader = new Z.MultiFormatOneDReader!(hints).readers?.find((r) => Array.isArray(r?.readers));
    const upceReader = upceanReader?.readers?.find(
      (r) => typeof (r as { constructor?: { convertUPCEtoUPCA?: unknown } })?.constructor?.convertUPCEtoUPCA === 'function'
    ) as object | undefined;
    if (!upceReader) return false;

    type DecodeRow = (...args: unknown[]) => unknown;
    const UpcEReader = upceReader.constructor as unknown as { prototype: { decodeRow: DecodeRow; __ironlogPatched?: boolean } };
    const Base = Object.getPrototypeOf(UpcEReader) as { checkChecksum?: (s: string) => boolean } | null;
    if (!Base || typeof Base.checkChecksum !== 'function' || typeof UpcEReader.prototype.decodeRow !== 'function') return false;
    if (UpcEReader.prototype.__ironlogPatched) return false;

    const originalCheck = Base.checkChecksum;
    const originalDecodeRow = UpcEReader.prototype.decodeRow;
    let insideUpcE = false; // decodeRow is synchronous, so a plain flag cannot leak across readers

    Base.checkChecksum = function (this: unknown, s: string): boolean {
      if (!insideUpcE) return originalCheck.call(this, s);
      const expanded = expandUpcE(s);
      return expanded !== null && hasValidGs1CheckDigit(expanded);
    };
    UpcEReader.prototype.decodeRow = function (this: unknown, ...args: unknown[]) {
      insideUpcE = true;
      try {
        return originalDecodeRow.apply(this, args);
      } finally {
        insideUpcE = false;
      }
    };
    UpcEReader.prototype.__ironlogPatched = true;
    return true;
  } catch {
    return false;
  }
}

let zxingModulePromise: Promise<ZXingModule> | null = null;

/** Lazy-loads the ZXing build bundled with html5-qrcode. Cached; a failed load is not cached so it can be retried. */
export function loadZxing(): Promise<ZXingModule> {
  if (!zxingModulePromise) {
    zxingModulePromise = import('html5-qrcode/third_party/zxing-js.umd').then(
      (mod) => {
        const ZXing = (mod as unknown as { default?: ZXingModule }).default ?? (mod as unknown as ZXingModule);
        patchZxingUpcEChecksum(ZXing);
        return ZXing;
      },
      (err) => {
        zxingModulePromise = null;
        throw err;
      }
    );
  }
  return zxingModulePromise;
}

export async function createZxingDecoder(): Promise<BarcodeDecoder> {
  const ZXing = await loadZxing();
  const decodeLuminance = createZxingLuminanceDecoder(ZXing);
  return {
    kind: 'zxing',
    async decode(canvas, options) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('canvas-2d-unavailable');
      const { width, height } = canvas;
      const image = ctx.getImageData(0, 0, width, height);
      return decodeLuminance(rgbaToLuminance(image.data, width, height), width, height, options);
    },
    dispose() {}
  };
}

/**
 * Picks the decoder: native when it genuinely supports the retail formats, ZXing otherwise.
 * `forceFallback` skips the native path (used when the native detector keeps throwing at runtime).
 */
export async function createBarcodeDecoder(options: { forceFallback?: boolean } = {}): Promise<BarcodeDecoder> {
  if (!options.forceFallback) {
    const native = await createNativeDecoder();
    if (native) return native;
  }
  return createZxingDecoder();
}
