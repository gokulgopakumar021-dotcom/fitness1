import React from 'react';
import { Trophy } from 'lucide-react';
import { Button, Modal } from '../ui';
import { formatDuration, type WorkoutRecapData } from '../../utils/workoutRecap';
import { formatHistoryDate, summarizeSets } from '../../utils/previousPerformance';

interface WorkoutRecapProps {
  recap: WorkoutRecapData;
  unit: string;
  /** False when the session could not be read back from storage after saving. */
  saved: boolean;
  onClose: () => void;
}

const setsText = (sets: Array<{ weight: number; reps: number }>, unit: string) =>
  sets.some((s) => s.weight > 0) ? `${summarizeSets(sets, true)} ${unit}` : `${summarizeSets(sets, false)} reps`;

const finishedText = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

/** Training summary shown after a workout is finished. Display only: it never writes anything. */
export const WorkoutRecap: React.FC<WorkoutRecapProps> = ({ recap, unit, saved, onClose }) => {
  const hasSets = recap.completedSets > 0;
  const stats = [
    { label: 'Duration', value: recap.durationSeconds === null ? 'Not recorded' : formatDuration(recap.durationSeconds) },
    ...(hasSets
      ? [
          { label: 'Exercises completed', value: `${recap.exercises.length} of ${recap.totalExercises}` },
          { label: 'Sets completed', value: `${recap.completedSets} of ${recap.totalSets}` },
          {
            label: `Working volume (${unit})`,
            value: recap.volume > 0 ? recap.volume.toLocaleString() : 'No weighted sets'
          }
        ]
      : [])
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={saved ? 'Workout saved' : 'Workout finished'}
      description={recap.routineName ? `${recap.dayName} · ${recap.routineName}` : recap.dayName}
      footer={
        <Button onClick={onClose} fullWidth>
          Done
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        {!saved && (
          <p role="alert" className="rounded-control border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-zinc-200">
            This workout could not be saved on this device (storage may be full). Note down anything you want to keep.
          </p>
        )}
        {recap.finishedAt && <p className="text-xs text-zinc-400">Finished {finishedText(recap.finishedAt)}</p>}

        <dl className="grid grid-cols-2 gap-2">
          {stats.map((m) => (
            <div key={m.label} className="rounded-control bg-surface-2 border border-line px-3 py-2.5 min-w-0">
              <dt className="text-label text-zinc-400">{m.label}</dt>
              <dd className="text-base font-mono font-bold text-white tabular mt-0.5 break-words">{m.value}</dd>
            </div>
          ))}
        </dl>

        {!hasSets && (
          <p className="text-zinc-300">
            No sets were marked complete, so there are no set, volume or record figures for this workout.
          </p>
        )}
        {recap.completedWarmupSets > 0 && (
          <p className="text-xs text-zinc-500">
            Sets completed includes {recap.completedWarmupSets} warm-up {recap.completedWarmupSets === 1 ? 'set' : 'sets'}.
            Volume counts working sets only.
          </p>
        )}

        {recap.records.length > 0 && (
          <section aria-label="New heaviest weights" className="rounded-control border border-accent/30 bg-accent/10 p-3">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-volt-adaptive">
              <Trophy className="w-3.5 h-3.5" aria-hidden /> New heaviest weight in your log
            </h3>
            <ul className="mt-1.5 space-y-1">
              {recap.records.map((r) => (
                <li key={r.exerciseName} className="break-words text-zinc-200">
                  {r.exerciseName}: {r.weight} {unit} (previous best {r.previousBest} {unit})
                </li>
              ))}
            </ul>
          </section>
        )}

        {recap.exercises.length > 0 && (
          <section aria-label="Exercises in this workout">
            <h3 className="text-xs font-semibold text-zinc-400 mb-1.5">What you did</h3>
            <ul className="space-y-1.5">
              {recap.exercises.map((e, i) => (
                <li key={`${e.name}-${i}`} className="rounded-control border border-line px-3 py-2">
                  <p className="font-semibold text-white break-words">{e.name}</p>
                  <p className="text-xs font-mono text-zinc-300 tabular break-words">
                    {e.completedWorkingSets.length > 0
                      ? setsText(e.completedWorkingSets, unit)
                      : `${e.completedWarmupSets} warm-up only`}
                  </p>
                  {e.previous && (
                    <p className="text-xs text-zinc-500 break-words">
                      Before ({formatHistoryDate(e.previous.date)}): {setsText(e.previous.workingSets, unit)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {saved && recap.nextUpDayName && (
          <p className="text-zinc-300">
            Next up: <strong className="font-semibold text-white">{recap.nextUpDayName}</strong>
          </p>
        )}
      </div>
    </Modal>
  );
};
