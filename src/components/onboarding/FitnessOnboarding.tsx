import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import type { HeightUnit, PreferredUnit, PrimaryGoal, TrainingExperience, UserProfile, WorkoutPlan } from '../../types';
import { db } from '../../storage/db';
import { STARTER_TEMPLATES, suggestStarterTemplate, toNow } from '../../utils/firstRun';
import { INPUT_BOUNDS, parseNumericInput } from '../../utils/tdeeEngine';
import { ftInToCm, validateHeightCm } from '../../utils/heightUnits';
import { kgToLbs, lbsToKg } from '../../utils/calculations';
import { Button } from '../ui';

export interface FitnessOnboardingProps {
  /** Called with the saved profile after "Confirm my routine". */
  onConfirmed: (profile: UserProfile) => void;
  /** Called after "Skip for now" (the skip marker is already stored). */
  onSkipped: (profile: UserProfile) => void;
  /** Optional: lets the final screen offer to continue to the existing nutrition goal wizard. */
  onSetTargets?: () => void;
}

/** Existing goal values only. "Build strength" uses the existing "Maintenance & Strength" value; no new goal exists. */
export const GOAL_CHOICES: { label: string; value: PrimaryGoal }[] = [
  { label: 'Build muscle', value: 'muscle_gain' },
  { label: 'Lose fat', value: 'fat_loss' },
  { label: 'Build strength', value: 'maintenance' },
  { label: 'Improve overall fitness', value: 'recomposition' },
  { label: 'Maintain my current fitness', value: 'maintenance' }
];
const EXPERIENCE_CHOICES: { label: string; value: TrainingExperience }[] = [
  { label: 'Beginner', value: 'beginner' },
  { label: 'Intermediate', value: 'intermediate' },
  { label: 'Advanced', value: 'advanced' }
];
const DAY_CHOICES = [2, 3, 4, 5, 6];
const UNIT_CHOICES: { label: string; value: PreferredUnit }[] = [
  { label: 'Kilograms (kg)', value: 'kg' },
  { label: 'Pounds (lb)', value: 'lbs' }
];

const QUESTION_COUNT = 5;
const STEP_TITLES = [
  'What is your primary goal?',
  'How would you describe your experience?',
  'How many days per week can you train?',
  'Which units do you prefer?',
  'Would you like to enter your body measurements?'
];

const optionClass = (selected: boolean) =>
  `w-full min-h-[52px] px-4 py-3 rounded-xl border text-left text-sm flex items-center justify-between gap-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
    selected
      ? 'bg-accent/10 border-accent text-[var(--text-primary)] font-semibold'
      : 'bg-surface-2 border-line-strong text-[var(--text-primary)] hover:border-accent/40'
  }`;

const Choice: React.FC<{ selected: boolean; onSelect: () => void; children: React.ReactNode }> = ({ selected, onSelect, children }) => (
  <button type="button" role="radio" aria-checked={selected} onClick={onSelect} className={optionClass(selected)}>
    <span>{children}</span>
    {selected && <Check className="w-4 h-4 text-accent shrink-0" aria-hidden />}
  </button>
);

const inputClass =
  'w-full h-12 rounded-control bg-surface-2 border border-line-strong px-3 text-[var(--text-primary)] focus:outline-none focus:border-accent';

export const FitnessOnboarding: React.FC<FitnessOnboardingProps> = ({ onConfirmed, onSkipped, onSetTargets }) => {
  // Nothing is preselected: a starter default must never look like the person's own answer.
  const [step, setStep] = useState(0); // 0..4 questions, 5 routine suggestion, 6 done
  const [goalLabel, setGoalLabel] = useState<string | null>(null);
  const [experience, setExperience] = useState<TrainingExperience | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [unit, setUnit] = useState<PreferredUnit | null>(null);
  const [heightText, setHeightText] = useState(''); // cm, or feet when pounds are chosen
  const [inchesText, setInchesText] = useState('');
  const [weightText, setWeightText] = useState('');
  const [showError, setShowError] = useState(false);
  const [chosenPlanId, setChosenPlanId] = useState<string | null>(null);
  const [viewingPlanId, setViewingPlanId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const suggested = useMemo(() => suggestStarterTemplate(days ?? 4), [days]);
  const planId = chosenPlanId ?? suggested.id;
  const selectedPlan: WorkoutPlan = STARTER_TEMPLATES.find((p) => p.id === planId) ?? suggested;

  const goal = GOAL_CHOICES.find((g) => g.label === goalLabel) ?? null;

  // Optional measurements: blank is fine; anything typed must be a sensible number.
  const measurements = useMemo(() => {
    const out: { heightCm?: number; weightKg?: number; heightError?: string; weightError?: string } = {};
    const w = parseNumericInput(weightText);
    if (weightText.trim() !== '') {
      const kg = unit === 'lbs' ? lbsToKg(w) : w;
      if (!Number.isFinite(kg) || kg < INPUT_BOUNDS.weightKg.min || kg > INPUT_BOUNDS.weightKg.max) {
        const lo = unit === 'lbs' ? Math.ceil(kgToLbs(INPUT_BOUNDS.weightKg.min)) : INPUT_BOUNDS.weightKg.min;
        const hi = unit === 'lbs' ? Math.floor(kgToLbs(INPUT_BOUNDS.weightKg.max)) : INPUT_BOUNDS.weightKg.max;
        out.weightError = `Enter a weight between ${lo} and ${hi} ${unit === 'lbs' ? 'lb' : 'kg'}, or leave it blank.`;
      } else out.weightKg = Number(kg.toFixed(1));
    }
    if (heightText.trim() !== '' || inchesText.trim() !== '') {
      const first = parseNumericInput(heightText);
      const inches = inchesText.trim() === '' ? 0 : parseNumericInput(inchesText);
      const cm = unit === 'lbs' ? ftInToCm(first, inches) : first;
      const problem = !Number.isFinite(cm) || !Number.isFinite(inches) ? 'Enter a valid height, or leave it blank.' : validateHeightCm(cm);
      if (problem) out.heightError = problem;
      else out.heightCm = Math.round(cm);
    }
    return out;
  }, [weightText, heightText, inchesText, unit]);

  const answered = [goal !== null, experience !== null, days !== null, unit !== null, true][step] ?? true;
  const stepBlocked = step === 4 && (!!measurements.heightError || !!measurements.weightError);

  const next = () => {
    if (!answered || stepBlocked) {
      setShowError(true);
      return;
    }
    setShowError(false);
    setStep((s) => s + 1);
  };
  const back = () => {
    setShowError(false);
    setStep((s) => Math.max(0, s - 1));
  };

  const skip = () => {
    // Skipping stores only that it was skipped: no answers, no routine, nothing is marked confirmed.
    const updated: UserProfile = { ...db.getProfile(), setupSkippedAt: toNow() };
    db.saveProfile(updated);
    onSkipped(updated);
  };

  const confirm = () => {
    if (!goal || !experience || days === null || unit === null) return;
    const stored = db.getProfile();
    const entered: string[] = ['primaryGoal', 'trainingExperience', 'trainingDaysPerWeek', 'preferredUnit'];
    const updated: UserProfile = {
      ...stored,
      primaryGoal: goal.value,
      trainingExperience: experience,
      trainingDaysPerWeek: days,
      preferredUnit: unit,
      trainingSplitName: selectedPlan.trainingSplit,
      setupConfirmedAt: toNow(),
      // The first-run SETUP is confirmed. This is not nutrition confirmation: targetsConfirmed is untouched here.
      onboardingCompleted: true,
      routineConfirmed: true,
      setupSkippedAt: undefined
    };
    if (measurements.heightCm !== undefined) {
      updated.heightCm = measurements.heightCm;
      updated.heightUnit = (unit === 'lbs' ? 'ft_in' : 'cm') as HeightUnit;
      entered.push('heightCm');
    }
    if (measurements.weightKg !== undefined) {
      updated.currentWeightKg = measurements.weightKg;
      entered.push('currentWeightKg');
    }
    updated.userSetFields = Array.from(new Set([...(stored.userSetFields ?? []), ...entered]));
    delete updated.setupSkippedAt;

    // The template is an existing seeded plan; make sure it is in the plan list, then activate it by id.
    const plans = db.getPlans();
    if (!plans.some((p) => p.id === selectedPlan.id)) db.savePlans([...plans, { ...selectedPlan }]);
    db.setActivePlanId(selectedPlan.id);
    if (!db.saveProfile(updated)) {
      setSaveError('Your setup could not be saved. Please try again.');
      return;
    }
    setStep(6); // the parent is told when the person leaves the done screen (onConfirmed), so this screen is not unmounted early
  };

  const progress = step >= QUESTION_COUNT ? 100 : Math.round(((step + 1) / (QUESTION_COUNT + 1)) * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-run-title"
      className="fixed inset-0 z-[70] overflow-y-auto bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      <div className="mx-auto w-full max-w-lg min-h-dvh flex flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
        <header className="space-y-3 pt-2">
          <p id="first-run-title" className="text-lg font-bold">
            Let&apos;s set up your training
          </p>
          <p className="text-sm text-[var(--text-secondary)]">
            Answer a few quick questions so Iron Log AI can prepare a starting plan that fits your goals.
          </p>
          {step < 6 && (
            <div>
              <div className="flex justify-between text-xs text-[var(--text-secondary)] mb-1.5">
                <span>{step < QUESTION_COUNT ? `Question ${step + 1} of ${QUESTION_COUNT}` : 'Your starter routine'}</span>
                <span className="tabular">{progress}%</span>
              </div>
              <div
                role="progressbar"
                aria-label="Setup progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                className="h-2 rounded-full bg-surface-2 overflow-hidden"
              >
                <div className="h-full bg-accent" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
        </header>

        <main className="flex-1 py-6 space-y-4">
          {step < QUESTION_COUNT && (
            <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold focus:outline-none">
              {STEP_TITLES[step]}
            </h2>
          )}

          {step === 0 && (
            <div role="radiogroup" aria-label={STEP_TITLES[0]} className="space-y-2">
              {GOAL_CHOICES.map((g) => (
                <Choice key={g.label} selected={goalLabel === g.label} onSelect={() => setGoalLabel(g.label)}>
                  {g.label}
                </Choice>
              ))}
            </div>
          )}
          {step === 1 && (
            <div role="radiogroup" aria-label={STEP_TITLES[1]} className="space-y-2">
              {EXPERIENCE_CHOICES.map((e) => (
                <Choice key={e.value} selected={experience === e.value} onSelect={() => setExperience(e.value)}>
                  {e.label}
                </Choice>
              ))}
            </div>
          )}
          {step === 2 && (
            <div role="radiogroup" aria-label={STEP_TITLES[2]} className="space-y-2">
              {DAY_CHOICES.map((d) => (
                <Choice key={d} selected={days === d} onSelect={() => setDays(d)}>
                  {d} days
                </Choice>
              ))}
            </div>
          )}
          {step === 3 && (
            <div role="radiogroup" aria-label={STEP_TITLES[3]} className="space-y-2">
              {UNIT_CHOICES.map((u) => (
                <Choice key={u.value} selected={unit === u.value} onSelect={() => setUnit(u.value)}>
                  {u.label}
                </Choice>
              ))}
            </div>
          )}
          {step === 4 && (
            <div className="space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">
                Both fields are optional. You can skip them and add or change them later in Settings.
              </p>
              {unit === 'lbs' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="ob-ft" className="text-xs font-medium text-[var(--text-secondary)]">Height (ft)</label>
                    <input id="ob-ft" className={inputClass} inputMode="numeric" value={heightText} onChange={(e) => setHeightText(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="ob-in" className="text-xs font-medium text-[var(--text-secondary)]">Height (in)</label>
                    <input id="ob-in" className={inputClass} inputMode="decimal" value={inchesText} onChange={(e) => setInchesText(e.target.value)} />
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor="ob-cm" className="text-xs font-medium text-[var(--text-secondary)]">Height (cm)</label>
                  <input id="ob-cm" className={inputClass} inputMode="decimal" value={heightText} onChange={(e) => setHeightText(e.target.value)} />
                </div>
              )}
              {measurements.heightError && <p role="alert" className="text-sm text-danger">{measurements.heightError}</p>}
              <div>
                <label htmlFor="ob-weight" className="text-xs font-medium text-[var(--text-secondary)]">
                  Current weight ({unit === 'lbs' ? 'lb' : 'kg'})
                </label>
                <input id="ob-weight" className={inputClass} inputMode="decimal" value={weightText} onChange={(e) => setWeightText(e.target.value)} />
              </div>
              {measurements.weightError && <p role="alert" className="text-sm text-danger">{measurements.weightError}</p>}
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold focus:outline-none">
                Suggested starter routine
              </h2>
              <p className="text-sm text-[var(--text-secondary)]">
                The closest starter template to the {days} days a week you chose is <strong>{suggested.name}</strong>. Only your training days decide
                this; your goal and experience do not change the template. These are ready-made templates, not a plan built just for you, and nothing
                is activated until you confirm.
              </p>
              <div role="radiogroup" aria-label="Starter routine" className="space-y-2">
                {STARTER_TEMPLATES.map((p) => (
                  <Choice key={p.id} selected={planId === p.id} onSelect={() => setChosenPlanId(p.id)}>
                    <span className="block">{p.name}</span>
                    <span className="block text-xs font-normal text-[var(--text-secondary)]">
                      {p.days.length} training days per week{p.id === suggested.id ? ' · Suggested' : ''}
                    </span>
                  </Choice>
                ))}
              </div>
              <section aria-label="Template schedule" className="rounded-xl border border-line-strong bg-surface-2 p-3 space-y-2">
                <p className="text-sm font-semibold">
                  {selectedPlan.name}: {selectedPlan.days.length} training days per week
                </p>
                <p className="text-xs text-[var(--text-secondary)]" data-testid="frequency-note">
                  {selectedPlan.days.length === days
                    ? `This template has ${selectedPlan.days.length} training days a week, the same as the ${days} you chose. It is still a ready-made template, not one generated for you.`
                    : `You chose ${days} days a week, but this template has ${selectedPlan.days.length} training days a week. It is the closest available starter template, not a routine generated for ${days} days.`}
                </p>
                <ol aria-label={`${selectedPlan.name} weekly schedule`} className="text-sm space-y-1 text-[var(--text-primary)] list-none">
                  {selectedPlan.days.map((d) => (
                    <li key={d.id}>{d.dayName}</li>
                  ))}
                </ol>
              </section>
              <button
                type="button"
                className="text-sm text-accent underline min-h-[44px]"
                aria-expanded={viewingPlanId === selectedPlan.id}
                onClick={() => setViewingPlanId(viewingPlanId === selectedPlan.id ? null : selectedPlan.id)}
              >
                {viewingPlanId === selectedPlan.id ? 'Hide training days' : 'View training days (viewing only, not selecting)'}
              </button>
              {viewingPlanId === selectedPlan.id && (
                <ul aria-label={`${selectedPlan.name} training days`} className="text-sm space-y-1 text-[var(--text-secondary)]">
                  {selectedPlan.days.map((d) => (
                    <li key={d.id}>
                      {d.dayName}: {d.exercises.map((e) => e.name).join(', ')}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-[var(--text-muted)]">
                Your height and weight, if entered, are saved as yours. Everything else stays labelled as a starter value until you set it. You can change all of this later in Settings.
              </p>
              {saveError && <p role="alert" className="text-sm text-danger">{saveError}</p>}
            </div>
          )}

          {step === 6 && (
            <div className="space-y-4">
              <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold focus:outline-none">
                Your routine is set
              </h2>
              <p className="text-sm text-[var(--text-secondary)]">
                {selectedPlan.name} is now your active routine. Your nutrition targets are still starter targets until you set them.
              </p>
            </div>
          )}

          {showError && !answered && (
            <p role="alert" className="text-sm text-danger">Choose one option to continue.</p>
          )}
        </main>

        <footer className="space-y-3 pt-2">
          {step < 5 && (
            <div className="flex gap-3">
              <Button variant="secondary" size="lg" onClick={back} disabled={step === 0} icon={<ArrowLeft className="w-4 h-4" aria-hidden />}>
                Back
              </Button>
              <Button size="lg" fullWidth onClick={next}>
                Continue <ArrowRight className="w-4 h-4" aria-hidden />
              </Button>
            </div>
          )}
          {step === 5 && (
            <div className="flex flex-col gap-3">
              <Button size="lg" fullWidth onClick={confirm}>
                Confirm my routine
              </Button>
              <Button variant="secondary" size="lg" onClick={back} icon={<ArrowLeft className="w-4 h-4" aria-hidden />}>
                Back
              </Button>
            </div>
          )}
          {step === 6 && (
            <div className="flex flex-col gap-3">
              {onSetTargets && (
                <Button size="lg" fullWidth onClick={() => { onConfirmed(db.getProfile()); onSetTargets(); }}>
                  Set my nutrition targets
                </Button>
              )}
              <Button variant={onSetTargets ? 'secondary' : 'primary'} size="lg" fullWidth onClick={() => onConfirmed(db.getProfile())}>
                Start training
              </Button>
            </div>
          )}
          {step < 6 && (
            <button type="button" onClick={skip} className="w-full min-h-[44px] text-sm text-[var(--text-secondary)] underline">
              Skip for now
            </button>
          )}
        </footer>
      </div>
    </div>
  );
};
