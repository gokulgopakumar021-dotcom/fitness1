import React from 'react';
import { Info } from 'lucide-react';
import type { UserProfile } from '../../types';
import { hasStarterTargets, isNutritionConfirmed } from '../../utils/nutritionConfirmation';
import { Button } from '../ui';

export interface ConfirmCurrentTargetsNoticeProps {
  profile: UserProfile;
  /** Confirms the targets exactly as they are (sets only `targetsConfirmed`). */
  onConfirm: () => void;
  className?: string;
}

/** For targets the person already customised but never confirmed. The starter banner covers untouched starter values. */
export const ConfirmCurrentTargetsNotice: React.FC<ConfirmCurrentTargetsNoticeProps> = ({ profile, onConfirm, className = '' }) => {
  if (isNutritionConfirmed(profile) || hasStarterTargets(profile)) return null;
  return (
    <div
      role="note"
      aria-label="Confirm your targets"
      className={`rounded-xl border border-line-strong bg-surface-2 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 ${className}`}
    >
      <div className="flex items-start gap-2.5 flex-1 min-w-0">
        <Info className="w-4 h-4 mt-0.5 text-accent shrink-0" aria-hidden />
        <p className="text-sm text-[var(--text-primary)]">
          Your nutrition targets are not confirmed yet.
          <span className="block text-xs text-[var(--text-secondary)] mt-0.5">
            Confirming keeps your current numbers exactly as they are and includes nutrition in your scorecard.
          </span>
        </p>
      </div>
      <Button variant="secondary" size="md" onClick={onConfirm}>
        Confirm my current targets
      </Button>
    </div>
  );
};
