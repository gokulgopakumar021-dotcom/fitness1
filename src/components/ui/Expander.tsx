import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from './cn';

interface Props {
  title: React.ReactNode;
  /** Optional one-line preview shown beside the title while collapsed. */
  summary?: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
  /** Controlled mode. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/**
 * The one "show more" pattern: secondary detail (methodology, fine print, advanced options) lives behind a 44px trigger.
 * Content stays in the DOM when closed (hidden), so it keeps its state and is not announced to assistive tech.
 */
export const Expander: React.FC<Props> = ({ title, summary, children, defaultOpen = false, open: controlled, onOpenChange, className }) => {
  const [inner, setInner] = useState(defaultOpen);
  const open = controlled ?? inner;
  const id = useId();
  const toggle = () => {
    const next = !open;
    if (controlled === undefined) setInner(next);
    onOpenChange?.(next);
  };
  return (
    <div className={cn('border-t border-line', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        className="w-full min-h-11 py-2 flex items-center justify-between gap-3 text-left text-sm font-medium text-white touch-press"
      >
        <span className="min-w-0 flex items-baseline gap-2">
          <span className="truncate">{title}</span>
          {summary && !open && <span className="text-xs font-normal text-zinc-400 truncate">{summary}</span>}
        </span>
        <ChevronDown className={cn('w-4 h-4 shrink-0 text-zinc-400 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      <div id={id} role="region" hidden={!open} className="pb-3 text-sm text-zinc-300">
        {children}
      </div>
    </div>
  );
};
