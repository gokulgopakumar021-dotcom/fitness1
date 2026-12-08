import React from 'react';
import { HeartPulse } from 'lucide-react';
import { ReadinessResult } from '../../utils/readiness';

/** The R1 status as words. No score. */
export const ReadinessTile: React.FC<{ readiness: ReadinessResult; isDemoMode: boolean; className: string; onClick: () => void }> = ({ readiness, isDemoMode, className, onClick }) => (
  <button type="button" onClick={onClick} className={`${className} space-y-2`}>
    <div className="flex items-center justify-between text-[var(--text-secondary)]">
      <span className="text-xs font-medium">Readiness</span>
      <HeartPulse className="w-4 h-4 text-volt-adaptive" aria-hidden />
    </div>
    <div className="text-lg font-bold leading-tight text-[var(--text-primary)]">{isDemoMode ? 'Demo data' : readiness.label}</div>
    <div className="text-xs text-[var(--text-secondary)]">
      {isDemoMode ? 'Not a readiness assessment' : readiness.provisional ? 'Provisional estimate from your logs' : 'Estimate from your logs'}
    </div>
  </button>
);
