import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BarcodeCameraScanner, ScannerError, toScannerError, type ScannerErrorCode } from './barcodeCameraScanner';
import type { BarcodeDecoder, DecodedBarcode } from './barcodeScan';

const EAN13 = '5901234123457';
const FOUND: DecodedBarcode = { value: EAN13, format: 'ean_13' };

function fakeTrack() {
  return {
    stop: vi.fn(),
    readyState: 'live',
    getSettings: () => ({ width: 1920, height: 1080 }),
    getCapabilities: () => ({}),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  };
}
function fakeStream() {
  const track = fakeTrack();
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
}

function fakeVideo(ready = true) {
  const video = document.createElement('video');
  let w = ready ? 1280 : 0;
  let h = ready ? 720 : 0;
  Object.defineProperty(video, 'videoWidth', { get: () => w });
  Object.defineProperty(video, 'videoHeight', { get: () => h });
  Object.defineProperty(video, 'readyState', { get: () => (w > 0 ? 4 : 0) });
  Object.defineProperty(video, 'paused', { get: () => false });
  Object.defineProperty(video, 'clientWidth', { get: () => 400 });
  Object.defineProperty(video, 'clientHeight', { get: () => 300 });
  video.play = vi.fn().mockResolvedValue(undefined);
  video.pause = vi.fn();
  return {
    video,
    makeReady: () => {
      w = 1280;
      h = 720;
    }
  };
}

function fakeCanvas() {
  const ctx = { drawImage: vi.fn() };
  return { getContext: () => ctx, width: 0, height: 0 } as unknown as HTMLCanvasElement;
}

function fakeDecoder(results: Array<DecodedBarcode | null | Error> = [], kind: 'native' | 'zxing' = 'zxing') {
  let i = 0;
  const decoder: BarcodeDecoder & { decode: ReturnType<typeof vi.fn> } = {
    kind,
    decode: vi.fn(async () => {
      const r = results[Math.min(i++, results.length - 1)] ?? null;
      if (r instanceof Error) throw r;
      return r;
    }),
    dispose: vi.fn()
  };
  return decoder;
}

function setup(over: Partial<ConstructorParameters<typeof BarcodeCameraScanner>[0]> = {}, videoReady = true) {
  const { stream, track } = fakeStream();
  const v = fakeVideo(videoReady);
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  const decoder = fakeDecoder([null]);
  const callbacks = {
    onDetected: vi.fn(),
    onError: vi.fn(),
    onNoDetectionHint: vi.fn(),
    onStage: vi.fn()
  };
  const scanner = new BarcodeCameraScanner({
    video: v.video,
    ...callbacks,
    mediaDevices: { getUserMedia },
    createDecoder: vi.fn().mockResolvedValue(decoder),
    createCanvas: fakeCanvas,
    scanIntervalMs: 100,
    hintAfterMs: 5000,
    videoReadyTimeoutMs: 1000,
    ...over
  });
  return { scanner, stream, track, ...v, getUserMedia, decoder, ...callbacks };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
});

describe('BarcodeCameraScanner start-up', () => {
  it('asks for the rear camera at 1080p, ideal (not exact) so no device rejects it', async () => {
    const t = setup();
    await t.scanner.start();
    const constraints = t.getUserMedia.mock.calls[0][0];
    expect(constraints.audio).toBe(false);
    expect(constraints.video.facingMode).toEqual({ ideal: 'environment' });
    expect(constraints.video.width).toEqual({ ideal: 1920 });
    expect(constraints.video.height).toEqual({ ideal: 1080 });
    t.scanner.stop();
  });

  it('falls back to plain facingMode, then any camera, when constraints are rejected', async () => {
    const t = setup();
    const over = Object.assign(new Error('x'), { name: 'OverconstrainedError' });
    t.getUserMedia.mockReset().mockRejectedValueOnce(over).mockRejectedValueOnce(over).mockResolvedValueOnce(t.stream);
    await t.scanner.start();
    expect(t.getUserMedia).toHaveBeenCalledTimes(3);
    expect(t.getUserMedia.mock.calls[1][0].video).toEqual({ facingMode: 'environment' });
    expect(t.getUserMedia.mock.calls[2][0].video).toBe(true);
    expect(t.onError).not.toHaveBeenCalled();
    t.scanner.stop();
  });

  it('configures the video element for iOS inline playback (muted, playsinline, autoplay) and attaches the stream', async () => {
    const t = setup();
    await t.scanner.start();
    expect(t.video.muted).toBe(true);
    expect(t.video.getAttribute('playsinline')).not.toBeNull();
    expect(t.video.getAttribute('autoplay')).not.toBeNull();
    expect(t.video.srcObject).toBe(t.stream);
    expect(t.video.play).toHaveBeenCalled();
    t.scanner.stop();
  });

  it('reports stages in order: camera initialized, video ready, detection started', async () => {
    const t = setup();
    await t.scanner.start();
    expect(t.onStage.mock.calls.map((c) => c[0])).toEqual(['camera_initialized', 'video_ready', 'detection_started']);
    t.scanner.stop();
  });

  it('does not decode until the video has real frames', async () => {
    const t = setup({}, false);
    const started = t.scanner.start();
    await vi.advanceTimersByTimeAsync(400);
    expect(t.decoder.decode).not.toHaveBeenCalled();
    expect(t.onStage.mock.calls.map((c) => c[0])).toEqual(['camera_initialized']);

    t.makeReady();
    await vi.advanceTimersByTimeAsync(200);
    await started;
    await vi.advanceTimersByTimeAsync(300);
    expect(t.decoder.decode).toHaveBeenCalled();
    t.scanner.stop();
  });

  it('errors and releases the camera if the video never produces frames', async () => {
    const t = setup({}, false);
    const started = t.scanner.start();
    await vi.advanceTimersByTimeAsync(1500);
    await started;
    expect(t.onError).toHaveBeenCalledTimes(1);
    expect((t.onError.mock.calls[0][0] as ScannerError).code).toBe('video_not_ready');
    expect(t.track.stop).toHaveBeenCalled();
    expect(t.video.srcObject).toBeNull();
  });
});

describe('BarcodeCameraScanner errors', () => {
  async function failWith(error: unknown, expected: ScannerErrorCode) {
    const t = setup();
    t.getUserMedia.mockReset().mockRejectedValue(error);
    await t.scanner.start();
    expect(t.onError).toHaveBeenCalledTimes(1);
    expect((t.onError.mock.calls[0][0] as ScannerError).code).toBe(expected);
    return t;
  }

  it('permission denied is reported once without retrying other constraints', async () => {
    const t = await failWith(Object.assign(new Error('no'), { name: 'NotAllowedError' }), 'permission_denied');
    expect(t.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('maps no camera / camera busy / unknown failures', async () => {
    await failWith(Object.assign(new Error(), { name: 'NotFoundError' }), 'no_camera');
    await failWith(Object.assign(new Error(), { name: 'NotReadableError' }), 'camera_in_use');
    await failWith(new Error('weird'), 'camera_failed');
  });

  it('reports unsupported when there is no mediaDevices (insecure context / old browser)', async () => {
    const t = setup({ mediaDevices: undefined });
    await t.scanner.start();
    expect((t.onError.mock.calls[0][0] as ScannerError).code).toBe('unsupported');
  });

  it('reports decoder_unavailable and still releases the camera when the decoder cannot load', async () => {
    const t = setup({ createDecoder: vi.fn().mockRejectedValue(new Error('chunk failed')) });
    await t.scanner.start();
    expect((t.onError.mock.calls[0][0] as ScannerError).code).toBe('decoder_unavailable');
    expect(t.track.stop).toHaveBeenCalled();
  });

  it('error messages never leak the raw error text', () => {
    const e = toScannerError(new Error('secret internal detail https://x?token=abc'));
    expect(e.message).not.toContain('secret');
    expect(e.message).not.toContain('token');
  });

  it('reports camera_interrupted when the camera track ends mid-scan', async () => {
    const t = setup();
    await t.scanner.start();
    const onEnded = t.track.addEventListener.mock.calls.find((c) => c[0] === 'ended')![1] as () => void;
    onEnded();
    expect((t.onError.mock.calls[0][0] as ScannerError).code).toBe('camera_interrupted');
    expect(t.track.stop).toHaveBeenCalled();
  });
});

describe('BarcodeCameraScanner detection loop', () => {
  it('requires the same barcode on two reads, then stops the camera BEFORE calling onDetected', async () => {
    const t = setup();
    t.decoder.decode.mockResolvedValue(FOUND);
    let tracksStoppedAtCallback = false;
    t.onDetected.mockImplementation(() => {
      tracksStoppedAtCallback = t.track.stop.mock.calls.length > 0 && t.video.srcObject === null;
    });
    await t.scanner.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(t.onDetected).not.toHaveBeenCalled(); // first read only
    await vi.advanceTimersByTimeAsync(200);
    expect(t.onDetected).toHaveBeenCalledTimes(1);
    expect(t.onDetected).toHaveBeenCalledWith(FOUND);
    expect(tracksStoppedAtCallback).toBe(true);

    await vi.advanceTimersByTimeAsync(2000);
    expect(t.onDetected).toHaveBeenCalledTimes(1); // loop is dead
  });

  it('is throttled (not a tight loop)', async () => {
    const t = setup();
    await t.scanner.start();
    await vi.advanceTimersByTimeAsync(1000);
    // 100ms interval -> at most ~11 attempts in a second.
    expect(t.decoder.decode.mock.calls.length).toBeLessThanOrEqual(11);
    expect(t.decoder.decode.mock.calls.length).toBeGreaterThanOrEqual(5);
    t.scanner.stop();
  });

  it('never runs two decodes at once (single-flight)', async () => {
    const t = setup();
    let inFlight = 0;
    let maxInFlight = 0;
    t.decoder.decode.mockImplementation(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 350)); // slower than the scan interval
      inFlight--;
      return null;
    });
    await t.scanner.start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(maxInFlight).toBe(1);
    t.scanner.stop();
  });

  it('does no decoding work while the tab is hidden', async () => {
    const t = setup();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    try {
      await t.scanner.start();
      await vi.advanceTimersByTimeAsync(2000);
      expect(t.decoder.decode).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      t.scanner.stop();
    }
  });

  it('asks for rotated decoding only on every third (full-frame) attempt', async () => {
    const t = setup();
    await t.scanner.start();
    await vi.advanceTimersByTimeAsync(700);
    const flags = t.decoder.decode.mock.calls.slice(0, 6).map((c) => Boolean(c[1]?.tryRotated));
    expect(flags).toEqual([false, false, true, false, false, true]);
    t.scanner.stop();
  });

  it('shows the "cannot read" hint once after the timeout and keeps scanning', async () => {
    const t = setup();
    await t.scanner.start();
    await vi.advanceTimersByTimeAsync(4900);
    expect(t.onNoDetectionHint).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(t.onNoDetectionHint).toHaveBeenCalledTimes(1);
    const before = t.decoder.decode.mock.calls.length;
    await vi.advanceTimersByTimeAsync(500);
    expect(t.decoder.decode.mock.calls.length).toBeGreaterThan(before);
    expect(t.onError).not.toHaveBeenCalled();
    t.scanner.stop();
  });

  it('switches to the JS decoder if the native detector keeps failing', async () => {
    const t = setup();
    const nativeDecoder = fakeDecoder([new Error('boom')], 'native');
    const jsDecoder = fakeDecoder([FOUND], 'zxing');
    const createDecoder = vi.fn().mockResolvedValueOnce(nativeDecoder).mockResolvedValueOnce(jsDecoder);
    const scanner = new BarcodeCameraScanner({
      video: t.video,
      onDetected: t.onDetected,
      onError: t.onError,
      mediaDevices: { getUserMedia: t.getUserMedia },
      createDecoder,
      createCanvas: fakeCanvas,
      scanIntervalMs: 100
    });
    await scanner.start();
    await vi.advanceTimersByTimeAsync(1500);
    expect(createDecoder).toHaveBeenNthCalledWith(2, { forceFallback: true });
    expect(nativeDecoder.dispose).toHaveBeenCalled();
    expect(t.onDetected).toHaveBeenCalledWith(FOUND);
    expect(t.onError).not.toHaveBeenCalled();
  });
});

describe('BarcodeCameraScanner lifecycle', () => {
  it('stop() stops every track, detaches the stream, and is idempotent', async () => {
    const t = setup();
    await t.scanner.start();
    t.scanner.stop();
    t.scanner.stop();
    expect(t.track.stop).toHaveBeenCalledTimes(1);
    expect(t.video.srcObject).toBeNull();
    expect(t.decoder.dispose).toHaveBeenCalledTimes(1);
    expect(t.scanner.isActive).toBe(false);
  });

  it('stop() while the camera is still opening releases the stream as soon as it arrives (no stale stream)', async () => {
    const t = setup();
    let resolveCamera!: (s: MediaStream) => void;
    t.getUserMedia.mockReset().mockReturnValue(new Promise<MediaStream>((r) => (resolveCamera = r)));
    const started = t.scanner.start();
    t.scanner.stop(); // e.g. React effect cleanup / StrictMode double mount / user closed the modal
    resolveCamera(t.stream);
    await started;
    expect(t.track.stop).toHaveBeenCalled();
    expect(t.video.srcObject).toBeNull();
    expect(t.onError).not.toHaveBeenCalled();
    expect(t.onDetected).not.toHaveBeenCalled();
    expect(t.decoder.decode).not.toHaveBeenCalled();
  });

  it('stop() while a decode is in flight does not report a detection afterwards', async () => {
    const t = setup();
    let finishDecode!: (v: DecodedBarcode) => void;
    t.decoder.decode.mockImplementation(() => new Promise<DecodedBarcode>((r) => (finishDecode = r)));
    await t.scanner.start();
    await vi.advanceTimersByTimeAsync(10);
    t.scanner.stop();
    finishDecode(FOUND);
    await vi.advanceTimersByTimeAsync(500);
    expect(t.onDetected).not.toHaveBeenCalled();
  });

  it('start() is single-use: a second call does not open a second camera', async () => {
    const t = setup();
    await t.scanner.start();
    await t.scanner.start();
    expect(t.getUserMedia).toHaveBeenCalledTimes(1);
    t.scanner.stop();
  });

  it('a stale start (stopped scanner A) cannot affect a fresh scanner B on the same video', async () => {
    const a = setup();
    let resolveA!: (s: MediaStream) => void;
    a.getUserMedia.mockReset().mockReturnValue(new Promise<MediaStream>((r) => (resolveA = r)));
    const startedA = a.scanner.start();
    a.scanner.stop();

    const b = fakeStream();
    const decoderB = fakeDecoder([null]);
    const scannerB = new BarcodeCameraScanner({
      video: a.video,
      onDetected: vi.fn(),
      onError: vi.fn(),
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(b.stream) },
      createDecoder: vi.fn().mockResolvedValue(decoderB),
      createCanvas: fakeCanvas,
      scanIntervalMs: 100
    });
    await scannerB.start();
    resolveA(a.stream); // A's camera arrives late
    await startedA;
    expect(a.track.stop).toHaveBeenCalled(); // A's late stream is released
    expect(b.track.stop).not.toHaveBeenCalled(); // B untouched
    expect(a.video.srcObject).toBe(b.stream);
    scannerB.stop();
    expect(b.track.stop).toHaveBeenCalled();
  });
});
