import { describe, expect, it } from 'vitest';
import { localTips, parseAiTips, selectRecentSessions } from './dashboardRecovery';
import { calculateReadiness } from './readiness';

const NOW = new Date(2026, 11, 8, 12);
const s = (day: number, extra: object = {}) => {
  const at = new Date(2026, 11, day, 9).toISOString();
  return { id: `d${day}`, date: at, startTime: at, status: 'completed', exercises: [{ name: 'Bench Press', sets: [{ completed: true, type: 'working', weight: 60, reps: 8 }] }], ...extra } as any;
};

describe('dashboard recovery', () => {
  it('picks the newest sessions regardless of storage order, skipping future and demo ones', () => {
    const picked = selectRecentSessions([s(2), s(7), s(9), s(5), s(6, { isDemo: true })], NOW, 2);
    expect(picked.map((x) => x.id)).toEqual(['d7', 'd5']);
  });
  it('takes only safe tip strings from the AI response', () => {
    expect(parseAiTips({ recovery: { headline: 'Ready', overallReadiness: 99, recoveryTips: ['Sleep on a regular schedule.', 'Your CNS is fully recovered.', 7] } }))
      .toEqual(['Sleep on a regular schedule.']);
    expect(parseAiTips(null)).toEqual([]);
    expect(parseAiTips({ recovery: {} })).toEqual([]);
  });
  it('gives honest guidance with no history', () => {
    const tips = localTips(calculateReadiness([], NOW)).join(' ');
    expect(tips).toContain('Log completed workouts');
    expect(tips).not.toMatch(/in a row|more sets than usual/);
  });
});
