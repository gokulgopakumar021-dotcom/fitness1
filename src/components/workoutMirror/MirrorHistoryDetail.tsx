import React from 'react';
import { ArrowLeft } from 'lucide-react';
import {
  formatActiveTime,
  formatSessionDate,
  MirrorHistoryItem,
  readSavedSetFigures,
} from '../../services/workoutMirror/mirrorHistory';
import type { MirrorSetData, WorkoutMirrorExerciseId } from '../../types/workoutMirror';
import { MirrorSetReviewList } from './MirrorSetReviewList';
import { Card } from '../ui/Card';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { PageHeader } from '../ui/PageHeader';

interface MirrorHistoryDetailProps {
  item: MirrorHistoryItem;
  onBack: () => void;
}

const Figure: React.FC<{ label: string; value: string; testId: string }> = ({ label, value, testId }) => (
  <div className="min-w-0">
    <dt className="text-label text-zinc-400">{label}</dt>
    <dd data-testid={testId} className="text-lg font-bold text-white break-words">
      {value}
    </dd>
  </div>
);

/**
 * Read-only review of one saved Workout Mirror session. It receives the session the history list already read, renders it
 * through the saved-session mode of the set review, and offers no way to change, correct, delete or resave anything.
 */
export const MirrorHistoryDetail: React.FC<MirrorHistoryDetailProps> = ({ item, onBack }) => {
  const total = item.isHold
    ? { label: 'Total hold', value: item.totalHoldSeconds }
    : { label: 'Confirmed reps', value: item.totalReps };
  const totalText = total.value === null ? 'Not recorded' : item.isHold ? `${total.value}s` : String(total.value);

  return (
    <div className="space-y-4" data-testid="mirror-history-detail">
      <PageHeader
        title={item.exerciseName}
        description="Saved Workout Mirror session"
        actions={
          <Button variant="secondary" size="sm" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>
            Back to history
          </Button>
        }
      />

      <p data-testid="mirror-detail-notice" className="text-xs text-zinc-400">
        Your Workout Mirror history is stored on this device and is not synced across devices.
      </p>

      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p data-testid="mirror-detail-date" className="text-xs text-zinc-400">
            {`Session date: ${formatSessionDate(item.sessionDate)}`}
          </p>
          {item.legacySetCount > 0 && <Badge>Includes legacy sets</Badge>}
        </div>
        <dl className="grid grid-cols-3 gap-3">
          <Figure label="Active time" value={formatActiveTime(item.activeSec)} testId="mirror-detail-active" />
          <Figure label="Sets" value={String(item.setCount)} testId="mirror-detail-sets" />
          <Figure label={total.label} value={totalText} testId="mirror-detail-total" />
        </dl>
        <p className="text-xs text-zinc-400">
          Active time is the time spent exercising, not the full length of the session including rests.
        </p>
        {total.value === null && (
          <p data-testid="mirror-detail-total-note" className="text-xs text-zinc-400">
            {item.exerciseKnown
              ? 'No total is shown because at least one set has a missing or unreadable count.'
              : 'This exercise is no longer in the exercise list, so no total is shown.'}
          </p>
        )}
        {item.legacySetCount > 0 && (
          <p data-testid="mirror-detail-legacy" className="text-xs text-zinc-400">
            {`${item.legacySetCount} of ${item.setCount} ${item.setCount === 1 ? 'set was' : 'sets were'} saved by an earlier version of Workout Mirror. Older records have no camera-verified count or range assessment, so none is shown for them.`}
          </p>
        )}
      </Card>

      {item.sets.length === 0 ? (
        <p data-testid="mirror-detail-no-sets" className="text-xs text-zinc-400">
          This session has no stored sets.
        </p>
      ) : (
        <MirrorSetReviewList
          exerciseId={item.exerciseId as WorkoutMirrorExerciseId}
          exerciseName={item.exerciseName}
          isHold={item.isHold}
          sets={item.sets as MirrorSetData[]}
          savedFigures={(set) => readSavedSetFigures(set, item)}
        />
      )}
    </div>
  );
};
