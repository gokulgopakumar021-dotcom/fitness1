import React from 'react';
import { cn } from './cn';

type CardTone = 'default' | 'outline' | 'raised' | 'accent' | 'ghost';
type CardPad = 'none' | 'sm' | 'md' | 'lg';

const TONES: Record<CardTone, string> = {
  // Borderless: surface contrast plus a hairline ring (--surface-shadow). The transparent border keeps size identical to `outline`.
  default: 'bg-surface border border-transparent shadow-surface',
  outline: 'bg-surface border border-line',
  raised: 'bg-surface-2 border border-line-strong',
  accent: 'bg-surface border border-accent/30',
  ghost: 'bg-transparent border border-line border-dashed',
};
const PADS: Record<CardPad, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
};

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: CardTone;
  pad?: CardPad;
  as?: 'div' | 'section' | 'article';
  /** Tappable surface (e.g. a workout or exercise row): keeps a visible edge at rest (outline), hover border + press feedback. */
  interactive?: boolean;
}

/** Standard surface. One radius; default is borderless (use `outline` where a visible edge is needed, e.g. a card inside a card). */
export const Card: React.FC<CardProps> = ({
  tone = 'default',
  pad = 'md',
  as: Tag = 'div',
  interactive,
  className,
  children,
  ...rest
}) => (
  <Tag className={cn('rounded-card min-w-0', TONES[interactive && tone === 'default' ? 'outline' : tone], PADS[pad], interactive && 'cursor-pointer transition-colors hover:border-line-strong touch-press', className)} {...rest}>
    {children}
  </Tag>
);
