import React, { useMemo, useState } from 'react';
import { Search, SearchX, X, Dumbbell, Eye } from 'lucide-react';
import { db } from '../../storage/db';
import { pickDataset } from '../../utils/dataset';
import {
  NO_FILTERS,
  buildPickerCatalog,
  equipmentOptions,
  filterPickerCatalog,
  hasActiveFilters,
  muscleOptions,
  type PickerFilters
} from '../../utils/exercisePicker';
import { formatHistoryDate, getPreviousPerformance, summarizeSets } from '../../utils/previousPerformance';
import { ExercisePostureModal } from '../posture/ExercisePostureModal';
import { EmptyState } from '../ui';
import type { UserProfile, WorkoutPlan, WorkoutSession } from '../../types';

/**
 * U5-C: the exercises the person already has (routines + logged history), searchable and filterable
 * by muscle and equipment. Built on the U4-B picker utilities, so names, identity keys and history
 * matching are the same as in the workout tracker. No new catalogue and no new records.
 */
const FilterSelect: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string; count: number }>;
}> = ({ label, value, onChange, options }) => (
  <label className="flex-1 min-w-[140px] text-xs text-zinc-400">
    <span className="block mb-1">{label}</span>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full min-h-11 rounded-xl bg-surface-2 border border-line-strong px-3 text-base text-white"
    >
      <option value="">All</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label} ({o.count})
        </option>
      ))}
    </select>
  </label>
);

export const MyExercisesPanel: React.FC<{ profile?: UserProfile }> = ({ profile }) => {
  const [filters, setFilters] = useState<PickerFilters>(NO_FILTERS);
  const [guide, setGuide] = useState<string | null>(null);

  const { plans, sessions } = useMemo<{ plans: WorkoutPlan[]; sessions: WorkoutSession[] }>(() => {
    const demo = db.isDemoModeActive();
    return {
      plans: db.getPlans() ?? [],
      sessions: pickDataset(db.getSessions() ?? [], demo).filter((s) => s.status === 'completed')
    };
  }, []);

  const catalog = useMemo(() => buildPickerCatalog(plans, sessions), [plans, sessions]);
  const muscles = useMemo(() => muscleOptions(catalog), [catalog]);
  const equipment = useMemo(() => equipmentOptions(catalog), [catalog]);
  const shown = useMemo(() => filterPickerCatalog(catalog, filters), [catalog, filters]);

  if (catalog.length === 0) {
    return (
      <EmptyState
        icon={<Dumbbell className="w-5 h-5" />}
        title="No exercises yet"
        description="Exercises from your routines and logged workouts appear here. Create a routine or finish a workout to build your list, or browse the Video library."
      />
    );
  }

  return (
    <div>
      <div className="relative mb-3">
        <Search className="w-5 h-5 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
        <input
          type="search"
          value={filters.query}
          onChange={(e) => setFilters({ ...filters, query: e.target.value })}
          placeholder="Search your exercises"
          aria-label="Search your exercises"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="w-full h-12 pl-11 pr-12 rounded-xl bg-surface-2 border border-line-strong text-base text-white placeholder:text-zinc-500 outline-none focus:border-accent [&::-webkit-search-cancel-button]:hidden"
        />
        {filters.query && (
          <button
            type="button"
            aria-label="Clear exercise search"
            onClick={() => setFilters({ ...filters, query: '' })}
            className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center rounded-xl text-zinc-400 hover:text-white"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-3 mb-3">
        <FilterSelect label="Muscle" value={filters.muscle} onChange={(muscle) => setFilters({ ...filters, muscle })} options={muscles} />
        <FilterSelect label="Equipment" value={filters.equipment} onChange={(equip) => setFilters({ ...filters, equipment: equip })} options={equipment} />
      </div>

      <div className="flex items-center justify-between mb-2 text-xs text-zinc-400" role="status">
        <span>
          {shown.length} of {catalog.length} exercises
        </span>
        {hasActiveFilters(filters) && (
          <button type="button" onClick={() => setFilters(NO_FILTERS)} className="min-h-11 px-2 font-semibold text-zinc-200">
            Clear filters
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={<SearchX className="w-5 h-5" />} title="No exercises match" description="Try a shorter name, or clear the muscle and equipment filters." />
      ) : (
        <ul className="space-y-2" aria-label="My exercises">
          {shown.map((e) => {
            const prev = getPreviousPerformance(sessions, e.name);
            return (
              <li key={e.key} className="rounded-xl bg-surface-2 border border-line px-3.5 py-3 flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-zinc-100 break-words">{e.name}</p>
                  <p className="mt-0.5 text-xs text-zinc-400 capitalize">
                    {[e.muscleGroup, e.equipment].filter(Boolean).join(' · ')}
                    {e.repRange ? ` · ${e.repRange} reps` : ''}
                  </p>
                  <p className="mt-1 text-xs text-zinc-300">
                    {prev
                      ? `Last: ${formatHistoryDate(prev.date)} · ${summarizeSets(prev.workingSets, prev.topWeight > 0)}`
                      : 'Not logged yet'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGuide(e.name)}
                  aria-label={`Form guide for ${e.name}`}
                  className="min-h-11 min-w-11 flex items-center justify-center rounded-xl text-zinc-300 hover:text-white bg-surface-3"
                >
                  <Eye className="w-5 h-5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <ExercisePostureModal exerciseName={guide ?? ''} isOpen={guide !== null} onClose={() => setGuide(null)} profile={profile} />
    </div>
  );
};
