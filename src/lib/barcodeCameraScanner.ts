/**
 * Camera-driven barcode scanning, independent of React so its lifecycle is testable.
 *
 * One instance = one scan session (single use). `start()` acquires the rear camera, waits until the video really has
 * frames, then runs a throttled decode loop. `stop()` is idempotent, safe to call at any time (including while
 * `start()` is still awaiting the camera, in which case the stream is released as soon as it arrives), and always stops
 * every media track.
 *
 * Development diagnostics go through `logClientDebug` (no-op in production) and never include barcode values.
 */
import { logClientDebug } from './clientLog';
import {
  computeScanRegion,
  createBarcodeDecoder,
  DetectionConfirmer,
  type BarcodeDecoder,
  type DecodedBarcode,
  type ScanRegionMode
} from './barcodeScan';

export type ScannerErrorCode =
  | 'unsupported'
  | 'permission_denied'
  | 'no_camera'
  | 'camera_in_use'
  | 'video_not_ready'
  | 'decoder_unavailable'
  | 'camera_interrupted'
  | 'camera_failed';

export const SCANNER_ERROR_MESSAGES: Record<ScannerErrorCode, string> = {
  unsupported:
    'Camera scanning needs a secure (https) connection and a browser that supports camera access. You can enter the barcode manually instead.',
  permission_denied:
    'Camera access is blocked. Allow camera access for this site in your browser or iPhone Settings, then try again, or enter the barcode manually.',
  no_camera: 'No camera was found on this device. You can enter the barcode manually instead.',
  camera_in_use:
    'The camera could not be started. Close other apps or tabs that may be using it, then try again, or enter the barcode manually.',
  video_not_ready:
    'The camera opened but is not producing video. Close and reopen the scanner, or enter the barcode manually.',
  decoder_unavailable:
    'The barcode reader could not be loaded. Check your connection and try again, or enter the barcode manually.',
  camera_interrupted:
    'The camera was interrupted. Tap "Try again" to restart it, or enter the barcode manually.',
  camera_failed: 'The camera could not be started. Please try again, or enter the barcode manually.'
};

export class ScannerError extends Error {
  readonly code: ScannerErrorCode;
  constructor(code: ScannerErrorCode) {
    super(SCANNER_ERROR_MESSAGES[code]);
    this.name = 'ScannerError';
    this.code = code;
  }
}

/** Maps a getUserMedia / playback failure to a user-facing code. Never exposes the raw error message. */
export function toScannerError(err: unknown): ScannerError {
  if (err instanceof ScannerError) return err;
  const name = typeof (err as { name?: unknown })?.name === 'string' ? (err as { name: string }).name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return new ScannerError('permission_denied');
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return new ScannerError('no_camera');
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return new ScannerError('camera_in_use');
    default:
      return new ScannerError('camera_failed');
  }
}

export type ScannerStage = 'camera_initialized' | 'video_ready' | 'detection_started';

export interface BarcodeCameraScannerOptions {
  video: HTMLVideoElement;
  onDetected: (result: DecodedBarcode) => void;
  onError: (error: ScannerError) => void;
  /** Fired once if nothing was detected for `hintAfterMs`; scanning continues. */
  onNoDetectionHint?: () => void;
  onStage?: (stage: ScannerStage) => void;
  /** Delay between decode attempts (after the previous one finishes). ~7 fps keeps CPU and heat low. */
  scanIntervalMs?: number;
  hintAfterMs?: number;
  videoReadyTimeoutMs?: number;
  /** Test seams. */
  mediaDevices?: Pick<MediaDevices, 'getUserMedia'> | undefined;
  createDecoder?: (options?: { forceFallback?: boolean }) => Promise<BarcodeDecoder>;
  createCanvas?: () => HTMLCanvasElement;
  now?: () => number;
}

const DEFAULT_SCAN_INTERVAL_MS = 140;
const DEFAULT_HINT_AFTER_MS = 12_000;
const DEFAULT_VIDEO_READY_TIMEOUT_MS = 6_000;
const HIDDEN_RECHECK_MS = 500;
const MAX_NATIVE_FAILURES = 3;
const STATS_EVERY_N_FRAMES = 60;

export class BarcodeCameraScanner {
  private readonly o: BarcodeCameraScannerOptions;
  private readonly confirmer = new DetectionConfirmer();
  private generation = 0;
  private started = false;
  private stopped = false;
  private stream: MediaStream | null = null;
  private decoder: BarcodeDecoder | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private hintTimer: ReturnType<typeof setTimeout> | null = null;
  private frameCount = 0;
  private decodeMsTotal = 0;
  private nativeFailures = 0;
  private readonly cleanups: Array<() => void> = [];

  constructor(options: BarcodeCameraScannerOptions) {
    this.o = options;
  }

  /** True while a session is live (started and not stopped). */
  get isActive(): boolean {
    return this.started && !this.stopped;
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const gen = ++this.generation;
    const isStale = () => this.stopped || gen !== this.generation;

    // Load the decoder while the camera is starting; the two are independent.
    const decoderPromise = (this.o.createDecoder ?? createBarcodeDecoder)();
    decoderPromise.catch(() => {}); // surfaced below via await; avoids an unhandled rejection if we are stopped first

    try {
      const stream = await this.acquireStream();
      if (isStale()) {
        stopStream(stream);
        return;
      }
      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() ?? {};
      logClientDebug('barcode: camera initialized', {
        tracks: stream.getVideoTracks().length,
        settingsWidth: settings.width ?? 0,
        settingsHeight: settings.height ?? 0
      });
      this.o.onStage?.('camera_initialized');

      // Camera taken away mid-session (another app, OS interruption).
      if (track?.addEventListener) {
        const onEnded = () => this.fail(new ScannerError('camera_interrupted'));
        track.addEventListener('ended', onEnded);
        this.cleanups.push(() => track.removeEventListener('ended', onEnded));
      }

      await this.attachAndWaitForVideo(stream);
      if (isStale()) return;
      logClientDebug('barcode: video ready', {
        width: this.o.video.videoWidth,
        height: this.o.video.videoHeight
      });
      this.o.onStage?.('video_ready');

      let decoder: BarcodeDecoder;
      try {
        decoder = await decoderPromise;
      } catch {
        throw new ScannerError('decoder_unavailable');
      }
      if (isStale()) {
        decoder.dispose();
        return;
      }
      this.decoder = decoder;

      void this.tryContinuousFocus(track);
      this.listenForVisibility();

      this.hintTimer = setTimeout(() => {
        this.hintTimer = null;
        if (!isStale()) this.o.onNoDetectionHint?.();
      }, this.o.hintAfterMs ?? DEFAULT_HINT_AFTER_MS);

      logClientDebug('barcode: detection started', { decoder: decoder.kind });
      this.o.onStage?.('detection_started');
      this.scheduleTick(0, gen);
    } catch (err) {
      if (isStale()) {
        this.releaseResources();
        return;
      }
      this.fail(toScannerError(err));
    }
  }

  /** Idempotent. Stops the loop, every media track and the decoder, and detaches the stream from the video element. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.generation++;
    this.releaseResources();
  }

  // -------------------------------------------------------------------------------------------------------------

  private fail(error: ScannerError): void {
    if (this.stopped) return;
    logClientDebug('barcode: scanner error', { code: error.code });
    this.stop();
    this.o.onError(error);
  }

  private releaseResources(): void {
    if (this.tickTimer) clearTimeout(this.tickTimer);
    if (this.hintTimer) clearTimeout(this.hintTimer);
    this.tickTimer = null;
    this.hintTimer = null;
    for (const undo of this.cleanups.splice(0)) {
      try {
        undo();
      } catch {
        /* listener already gone */
      }
    }
    if (this.stream) {
      stopStream(this.stream);
      this.stream = null;
    }
    const video = this.o.video;
    try {
      video.pause();
    } catch {
      /* element may already be detached */
    }
    video.srcObject = null;
    this.decoder?.dispose();
    this.decoder = null;
    this.canvas = null;
  }

  private async acquireStream(): Promise<MediaStream> {
    const md =
      'mediaDevices' in this.o
        ? this.o.mediaDevices
        : typeof navigator !== 'undefined'
          ? navigator.mediaDevices
          : undefined;
    if (!md || typeof md.getUserMedia !== 'function') throw new ScannerError('unsupported');

    // Ask for 1080p first: iOS otherwise hands back ~640x480, too coarse to resolve retail barcode bars.
    // `ideal` values never fail on their own; the later attempts only matter for devices that reject the first.
    const attempts: MediaStreamConstraints[] = [
      { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } },
      { audio: false, video: { facingMode: 'environment' } },
      { audio: false, video: true }
    ];
    let lastError: unknown;
    for (const constraints of attempts) {
      try {
        return await md.getUserMedia(constraints);
      } catch (err) {
        lastError = err;
        const name = (err as { name?: string })?.name;
        // Permission / hardware problems will not be fixed by relaxing constraints.
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotReadableError') break;
        if (this.stopped) break;
      }
    }
    throw toScannerError(lastError);
  }

  private async attachAndWaitForVideo(stream: MediaStream): Promise<void> {
    const video = this.o.video;
    // iOS Safari only plays inline, without a user gesture, when muted + playsinline are set (React's `muted` prop
    // does not reliably reflect to the attribute, so set it explicitly).
    video.muted = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('autoplay', '');
    video.playsInline = true;
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      // Autoplay may still start playback; readiness below decides whether this is fatal.
    }
    await this.waitForVideoFrames();
  }

  private waitForVideoFrames(): Promise<void> {
    const video = this.o.video;
    const timeoutMs = this.o.videoReadyTimeoutMs ?? DEFAULT_VIDEO_READY_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const startedAt = (this.o.now ?? Date.now)();
      const check = () => {
        if (this.stopped) return resolve();
        if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) return resolve();
        if ((this.o.now ?? Date.now)() - startedAt >= timeoutMs) return reject(new ScannerError('video_not_ready'));
        setTimeout(check, 50);
      };
      check();
    });
  }

  /** Best effort: continuous autofocus where the browser exposes it. iOS focuses continuously on its own. */
  private async tryContinuousFocus(track: MediaStreamTrack | undefined): Promise<void> {
    try {
      const caps = track?.getCapabilities?.() as { focusMode?: string[] } | undefined;
      if (caps?.focusMode?.includes('continuous')) {
        await track!.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
      }
    } catch {
      /* unsupported constraint: ignore */
    }
  }

  private listenForVisibility(): void {
    if (typeof document === 'undefined') return;
    const onVisible = () => {
      if (document.hidden || this.stopped) return;
      const track = this.stream?.getVideoTracks()[0];
      if (track && track.readyState === 'ended') {
        this.fail(new ScannerError('camera_interrupted'));
        return;
      }
      if (this.o.video.paused) this.o.video.play().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    this.cleanups.push(() => document.removeEventListener('visibilitychange', onVisible));
  }

  private scheduleTick(delayMs: number, gen: number): void {
    if (this.stopped || gen !== this.generation) return;
    this.tickTimer = setTimeout(() => {
      this.tickTimer = null;
      void this.tick(gen);
    }, delayMs);
  }

  private async tick(gen: number): Promise<void> {
    const interval = this.o.scanIntervalMs ?? DEFAULT_SCAN_INTERVAL_MS;
    if (this.stopped || gen !== this.generation) return;
    const video = this.o.video;

    // No work (and no CPU) while the tab is hidden or the video is not producing frames.
    if ((typeof document !== 'undefined' && document.hidden) || video.paused || video.readyState < 2) {
      this.scheduleTick(HIDDEN_RECHECK_MS, gen);
      return;
    }

    // Two band attempts, then one over the whole visible area (finds vertically held barcodes).
    const mode: ScanRegionMode = this.frameCount % 3 === 2 ? 'full' : 'band';
    const region = computeScanRegion(video.videoWidth, video.videoHeight, video.clientWidth, video.clientHeight, mode);
    if (!region || !this.decoder) {
      this.scheduleTick(interval, gen);
      return;
    }

    const now = this.o.now ?? Date.now;
    const t0 = now();
    try {
      const canvas = this.canvas ?? (this.canvas = (this.o.createCanvas ?? defaultCreateCanvas)());
      if (canvas.width !== region.dw) canvas.width = region.dw;
      if (canvas.height !== region.dh) canvas.height = region.dh;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('canvas-2d-unavailable');
      ctx.drawImage(video, region.sx, region.sy, region.sw, region.sh, 0, 0, region.dw, region.dh);

      const found = await this.decoder.decode(canvas, { tryRotated: mode === 'full' });
      if (this.stopped || gen !== this.generation) return; // stopped while decoding
      this.nativeFailures = 0;
      this.frameCount++;
      this.decodeMsTotal += now() - t0;
      if (this.frameCount % STATS_EVERY_N_FRAMES === 0) {
        logClientDebug('barcode: scan stats', {
          frames: this.frameCount,
          avgDecodeMs: Math.round(this.decodeMsTotal / this.frameCount),
          decoder: this.decoder.kind
        });
      }

      if (found) {
        const accepted = this.confirmer.accept(found, now());
        if (accepted) {
          logClientDebug('barcode: detected', { format: accepted.format, length: accepted.value.length });
          const onDetected = this.o.onDetected;
          this.stop(); // release the camera before handing off, whatever the caller does next
          onDetected(accepted);
          return;
        }
      }
    } catch {
      if (this.stopped || gen !== this.generation) return;
      this.frameCount++;
      if (this.decoder?.kind === 'native' && ++this.nativeFailures >= MAX_NATIVE_FAILURES) {
        await this.switchToFallbackDecoder(gen);
        return;
      }
    }
    this.scheduleTick(interval, gen);
  }

  /** The native detector keeps throwing (platform decoder missing, etc.): continue with the JS decoder. */
  private async switchToFallbackDecoder(gen: number): Promise<void> {
    logClientDebug('barcode: native decoder failing, switching to fallback');
    try {
      const fallback = await (this.o.createDecoder ?? createBarcodeDecoder)({ forceFallback: true });
      if (this.stopped || gen !== this.generation) {
        fallback.dispose();
        return;
      }
      this.decoder?.dispose();
      this.decoder = fallback;
      this.nativeFailures = 0;
      this.scheduleTick(this.o.scanIntervalMs ?? DEFAULT_SCAN_INTERVAL_MS, gen);
    } catch {
      this.fail(new ScannerError('decoder_unavailable'));
    }
  }
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      /* already stopped */
    }
  }
}

function defaultCreateCanvas(): HTMLCanvasElement {
  return document.createElement('canvas');
}
