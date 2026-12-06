import React, { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { BrandEmblem } from '../ui/BrandLogo';
import { BRAND } from '../../brand';

export interface LandingPageProps {
  onGoToSignIn?: () => void;
  onGoToSignUp?: () => void;
  onSignIn?: () => void;
  onSignUp?: () => void;
}

export type LandingPageViewProps = LandingPageProps;

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const btnPrimary = `inline-flex whitespace-nowrap h-11 items-center justify-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink transition-[background-color,transform] duration-150 ease-out hover:bg-accent-hover active:scale-[0.98] ${focus}`;
const btnSecondary = `inline-flex h-11 items-center justify-center rounded-lg border border-line-strong px-5 text-sm font-medium text-zinc-200 transition-colors duration-150 ease-out hover:bg-surface-2 ${focus}`;
const textLink = `whitespace-nowrap text-sm text-zinc-400 transition-colors duration-150 ease-out hover:text-zinc-100 ${focus}`;
const inlineLink = `text-zinc-200 underline underline-offset-2 transition-colors hover:text-zinc-100 ${focus}`;
const accentText = 'text-[var(--accent-text)]';

/** Label, figure, change: the only shape a stat takes on this page. */
const Stat: React.FC<{ label: string; value: string; unit?: string; note?: string; accent?: boolean }> = ({ label, value, unit, note, accent }) => (
  <div className="rounded-xl border border-line bg-surface-2 p-4">
    <p className="text-sm text-zinc-400">{label}</p>
    <p className={`mt-1 font-mono text-2xl font-medium tabular-nums ${accent ? accentText : 'text-zinc-100'}`}>
      {value}
      {unit && <span className="ml-1 text-sm font-normal text-zinc-400">{unit}</span>}
    </p>
    {note && <p className="mt-1 text-sm text-zinc-500">{note}</p>}
  </div>
);

/** A loaded barbell: bar 20 kg + 2 x (20 + 20 + 1.25 kg) = 102.5 kg. */
const Barbell: React.FC = () => (
  <svg viewBox="0 0 400 120" role="img" aria-label="Barbell loaded to 102.5 kilograms: a 20 kilogram bar with 20, 20 and 1.25 kilogram plates on each side" className="h-auto w-full">
    <defs>
      <linearGradient id="il-plate" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" style={{ stopColor: 'var(--color-zinc-600)' }} />
        <stop offset="1" style={{ stopColor: 'var(--color-zinc-700)' }} />
      </linearGradient>
    </defs>
    <rect x="48" y="56" width="304" height="8" rx="2" className="fill-zinc-500" />
    {[0, 1].map((side) => {
      const m = (x: number, w: number) => (side === 0 ? x : 400 - x - w);
      return (
        <g key={side} fill="url(#il-plate)" className="stroke-zinc-500/40" strokeWidth="1">
          <rect x={m(134, 14)} y="8" width="14" height="104" rx="3" />
          <rect x={m(118, 14)} y="8" width="14" height="104" rx="3" />
          <rect x={m(108, 8)} y="36" width="8" height="48" rx="2" />
        </g>
      );
    })}
  </svg>
);

/** Bench press estimated 1RM over six months, 105 to 118 kg. Intermediate points are illustrative. */
const E1RMChart: React.FC = () => {
  const pts = [105, 107, 108.5, 111, 113.5, 116, 118];
  const W = 560, H = 220, L = 44, R = 28, T = 16, B = 32;
  const x = (i: number) => L + (i * (W - L - R)) / (pts.length - 1);
  const y = (v: number) => T + ((120 - v) * (H - T - B)) / 20;
  let d = `M ${x(0)} ${y(pts[0])}`;
  for (let i = 1; i < pts.length; i++) {
    const mx = (x(i - 1) + x(i)) / 2;
    d += ` C ${mx} ${y(pts[i - 1])} ${mx} ${y(pts[i])} ${x(i)} ${y(pts[i])}`;
  }
  const last = pts.length - 1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Bench press estimated one-rep max rising from 105 to 118 kilograms over six months" className="h-auto w-full">
      {[100, 110, 120].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-zinc-500/25" />
          <text x={L - 8} y={y(v) + 4} textAnchor="end" className="fill-zinc-500 font-mono text-[11px]">{v}</text>
        </g>
      ))}
      <path d={d} fill="none" className="stroke-zinc-300" strokeWidth="2" strokeLinecap="round" />
      <circle cx={x(0)} cy={y(pts[0])} r="4" className="fill-zinc-300" />
      <circle cx={x(last)} cy={y(pts[last])} r="6" className="fill-accent" />
      <text x={x(0)} y={y(pts[0]) - 12} className="fill-zinc-400 font-mono text-[11px]">105 kg</text>
      <text x={x(last)} y={y(pts[last]) - 14} textAnchor="end" className="fill-accent font-mono text-[12px]">118 kg</text>
      <text x={L} y={H - 8} className="fill-zinc-500 font-mono text-[11px]">6 months ago</text>
      <text x={W - R} y={H - 8} textAnchor="end" className="fill-zinc-500 font-mono text-[11px]">Now</text>
    </svg>
  );
};

const MODULES: { name: string; body: string; note: string; span: string }[] = [
  { name: 'Overload Engine', body: 'Double progression that calculates the exact load increment (+1.25 kg, +2.5 kg) once your rep range is cleared.', note: 'RPE and RIR driven', span: 'lg:col-span-3' },
  { name: 'Workout Tracker', body: 'Set-by-set recording with automatic rest timers, barbell plate math, warm-up sets, previous session comparison and drop sets.', note: 'Bluetooth gadgets supported', span: 'lg:col-span-3' },
  { name: 'TDEE Goal Wizard', body: 'Macro targets for cut, maintain or bulk phases, with weekly TDEE adaptation, a water tracker and a 10% tolerance gauge.', note: 'Katch-McArdle formula', span: 'lg:col-span-2' },
  { name: 'Timeline', body: 'Progress over 7 days, 30 days, 90 days, 6 months and all time, with Epley estimated 1RM from verified data only.', note: 'Verified data only', span: 'lg:col-span-2' },
  { name: 'Muscle Fatigue Map', body: '18-muscle fatigue distribution, plus a Unified Daily Health Scorecard that combines sleep quality and training strain.', note: 'Recovery', span: 'lg:col-span-2' },
  { name: 'AI Athletic Trainer', body: 'Real-time exercise analysis, fatigue adaptation, form cues and video guidance grounded in exercise physiology.', note: 'Grounded guidance', span: 'lg:col-span-2' },
  { name: 'Silhouette Scanner', body: 'A body metrics ledger and silhouette scanner that track waist, chest, biceps and body fat percentage trends.', note: 'Circumference ledger', span: 'lg:col-span-2' },
  { name: 'Spreadsheet Importer', body: 'Drop in your Google Sheets or Excel routines. Splits, rep ranges, rest intervals and exercise rosters are parsed for you.', note: 'PPL, 5/3/1 or custom', span: 'lg:col-span-2' },
];

const FAQ: { q: string; a: string }[] = [
  { q: 'How does Iron Log AI calculate progressive overload?', a: 'Rather than arbitrary weight bumps, the engine tracks your specified target rep range (e.g. 8–10 reps). Once all target sets clear the top of the range at valid RPE, it recommends a micro-load jump (+1.25kg to +2.5kg) on the next session.' },
  { q: 'Can I import my own spreadsheets?', a: 'Yes. The built-in Spreadsheet Importer accepts CSV and Excel files for Push/Pull/Legs, Upper/Lower, 5/3/1, or custom splits, converting them into active training templates.' },
  { q: 'How does the TDEE Wizard calculate daily fuel targets?', a: 'It uses the Katch-McArdle formula based on your weight and body fat percentage, combined with your weekly workout frequency and goal phase (cut, maintenance, or bulk).' },
  { q: 'Does the timeline invent data for missed workouts?', a: 'Never. Recorded data is the source of truth. Unlogged days are excluded from averages rather than converted to fake zeros, and missing baselines never generate false progress percentages.' },
];

type Tab = 'overload' | 'tracker' | 'nutrition' | 'timeline';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overload', label: 'Overload Engine' },
  { id: 'tracker', label: 'Live Tracker' },
  { id: 'nutrition', label: 'TDEE & Fuel' },
  { id: 'timeline', label: 'Timeline' },
];

const PanelHead: React.FC<{ kicker: string; title: string; meta: string }> = ({ kicker, title, meta }) => (
  <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
    <div>
      <p className="text-sm text-zinc-500">{kicker}</p>
      <h3 className="mt-1 font-display text-2xl font-semibold text-zinc-100">{title}</h3>
    </div>
    <span className="shrink-0 font-mono text-sm tabular-nums text-zinc-400">{meta}</span>
  </div>
);

export const LandingPageView: React.FC<LandingPageProps> = ({ onGoToSignIn, onGoToSignUp, onSignIn, onSignUp }) => {
  const handleSignIn = onSignIn || onGoToSignIn || (() => {});
  const handleSignUp = onSignUp || onGoToSignUp || (() => {});
  const [tab, setTab] = useState<Tab>('overload');

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg-canvas)] font-sans text-[var(--text-primary)] selection:bg-accent selection:text-accent-ink">
      <header className="sticky top-0 z-50 w-full border-b border-line bg-[var(--header-bg)] px-4 py-3 sm:px-8">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandEmblem className="h-8" />
            <span className="hidden font-display text-xl font-semibold tracking-wide text-zinc-100 sm:inline">{BRAND.wordmark}</span>
          </div>
          <nav className="hidden items-center gap-8 md:flex" aria-label="Page sections">
            <a href="#engines" className={textLink}>Features</a>
            <a href="#interactive-preview" className={textLink}>Preview</a>
            <a href="/privacy" className={textLink}>Privacy</a>
            <a href="#faq" className={textLink}>FAQ</a>
          </nav>
          <div className="flex items-center gap-3 sm:gap-4">
            <button type="button" onClick={handleSignIn} className={textLink}>Sign in</button>
            <button type="button" onClick={handleSignUp} className={`${btnPrimary} !h-9 !px-3 sm:!px-4`}>Create account</button>
          </div>
        </div>
      </header>

      {/* Hero: a scene, with the product view rising from the bottom edge */}
      <section className="relative isolate overflow-hidden bg-[#0b0c0a] lg:h-[816px]">
        <img
          src="/brand/hero-scene.webp"
          alt=""
          aria-hidden="true"
          width={1536}
          height={864}
          fetchPriority="high"
          decoding="async"
          draggable={false}
          className="absolute inset-0 -z-20 h-full w-full select-none object-cover object-[75%_center]"
        />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[#0b0c0a]/60 lg:bg-transparent" />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,#0b0c0a_0%,rgb(11_12_10/0.72)_38%,transparent_68%)]" />
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 -z-10 h-32 bg-[linear-gradient(to_top,#0b0c0a,transparent)]" />

        <div className="mx-auto flex h-full max-w-6xl flex-col px-4 pb-12 pt-12 sm:px-8 lg:pb-0 lg:pt-20">
          <div className="max-w-xl">
            <h1 className="font-display text-5xl font-semibold leading-[1.02] text-[#f2f1ea] sm:text-6xl lg:text-7xl">
              Log your sets. Get your next load.
            </h1>
            <p className="mt-6 max-w-md text-lg leading-relaxed text-[#c6c5bb]">
              Iron Log AI tracks your strength, nutrition, recovery and body metrics, and tells you when to add weight. Workout Mirror form feedback and Body Scan run on your device.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <button type="button" onClick={handleSignUp} className={btnPrimary}>
                <span>Create account</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={handleSignIn} className={`${btnSecondary} !border-[rgba(242,241,234,0.2)] !text-[#f2f1ea] hover:!bg-white/10`}>Already a member? Sign in</button>
            </div>
            <p className="mt-6 text-sm text-[#a9aba0]">Local-first storage. Private by design.</p>
          </div>

          <div className="mt-12 w-full max-w-[520px] lg:mt-14">
            <div className="shrink-0 rounded-2xl border border-line bg-surface p-6">
              <div className="flex items-baseline justify-between gap-4">
                <p className="font-display text-xl font-semibold text-zinc-100">Barbell Back Squat</p>
                <p className="font-mono text-sm tabular-nums text-zinc-500">3 × 8 @ 100 kg</p>
              </div>
              <div className="mt-6 grid grid-cols-2 gap-6 border-t border-line pt-6">
                <div>
                  <p className="text-sm text-zinc-400">Last session</p>
                  <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-zinc-100">8 / 8 / 8</p>
                  <p className="mt-1 text-sm text-success">Target hit</p>
                </div>
                <div>
                  <p className="text-sm text-zinc-400">Next session</p>
                  <p className={`mt-1 font-mono text-2xl font-medium tabular-nums ${accentText}`}>102.5 kg</p>
                  <p className="mt-1 text-sm text-zinc-500">+2.5 kg</p>
                </div>
              </div>
              <div className="mt-6 rounded-xl border border-line bg-[var(--bg-subtle)] px-4 py-5">
                <Barbell />
                <p className="mt-3 text-center font-mono text-xs tabular-nums text-zinc-500">Bar 20 kg + 2 × (20 + 20 + 1.25 kg)</p>
              </div>
              <p className="mt-4 text-sm text-zinc-500">Worked out from your last 3 workouts.</p>
            </div>
          </div>
        </div>
      </section>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-24 px-4 py-16 sm:px-8 sm:py-24">
        {/* Product preview */}
        <section id="interactive-preview" className="scroll-mt-20">
          <div className="mb-6 flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <h2 className="font-display text-4xl font-semibold text-zinc-100">Built for serious training</h2>
            <div role="tablist" aria-label="Product preview" className="flex flex-wrap gap-1 rounded-xl border border-line bg-surface-2 p-1">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`rounded-lg px-3 py-2 text-sm transition-colors duration-150 ease-out ${focus} ${tab === t.id ? 'bg-surface-3 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-6 sm:p-8">
            {tab === 'overload' && (
              <div className="space-y-6">
                <PanelHead kicker="Automated algorithm" title="Progressive overload calculation" meta="+2.5 kg ready" />
                <div className="grid gap-4 md:grid-cols-3">
                  <Stat label="Exercise" value="Barbell Back Squat" note="Target 3 × 8 @ 100 kg" />
                  <Stat label="Last session" value="8 / 8 / 8" unit="reps" note="Ceiling reps achieved" />
                  <Stat label="Next session" value="102.5" unit="kg" note="+2.5 kg micro-load" accent />
                </div>
                <p className="max-w-3xl text-sm leading-relaxed text-zinc-400">
                  Iron Log AI evaluates rep targets, RPE / RIR readings and set failure thresholds across your last 3 workouts. When ceiling volume is sustained, it signals the exact micro-load bump required.
                </p>
              </div>
            )}

            {tab === 'tracker' && (
              <div className="space-y-6">
                <PanelHead kicker="In-session interface" title="Live set logger and plate math" meta="Rest 01:45" />
                <div className="font-mono text-sm tabular-nums">
                  <div className="grid grid-cols-5 px-4 py-2 text-zinc-500">
                    <span>Set</span><span>Previous</span><span>Weight</span><span>Reps</span><span className="text-right">RPE</span>
                  </div>
                  {[
                    { n: 1, prev: '80 kg × 10', w: '82.5 kg', r: '10', rpe: '7.5' },
                    { n: 2, prev: '80 kg × 9', w: '82.5 kg', r: '10', rpe: '8.0' },
                    { n: 3, prev: '80 kg × 8', w: '82.5 kg', r: '9', rpe: '9.0', current: true },
                  ].map((s) => (
                    <div key={s.n} className={`grid grid-cols-5 items-center border-t border-line px-4 py-3 ${s.current ? 'rounded-lg bg-surface-2 text-zinc-100' : 'text-zinc-200'}`}>
                      <span className={s.current ? accentText : 'text-zinc-400'}>{s.n}</span>
                      <span className="text-zinc-500">{s.prev}</span>
                      <span>{s.w}</span>
                      <span>{s.r}</span>
                      <span className="text-right">{s.rpe}</span>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 font-mono text-sm tabular-nums text-zinc-400">
                  <span>Plate math: 20 kg bar + 2 × (20 + 10 + 1.25 kg)</span>
                  <span className="text-zinc-200">Session volume 2,410 kg</span>
                </div>
              </div>
            )}

            {tab === 'nutrition' && (
              <div className="space-y-6">
                <PanelHead kicker="Metabolic adaptation" title="Nutrition goal wizard and consistency tracker" meta="TDEE 2,650 kcal" />
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Stat label="Calories (cut)" value="2,150" unit="kcal" />
                  <Stat label="Protein (2.2 g/kg)" value="185" unit="g" />
                  <Stat label="Macro variance" value="94%" note="Within 10% target tolerance" accent />
                  <Stat label="Daily hydration" value="3,000" unit="ml" note="Goal reached" />
                </div>
                <p className="max-w-3xl text-sm leading-relaxed text-zinc-400">
                  Calculates basal metabolic rate using the Katch-McArdle body composition formula. Accounts for activity multiplier, training load and your chosen caloric surplus or deficit.
                </p>
              </div>
            )}

            {tab === 'timeline' && (
              <div className="space-y-6">
                <PanelHead kicker="Long-term analytics" title="Multi-metric historical progression" meta="6-month window" />
                <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
                  <div className="rounded-xl border border-line bg-surface-2 p-4">
                    <p className="text-sm text-zinc-400">Bench press estimated 1RM</p>
                    <p className="mb-2 mt-1 font-mono text-sm tabular-nums text-zinc-500">+13 kg (+12.4%), Epley model</p>
                    <E1RMChart />
                  </div>
                  <div className="flex flex-col gap-4">
                    <Stat label="Body weight" value="79.8" unit="kg" note="−4.4 kg (−5.2%) vs 6 months ago" />
                    <Stat label="Workout consistency" value="74 / 78" unit="sessions" note="94.8% planned adherence" />
                  </div>
                </div>
                <p className="max-w-3xl text-sm leading-relaxed text-zinc-400">
                  Unlogged days are excluded. Missing values are never filled with fabricated zeros or synthetic predictions. Every trendline is anchored in ground truth.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Modules */}
        <section id="engines" className="scroll-mt-20">
          <div className="mb-10 max-w-2xl">
            <h2 className="font-display text-4xl font-semibold text-zinc-100">Inside Iron Log AI</h2>
            <p className="mt-3 text-base text-zinc-400">
              Every module works together, from your first set to your long-term progress, and is built on data you actually recorded.
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-6">
            {MODULES.map((m) => (
              <div key={m.name} className={`flex flex-col rounded-2xl border border-line bg-surface p-6 transition-colors duration-150 ease-out hover:border-line-strong ${m.span}`}>
                <h3 className="font-display text-xl font-semibold text-zinc-100">{m.name}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-zinc-400">{m.body}</p>
                <p className="mt-4 border-t border-line pt-3 font-mono text-xs text-zinc-500">{m.note}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Privacy */}
        <section id="security" className="rounded-2xl border border-line bg-surface p-6 sm:p-10">
          <div className="flex flex-col items-start justify-between gap-8 md:flex-row md:items-center">
            <div className="max-w-2xl">
              <p className="text-sm text-zinc-500">Private by design</p>
              <h2 className="mt-1 font-display text-3xl font-semibold text-zinc-100">Your training data belongs to you</h2>
              <p className="mt-3 text-sm leading-relaxed text-zinc-400">
                Your workout plans and sessions sync to your private account. Nutrition, body metrics, sleep, your profile and Body Scan data stay on your device and are not backed up by us, so export them from time to time. We do not sell your data, and we never fill your history with made-up numbers. Read the <a href="/privacy" className={inlineLink}>Privacy Policy</a> for details.
              </p>
              <ul className="mt-5 grid gap-3 text-sm text-zinc-300 sm:grid-cols-2">
                {['Your plans and sessions are private to your account', 'Local-first storage on your device', 'Email-verified account sign-in', 'One-click JSON and CSV data export'].map((t) => (
                  <li key={t} className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex w-full flex-col gap-3 md:w-auto">
              <button type="button" onClick={handleSignUp} className={btnPrimary}>Create account</button>
              <button type="button" onClick={handleSignIn} className={btnSecondary}>Sign in to existing account</button>
            </div>
          </div>
        </section>

        {/* Plans */}
        <section id="plans" aria-labelledby="plans-heading" className="scroll-mt-20">
          <h2 id="plans-heading" className="mb-8 max-w-xl font-display text-4xl font-semibold text-zinc-100">
            What you can use, and what needs a plan
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-line bg-surface p-6">
              <h3 className="text-base font-medium text-zinc-100">Without a paid plan</h3>
              <ul className="mt-3 list-disc space-y-2 pl-4 text-sm leading-relaxed text-zinc-400">
                <li>Workout logging, plans and the progressive-overload engine</li>
                <li>Nutrition, body-metric and progress tracking, and data export</li>
                <li>Workout Mirror and Body Scan (processed on your device)</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-6">
              <h3 className="text-base font-medium text-zinc-100">AI features: may need a trial or a paid plan</h3>
              <ul className="mt-3 list-disc space-y-2 pl-4 text-sm leading-relaxed text-zinc-400">
                <li>AI Personal Trainer, warm-ups, routine builder and form coach</li>
                <li>AI food analysis, recovery insights, overload optimiser, physique analysis and plan import</li>
              </ul>
              <p className="mt-4 text-sm leading-relaxed text-zinc-300">
                Paid plans: ₹499 per month or ₹2,999 per year. A trial may be offered when you start a plan; the first charge date and the full
                terms are shown before you pay. A creator code gives 20% off the first monthly charge instead of the free trial (the two cannot be combined);
                renewals are ₹499. See the <a href="/terms" className={inlineLink}>Terms</a>,{' '}
                <a href="/refund-policy" className={inlineLink}>Refund Policy</a> and{' '}
                <a href="/cancellation-policy" className={inlineLink}>Cancellation Policy</a>.
              </p>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20">
          <h2 className="mb-8 font-display text-4xl font-semibold text-zinc-100">Questions, answered</h2>
          <dl className="grid gap-x-12 gap-y-8 md:grid-cols-2">
            {FAQ.map((f) => (
              <div key={f.q} className="border-t border-line pt-4">
                <dt className="text-base font-medium text-zinc-100">{f.q}</dt>
                <dd className="mt-2 text-sm leading-relaxed text-zinc-400">{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Closing call to action */}
        <section className="rounded-3xl border border-line bg-surface px-6 py-16 text-center sm:px-12">
          <h2 className="font-display text-5xl font-semibold text-zinc-100">Train Smarter. Build Stronger.</h2>
          <p className="mx-auto mt-3 max-w-lg text-base leading-relaxed text-zinc-400">
            Create an account and let Iron Log AI guide your progression, nutrition and recovery.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button type="button" onClick={handleSignUp} className={btnPrimary}>Create account</button>
            <button type="button" onClick={handleSignIn} className={btnSecondary}>Sign in</button>
          </div>
        </section>
      </main>

      <footer className="mt-12 w-full border-t border-line bg-surface px-4 py-8 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 sm:flex-row">
          <div className="flex items-center gap-3">
            <BrandEmblem className="h-6" />
            <span className="font-display text-lg font-semibold tracking-wide text-zinc-200">{BRAND.wordmark}</span>
          </div>
          <div className="flex items-center gap-6">
            <button type="button" onClick={handleSignIn} className={textLink}>Sign in</button>
            <button type="button" onClick={handleSignUp} className={textLink}>Create account</button>
          </div>
        </div>
        <nav aria-label="Legal documents" className="mx-auto mt-6 max-w-6xl border-t border-line pt-4">
          <ul className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 sm:justify-start">
            <li><a href="/privacy" className={textLink}>Privacy Policy</a></li>
            <li><a href="/terms" className={textLink}>Terms of Service</a></li>
            <li><a href="/refund-policy" className={textLink}>Refund Policy</a></li>
            <li><a href="/cancellation-policy" className={textLink}>Cancellation Policy</a></li>
            <li><a href="/contact" className={textLink}>Contact</a></li>
          </ul>
        </nav>
      </footer>
    </div>
  );
};

export const LandingPage = LandingPageView;
export default LandingPageView;
