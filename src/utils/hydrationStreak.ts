import { DailyNutritionLog } from '../types';
import { addDays, dayKeyToLocalDate, diffDays } from './localDate';

export interface HydrationStreakResult {
  currentStreak: number;
  longestStreak: number;
  weeklyHitCount: number; // 0 to 7
  weeklyCompletionRate: number; // 0 to 100%
  tier: 'none' | 'bronze' | 'silver' | 'gold' | 'diamond';
  tierLabel: string;
  tierColor: string;
  tierIcon: string;
  recent7Days: {
    date: string;
    dayLabel: string;
    isHit: boolean;
    waterMl: number;
    goalMl: number;
    isToday: boolean;
  }[];
}

export function calculateHydrationStreak(
  logs: DailyNutritionLog[],
  todayStr: string,
  currentTodayWaterMl: number,
  dailyGoalMl: number
): HydrationStreakResult {
  const goal = dailyGoalMl > 0 ? dailyGoalMl : 2500;

  // Build a lookup map of date -> waterMl
  const map = new Map<string, number>();
  logs.forEach((l) => {
    map.set(l.date, l.waterMl || 0);
  });
  // Overlay current today's live water
  map.set(todayStr, currentTodayWaterMl);

  // 1. Calculate Recent 7 Days (rolling 7 days ending today)
  const recent7Days = [];
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let weeklyHitCount = 0;
  for (let i = 6; i >= 0; i--) {
    const dateKey = addDays(todayStr, -i);
    const d = dayKeyToLocalDate(dateKey) as Date;
    const water = map.get(dateKey) || 0;
    const isHit = water >= goal;
    if (isHit) weeklyHitCount++;

    recent7Days.push({
      date: dateKey,
      dayLabel: dateKey === todayStr ? 'Today' : dayNames[d.getDay()],
      isHit,
      waterMl: water,
      goalMl: goal,
      isToday: dateKey === todayStr
    });
  }

  // 2. Calculate Current Consecutive Streak ending today or yesterday
  let currentStreak = 0;
  const isTodayHit = currentTodayWaterMl >= goal;

  // If today is not hit yet, check if the streak from yesterday is still active
  let checkKey = isTodayHit ? todayStr : addDays(todayStr, -1);

  // Count backwards by whole calendar days
  while (true) {
    const water = map.get(checkKey) || 0;
    if (water >= goal) {
      currentStreak++;
      checkKey = addDays(checkKey, -1);
    } else {
      break;
    }
  }

  // 3. Calculate Longest Streak
  // Sort all unique logged dates chronologically
  const allDates = Array.from(map.keys()).sort();
  let longestStreak = currentStreak;
  let running = 0;

  for (let i = 0; i < allDates.length; i++) {
    const dateStr = allDates[i];
    const water = map.get(dateStr) || 0;
    if (water >= goal) {
      if (running === 0) {
        running = 1;
      } else {
        // Check if previous date is strictly consecutive (1 day prior)
        if (diffDays(allDates[i - 1], dateStr) === 1) {
          running++;
        } else {
          running = 1;
        }
      }
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  // 4. Streak Tiers
  let tier: 'none' | 'bronze' | 'silver' | 'gold' | 'diamond' = 'none';
  let tierLabel = 'Starting Streak';
  let tierColor = 'text-[var(--text-muted)]';
  let tierIcon = '💧';

  if (currentStreak >= 7) {
    tier = 'diamond';
    tierLabel = 'Diamond Master';
    tierColor = 'text-cyan-300';
    tierIcon = '💎';
  } else if (currentStreak >= 5) {
    tier = 'gold';
    tierLabel = 'Gold Hydrator';
    tierColor = 'text-amber-400';
    tierIcon = '🥇';
  } else if (currentStreak >= 3) {
    tier = 'silver';
    tierLabel = 'Silver Hydrator';
    tierColor = 'text-slate-300';
    tierIcon = '🥈';
  } else if (currentStreak >= 1) {
    tier = 'bronze';
    tierLabel = 'Bronze Hydrator';
    tierColor = 'text-amber-600';
    tierIcon = '🥉';
  }

  const weeklyCompletionRate = Math.round((weeklyHitCount / 7) * 100);

  return {
    currentStreak,
    longestStreak,
    weeklyHitCount,
    weeklyCompletionRate,
    tier,
    tierLabel,
    tierColor,
    tierIcon,
    recent7Days
  };
}
