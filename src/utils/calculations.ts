import { LoggedSet } from '../types';
import { addDays, isValidDayKey, todayKey } from './localDate';

/**
 * Calculates Body Mass Index (BMI).
 * Formula: weight (kg) / (height (m) ^ 2)
 * Note: BMI is a general population screening measure, not a direct measurement
 * of muscle mass or body composition.
 */
export function calculateBMI(weightKg: number, heightCm: number): number {
  if (!weightKg || weightKg <= 0 || !heightCm || heightCm <= 0) return 0;
  const heightM = heightCm / 100;
  const bmi = weightKg / (heightM * heightM);
  return Number(bmi.toFixed(2));
}

/**
 * Categorizes BMI strictly as a demographic screening guideline.
 */
export function getBMICategory(bmi: number): {
  category: string;
  color: string;
  disclaimer: string;
} {
  if (bmi <= 0) return { category: 'Uncalculated', color: 'text-zinc-500', disclaimer: 'Enter height and weight' };
  if (bmi < 18.5) {
    return {
      category: 'Underweight',
      color: 'text-amber-400',
      disclaimer: 'General screening category. May reflect low total mass or high caloric expenditure.'
    };
  }
  if (bmi < 25) {
    return {
      category: 'Normal range',
      color: 'text-lime-400',
      disclaimer: 'Standard demographic screening range.'
    };
  }
  if (bmi < 30) {
    return {
      category: 'Overweight',
      color: 'text-amber-400',
      disclaimer: 'Note: For strength athletes with high muscle mass, BMI frequently categorizes healthy muscular builds as overweight.'
    };
  }
  return {
    category: 'Obesity classification',
    color: 'text-rose-400',
    disclaimer: 'Screening index only. Does not distinguish visceral adiposity from muscular skeletal mass.'
  };
}

/**
 * Calculates Estimated One-Repetition Maximum (1RM) using the scientific Epley formula:
 * 1RM = weight * (1 + reps / 30)
 * Only valid for reps <= 12 and weight > 0.
 */
export function calculateEpley1RM(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0;
  if (reps === 1) return weight;
  // Epley formula
  const e1rm = weight * (1 + reps / 30);
  return Number(e1rm.toFixed(1));
}

/**
 * Calculates total volume load for an array of logged sets.
 * Volume load = sum of (weight * reps) across completed working sets.
 */
export function calculateVolumeLoad(sets: LoggedSet[], excludeWarmup: boolean = true): number {
  return sets.reduce((total, s) => {
    if (!s.completed || s.skipped) return total;
    if (excludeWarmup && s.type === 'warmup') return total;
    const load = (Number(s.weight) || 0) * (Number(s.reps) || 0);
    return total + load;
  }, 0);
}

/**
 * Converts kilograms to pounds.
 */
export function kgToLbs(kg: number): number {
  return Number((kg * 2.20462).toFixed(1));
}

/**
 * Converts pounds to kilograms.
 */
export function lbsToKg(lbs: number): number {
  return Number((lbs / 2.20462).toFixed(1));
}

/**
 * Formats weight with chosen unit.
 */
export function formatWeight(weightInKg: number, unit: 'kg' | 'lbs'): string {
  if (unit === 'lbs') {
    return `${kgToLbs(weightInKg)} lbs`;
  }
  return `${weightInKg.toFixed(1)} kg`;
}

/**
 * Calculates a 7-day rolling average for body weight from a sorted array of entries.
 */
export function calculateWeeklyAverageWeight(
  entries: { date: string; weightKg: number }[],
  targetDateStr?: string
): number | null {
  if (!entries || entries.length === 0) return null;
  // Day keys, not instants: a date-only 'YYYY-MM-DD' must never be read as UTC midnight.
  const targetKey = isValidDayKey(targetDateStr) ? targetDateStr : todayKey();
  const windowStartKey = addDays(targetKey, -7);

  const windowEntries = entries.filter((e) => {
    return isValidDayKey(e.date) && e.date >= windowStartKey && e.date <= targetKey;
  });

  if (windowEntries.length === 0) {
    // If no entries in 7d window, average the last 3-7 entries
    const recent = entries.slice(-7);
    const sum = recent.reduce((acc, curr) => acc + curr.weightKg, 0);
    return Number((sum / recent.length).toFixed(2));
  }

  const sum = windowEntries.reduce((acc, curr) => acc + curr.weightKg, 0);
  return Number((sum / windowEntries.length).toFixed(2));
}

/**
 * Parses rep range string into min and max rep numbers.
 * Examples: "8-12" -> { min: 8, max: 12 }, "5" -> { min: 5, max: 5 }, "10-15" -> { min: 10, max: 15 }
 */
export function parseRepRange(repRangeStr: string): { min: number; max: number } {
  if (!repRangeStr) return { min: 8, max: 12 };
  const clean = repRangeStr.trim().replace(/\s+/g, '');
  const parts = clean.split('-');
  if (parts.length === 2) {
    const min = parseInt(parts[0], 10);
    const max = parseInt(parts[1], 10);
    if (!isNaN(min) && !isNaN(max) && min <= max) {
      return { min, max };
    }
  }
  const single = parseInt(clean, 10);
  if (!isNaN(single)) {
    return { min: single, max: single };
  }
  return { min: 8, max: 12 };
}

export interface BodyCompositionResult {
  leanMassKg: number | null;
  fatMassKg: number | null;
  waistToHeightRatio: number | null;
  waistRiskCategory: 'optimal' | 'moderate' | 'elevated' | null;
}

/**
 * Calculates Body Composition metrics including Lean Mass, Fat Mass, and Waist-to-Height ratio.
 */
export function calculateBodyComposition(
  weightKg: number,
  bodyFatPercentage?: number,
  heightCm?: number,
  waistCm?: number
): BodyCompositionResult {
  let leanMassKg: number | null = null;
  let fatMassKg: number | null = null;
  let waistToHeightRatio: number | null = null;
  let waistRiskCategory: 'optimal' | 'moderate' | 'elevated' | null = null;

  if (weightKg > 0 && bodyFatPercentage !== undefined && bodyFatPercentage >= 0 && bodyFatPercentage <= 100) {
    fatMassKg = Number(((weightKg * bodyFatPercentage) / 100).toFixed(1));
    leanMassKg = Number((weightKg - fatMassKg).toFixed(1));
  }

  if (waistCm && heightCm && waistCm > 0 && heightCm > 0) {
    const ratio = waistCm / heightCm;
    waistToHeightRatio = Number(ratio.toFixed(2));
    if (ratio < 0.5) {
      waistRiskCategory = 'optimal';
    } else if (ratio <= 0.6) {
      waistRiskCategory = 'moderate';
    } else {
      waistRiskCategory = 'elevated';
    }
  }

  return {
    leanMassKg,
    fatMassKg,
    waistToHeightRatio,
    waistRiskCategory
  };
}

export interface MacroBreakdownResult {
  proteinCalories: number;
  carbsCalories: number;
  fatCalories: number;
  totalCalculatedCalories: number;
  proteinPercentage: number;
  carbsPercentage: number;
  fatPercentage: number;
}

/**
 * Calculates macro calorie distribution and percentage of total intake.
 * Protein: 4 kcal/g, Carbs: 4 kcal/g, Fat: 9 kcal/g.
 */
export function calculateMacroBreakdown(
  proteinGrams: number,
  carbsGrams: number,
  fatGrams: number
): MacroBreakdownResult {
  const pGrams = Math.max(0, proteinGrams || 0);
  const cGrams = Math.max(0, carbsGrams || 0);
  const fGrams = Math.max(0, fatGrams || 0);

  const proteinCalories = Math.round(pGrams * 4);
  const carbsCalories = Math.round(cGrams * 4);
  const fatCalories = Math.round(fGrams * 9);
  const totalCalculatedCalories = proteinCalories + carbsCalories + fatCalories;

  if (totalCalculatedCalories === 0) {
    return {
      proteinCalories: 0,
      carbsCalories: 0,
      fatCalories: 0,
      totalCalculatedCalories: 0,
      proteinPercentage: 0,
      carbsPercentage: 0,
      fatPercentage: 0
    };
  }

  return {
    proteinCalories,
    carbsCalories,
    fatCalories,
    totalCalculatedCalories,
    proteinPercentage: Math.round((proteinCalories / totalCalculatedCalories) * 100),
    carbsPercentage: Math.round((carbsCalories / totalCalculatedCalories) * 100),
    fatPercentage: Math.round((fatCalories / totalCalculatedCalories) * 100)
  };
}

export interface HydrationGoalResult {
  dailyGoalMl: number;
  dailyGoalOz: number;
  baselineMl: number;
  activityBonusMl: number;
  formulaDescription: string;
}

/**
 * Calculates daily hydration requirement based on body mass and activity intensity:
 * - Baseline: 35 ml per kg bodyweight (standard sports medicine baseline)
 * - Activity Replenishment: scales with training frequency and physical workload
 * - Enforces minimum 2,000 ml safety baseline
 */
export function calculateHydrationGoal(
  weightKg: number,
  trainingDaysPerWeek: number = 4,
  activityLevel?: string
): HydrationGoalResult {
  const safeWeight = Math.max(40, weightKg || 75);
  const baselineMl = Math.round(safeWeight * 35);

  let activityBonusMl = 650; // default moderate
  if (activityLevel) {
    switch (activityLevel) {
      case 'sedentary':
        activityBonusMl = 250;
        break;
      case 'light':
        activityBonusMl = 450;
        break;
      case 'moderate':
        activityBonusMl = 650;
        break;
      case 'very_active':
        activityBonusMl = 900;
        break;
      case 'extra_active':
        activityBonusMl = 1200;
        break;
      default:
        activityBonusMl = 650;
    }
  } else {
    if (trainingDaysPerWeek <= 2) activityBonusMl = 300;
    else if (trainingDaysPerWeek <= 3) activityBonusMl = 450;
    else if (trainingDaysPerWeek <= 5) activityBonusMl = 650;
    else if (trainingDaysPerWeek === 6) activityBonusMl = 900;
    else activityBonusMl = 1200;
  }

  const rawGoal = baselineMl + activityBonusMl;
  // Round to nearest 50 ml
  const dailyGoalMl = Math.max(2000, Math.round(rawGoal / 50) * 50);
  const dailyGoalOz = Math.round(dailyGoalMl * 0.033814);

  return {
    dailyGoalMl,
    dailyGoalOz,
    baselineMl,
    activityBonusMl,
    formulaDescription: `${safeWeight}kg × 35ml baseline (${baselineMl}ml) + ${activityBonusMl}ml training replenishment`
  };
}


