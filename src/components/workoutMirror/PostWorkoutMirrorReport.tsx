import React from 'react';
import {
  CheckCircle2,
  Sparkles,
  Trophy,
  Flame,
  Clock,
  RotateCcw,
  Save,
  ArrowRight,
  TrendingUp,
  AlertCircle,
} from 'lucide-react';
import { ExerciseDefinition, MirrorSetData, WorkoutMirrorSession } from '../../types/workoutMirror';
import { isHoldExercise, sumHoldSeconds } from '../../services/workoutMirror/repCount';
import {
  computeTrackingQuality,
  describeCorrections,
  describeTargetOutcome,
  evaluateTargets,
  splitCountProvenance,
  summarizeCorrections,
} from '../../services/workoutMirror/reportMetrics';
import type { SetReview } from '../../services/workoutMirror/setReview';
import { MirrorSetReviewList } from './MirrorSetReviewList';
import { Card } from '../ui/Card';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { cn } from '../ui/cn';

interface PostWorkoutMirrorReportProps {
  exercise: ExerciseDefinition;
  session: WorkoutMirrorSession;
  onLogAnotherSet: () => void;
  onSaveAndExit: () => void;
  onDiscard: () => void;
  /** Set by the container when the last save attempt failed. The report stays on screen so the user can retry. */
  saveError?: string | null;
  /** Attempt details per set (same order as session.sets). In memory only: never part of the saved record. */
  setReviews?: (SetReview | undefined)[];
}

export const PostWorkoutMirrorReport: React.FC<PostWorkoutMirrorReportProps> = ({
  exercise,
  session,
  onLogAnotherSet,
  onSaveAndExit,
  onDiscard,
  saveError,
  setReviews,
}) => {
  // User-facing totals use the single final count (a stored 0 stays 0); the raw camera count is shown separately.
  const isHold = Boolean(exercise.isStaticHold) || isHoldExercise(session.exerciseId);
  // Provenance: sets recorded with the final-count model have a known raw camera count. Legacy sets (no `finalReps`)
  // only have a historical total, which is shown but never presented as camera-verified and never given a raw count.
  const provenance = splitCountProvenance(session.sets, session.exerciseId);
  const totalReps = provenance.totalFinalReps;
  const detectedReps = provenance.detectedReps;
  const legacySetCount = provenance.legacySets.length;
  const allLegacy = session.sets.length > 0 && provenance.recordedSets.length === 0;
  const correctionNote = describeCorrections(summarizeCorrections(session.sets, session.exerciseId));
  const totalHoldSeconds = sumHoldSeconds(session.sets, session.exerciseId);
  const tracking = computeTrackingQuality(session.sets, session.exerciseId);
  const targetCaption = describeTargetOutcome(evaluateTargets(session.sets, session.exerciseId));
  const plural = (n: number) => (n === 1 ? '' : 's');

  let trackingCaption = '';
  let trackingTone = 'text-zinc-400';
  if (tracking.available) {
    trackingCaption = !tracking.adjusted
      ? 'No manual corrections'
      : tracking.comparedSets > 1
      ? `Adjusted in ${tracking.adjustedSets} of ${tracking.comparedSets} sets`
      : 'Adjusted by you';
    if (tracking.legacyExcluded) trackingCaption += ' • new sets only';
    // Neutral when uncorrected: agreement with the user's own edits is not a quality verdict.
    trackingTone = tracking.adjusted ? 'text-amber-400' : 'text-zinc-100';
  } else {
    trackingCaption =
      tracking.reason === 'hold'
        ? 'Not applicable to holds'
        : tracking.reason === 'legacy'
        ? 'Not available for legacy records'
        : 'No reps to compare';
  }

  const formatDuration = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}m ${secs}s`;
  };

  // Extract top technique issues from all sets
  const allCorrections: Record<string, number> = {};
  for (const set of session.sets) {
    for (const [msg, count] of Object.entries(set.observationsSummary || {})) {
      allCorrections[msg] = (allCorrections[msg] ?? 0) + count;
    }
  }

  const sortedCorrections = Object.entries(allCorrections).sort((a, b) => b[1] - a[1]);
  const topCorrection = sortedCorrections[0];

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Hero Achievement Card */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-surface via-surface to-surface-2 p-6 sm:p-8 border border-line shadow-2xl">
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent/15 border border-accent/30 text-accent text-xs font-semibold mb-3">
              <Trophy className="w-3.5 h-3.5 text-volt-adaptive" />
              <span>Workout Mirror report</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              {exercise.name}
            </h2>
            <p className="mt-1 text-sm text-zinc-300">
              {session.sets.length} Set{session.sets.length > 1 ? 's' : ''} Completed •{' '}
              {formatDuration(session.totalDurationSec)} Active Time
            </p>
          </div>

          {/* Unsaved state: nothing is stored until the save action is used. */}
          <div
            data-testid="report-save-status"
            className="flex flex-col items-start sm:items-center justify-center p-4 rounded-2xl bg-black/40 border border-amber-500/30 shrink-0 max-w-[14rem]"
          >
            <Badge tone="warning">Not saved yet</Badge>
            <p className="mt-2 text-xs text-zinc-300 sm:text-center">
              Select “Save form report” to keep its counts and camera cues.
            </p>
          </div>
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-4 border-line">
          <div className="text-xs text-zinc-400 font-medium">{isHold ? 'Good-form Hold' : allLegacy ? 'Total Reps' : 'Confirmed Reps'}</div>
          <div className="text-2xl font-bold text-white mt-1">{isHold ? `${totalHoldSeconds}s` : totalReps}</div>
          {isHold ? (
            <div className="text-label text-zinc-400 mt-1">Timed by camera</div>
          ) : allLegacy ? (
            <div data-testid="report-total-caption" className="text-label text-zinc-400 mt-1">
              Legacy count, not camera-verified
            </div>
          ) : (
            <>
              <div data-testid="report-total-caption" className="text-label text-zinc-400 mt-1">
                {detectedReps} counted by camera
              </div>
              {correctionNote && (
                <div data-testid="report-adjusted-note" className="text-label text-amber-400 mt-0.5">
                  {correctionNote}
                </div>
              )}
              {legacySetCount > 0 && (
                <div data-testid="report-legacy-note" className="text-label text-zinc-400 mt-0.5">
                  Includes {legacySetCount} legacy set{plural(legacySetCount)}, not camera-verified
                </div>
              )}
            </>
          )}
        </Card>

        <Card className="p-4 border-line">
          <div className="text-xs text-zinc-400 font-medium">Active Sets</div>
          <div className="text-2xl font-bold text-white mt-1">{session.sets.length}</div>
          <div data-testid="report-target-caption" className="text-label text-zinc-400 mt-1">
            {targetCaption}
          </div>
        </Card>

        <Card className="p-4 border-line">
          <div className="text-xs text-zinc-400 font-medium">Active Duration</div>
          <div className="text-2xl font-bold text-white mt-1">
            {formatDuration(session.totalDurationSec)}
          </div>
          <div className="text-label text-zinc-400 mt-1">Excluding rest</div>
        </Card>

        <Card className="p-4 border-line">
          <div className="text-xs text-zinc-400 font-medium">Count Agreement</div>
          <div
            data-testid="report-agreement-value"
            className={cn('text-2xl font-bold mt-1', tracking.available ? trackingTone : 'text-zinc-400')}
          >
            {tracking.available ? `${tracking.percent}%` : 'N/A'}
          </div>
          <div data-testid="report-agreement-caption" className="text-label text-zinc-400 mt-1">
            {trackingCaption}
          </div>
          <div data-testid="report-agreement-explanation" className="text-label text-zinc-500 mt-1">
            Compares the camera count with your corrected final count. It does not measure tracking or movement quality.
          </div>
        </Card>
      </div>

      <MirrorSetReviewList
        exerciseId={session.exerciseId}
        exerciseName={session.exerciseName}
        isHold={isHold}
        sets={session.sets}
        reviews={setReviews}
      />

      {/* Technique Feedback Breakdown */}
      <Card className="p-6 border-line space-y-4">
        <h3 className="text-base font-bold text-white flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-accent" />
          Camera Cues
        </h3>

        {/* Top correction advice if any were detected */}
        {topCorrection && (
          <div data-testid="report-camera-cue-card" className="p-4 rounded-xl bg-surface-2 border border-line flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-zinc-400 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
                Most frequent camera cue ({topCorrection[1]} time{plural(topCorrection[1])})
              </h4>
              <p className="text-xs text-zinc-100 mt-1">{topCorrection[0]}</p>
            </div>
          </div>
        )}

        {!topCorrection && (
          <p data-testid="report-no-cues" className="text-xs text-zinc-400">
            No camera form cues were recorded for this session.
          </p>
        )}
      </Card>

      <Card data-testid="report-data-limitations" className="space-y-2">
        <h3 className="text-base font-bold text-white">About this data</h3>
        <ul className="list-disc pl-4 space-y-1 text-xs text-zinc-400">
          <li>
            Camera measurements come from 2D pose points seen by one camera. They cover only what is named for each set and are
            not a complete biomechanical analysis.
          </li>
          {!isHold && (
            <>
              <li>Only interruptions that dropped a movement attempt are listed. Brief tracking pauses between reps are not recorded.</li>
              <li>Range and attempt details are available in this unsaved report only. Saving does not keep them.</li>
            </>
          )}
          {legacySetCount > 0 && <li>Legacy records have no separate camera count, range assessment or attempt history.</li>}
        </ul>
      </Card>

      {/* Honest note: Mirror reps live in Mirror history, not the workout log */}
      <p className="text-xs text-zinc-400 text-center sm:text-left">
        Save form report adds this report to Workout Mirror history. These reps are not added to your
        workout log, so enter your sets there yourself.
      </p>

      {saveError && (
        <div
          role="alert"
          data-testid="report-save-error"
          className="p-4 rounded-xl bg-danger/10 border border-danger/30 text-xs text-zinc-100"
        >
          {saveError}
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
        <button
          onClick={onDiscard}
          className="text-xs text-zinc-400 hover:text-white px-4 py-2 transition-colors order-3 sm:order-1"
        >
          Discard Session
        </button>

        <div className="flex items-center gap-3 w-full sm:w-auto order-1 sm:order-2">
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            onClick={onLogAnotherSet}
            icon={<RotateCcw className="w-4 h-4" />}
          >
            Another set
          </Button>

          <Button
            variant="primary"
            size="lg"
            fullWidth
            onClick={onSaveAndExit}
            icon={<Save className="w-4 h-4" />}
          >
            Save form report
          </Button>
        </div>
      </div>
    </div>
  );
};
