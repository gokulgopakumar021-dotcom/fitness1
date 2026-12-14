import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
  Info,
  Square,
  Plus,
  Minus,
  Sparkles,
  Camera,
} from 'lucide-react';
import {
  ExerciseDefinition,
  MirrorPoint,
  MirrorSetData,
  RepetitionRecord,
  MovementPhase,
} from '../../types/workoutMirror';
import { CameraController } from '../../services/camera';
import { mirrorPoseService } from '../../services/workoutMirror/mirrorPoseService';
import { createExerciseEngine, IExerciseEngine } from '../../services/workoutMirror/exerciseEngines';
import { FeedbackEngine, ActiveFeedbackItem } from '../../services/workoutMirror/feedbackEngine';
import { globalVoiceCoach } from '../../services/workoutMirror/voiceCoach';
import { LandmarkSmoothingFilter } from '../../services/workoutMirror/jointGeometry';
import { TrackingGate, TrackingStatus } from '../../services/workoutMirror/trackingGate';
import { romClassLabel } from '../../services/workoutMirror/exerciseEngines/romAssessment';
import type { AttemptAssessment, RomClassification } from '../../services/workoutMirror/exerciseEngines/types';
import { abandonedAttempt } from '../../services/workoutMirror/exerciseEngines/attemptAssessment';
import { describeTracking } from '../../services/workoutMirror/trackingMessages';
import { applyRepAdjustment, computeFinalReps, MirrorSetRejectedError } from '../../services/workoutMirror/repCount';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { cn } from '../ui/cn';

interface LiveMirrorViewProps {
  exercise: ExerciseDefinition;
  cameraController: CameraController;
  initialSetNumber?: number;
  targetReps?: number;
  targetDurationSec?: number;
  onSetCompleted: (setData: MirrorSetData) => void;
  onCancelSession: () => void;
  /** True while a confirmation dialog covers this view: nothing is analysed, counted or completed until it closes. */
  isHeld?: boolean;
}

export const LiveMirrorView: React.FC<LiveMirrorViewProps> = ({
  exercise,
  cameraController,
  initialSetNumber = 1,
  targetReps,
  targetDurationSec,
  onSetCompleted,
  onCancelSession,
  isHeld = false,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [cameraState, setCameraState] = useState(() => cameraController.getState());
  const [isPaused, setIsPaused] = useState(false);
  const [isVoiceEnabled, setIsVoiceEnabled] = useState(() => globalVoiceCoach.getEnabled());
  const [showSkeleton, setShowSkeleton] = useState(true);

  // detectedReps: the raw engine count (for a static hold: good-form seconds). Only camera frames change it.
  // repAdjustment: the user's +/- correction as a delta. Only the +/- buttons change it. The engine is never told about it.
  const [detectedReps, setDetectedReps] = useState(0);
  const [repAdjustment, setRepAdjustment] = useState(0);
  const [completionNotice, setCompletionNotice] = useState<string | null>(null);
  const [zeroConfirmed, setZeroConfirmed] = useState(false);
  // True from the moment the set is handed to the container until it is rejected. It only disables the correction buttons
  // visually; the real guard is completionLockedRef, which every handler checks first.
  const [setLocked, setSetLocked] = useState(false);
  const [phase, setPhase] = useState<MovementPhase>('idle');
  const [formScore, setFormScore] = useState(95);
  // Tracking state from the TrackingGate: normal / pose partly hidden or unstable / lost / just recovered. No confidence number is shown.
  const [trackingBanner, setTrackingBanner] = useState<ReturnType<typeof describeTracking>>(null);
  const [trackingStatus, setTrackingStatus] = useState<TrackingStatus>('tracking');
  const [activeFeedback, setActiveFeedback] = useState<ActiveFeedbackItem | null>(null);
  const [repCompletedPulse, setRepCompletedPulse] = useState(false);
  // Attempts that did NOT become a repetition (partial range, unconfirmed range, dropped by a tracking interruption). This tally is
  // live only and is never added to detectedReps or finalReps. The assessments themselves are collected in attemptsRef and saved
  // with the set. A short notice explains the latest one.
  const [notCountedAttempts, setNotCountedAttempts] = useState(0);
  // Stage 3: why those attempts were not counted, split by what the range measurement could say. Same live-only rules as the tally above.
  // `limited` = measured and short; `uncertain` = borderline, the camera could not confirm; `unavailable` = tracking was interrupted,
  // so the range could not be assessed (this is NOT poor range).
  const [romTally, setRomTally] = useState({ limited: 0, uncertain: 0, unavailable: 0 });
  const [attemptNotice, setAttemptNotice] = useState<string | null>(null);

  const [sessionStartTime] = useState(() => Date.now());
  const [activeSeconds, setActiveSeconds] = useState(0);

  // Engine, filter, feedback instances
  const engineRef = useRef<IExerciseEngine>(createExerciseEngine(exercise.id));
  const filterRef = useRef<LandmarkSmoothingFilter>(new LandmarkSmoothingFilter(0.65));
  const feedbackRef = useRef<FeedbackEngine>(new FeedbackEngine());
  // Created once (lazily). It owns the interruption/reacquisition state for this set and never touches counts or manual corrections.
  const gateRef = useRef<TrackingGate | null>(null);
  if (!gateRef.current) {
    gateRef.current = new TrackingGate({ exerciseId: exercise.id, engine: engineRef.current, filter: filterRef.current });
  }
  const repRecordsRef = useRef<RepetitionRecord[]>([]);
  const frameScoresRef = useRef<number[]>([]);
  const attemptsRef = useRef<AttemptAssessment[]>([]);
  const animFrameRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const prevPhaseRef = useRef<MovementPhase>('idle');
  const prevRepCountRef = useRef<number>(0);
  const prevScoreRef = useRef<number>(100);
  const prevTrackingKeyRef = useRef<string>('tracking');
  // Synchronous guard: one deliberate completion produces one set, even for two taps before React re-renders.
  const completionLockedRef = useRef(false);
  const attemptNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastNoticeRef = useRef<{ message: string; at: number } | null>(null);
  const isHold = Boolean(exercise.isStaticHold);
  // Read synchronously by the frame loop and the action handlers.
  const isHeldRef = useRef(isHeld);
  isHeldRef.current = isHeld;

  // Sync voice coach setting
  const toggleVoice = () => {
    const next = !isVoiceEnabled;
    setIsVoiceEnabled(next);
    globalVoiceCoach.setEnabled(next);
  };

  // Timer loop for workout duration
  useEffect(() => {
    if (isPaused || isHeld) return;
    const interval = setInterval(() => {
      setActiveSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isPaused, isHeld]);

  // Subscribe to camera updates & video stream attachment
  useEffect(() => {
    const unsub = cameraController.subscribe(() => {
      setCameraState(cameraController.getState());
    });
    return unsub;
  }, [cameraController]);

  useEffect(() => {
    if (videoRef.current && cameraState.stream) {
      videoRef.current.srcObject = cameraState.stream;
      videoRef.current.play().catch(() => {});
    }
  }, [cameraState.stream]);

  // Explicit lifecycle interruption. Pause, Resume and a camera switch abandon the repetition (or plank hold stretch) in progress
  // and require reacquisition, however short the break: the gate's timestamp-gap rule only notices breaks above maxFrameGapMs.
  // Counts, hold time already earned and manual corrections are not touched (TrackingGate.interrupt).
  const tallyRom = useCallback((c: RomClassification) => {
    if (c === 'limited' || c === 'uncertain' || c === 'unavailable') setRomTally((t) => ({ ...t, [c]: t[c] + 1 }));
  }, []);

  const interruptTracking = useCallback(() => {
    // interrupt() reports true only when it dropped a repetition attempt that was under way, so repeated calls tally it once.
    // The tracking banner already explains an interruption, so this adds to the tally without a second notice.
    if (gateRef.current?.interrupt()) {
      attemptsRef.current.push(abandonedAttempt());
      setNotCountedAttempts((n) => n + 1);
      tallyRom('unavailable');
    }
  }, [tallyRom]);

  const clearAttemptNotice = useCallback(() => {
    if (attemptNoticeTimerRef.current) clearTimeout(attemptNoticeTimerRef.current);
    attemptNoticeTimerRef.current = null;
    setAttemptNotice(null);
  }, []);

  useEffect(
    () => () => {
      if (attemptNoticeTimerRef.current) clearTimeout(attemptNoticeTimerRef.current);
    },
    []
  );

  // One attempt that ended without a repetition. It is tallied every time; the notice (and the voice cue) is shown once per distinct
  // message within a short window, so a user repeating the same shortfall is not nagged on every attempt or every frame.
  const handleNotCountedAttempt = useCallback(
    (attempt: AttemptAssessment, timestamp: number) => {
      setNotCountedAttempts((n) => n + 1);
      tallyRom(attempt.rom?.classification ?? 'unavailable');
      // A dropped attempt is explained by the tracking banner, which is already on screen.
      if (attempt.outcome === 'abandoned_tracking' || !attempt.message) return;
      const last = lastNoticeRef.current;
      if (last && last.message === attempt.message && timestamp - last.at < 3500) return;
      lastNoticeRef.current = { message: attempt.message, at: timestamp };
      setAttemptNotice(attempt.message);
      globalVoiceCoach.speakCorrection(attempt.message);
      if (attemptNoticeTimerRef.current) clearTimeout(attemptNoticeTimerRef.current);
      attemptNoticeTimerRef.current = setTimeout(() => {
        attemptNoticeTimerRef.current = null;
        setAttemptNotice(null);
      }, 3200);
    },
    [tallyRom]
  );

  // Backstop for the same events when they do not come from this view's buttons (the camera restarting its stream, a camera
  // switched elsewhere, a failure and re-grant) and for effect cleanup/restart. Only a real change of pause state or camera stream
  // interrupts: the first run, a StrictMode re-run with the same values, and unrelated re-renders or loop restarts (skeleton toggle)
  // do not, because those keep reading one continuous stream.
  const lifecycleRef = useRef<{ isPaused: boolean; stream: MediaStream | null; status: string; facing: string } | null>(null);
  useEffect(() => {
    const prev = lifecycleRef.current;
    const next = { isPaused, stream: cameraState.stream, status: cameraState.status, facing: cameraState.facing };
    lifecycleRef.current = next;
    if (
      prev &&
      (prev.isPaused !== next.isPaused || prev.stream !== next.stream || prev.status !== next.status || prev.facing !== next.facing)
    ) {
      interruptTracking();
    }
  }, [isPaused, cameraState.stream, cameraState.status, cameraState.facing, interruptTracking]);

  // A dialog opening or closing is a lifecycle interruption, exactly like Pause and Resume: the attempt in progress is dropped on
  // open, and after closing the gate must reacquire before the engine sees anything. Layout effect: applied before the next frame.
  const wasHeldRef = useRef(isHeld);
  useLayoutEffect(() => {
    if (wasHeldRef.current === isHeld) return;
    wasHeldRef.current = isHeld;
    interruptTracking();
  }, [isHeld, interruptTracking]);

  const handlePauseToggle = () => {
    interruptTracking();
    setIsPaused((prev) => !prev);
  };

  const handleResume = () => {
    interruptTracking();
    setIsPaused(false);
  };

  const handleSwitchCamera = () => {
    // Interrupt before the switch starts: the old camera keeps delivering frames while devices are listed, and the new one can
    // deliver its first frame well inside maxFrameGapMs. The stream change interrupts again when it lands (effect above).
    interruptTracking();
    void cameraController.switchCamera();
  };

  // Main high-performance frame processing loop
  useEffect(() => {
    if (cameraState.status !== 'granted') return;

    let isRunning = true;

    const loop = (timestamp: number) => {
      if (!isRunning) return;

      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (!isPaused && !isHeldRef.current && video && video.readyState >= 2) {
        if (timestamp - lastFrameTimeRef.current >= 32) {
          lastFrameTimeRef.current = timestamp;

          // Run on-device MediaPipe inference
          const rawLandmarks = mirrorPoseService.detectForVideo(video, timestamp);

          // The gate decides whether the engine may see this frame. Invalid frames (no pose, required landmarks missing or not
          // visible, a stall in the timestamps) never reach the smoothing filter or the engine, so they cannot advance a phase,
          // add a repetition or add hold time. See services/workoutMirror/trackingGate.ts.
          const outcome = gateRef.current!.processFrame(rawLandmarks, timestamp);
          const trackingKey = `${outcome.tracking.status}|${outcome.tracking.reason ?? ''}|${outcome.tracking.problemJoints.join(',')}`;
          if (prevTrackingKeyRef.current !== trackingKey) {
            prevTrackingKeyRef.current = trackingKey;
            setTrackingStatus(outcome.tracking.status);
            setTrackingBanner(describeTracking(outcome.tracking, isHold));
            // A coaching cue from before the interruption would be stale; clear it while counting is paused.
            if (!outcome.tracking.countingActive) {
              setActiveFeedback(null);
              clearAttemptNotice();
            }
          }

          // How an attempt ended on this frame. Only a completed attempt changes a count, and that happens in the engine (result.repCount
          // below). Everything else is a live notice and a tally, kept apart from detectedReps.
          if (outcome.attempt) attemptsRef.current.push(outcome.attempt);
          if (outcome.attempt && outcome.attempt.outcome !== 'completed') {
            handleNotCountedAttempt(outcome.attempt, timestamp);
          }

          const result = outcome.result;
          const drawable = outcome.smoothed ?? rawLandmarks;

          if (result && drawable) {
            const smoothed = drawable;

            if (prevPhaseRef.current !== result.movementPhase) {
              prevPhaseRef.current = result.movementPhase;
              setPhase(result.movementPhase);
            }

            if (prevRepCountRef.current !== result.repCount) {
              prevRepCountRef.current = result.repCount;
              setDetectedReps(result.repCount);
            }

            if (Math.abs(prevScoreRef.current - result.formScoreThisFrame) >= 2) {
              prevScoreRef.current = result.formScoreThisFrame;
              setFormScore(result.formScoreThisFrame);
            }
            frameScoresRef.current.push(result.formScoreThisFrame);

            // Handle repetition event
            if (result.repCompletedThisFrame) {
              setRepCompletedPulse(true);
              setTimeout(() => setRepCompletedPulse(false), 800);

              globalVoiceCoach.speakRepCount(result.repCount);

              repRecordsRef.current.push({
                repNumber: result.repCount,
                durationMs: 2000,
                formScore: result.formScoreThisFrame,
                observations: [...result.observations],
                wasCameraVerified: true,
              });
            }

            // Handle feedback & voice corrections
            const feedbackResult = feedbackRef.current.processObservations(
              result.observations,
              timestamp
            );
            setActiveFeedback(feedbackResult.active);

            if (feedbackResult.newSpeechCue && !result.repCompletedThisFrame) {
              globalVoiceCoach.speakCorrection(feedbackResult.newSpeechCue);
            }

            // Render high-contrast skeleton overlay
            if (canvas) {
              const ctx = canvas.getContext('2d');
              if (ctx) {
                canvas.width = video.videoWidth || 640;
                canvas.height = video.videoHeight || 480;

                if (showSkeleton) {
                  let theme: 'volt' | 'warning' | 'alert' = 'volt';
                  if (result.formScoreThisFrame < 70) theme = 'alert';
                  else if (result.formScoreThisFrame < 85) theme = 'warning';

                  mirrorPoseService.drawSkeleton(ctx, smoothed, canvas.width, canvas.height, {
                    highlightJoints: feedbackResult.active?.highlightJoints,
                    colorTheme: theme,
                    mirrorHorizontally: cameraState.facing === 'user',
                  });
                } else {
                  ctx.clearRect(0, 0, canvas.width, canvas.height);
                }
              }
            }
          } else {
            // Counting is paused for this frame (no person, unreliable landmarks, or still reacquiring). Draw what the model returned so
            // the user can see why; drawSkeleton already skips landmarks below its own visibility floor.
            if (canvas) {
              const ctx = canvas.getContext('2d');
              if (ctx) {
                if (drawable && showSkeleton) {
                  canvas.width = video.videoWidth || 640;
                  canvas.height = video.videoHeight || 480;
                  mirrorPoseService.drawSkeleton(ctx, drawable, canvas.width, canvas.height, {
                    colorTheme: 'warning',
                    mirrorHorizontally: cameraState.facing === 'user',
                  });
                } else {
                  ctx.clearRect(0, 0, canvas.width, canvas.height);
                }
              }
            }
          }
        }
      }

      animFrameRef.current = requestAnimationFrame(loop);
    };

    animFrameRef.current = requestAnimationFrame(loop);

    return () => {
      isRunning = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [cameraState.status, cameraState.facing, isPaused, showSkeleton, isHold, clearAttemptNotice, handleNotCountedAttempt]);

  // Manual correction only changes the adjustment delta. The raw detected count is never modified, so later camera
  // frames can neither erase nor duplicate it. The delta is clamped so the final count cannot go below zero.
  const handleManualRepAdjust = (delta: number) => {
    if (isHold || completionLockedRef.current || isHeldRef.current) return;
    setRepAdjustment((prev) => applyRepAdjustment(prevRepCountRef.current, prev, delta));
  };

  // Reset puts the adjustment back to zero, so the final count equals the camera count again. It touches nothing else:
  // not the detected count, not the engine, not the collected attempt assessments or ROM results, not the observations.
  // Setting an absolute 0 (not a delta) makes it idempotent, so a double tap or a rapid burst cannot over-correct.
  const handleResetAdjustment = () => {
    if (isHold || completionLockedRef.current || isHeldRef.current) return;
    setRepAdjustment(0);
  };

  // Any change to what the user sees clears the notice and any pending hold confirmation.
  useEffect(() => {
    setZeroConfirmed(false);
    setCompletionNotice(null);
  }, [detectedReps, repAdjustment]);

  // Complete Set handler
  const handleFinishSet = useCallback(() => {
    // The dialog does not trap keyboard focus, so the buttons behind it must refuse too.
    if (completionLockedRef.current || isHeldRef.current) return;

    const scores = frameScoresRef.current;
    if (scores.length === 0) {
      // No camera frame was ever analysed: there is nothing to record, so no score is invented.
      setCompletionNotice(
        'No movement has been tracked yet. Get into position until the skeleton appears, or discard this set.'
      );
      return;
    }

    const detected = prevRepCountRef.current;
    const adjustment = isHold ? 0 : repAdjustment;
    const finalReps = isHold ? 0 : computeFinalReps(detected, adjustment);
    // A repetition set cannot be recorded with zero final reps. There is no confirmation path: repeated taps keep
    // showing the same message, so the restriction cannot be bypassed. Nothing is recorded; the user can correct
    // the count with + or discard the set.
    if (!isHold && finalReps === 0) {
      setCompletionNotice(
        'At least one repetition is required to complete a set. Use + to correct the count, or discard this set.'
      );
      return;
    }

    // Static holds (Plank) are timed, not counted, so the repetition rule does not apply. A hold with no good-form
    // time keeps its own explicit second-tap confirmation.
    if (isHold && detected === 0 && !zeroConfirmed) {
      setZeroConfirmed(true);
      setCompletionNotice(
        'No good-form hold time was recorded. Tap Complete Set again to record it anyway, or discard this set.'
      );
      return;
    }

    completionLockedRef.current = true;
    setSetLocked(true);
    globalVoiceCoach.stop();

    const avgScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);

    const setData: MirrorSetData = {
      setNumber: initialSetNumber,
      targetReps: targetReps ?? exercise.defaultTargetReps,
      targetDurationSec: targetDurationSec ?? exercise.defaultTargetDurationSec,
      detectedReps: isHold ? 0 : detected,
      userAdjustedReps: adjustment,
      finalReps,
      ...(isHold ? { holdSeconds: detected } : {}),
      activeDurationSec: activeSeconds,
      averageFormScore: avgScore,
      reps: repRecordsRef.current,
      observationsSummary: feedbackRef.current.getObservationsSummary(),
      // A static hold has no movement attempts, so it carries no list at all.
      ...(isHold ? {} : { attemptAssessments: [...attemptsRef.current] }),
    };

    try {
      onSetCompleted(setData);
    } catch (error) {
      // The set was not recorded: release the guard so the user can try again instead of being stuck.
      completionLockedRef.current = false;
      setSetLocked(false);
      setCompletionNotice(
        error instanceof MirrorSetRejectedError ? error.message : 'The set could not be recorded. Please try again.'
      );
    }
  }, [
    initialSetNumber,
    repAdjustment,
    zeroConfirmed,
    isHold,
    activeSeconds,
    targetReps,
    targetDurationSec,
    exercise,
    onSetCompleted,
  ]);

  const targetCount = exercise.isStaticHold
    ? targetDurationSec ?? exercise.defaultTargetDurationSec ?? 45
    : targetReps ?? exercise.defaultTargetReps ?? 12;

  // The displayed count is always the final count. For a static hold it is the good-form hold in seconds.
  const currentCount = isHold ? detectedReps : computeFinalReps(detectedReps, repAdjustment);

  const formatAdjustment = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `-${Math.abs(n)}` : '0');

  const formatTimer = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="relative flex flex-col h-[calc(100dvh-5.5rem)] lg:h-[calc(100dvh-6rem)] max-w-5xl mx-auto rounded-3xl overflow-hidden bg-black border border-line shadow-2xl select-none">
      {/* Edge-to-edge Viewport */}
      <div className="relative flex-1 w-full h-full overflow-hidden flex items-center justify-center bg-zinc-950">
        {/* Video feed */}
        <video
          ref={videoRef}
          playsInline
          muted
          className={cn(
            'absolute inset-0 w-full h-full object-cover',
            cameraState.facing === 'user' && '-scale-x-100'
          )}
        />

        {/* Skeleton Canvas Overlay */}
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-cover pointer-events-none" />

        {/* Celebration Flash upon Rep Completion */}
        {repCompletedPulse && (
          <div className="absolute inset-0 bg-accent/20 pointer-events-none animate-in fade-in duration-150" />
        )}

        {/* Paused Dimmer */}
        {isPaused && (
          <div className="absolute inset-0 bg-black/75 backdrop-blur-sm z-30 flex flex-col items-center justify-center p-6 text-center">
            <Pause className="w-16 h-16 text-volt-adaptive mb-3" />
            <h3 className="text-2xl font-bold text-white">Workout Paused</h3>
            <p className="text-xs text-zinc-300 max-w-xs mt-1 mb-6">
              Take a breath. Press resume when you are ready to continue.
            </p>
            <div className="flex gap-3">
              <Button
                variant="primary"
                size="lg"
                onClick={handleResume}
                icon={<Play className="w-4 h-4 fill-current" />}
              >
                Resume
              </Button>
              <Button variant="secondary" size="lg" onClick={handleFinishSet}>
                End Set
              </Button>
            </div>
          </div>
        )}

        {/* Top HUD Overlay */}
        <div className="absolute top-0 inset-x-0 p-4 sm:p-6 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-start justify-between z-20">
          <div>
            <div className="flex items-center gap-2">
              <Badge tone="accent">Set {initialSetNumber}</Badge>
              <span className="text-xs font-semibold text-zinc-200">{exercise.name}</span>
            </div>
            <div className="text-2xl sm:text-3xl font-mono font-bold text-white mt-1">
              {formatTimer(activeSeconds)}
            </div>
          </div>

          {/* Quick HUD controls */}
          <div className="flex items-center gap-2">
            <button
              onClick={toggleVoice}
              className={cn(
                'p-2.5 rounded-full backdrop-blur-md border transition-colors',
                isVoiceEnabled
                  ? 'bg-accent/20 border-accent/40 text-volt-adaptive'
                  : 'bg-black/60 border-white/20 text-zinc-400'
              )}
              title={isVoiceEnabled ? 'Voice coaching active' : 'Voice muted'}
              aria-label="Toggle voice coach"
            >
              {isVoiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              onClick={() => setShowSkeleton((prev) => !prev)}
              className={cn(
                'p-2.5 rounded-full backdrop-blur-md border transition-colors',
                showSkeleton
                  ? 'bg-accent/20 border-accent/40 text-volt-adaptive'
                  : 'bg-black/60 border-white/20 text-zinc-400'
              )}
              title={showSkeleton ? 'Skeleton overlay visible' : 'Skeleton hidden'}
              aria-label="Toggle skeleton"
            >
              {showSkeleton ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>

            {cameraState.canSwitch && (
              <button
                onClick={handleSwitchCamera}
                className="p-2.5 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white hover:bg-black/80 transition-colors"
                title="Flip Camera"
                aria-label="Switch Camera"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Center Prominent Rep / Metric HUD */}
        <div className="absolute right-4 sm:right-6 top-24 z-20 flex flex-col items-end">
          <div className="p-3 sm:p-4 rounded-2xl bg-black/60 backdrop-blur-md border border-white/15 text-right shadow-2xl">
            <div className="text-label uppercase font-mono tracking-wider text-zinc-400">
              {exercise.isStaticHold ? 'Good Form Hold' : 'Final Reps'}
            </div>
            <div className="text-4xl sm:text-5xl font-black text-volt-adaptive drop-shadow-[0_0_20px_rgba(204,255,0,0.4)]">
              <span data-testid="mirror-final-count">{currentCount}</span>
              <span className="text-base sm:text-lg font-normal text-zinc-400 ml-1">
                / {targetCount}
                {exercise.isStaticHold && 's'}
              </span>
            </div>

            {/* Stage 4: the three values kept apart. Camera count and the user's correction are separate; the big number is their sum. */}
            {!isHold && (
              <div data-testid="mirror-count-breakdown" className="mt-2 pt-2 border-t border-white/10 text-label font-mono tracking-wide space-y-0.5">
                <div className="flex justify-between gap-4 text-zinc-300">
                  <span className="text-zinc-400">Camera detected</span>
                  <span data-testid="mirror-camera-count">{detectedReps}</span>
                </div>
                <div className="flex justify-between gap-4 text-zinc-300">
                  <span className="text-zinc-400">Your adjustment</span>
                  <span data-testid="mirror-adjustment">{formatAdjustment(repAdjustment)}</span>
                </div>
                {repAdjustment !== 0 && (
                  <div data-testid="mirror-adjustment-note" className="text-zinc-400 normal-case">
                    {repAdjustment > 0
                      ? `${repAdjustment} added by you, not detected by the camera`
                      : `${Math.abs(repAdjustment)} removed by you from the camera count`}
                  </div>
                )}
              </div>
            )}

            {/* Attempts that were not counted: live tally, never part of the count */}
            {!isHold && notCountedAttempts > 0 && (
              <div data-testid="mirror-not-counted" className="mt-1.5 text-label font-mono uppercase tracking-wider text-zinc-400">
                Not counted: {notCountedAttempts}
              </div>
            )}
            {/* Stage 3: why, by what the range measurement could say. Distinguishes a measured short range from an unconfirmed one and from a tracking gap. */}
            {!isHold && notCountedAttempts > 0 && (romTally.limited > 0 || romTally.uncertain > 0 || romTally.unavailable > 0) && (
              <div data-testid="mirror-rom-breakdown" className="mt-0.5 text-label font-mono tracking-wide text-zinc-500">
                {[
                  romTally.limited > 0 ? `${romClassLabel('limited')} ${romTally.limited}` : null,
                  romTally.uncertain > 0 ? `${romClassLabel('uncertain')} ${romTally.uncertain}` : null,
                  romTally.unavailable > 0 ? `${romClassLabel('unavailable')} (tracking) ${romTally.unavailable}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}

            {/* Movement Phase Tag */}
            <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-2/80 text-label font-semibold text-zinc-200 border border-line">
              <span className="w-2 h-2 rounded-full bg-volt-adaptive animate-pulse" />
              <span className="capitalize">{trackingStatus === 'unstable' || trackingStatus === 'lost' ? 'Tracking paused' : phase}</span>
            </div>
          </div>

          {/* Manual rep adjust buttons (repetition exercises only; a hold is time, not reps) */}
          {!isHold && (
          <div className="flex flex-wrap items-center justify-end gap-1.5 mt-2">
            <button
              onClick={() => handleManualRepAdjust(-1)}
              disabled={setLocked || currentCount === 0}
              className="p-2 rounded-xl bg-black/60 backdrop-blur-md text-zinc-300 hover:text-white border border-white/10 disabled:opacity-40"
              title="Remove 1 rep from the count"
              aria-label="Subtract 1 rep"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => handleManualRepAdjust(1)}
              disabled={setLocked}
              className="p-2 rounded-xl bg-black/60 backdrop-blur-md text-zinc-300 hover:text-white border border-white/10 disabled:opacity-40"
              title="Add 1 rep to the count"
              aria-label="Add 1 rep"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleResetAdjustment}
              disabled={setLocked || repAdjustment === 0}
              className="px-2.5 py-2 rounded-xl bg-black/60 backdrop-blur-md text-zinc-300 hover:text-white border border-white/10 disabled:opacity-40 inline-flex items-center gap-1 text-label font-mono uppercase tracking-wider"
              title={repAdjustment === 0 ? 'No correction to reset' : 'Remove your correction and use the camera count'}
              aria-label="Reset to camera count"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
          )}
        </div>

        {/* Real-time Dynamic Form Feedback Banner */}
        {activeFeedback && (
          <div className="absolute top-24 left-4 sm:left-6 z-20 max-w-xs sm:max-w-sm animate-in slide-in-from-left duration-200">
            <div
              className={cn(
                'p-3.5 rounded-2xl backdrop-blur-md border shadow-2xl flex items-start gap-2.5',
                activeFeedback.category === 'positive'
                  ? 'bg-emerald-950/85 border-emerald-500/50 text-emerald-200'
                  : activeFeedback.severity === 'warning' || activeFeedback.severity === 'error'
                  ? 'bg-amber-950/90 border-amber-500/60 text-amber-100'
                  : 'bg-zinc-900/90 border-accent/40 text-zinc-100'
              )}
            >
              {activeFeedback.category === 'positive' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : activeFeedback.severity === 'warning' ? (
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <Info className="w-5 h-5 text-accent shrink-0 mt-0.5" />
              )}
              <div className="text-xs">
                <span className="font-bold block uppercase tracking-wider text-label text-zinc-400">
                  Form Coaching
                </span>
                <span className="font-semibold text-sm leading-snug">{activeFeedback.message}</span>
              </div>
            </div>
          </div>
        )}

        {/* Why the latest attempt was not counted. Triggered once per attempt, not per frame. */}
        {attemptNotice && (
          <div className="absolute inset-x-6 bottom-36 flex justify-center z-20">
            <div
              role="status"
              aria-live="polite"
              data-testid="mirror-attempt-notice"
              className="px-4 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 bg-zinc-900/90 border-accent/40 text-zinc-100"
            >
              <Info className="w-4 h-4 text-accent" />
              <span>{attemptNotice}</span>
            </div>
          </div>
        )}

        {/* Tracking state: partly hidden / lost (counting paused) / recovered. No confidence percentage is shown. */}
        {trackingBanner && (
          <div className="absolute inset-x-6 bottom-24 flex justify-center z-20">
            <div
              role="status"
              aria-live="polite"
              data-testid="mirror-tracking-banner"
              data-tracking-status={trackingStatus}
              className={cn(
                'px-4 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2',
                trackingBanner.tone === 'danger' && 'bg-red-950/90 border-red-500/50 text-red-200',
                trackingBanner.tone === 'warning' && 'bg-amber-950/90 border-amber-500/60 text-amber-100',
                trackingBanner.tone === 'success' && 'bg-emerald-950/85 border-emerald-500/50 text-emerald-200'
              )}
            >
              {trackingBanner.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <AlertTriangle className={cn('w-4 h-4', trackingBanner.tone === 'danger' ? 'text-red-400' : 'text-amber-400')} />
              )}
              <span>{trackingBanner.text}</span>
            </div>
          </div>
        )}

        {completionNotice && (
          <div className="absolute inset-x-4 bottom-28 flex justify-center z-30">
            <div
              role="alert"
              className="max-w-md px-4 py-2 rounded-xl bg-amber-950/90 border border-amber-500/60 text-amber-100 text-xs font-semibold"
            >
              {completionNotice}
            </div>
          </div>
        )}

        {/* Bottom Control Bar */}
        <div className="absolute bottom-0 inset-x-0 p-4 sm:p-6 bg-gradient-to-t from-black/90 via-black/60 to-transparent flex items-center justify-between z-20">
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={handlePauseToggle}
              icon={
                isPaused ? (
                  <Play className="w-4 h-4 fill-current" />
                ) : (
                  <Pause className="w-4 h-4" />
                )
              }
            >
              {isPaused ? 'Resume' : 'Pause'}
            </Button>

            <button
              onClick={onCancelSession}
              className="text-xs text-zinc-400 hover:text-white px-3 py-2 transition-colors"
            >
              Discard
            </button>
          </div>

          <div className="flex items-center gap-3">
            <Button
              variant="primary"
              size="lg"
              onClick={handleFinishSet}
              icon={<CheckCircle2 className="w-4 h-4" />}
            >
              Complete Set
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
