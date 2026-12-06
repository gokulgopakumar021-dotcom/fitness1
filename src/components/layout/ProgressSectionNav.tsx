import React from 'react';
import { Button } from '../ui';
import type { NavTab } from './Navbar';

/**
 * U5-B: Today / Insights / Strength / History as connected sections of one progress experience.
 * "Insights" also owns the charts and records screen (`reports`), shown as a secondary choice so
 * no existing screen is removed. Tab ids and URL hashes are untouched.
 */
export const PROGRESS_TABS: readonly NavTab[] = ['home', 'dashboard', 'reports', 'progression', 'timeline'];

export const isProgressTab = (tab: string): boolean => (PROGRESS_TABS as readonly string[]).includes(tab);

const SECTIONS: Array<{ id: 'home' | 'dashboard' | 'progression' | 'timeline'; label: string; tabs: string[] }> = [
  { id: 'home', label: 'Today', tabs: ['home'] },
  { id: 'dashboard', label: 'Insights', tabs: ['dashboard', 'reports'] },
  { id: 'progression', label: 'Strength', tabs: ['progression'] },
  { id: 'timeline', label: 'History', tabs: ['timeline'] }
];

interface Props {
  currentTab: string;
  onNavigate: (tab: NavTab) => void;
  isDemoMode: boolean;
  onClearDemoData?: () => void;
}

export const ProgressSectionNav: React.FC<Props> = ({ currentTab, onNavigate, isDemoMode, onClearDemoData }) => {
  const insightsActive = currentTab === 'dashboard' || currentTab === 'reports';
  return (
    <div className="max-w-6xl mx-auto mb-5 space-y-3">
      {isDemoMode && (
        <div
          role="status"
          data-testid="demo-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200"
        >
          <span>
            <strong className="font-semibold">Demo data.</strong> Everything below is sample data, not your training.
          </span>
          {onClearDemoData && (
            <Button variant="ghost" size="sm" onClick={onClearDemoData}>
              Clear demo data
            </Button>
          )}
        </div>
      )}
      <nav aria-label="Progress sections" className="flex gap-1 rounded-xl bg-white/5 p-1">
        {SECTIONS.map((s) => {
          const active = s.tabs.includes(currentTab);
          return (
            <button
              key={s.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onNavigate(s.id)}
              className={`flex-1 min-h-[44px] rounded-lg px-2 text-sm font-semibold transition-colors ${
                active ? 'bg-white text-black' : 'text-zinc-300 hover:bg-white/10'
              }`}
            >
              {s.label}
            </button>
          );
        })}
      </nav>
      {insightsActive && (
        <div role="group" aria-label="Insights view" className="flex gap-2 text-sm">
          <button
            type="button"
            aria-pressed={currentTab === 'dashboard'}
            onClick={() => onNavigate('dashboard')}
            className={`min-h-[44px] rounded-full px-4 ${currentTab === 'dashboard' ? 'bg-white/15 text-white' : 'text-zinc-400'}`}
          >
            Overview
          </button>
          <button
            type="button"
            aria-pressed={currentTab === 'reports'}
            onClick={() => onNavigate('reports')}
            className={`min-h-[44px] rounded-full px-4 ${currentTab === 'reports' ? 'bg-white/15 text-white' : 'text-zinc-400'}`}
          >
            Charts &amp; records
          </button>
        </div>
      )}
    </div>
  );
};
