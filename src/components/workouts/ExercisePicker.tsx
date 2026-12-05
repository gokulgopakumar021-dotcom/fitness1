import React, { useMemo, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { Button, Input, Select, cn } from '../ui';
import {
  NO_FILTERS,
  equipmentOptions,
  filterPickerCatalog,
  hasActiveFilters,
  muscleOptions,
  type PickerExercise,
  type PickerFilters
} from '../../utils/exercisePicker';

interface ExercisePickerProps {
  catalog: PickerExercise[];
  /** Identity keys of exercises already in the workout. */
  addedKeys: Set<string>;
  onAdd: (exercise: PickerExercise) => void;
}

/**
 * Search + filter list used inside the Add Exercise sheet. Adding keeps the sheet open so several
 * exercises can be added in one visit; already-added exercises are shown as "Added" and cannot be added twice.
 */
export const ExercisePicker: React.FC<ExercisePickerProps> = ({ catalog, addedKeys, onAdd }) => {
  const [filters, setFilters] = useState<PickerFilters>(NO_FILTERS);
  const muscles = useMemo(() => muscleOptions(catalog), [catalog]);
  const equipment = useMemo(() => equipmentOptions(catalog), [catalog]);
  const results = useMemo(() => filterPickerCatalog(catalog, filters), [catalog, filters]);
  const active = hasActiveFilters(filters);

  if (catalog.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-zinc-400">
        No saved exercises yet. Create a custom movement to add your first one.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {/* Search and filters stay together at the top so results are one scroll away */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" aria-hidden />
          <Input
            type="search"
            inputMode="search"
            value={filters.query}
            onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
            placeholder="Search exercises"
            aria-label="Search exercises"
            autoComplete="off"
            className="pl-9 pr-11 text-left"
          />
          {filters.query !== '' && (
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...f, query: '' }))}
              className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center rounded-control text-zinc-400 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" aria-hidden />
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Select
            value={filters.muscle}
            onChange={(e) => setFilters((f) => ({ ...f, muscle: e.target.value }))}
            aria-label="Filter by muscle group"
          >
            <option value="">All muscles</option>
            {muscles.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label} ({o.count})
              </option>
            ))}
          </Select>
          <Select
            value={filters.equipment}
            onChange={(e) => setFilters((f) => ({ ...f, equipment: e.target.value }))}
            aria-label="Filter by equipment"
          >
            <option value="">All equipment</option>
            {equipment.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label} ({o.count})
              </option>
            ))}
          </Select>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs text-zinc-400 min-h-6" aria-live="polite">
          <span>
            {results.length} of {catalog.length} exercises
          </span>
          {active && (
            <button
              type="button"
              onClick={() => setFilters(NO_FILTERS)}
              className="min-h-11 px-2 text-accent font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-control"
            >
              Clear all
            </button>
          )}
        </div>
      </div>

      {results.length === 0 ? (
        <div className="py-6 text-center space-y-2" role="status">
          <p className="text-sm text-white font-medium">No exercises match</p>
          <p className="text-xs text-zinc-400">Try a different word, or clear the filters. You can also create a custom movement.</p>
          {active && (
            <Button variant="secondary" size="sm" onClick={() => setFilters(NO_FILTERS)} className="min-h-11">
              Clear search and filters
            </Button>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-line rounded-control border border-line" aria-label="Exercises">
          {results.map((ex) => {
            const added = addedKeys.has(ex.key);
            return (
              <li key={ex.key} className={cn('flex items-center gap-3 px-3 py-2', added && 'bg-accent/10')} data-added={added ? 'true' : 'false'}>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white break-words">{ex.name}</p>
                  <p className="text-xs text-zinc-400 capitalize">
                    {[ex.muscleGroup, ex.equipment].filter(Boolean).join(' · ')}
                  </p>
                </div>
                {added ? (
                  <span className="inline-flex min-h-11 items-center gap-1 px-2 text-xs font-semibold text-accent" aria-label={`${ex.name} is already in this workout`}>
                    <Check className="w-4 h-4" aria-hidden /> Added
                  </span>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="min-h-11 shrink-0"
                    onClick={() => onAdd(ex)}
                    aria-label={`Add ${ex.name}`}
                    icon={<Plus className="w-4 h-4" aria-hidden />}
                  >
                    Add
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
