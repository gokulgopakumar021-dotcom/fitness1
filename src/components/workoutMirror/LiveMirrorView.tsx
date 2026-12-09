import React, { useEffect, useRef, useState, useCallback } from 'react';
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
import {
  LandmarkSmoothingFilter,
  evaluateBodyVisibility,
} from '../../services/workoutMirror/jointGeometry';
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
}

export const LiveMirrorView: React.FC<LiveMirrorViewProps> = ({
  exercise,
  cameraController,
  initialSetNumber = 1,
  targetReps,
  targetDurationSec,
  onSetCompleted,
  onCancelSession,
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
  const [phase, setPhase] = useState<MovementPhase>('idle');
  const [formScore, setFormScore] = useState(95);
  const [trackingConfidence, setTrackingConfidence] = useState(100);
  const [activeFeedback, setActiveFeedback] = useState<ActiveFeedbackItem | null>(null);
  const [repCompletedPulse, setRepCompletedPulse] = useState(false);

  const [sessionStartTime] = useState(() => Date.now());
  const [activeSeconds, setActiveSeconds] = useState(0);

  // Engine, filter, feedback instances
  const engineRef = useRef<IExerciseEngine>(createExerciseEngine(exercise.id));
  const filterRef = useRef<LandmarkSmoothingFilter>(new LandmarkSmoothingFilter(0.65));
  const feedbackRef = useRef<FeedbackEngine>(new FeedbackEngine());
  const repRecordsRef = useRef<RepetitionRecord[]>([]);
  const frameScoresRef = useRef<number[]>([]);
  const animFrameRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const prevPhaseRef = useRef<MovementPhase>('idle');
  const prevRepCountRef = useRef<number>(0);
  const prevScoreRef = useRef<number>(100);
  const prevConfidenceRef = useRef<number>(100);
  // Synchronous guard: one deliberate completion produces one set, even for two taps before React re-renders.
  const completionLockedRef = useRef(false);
  const isHold = Boolean(exercise.isStaticHold);

  // Sync voice coach setting
  const toggleVoice = () => {
    const next = !isVoiceEnabled;
    setIsVoiceEnabled(next);
    globalVoiceCoach.setEnabled(next);
  };

  // Timer loop for workout duration
  useEffect(() => {
    if (isPaused) return;
    const interval = setInterval(() => {
      setActiveSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isPaused]);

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

  // Main high-performance frame processing loop
  useEffect(() => {
    if (cameraState.status !== 'granted') return;

    let isRunning = true;

    const loop = (timestamp: number) => {
      if (!isRunning) return;

      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (!isPaused && video && video.readyState >= 2) {
        if (timestamp - lastFrameTimeRef.current >= 32) {
          lastFrameTimeRef.current = timestamp;

          // Run on-device MediaPipe inference
          const rawLandmarks = mirrorPoseService.detectForVideo(video, timestamp);

          if (rawLandmarks) {
            // Smooth jitter
            const smoothed = filterRef.current.filter(rawLandmarks);

            // Evaluate visibility & tracking quality
            const visibility = evaluateBodyVisibility(smoothed);
            const conf = Math.round(visibility.averageConfidence * 100);
            if (Math.abs(prevConfidenceRef.current - conf) >= 5) {
              prevConfidenceRef.current = conf;
              setTrackingConfidence(conf);
            }

            // Analyze exercise technique and repetitions
            const engine = engineRef.current;
            const result = engine.processFrame(smoothed, timestamp);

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
            // No person detected in this frame
            if (prevConfidenceRef.current !== 0) {
              prevConfidenceRef.current = 0;
              setTrackingConfidence(0);
            }
            if (canvas) {
              const ctx = canvas.getContext('2d');
              if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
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
  }, [cameraState.status, cameraState.facing, isPaused, showSkeleton]);

  // Manual correction only changes the adjustment delta. The raw detected count is never modified, so later camera
  // frames can neither erase nor duplicate it. The delta is clamped so the final count cannot go below zero.
  const handleManualRepAdjust = (delta: number) => {
    if (isHold || completionLockedRef.current) return;
    setRepAdjustment((prev) => applyRepAdjustment(prevRepCountRef.current, prev, delta));
  };

  // Any change to what the user sees clears the notice and any pending hold confirmation.
  useEffect(() => {
    setZeroConfirmed(false);
    setCompletionNotice(null);
  }, [detectedReps, repAdjustment]);

  // Complete Set handler
  const handleFinishSet = useCallback(() => {
    if (completionLockedRef.current) return;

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
    };

    try {
      onSetCompleted(setData);
    } catch (error) {
      // The set was not recorded: release the guard so the user can try again instead of being stuck.
      completionLockedRef.current = false;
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
                onClick={() => setIsPaused(false)}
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
                onClick={() => cameraController.switchCamera()}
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
              {exercise.isStaticHold ? 'Good Form Hold' : 'Reps Completed'}
            </div>
            <div className="text-4xl sm:text-5xl font-black text-volt-adaptive drop-shadow-[0_0_20px_rgba(204,255,0,0.4)]">
              <span data-testid="mirror-final-count">{currentCount}</span>
              <span className="text-base sm:text-lg font-normal text-zinc-400 ml-1">
                / {targetCount}
                {exercise.isStaticHold && 's'}
              </span>
            </div>

            {/* Movement Phase Tag */}
            <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-2/80 text-label font-semibold text-zinc-200 border border-line">
              <span className="w-2 h-2 rounded-full bg-volt-adaptive animate-pulse" />
              <span className="capitalize">{phase}</span>
            </div>
          </div>

          {/* Manual rep adjust buttons (repetition exercises only; a hold is time, not reps) */}
          {!isHold && (
          <div className="flex items-center gap-1.5 mt-2">
            <button
              onClick={() => handleManualRepAdjust(-1)}
              className="p-2 rounded-xl bg-black/60 backdrop-blur-md text-zinc-300 hover:text-white border border-white/10"
              title="Decrement rep"
              aria-label="Subtract 1 rep"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => handleManualRepAdjust(1)}
              className="p-2 rounded-xl bg-black/60 backdrop-blur-md text-zinc-300 hover:text-white border border-white/10"
              title="Increment rep"
              aria-label="Add 1 rep"
            >
              <Plus className="w-3.5 h-3.5" />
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

        {/* Tracking Confidence Warning if user leaves frame */}
        {trackingConfidence < 40 && (
          <div className="absolute inset-x-6 bottom-24 flex justify-center z-20">
            <div className="px-4 py-2 rounded-xl bg-red-950/90 border border-red-500/50 text-red-200 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400" />
              <span>Step back into camera view for accurate tracking</span>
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
              onClick={() => setIsPaused((prev) => !prev)}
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
