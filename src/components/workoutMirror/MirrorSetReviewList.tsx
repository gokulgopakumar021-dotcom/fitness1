import React from 'react';
import { MirrorSetData, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import {
  resolveSetDetectedReps,
  resolveSetFinalReps,
  resolveSetHoldSeconds,
} from '../../services/workoutMirror/repCount';
import { isLegacySet } from '../../services/workoutMirror/reportMetrics';
import type { SavedSetFigures } from '../../services/workoutMirror/mirrorHistory';
import {
  countOutcomes,
  countRom,
  describeRomMeasure,
  describeSavedRomMeasure,
  groupRomFindings,
  groupSavedRomFindings,
  OUTCOME_COPY,
  readAttempts,
  ROM_LABELS,
} from '../../services/workoutMirror/setReview';
import { Card } from '../ui/Card';
import { Badge } from '../ui/Badge';

interface MirrorSetReviewListProps {
  exerciseId: WorkoutMirrorExerciseId;
  exerciseName: string;
  isHold: boolean;
  sets: MirrorSetData[];
  /**
   * Saved-session mode (read-only history). When given, every figure comes from the validated saved figures and every
   * ROM line is worded from the stored assessment alone, so nothing is clamped to zero or read from the current rules.
   * Without it (the live report) behaviour is exactly as before.
   */
  savedFigures?: (set: MirrorSetData) => SavedSetFigures;
}

const Figure: React.FC<{ label: string; value: string; testId: string }> = ({ label, value, testId }) => (
  <div className="min-w-0">
    <dt className="text-label text-zinc-400">{label}</dt>
    <dd data-testid={testId} className="text-lg font-bold text-white break-words">
      {value}
    </dd>
  </div>
);

const RepSetBody: React.FC<{
  exerciseId: WorkoutMirrorExerciseId;
  set: MirrorSetData;
  saved?: SavedSetFigures;
}> = ({ exerciseId, set, saved }) => {
  const legacy = saved ? saved.legacy : isLegacySet(set);
  const final: number | null = saved ? saved.final : resolveSetFinalReps(set, exerciseId);
  const camera: number | null = saved ? saved.camera : resolveSetDetectedReps(set, exerciseId);
  const delta: number | null = saved ? saved.adjustment : (final as number) - (camera as number);
  const signed = delta !== null && delta > 0 ? `+${delta}` : String(delta);
  const stored = readAttempts(set);
  const recorded = stored.attempts !== null;
  const attempts = stored.attempts ?? [];
  const measure = saved ? describeSavedRomMeasure(attempts) : describeRomMeasure(exerciseId);
  const findings = saved ? groupSavedRomFindings(attempts) : groupRomFindings(exerciseId, attempts);
  const outcomes = countOutcomes(attempts);
  const countsUnreadable = camera === null || final === null || delta === null;

  return (
    <>
      <dl className="grid grid-cols-3 gap-2">
        <Figure testId="set-camera-count" label="Camera counted" value={legacy || camera === null ? 'Not recorded' : String(camera)} />
        <Figure
          testId="set-adjustment"
          label="Your adjustment"
          value={legacy || delta === null ? 'Not recorded' : delta === 0 ? 'None' : signed}
        />
        <Figure testId="set-final-count" label="Final reps" value={final === null ? 'Not recorded' : String(final)} />
      </dl>
      <p data-testid="set-count-explanation" className="text-xs text-zinc-400">
        {saved?.kind === 'unknown'
          ? 'This exercise is no longer in the exercise list, so the counts for this set are not shown.'
          : legacy
          ? 'Legacy record: only a total was stored. It is unverified, with no separate camera count.'
          : countsUnreadable
          ? 'Some counts for this set are missing or could not be read, so no comparison is shown.'
          : delta === 0
          ? `${camera} from camera, no adjustment = ${final} final.`
          : `${camera} from camera ${delta > 0 ? '+' : '−'} ${Math.abs(delta)} ${delta > 0 ? 'added' : 'removed'} by you = ${final} final.`}
      </p>

      <div className="space-y-1 text-xs">
        <p data-testid="set-rom-summary" className="text-zinc-300">
          <span className="text-zinc-400">Range of motion: </span>
          {attempts.length === 0
            ? !recorded && stored.unreadable
              ? 'Unavailable. The stored assessment data could not be read.'
              : legacy
              ? 'Not assessed. This legacy record has no range data.'
              : recorded
              ? 'Not assessed. No movement attempt was assessed in this set.'
              : 'Unavailable. No assessment was recorded for this set.'
            : countRom(attempts)
                .map((c) => `${ROM_LABELS[c.classification]} ${c.count}`)
                .join(' · ')}
        </p>
        <p data-testid="set-attempt-summary" className="text-zinc-300">
          <span className="text-zinc-400">Movement attempts: </span>
          {outcomes.length === 0
            ? !recorded && stored.unreadable
              ? 'The stored attempt history could not be read.'
              : legacy
              ? 'Legacy record, no attempt history.'
              : recorded
              ? 'None recorded.'
              : 'No attempt history was recorded for this set.'
            : outcomes.map((o) => `${OUTCOME_COPY[o.outcome].label} ${o.count}`).join(' · ')}
        </p>
        {stored.unreadable && (
          <p data-testid="set-unreadable" className="text-zinc-400">
            Some stored assessment data for this set could not be read and is not shown.
          </p>
        )}
        {!legacy && delta !== null && delta > 0 && (
          <p className="text-zinc-400">Reps you added have no camera range or attempt assessment of their own.</p>
        )}
      </div>

      {attempts.length > 0 && (
        <details data-testid="set-details" className="text-xs">
          <summary className="cursor-pointer text-zinc-300 hover:text-white py-1">What these results mean</summary>
          <div className="mt-2 space-y-3">
            {measure && <p className="text-zinc-400">{measure}</p>}
            <ul className="space-y-1">
              {findings.map((f) => (
                <li key={`${f.classification}-${f.message}`} className="text-zinc-300">
                  <span className="text-white">
                    {ROM_LABELS[f.classification]} ({f.count}):
                  </span>{' '}
                  {f.message}
                  {f.measured && <span className="block text-zinc-400">{f.measured}</span>}
                </li>
              ))}
            </ul>
            <ul className="space-y-1">
              {outcomes.map((o) => (
                <li key={o.outcome} className="text-zinc-300">
                  <span className="text-white">{OUTCOME_COPY[o.outcome].label}:</span> {OUTCOME_COPY[o.outcome].explanation}
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}
    </>
  );
};

/** One block per completed set: what the camera counted, what the user changed, and what was (and was not) assessed. */
export const MirrorSetReviewList: React.FC<MirrorSetReviewListProps> = ({
  exerciseId,
  exerciseName,
  isHold,
  sets,
  savedFigures,
}) => (
  <section aria-label="Set-by-set review" className="space-y-3">
    <h3 className="text-base font-bold text-white">Set-by-set review</h3>
    {sets.map((set, index) => {
      const saved = savedFigures?.(set);
      const legacy = saved ? saved.legacy : isLegacySet(set);
      return (
        <Card key={`${set.setNumber}-${index}`} data-testid="report-set" tone="outline" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-white">
              {exerciseName} · Set {set.setNumber}
            </h4>
            {legacy && <Badge>Legacy record</Badge>}
          </div>
          {isHold ? (
            <>
              <dl>
                <Figure
                  testId="set-hold"
                  label={legacy ? 'Recorded hold (legacy, unverified)' : 'Good-form hold, timed by camera'}
                  value={saved ? (saved.holdSeconds === null ? 'Not recorded' : `${saved.holdSeconds}s`) : `${resolveSetHoldSeconds(set, exerciseId)}s`}
                />
              </dl>
              <p data-testid="set-rom-summary" className="text-xs text-zinc-300">
                Plank is timed, so repetition counts and range of motion are not assessed. Tracking interruptions during a hold are
                not recorded.
              </p>
            </>
          ) : (
            <RepSetBody exerciseId={exerciseId} set={set} saved={saved} />
          )}
        </Card>
      );
    })}
  </section>
);
