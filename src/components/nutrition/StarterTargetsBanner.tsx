import React from 'react';
import { Info } from 'lucide-react';
import type { UserProfile } from '../../types';
import { areTargetsProvisional } from '../../utils/firstRun';
import { Button } from '../ui';

export interface StarterTargetsBannerProps {
  profile: UserProfile;
  /** Opens the existing Goal Wizard (or the screen that hosts it). */
  onUpdate: () => void;
  /** Confirms the starter values unchanged (sets only `targetsConfirmed`). Optional so older call sites keep working. */
  onKeep?: () => void;
  className?: string;
}

/** Shown only while nutrition targets are still the app's starter values. Disappears once the person confirms or sets targets. */
export const StarterTargetsBanner: React.FC<StarterTargetsBannerProps> = ({ profile, onUpdate, onKeep, className = '' }) => {
  if (!areTargetsProvisional(profile)) return null;
  return (
    <div
      role="note"
      aria-label="Starter targets"
      className={`rounded-xl border border-line-strong bg-surface-2 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 ${className}`}
    >
      <div className="flex items-start gap-2.5 flex-1 min-w-0">
        <Info className="w-4 h-4 mt-0.5 text-accent shrink-0" aria-hidden />
        <p className="text-sm text-[var(--text-primary)]">
          These are starter targets. Update them to match your goals.
          <span className="block text-xs text-[var(--text-secondary)] mt-0.5">They are general starting values, not advice tailored to you.</span>
        </p>
      </div>
      <div className="flex flex-col sm:flex-row gap-2 shrink-0">
        <Button variant="secondary" size="md" onClick={onUpdate}>
          Update my targets
        </Button>
        {onKeep && (
          <Button variant="ghost" size="md" onClick={onKeep}>
            Keep these targets
          </Button>
        )}
      </div>
    </div>
  );
};
