import React, { useMemo } from 'react';
import { ArrowLeft, History } from 'lucide-react';
import {
  formatActiveTime,
  formatSessionDate,
  MirrorHistoryItem,
  readMirrorHistory,
} from '../../services/workoutMirror/mirrorHistory';
import { Card } from '../ui/Card';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { PageHeader } from '../ui/PageHeader';

interface MirrorHistoryListProps {
  onBack: () => void;
  /** When provided, each session offers a read-only detail view. */
  onOpenSession?: (item: MirrorHistoryItem) => void;
}

const Figure: React.FC<{ label: string; value: string; testId: string }> = ({ label, value, testId }) => (
  <div className="min-w-0">
    <dt className="text-label text-zinc-400">{label}</dt>
    <dd data-testid={testId} className="text-lg font-bold text-white break-words">
      {value}
    </dd>
  </div>
);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function totalFigure(item: MirrorHistoryItem): { label: string; value: string } {
  if (item.isHold) {
    return {
      label: 'Total hold',
      value: item.totalHoldSeconds === null ? 'Not recorded' : `${item.totalHoldSeconds}s`,
    };
  }
  return {
    label: 'Confirmed reps',
    value: item.totalReps === null ? 'Not recorded' : String(item.totalReps),
  };
}

const HistoryItem: React.FC<{ item: MirrorHistoryItem; onOpen?: (item: MirrorHistoryItem) => void }> = ({ item, onOpen }) => {
  const total = totalFigure(item);
  return (
    <Card data-testid="mirror-history-item" className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h3 data-testid="mirror-history-name" className="font-semibold text-lg text-zinc-100 min-w-0 break-words">
          {item.exerciseName}
        </h3>
        {item.isHold && <Badge tone="info">Hold</Badge>}
      </div>
      <p data-testid="mirror-history-date" className="text-xs text-zinc-400">
        {`Session date: ${formatSessionDate(item.sessionDate)}`}
      </p>
      <dl className="grid grid-cols-3 gap-3">
        <Figure label="Active time" value={formatActiveTime(item.activeSec)} testId="mirror-history-active" />
        <Figure label="Sets" value={String(item.setCount)} testId="mirror-history-sets" />
        <Figure label={total.label} value={total.value} testId="mirror-history-total" />
      </dl>
      {item.legacySetCount > 0 && (
        <p data-testid="mirror-history-legacy" className="text-xs text-zinc-400">
          {`${plural(item.legacySetCount, 'set was', 'sets were')} saved by an earlier version of Workout Mirror. Counts for ${
            item.legacySetCount === 1 ? 'it are' : 'them are'
          } historical totals and were not checked against the camera.`}
        </p>
      )}
      {!item.exerciseKnown && (
        <p data-testid="mirror-history-unknown" className="text-xs text-zinc-400">
          This exercise is no longer in the exercise list, so its total is not shown.
        </p>
      )}
      {onOpen && (
        <Button
          variant="secondary"
          size="sm"
          aria-label={`View review of ${item.exerciseName}, ${formatSessionDate(item.sessionDate)}`}
          onClick={() => onOpen(item)}
        >
          View review
        </Button>
      )}
    </Card>
  );
};

/** Read-only list of saved Workout Mirror sessions. Reads once on open and never writes. */
export const MirrorHistoryList: React.FC<MirrorHistoryListProps> = ({ onBack, onOpenSession }) => {
  const { items, skippedCount } = useMemo(() => readMirrorHistory(), []);

  return (
    <div className="space-y-4" data-testid="mirror-history">
      <PageHeader
        title="Workout Mirror history"
        description="Sessions you completed and saved with Workout Mirror."
        actions={
          <Button variant="secondary" size="sm" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>
            Back to exercises
          </Button>
        }
      />

      <p data-testid="mirror-history-notice" className="text-xs text-zinc-400">
        Your Workout Mirror history is stored on this device and is not synced across devices.
      </p>

      {skippedCount > 0 && (
        <p data-testid="mirror-history-skipped" role="status" className="text-xs text-warning">
          {`${plural(skippedCount, 'saved record', 'saved records')} could not be displayed. ${
            skippedCount === 1 ? 'It has' : 'They have'
          } not been changed or deleted.`}
        </p>
      )}

      {items.length === 0 ? (
        <EmptyState
          icon={<History className="w-5 h-5" />}
          title="No saved Workout Mirror sessions to show"
          description="Completed Workout Mirror sessions that you save will appear here. This list only covers sessions saved on this device, so it does not mean you have never exercised."
        />
      ) : (
        <div className="space-y-3">
          {items.map((item, index) => (
            <HistoryItem key={`${item.id}-${index}`} item={item} onOpen={onOpenSession} />
          ))}
        </div>
      )}
    </div>
  );
};
