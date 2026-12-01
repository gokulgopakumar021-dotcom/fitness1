import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeScanRegion,
  createBarcodeDecoder,
  createNativeDecoder,
  createZxingLuminanceDecoder,
  DetectionConfirmer,
  expandUpcE,
  hasValidGs1CheckDigit,
  loadZxing,
  patchZxingUpcEChecksum,
  rotateLuminance90,
  MAX_DECODE_WIDTH,
  rgbaToLuminance,
  SUPPORTED_BARCODE_FORMATS,
  validateDecodedBarcode,
  type DecodedBarcode
} from './barcodeScan';
import {
  CODE128_MODULES,
  encodeEan13,
  encodeEan8,
  encodeUpcA,
  encodeUpcE,
  renderBarcode
} from '../test/helpers/barcodeFixtures';

// Canonical, valid sample codes.
const EAN13 = '5901234123457';
const EAN8 = '96385074';
const UPCA = '036000291452';
const UPCE = '04252614'; // expands to UPC-A 042100005264

describe('supported formats', () => {
  it('covers every retail format the scanner must read', () => {
    expect([...SUPPORTED_BARCODE_FORMATS].sort()).toEqual(['code_128', 'ean_13', 'ean_8', 'upc_a', 'upc_e']);
  });
});

describe('GS1 check digits', () => {
  it('accepts valid codes and rejects a single wrong digit', () => {
    for (const code of [EAN13, EAN8, UPCA, '042100005264', '3017624010701', '5449000000996']) {
      expect(hasValidGs1CheckDigit(code), code).toBe(true);
    }
    expect(hasValidGs1CheckDigit('5901234123458')).toBe(false);
    expect(hasValidGs1CheckDigit('96385075')).toBe(false);
    expect(hasValidGs1CheckDigit('abc')).toBe(false);
    expect(hasValidGs1CheckDigit('1234567')).toBe(false); // too short
  });

  it('real products (Coca-Cola, Nutella) pass', () => {
    for (const code of ['5449000000996', '3017624010701']) expect(hasValidGs1CheckDigit(code)).toBe(true);
  });
});

describe('UPC-E expansion', () => {
  it('expands each last-digit class to the right UPC-A', () => {
    expect(expandUpcE('04252614')).toBe('042100005264'); // last digit 1 (0/1/2 rule)
    expect(expandUpcE('01234565')).toBe('012345000065'); // last digit 5 (5-9 rule)
    expect(expandUpcE('12345')).toBeNull();
    expect(expandUpcE('24252614')).toBeNull(); // number system must be 0 or 1
  });

  it('handles the 3 and 4 rules', () => {
    // d6 = 3: ns + d1d2d3 + 00000 + d4d5
    expect(expandUpcE('01234531')).toBe('012300000451');
    // d6 = 4: ns + d1d2d3d4 + 00000 + d5
    expect(expandUpcE('01234543')).toBe('012340000053');
  });
});

describe('validateDecodedBarcode', () => {
  it('accepts valid GS1 codes for their format', () => {
    expect(validateDecodedBarcode(EAN13, 'ean_13')).toBe(EAN13);
    expect(validateDecodedBarcode(EAN8, 'ean_8')).toBe(EAN8);
    expect(validateDecodedBarcode(UPCA, 'upc_a')).toBe(UPCA);
    expect(validateDecodedBarcode(UPCE, 'upc_e')).toBe(UPCE);
  });

  it('rejects misreads: bad check digit, wrong length, wrong format', () => {
    expect(validateDecodedBarcode('5901234123458', 'ean_13')).toBeNull();
    expect(validateDecodedBarcode(EAN13, 'ean_8')).toBeNull();
    expect(validateDecodedBarcode('96385075', 'ean_8')).toBeNull();
    expect(validateDecodedBarcode('036000291453', 'upc_a')).toBeNull();
    expect(validateDecodedBarcode('04252615', 'upc_e')).toBeNull();
    expect(validateDecodedBarcode('', 'ean_13')).toBeNull();
  });

  it('sanitizes the same way the lookup service does, and bounds Code 128 like the API (4-20 chars)', () => {
    expect(validateDecodedBarcode(' 5901-2341-23457 ', 'ean_13')).toBe(EAN13);
    expect(validateDecodedBarcode('ITEM-LOG 4821', 'code_128')).toBe('ITEMLOG4821');
    expect(validateDecodedBarcode('abc', 'code_128')).toBeNull();
    expect(validateDecodedBarcode('A'.repeat(21), 'code_128')).toBeNull();
  });
});

describe('DetectionConfirmer', () => {
  const ean: DecodedBarcode = { value: EAN13, format: 'ean_13' };
  const c128: DecodedBarcode = { value: 'ITEM4821', format: 'code_128' };

  it('needs the same value twice within the window, for every format', () => {
    for (const code of [ean, c128]) {
      const cf = new DetectionConfirmer(1000);
      expect(cf.accept(code, 0)).toBeNull();
      expect(cf.accept(code, 500)).toEqual(code);
    }
  });

  it('does not confirm different values or a stale first read', () => {
    const cf = new DetectionConfirmer(1000);
    expect(cf.accept(ean, 0)).toBeNull();
    expect(cf.accept({ ...ean, value: '3017624010701' }, 100)).toBeNull();
    expect(cf.accept(ean, 5000)).toBeNull();
  });

  it('starts over after a confirmation', () => {
    const cf = new DetectionConfirmer(1000);
    cf.accept(ean, 0);
    expect(cf.accept(ean, 100)).toEqual(ean);
    expect(cf.accept(ean, 200)).toBeNull();
  });
});

describe('computeScanRegion', () => {
  it('uses native pixels (no downscale) when the frame is within the decode cap', () => {
    const r = computeScanRegion(1280, 720, 1280, 720)!;
    expect(r.dw).toBe(r.sw);
    expect(r.dh).toBe(r.sh);
    expect(r.sw).toBe(Math.floor(1280 * 0.9));
    expect(r.sh).toBe(Math.floor(720 * 0.45));
  });

  it('caps only the decode width, preserving aspect ratio', () => {
    const r = computeScanRegion(3840, 2160, 3840, 2160)!;
    expect(r.dw).toBe(MAX_DECODE_WIDTH);
    expect(r.dh / r.dw).toBeCloseTo(r.sh / r.sw, 2);
  });

  it('takes the region from the part of the video object-fit: cover actually shows', () => {
    // 16:9 video in a 4:3 box: the sides are cropped, so the band must stay inside the visible middle.
    const r = computeScanRegion(1920, 1080, 400, 300)!;
    const visibleW = 1080 * (4 / 3); // 1440
    const visibleLeft = (1920 - visibleW) / 2; // 240
    expect(r.sx).toBeGreaterThanOrEqual(visibleLeft);
    expect(r.sx + r.sw).toBeLessThanOrEqual(visibleLeft + visibleW + 1);
  });

  it('handles a portrait video in a landscape box (top/bottom cropped)', () => {
    const r = computeScanRegion(1080, 1920, 400, 300)!;
    const visibleH = 1080 / (4 / 3); // 810
    const visibleTop = (1920 - visibleH) / 2;
    expect(r.sy).toBeGreaterThanOrEqual(visibleTop);
    expect(r.sy + r.sh).toBeLessThanOrEqual(visibleTop + visibleH + 1);
  });

  it('full mode covers the whole visible area', () => {
    const band = computeScanRegion(1280, 720, 1280, 720, 'band')!;
    const full = computeScanRegion(1280, 720, 1280, 720, 'full')!;
    expect(full.sh).toBeGreaterThan(band.sh);
    expect(full.sw).toBe(1280);
  });

  it('returns null until the video has real dimensions', () => {
    expect(computeScanRegion(0, 0, 300, 200)).toBeNull();
    expect(computeScanRegion(NaN as unknown as number, 480, 300, 200)).toBeNull();
  });

  it('still works when the element has no layout size yet', () => {
    expect(computeScanRegion(1280, 720, 0, 0)).not.toBeNull();
  });
});

describe('rgbaToLuminance', () => {
  it('maps white to ~255, black to 0 and green brighter than blue', () => {
    const px = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
    const y = rgbaToLuminance(px, 4, 1);
    expect(y[0]).toBeGreaterThanOrEqual(254);
    expect(y[1]).toBe(0);
    expect(y[2]).toBeGreaterThan(y[3]);
  });
});

describe('ZXing fallback decoder reads every supported format (rendered like a camera frame)', () => {
  async function decodeFrame(modules: string, extra: Partial<Parameters<typeof renderBarcode>[1]> = {}) {
    const zxing = await loadZxing();
    const decodeLuminance = createZxingLuminanceDecoder(zxing as never);
    const frame = renderBarcode(modules, { modulePx: 4, blurRadius: 1, ...extra });
    return decodeLuminance(frame.luminance, frame.width, frame.height);
  }

  it('EAN-13', async () => {
    expect(await decodeFrame(encodeEan13(EAN13))).toEqual({ value: EAN13, format: 'ean_13' });
  });

  it('EAN-8', async () => {
    expect(await decodeFrame(encodeEan8(EAN8))).toEqual({ value: EAN8, format: 'ean_8' });
  });

  it('UPC-A (ZXing reports it as EAN-13 with a leading zero when both are enabled, which the lookup API accepts)', async () => {
    const result = await decodeFrame(encodeUpcA(UPCA));
    expect(result).not.toBeNull();
    expect(['upc_a', 'ean_13']).toContain(result!.format);
    expect(result!.value.endsWith(UPCA)).toBe(true);
    expect(hasValidGs1CheckDigit(result!.value)).toBe(true);
  });

  it('UPC-E', async () => {
    expect(await decodeFrame(encodeUpcE('01234565'), { modulePx: 6 })).toEqual({ value: '01234565', format: 'upc_e' });
  });

  it('Code 128 (alphanumeric and numeric/Code C)', async () => {
    const opts = { modulePx: 5, blurRadius: 0 };
    expect(await decodeFrame(CODE128_MODULES['ITEM-4821'], opts)).toEqual({ value: 'ITEM4821', format: 'code_128' });
    expect(await decodeFrame(CODE128_MODULES['5901234123457'], opts)).toEqual({ value: '5901234123457', format: 'code_128' });
  });

  it('reads a vertically held barcode only when rotation is requested (RGBLuminanceSource cannot rotate itself)', async () => {
    const zxing = await loadZxing();
    const decodeLuminance = createZxingLuminanceDecoder(zxing as never);
    const frame = renderBarcode(encodeEan13(EAN13), { modulePx: 4, rotate90: true });
    expect(decodeLuminance(frame.luminance, frame.width, frame.height)).toBeNull();
    expect(decodeLuminance(frame.luminance, frame.width, frame.height, { tryRotated: true })).toEqual({
      value: EAN13,
      format: 'ean_13'
    });
  });

  it('reads a barcode covering ~35% of a 1080p frame with camera-like blur (what an iPhone sees at focus distance)', async () => {
    const modulePx = (0.35 * 1920) / (95 + 24); // ~5.6 px per module
    const result = await decodeFrame(encodeEan13(EAN13), { modulePx, blurRadius: 1, frameWidth: 1920, frameHeight: 400 });
    expect(result).toEqual({ value: EAN13, format: 'ean_13' });
  });

  it('UPC-E codes ZXing-js used to reject now decode (upstream checksum bug is patched)', async () => {
    // Independently verified with ZBar: these fixtures are valid UPC-E symbols.
    for (const code of ['04252614', '01234531', '01234543']) {
      const result = await decodeFrame(encodeUpcE(code), { modulePx: 6 });
      expect(result, code).toEqual({ value: code, format: 'upc_e' });
    }
  });

  it('returns null (not an exception) for a frame with no barcode', async () => {
    const zxing = await loadZxing();
    const decodeLuminance = createZxingLuminanceDecoder(zxing as never);
    expect(decodeLuminance(new Uint8ClampedArray(300 * 100).fill(200), 300, 100)).toBeNull();
  });

  it('rejects a read whose check digit is wrong instead of returning a misread', async () => {
    // Valid EAN-13 structure, but the check digit (last) is 8 instead of 7.
    expect(await decodeFrame(encodeEan13('5901234123458'))).toBeNull();
  });
});

describe('decoder selection (native vs fallback)', () => {
  afterEach(() => {
    delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  });

  const stubDetector = (supported: string[], detect = vi.fn().mockResolvedValue([])) => {
    const Ctor = vi.fn(function (this: unknown) {
      (this as { detect: unknown }).detect = detect;
    }) as unknown as { getSupportedFormats: () => Promise<string[]> };
    Ctor.getSupportedFormats = async () => supported;
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = Ctor;
    return { Ctor, detect };
  };

  it('uses the ZXing fallback when BarcodeDetector is absent (iOS Safari)', async () => {
    const decoder = await createBarcodeDecoder();
    expect(decoder.kind).toBe('zxing');
  });

  it('uses the ZXing fallback when BarcodeDetector exists but does not support the retail formats', async () => {
    stubDetector(['qr_code']);
    expect((await createBarcodeDecoder()).kind).toBe('zxing');
  });

  it('uses the ZXing fallback when BarcodeDetector exists but getSupportedFormats is missing', async () => {
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = function () {};
    expect((await createBarcodeDecoder()).kind).toBe('zxing');
  });

  it('prefers the native detector when it supports the retail formats', async () => {
    stubDetector(['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code']);
    expect((await createBarcodeDecoder()).kind).toBe('native');
  });

  it('can be forced onto the fallback even when native exists', async () => {
    stubDetector(['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128']);
    expect((await createBarcodeDecoder({ forceFallback: true })).kind).toBe('zxing');
  });

  it('native decoder returns only validated values and only requests supported formats', async () => {
    const detect = vi
      .fn()
      .mockResolvedValueOnce([{ rawValue: '5901234123458', format: 'ean_13' }]) // bad check digit
      .mockResolvedValueOnce([
        { rawValue: 'https://example.com', format: 'qr_code' }, // not a retail format
        { rawValue: EAN13, format: 'ean_13' }
      ]);
    const { Ctor } = stubDetector(['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code'], detect);
    const decoder = (await createNativeDecoder())!;
    const canvas = document.createElement('canvas');
    expect(await decoder.decode(canvas)).toBeNull();
    expect(await decoder.decode(canvas)).toEqual({ value: EAN13, format: 'ean_13' });
    expect((Ctor as unknown as { mock: { calls: Array<[{ formats: string[] }]> } }).mock.calls[0][0].formats).toEqual([
      'ean_13',
      'ean_8',
      'upc_a',
      'upc_e',
      'code_128'
    ]);
  });
});

describe('rotateLuminance90', () => {
  it('rotates clockwise and swaps dimensions', () => {
    // 3x2 image: [1 2 3 / 4 5 6] -> 2x3: [4 1 / 5 2 / 6 3]
    const out = rotateLuminance90(new Uint8ClampedArray([1, 2, 3, 4, 5, 6]), 3, 2);
    expect([...out]).toEqual([4, 1, 5, 2, 6, 3]);
  });
});

describe('patchZxingUpcEChecksum', () => {
  it('is applied once by loadZxing and is a no-op when called again', async () => {
    const zxing = await loadZxing();
    expect(patchZxingUpcEChecksum(zxing as never)).toBe(false);
  });

  it('does not change how EAN-8 (also 8 digits) is validated', async () => {
    const zxing = await loadZxing();
    const decodeLuminance = createZxingLuminanceDecoder(zxing as never);
    const frame = renderBarcode(encodeEan8(EAN8), { modulePx: 5 });
    expect(decodeLuminance(frame.luminance, frame.width, frame.height)).toEqual({ value: EAN8, format: 'ean_8' });
  });
});
