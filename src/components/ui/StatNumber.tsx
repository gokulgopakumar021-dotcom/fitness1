import React from 'react';
import { cn } from './cn';

type Size = 'md' | 'lg' | 'xl';
type DeltaTone = 'positive' | 'negative' | 'neutral';

const VALUE_SIZES: Record<Size, string> = {
  md: 'text-2xl font-bold',
  lg: 'text-4xl font-bold',
  // Hero figures use the display face
  xl: 'font-display text-6xl sm:text-7xl font-bold leading-none',
};
const TONES: Record<DeltaTone, string> = {
  positive: 'text-success',
  negative: 'text-danger',
  neutral: 'text-zinc-400',
};

interface Props {
  value: React.ReactNode;
  unit?: string;
  label?: string;
  /** Change versus a baseline, e.g. "+2.5 kg". Always text, so meaning never depends on colour alone. */
  delta?: string;
  deltaTone?: DeltaTone;
  size?: Size;
  className?: string;
}

/** A single headline figure: big tabular number, small unit, optional label and delta. No container, so it sits on any surface. */
export const StatNumber: React.FC<Props> = ({ value, unit, label, delta, deltaTone = 'neutral', size = 'lg', className }) => (
  <div className={cn('min-w-0', className)}>
    {label && <p className="text-xs font-medium text-zinc-400 mb-1">{label}</p>}
    <p className="flex items-baseline gap-1.5 min-w-0">
      <span className={cn('tabular tracking-tight text-white', VALUE_SIZES[size])}>{value}</span>
      {unit && <span className="text-sm font-medium text-zinc-400">{unit}</span>}
    </p>
    {delta && <p className={cn('text-xs font-medium mt-1 tabular', TONES[deltaTone])}>{delta}</p>}
  </div>
);
