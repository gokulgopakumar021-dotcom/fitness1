import React from 'react';
import { Lock } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { PREMIUM_FEATURES } from '../../lib/premiumFeatures';

/** Short names for the sheet title where the registry label is longer than what the person sees in the app. */
const TITLES: Record<string, string> = {
  'ai-coach': 'Coach',
  'workout-mirror': 'Workout Mirror',
  'video-library': 'Exercises'
};

const GENERIC = { title: 'Premium feature', summary: 'This feature is part of the premium features in Iron Log AI.' };

interface Props {
  /** A PREMIUM_FEATURES id, or null when closed. An unknown or missing id still opens a generic, accurate sheet. */
  featureId: string | null | undefined;
  open: boolean;
  onClose: () => void;
  onSeePlans: () => void;
}

/**
 * In-context preview shown when a locked premium feature is tapped. Presentation only: it never grants access, and both actions only
 * close the sheet or open the existing billing screen. No prices, trial lengths or discounts are stated here; the billing screen owns those.
 */
export const PremiumPreviewSheet: React.FC<Props> = ({ featureId, open, onClose, onSeePlans }) => {
  const feature = PREMIUM_FEATURES.find((f) => f.id === featureId);
  const title = feature ? (TITLES[feature.id] ?? feature.label) : GENERIC.title;
  const summary = feature?.summary ?? GENERIC.summary;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 w-full">
          <Button variant="ghost" onClick={onClose}>
            Not now
          </Button>
          <Button onClick={onSeePlans}>See plans</Button>
        </div>
      }
    >
      <div className="space-y-3" data-premium-preview={feature?.id ?? 'generic'}>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-warning">
          <Lock className="w-3.5 h-3.5" aria-hidden />
          Premium
        </span>
        <p className="text-sm text-[var(--text-primary)]">{summary}</p>
        <p className="text-xs text-[var(--text-secondary)]">Available through the applicable Iron Log AI trial or subscription.</p>
      </div>
    </Modal>
  );
};
