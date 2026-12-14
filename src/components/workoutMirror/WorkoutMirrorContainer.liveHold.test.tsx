/**
 * U6-D Phase 4 Stage 2 Correction 1: nothing is analysed or completed while a dialog covers the live view.
 * Real container, LiveMirrorView, TrackingGate, squat engine, report and Modal. Synthetic frames; the camera, pose model,
 * voice and calibration screen are replaced. Says nothing about camera accuracy.
 */
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WorkoutMirrorContainer } from './WorkoutMirrorContainer';
import * as F from '../../services/workoutMirror/poseFixtures.testutil';
import { TRACKING_CONFIG } from '../../services/workoutMirror/poseQuality';
import { TrackingGate } from '../../services/workoutMirror/trackingGate';
import { SquatEngine } from '../../services/workoutMirror/exerciseEngines';
import type { MirrorPoint } from '../../types/workoutMirror';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({ next: null as unknown, calls: 0, ready: null as null | ((f: 'user') => void) }));

vi.mock('../../services/workoutMirror/mirrorPoseService', () => ({
  mirrorPoseService: { detectForVideo: () => { h.calls += 1; return h.next; }, drawSkeleton: () => {}, dispose: () => {} },
}));
vi.mock('../../services/workoutMirror/voiceCoach', () => ({
  globalVoiceCoach: { getEnabled: () => false, setEnabled: () => {}, speakRepCount: () => {}, speakCorrection: () => {}, stop: () => {} },
}));
vi.mock('../../services/camera', () => ({
  CameraController: class {
    state = { status: 'granted', stream: { id: 'cam' }, failure: null, notice: null, facing: 'user', canSwitch: false };
    getState = () => this.state;
    subscribe = () => () => {};
    stop = () => {};
  },
}));
vi.mock('./PreWorkoutCalibration', () => ({
  PreWorkoutCalibration: (p: { onReadyToStart: (f: 'user') => void }) => {
    h.ready = p.onReadyToStart;
    return <div />;
  },
}));

const sq = F.PROFILES.squat;
const standing = () => Array.from({ length: 8 }, () => F.buildPose('squat', sq.rest));
const down = () => F.renderFrames('squat', [sq.rest, ...F.ramp(sq.rest, sq.full, 8), sq.full]).map((f) => f.landmarks);
const up = () => F.renderFrames('squat', [...F.ramp(sq.full, sq.rest, 8), sq.rest, sq.rest]).map((f) => f.landmarks);
const fullRep = () => F.repetitionFrames('squat', 1).map((f) => f.landmarks);

describe('live view behind a dialog', () => {
  let host: HTMLDivElement;
  let root: Root;
  let raf: FrameRequestCallback[];
  let clock: number;

  beforeEach(async () => {
    localStorage.clear();
    h.next = null;
    h.calls = 0;
    raf = [];
    clock = 1000;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => raf.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {}); // stale callbacks still run
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 4, configurable: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<WorkoutMirrorContainer initialExerciseId="squat" />));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (HTMLMediaElement.prototype as unknown as Record<string, unknown>).readyState;
  });

  const feed = async (frames: Array<MirrorPoint[] | null>) => {
    for (const f of frames) {
      h.next = f;
      const cbs = raf;
      raf = [];
      clock += 33;
      await act(async () => cbs.forEach((cb) => cb(clock)));
    }
  };
  const btn = (label: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!;
  const click = (label: string) => act(async () => btn(label).click());
  const count = () => host.querySelector('[data-testid="mirror-final-count"]')?.textContent;
  const text = () => host.textContent ?? '';

  /** One completed one-rep set, then a second live set with a repetition half done. */
  async function halfwayThroughSecondSet() {
    await act(async () => h.ready!('user'));
    await feed([...standing(), ...fullRep()]);
    await click('Complete Set');
    await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Another set')!.click());
    await act(async () => h.ready!('user'));
    await feed([...standing(), ...down()]);
    expect(count()).toBe('0');
  }

  it('opening interrupts the attempt; frames and buttons behind the dialog do nothing', async () => {
    await halfwayThroughSecondSet();
    const interrupt = vi.spyOn(TrackingGate.prototype, 'interrupt');
    const gate = vi.spyOn(TrackingGate.prototype, 'processFrame');
    const engine = vi.spyOn(SquatEngine.prototype, 'processFrame');
    await click('Discard');
    expect(interrupt).toHaveBeenCalledTimes(1);
    const detected = h.calls;
    await feed([...up(), ...fullRep(), ...fullRep()]);
    expect(h.calls).toBe(detected);
    expect(gate).not.toHaveBeenCalled();
    expect(engine).not.toHaveBeenCalled();
    expect(count()).toBe('0');
    await act(async () => (host.querySelector('[aria-label="Add 1 rep"]') as HTMLButtonElement).click());
    await click('Complete Set'); // reachable by keyboard behind the dialog
    expect(count()).toBe('0');
    expect(text()).toContain('Discard the current set?');
  });

  it('Keep recording reacquires, never finishes the half attempt, then counts a new one once', async () => {
    await halfwayThroughSecondSet();
    await click('Discard');
    await click('Keep recording');
    const engine = vi.spyOn(SquatEngine.prototype, 'processFrame');
    await feed(standing().slice(0, TRACKING_CONFIG.reacquireFrames - 1));
    expect(engine).not.toHaveBeenCalled();
    await feed(up());
    expect(count()).toBe('0');
    await feed([...standing(), ...fullRep()]);
    expect(count()).toBe('1');
  });

  it('Discard this set only keeps the earlier set and the numbering, even when clicked twice', async () => {
    await halfwayThroughSecondSet();
    await click('Discard');
    const b = btn('Discard this set only');
    await act(async () => { b.click(); b.click(); });
    expect(text()).toContain('1 Set Completed');
    await act(async () => Array.from(host.querySelectorAll('button')).find((x) => x.textContent?.trim() === 'Another set')!.click());
    await act(async () => h.ready!('user'));
    expect(text()).toContain('Set 2');
  });

  it('whole-report discard needs the explicit choice and saves nothing', async () => {
    await halfwayThroughSecondSet();
    await click('Discard');
    expect(text()).toContain('Discard the current set?');
    await click('Discard whole report');
    expect(text()).not.toContain('Set Completed');
    expect(localStorage.length).toBe(0);
  });
});
