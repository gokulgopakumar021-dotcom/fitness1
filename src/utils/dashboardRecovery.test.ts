import { describe, expect, it } from 'vitest';
import { localTips, buildRecoveryRequest, parseAiSupplement, selectRecentSessions } from './dashboardRecovery';
import { parseCoachReadiness } from './adaptiveCoach/coachReadiness';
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
  it('reads only explanation and suggestions', () => {
    expect(parseAiSupplement({ insights: { status: 'x', explanation: 'You trained twice.', suggestions: ['Rest if you like.', 'Your CNS is tired.'] } }))
      .toEqual({ explanation: 'You trained twice.', suggestions: ['Rest if you like.'] });
    expect(parseAiSupplement({ recovery: { recoveryTips: ['old'] } })).toEqual({ explanation: '', suggestions: [] });
  });
  it('sends an allow-listed body the server accepts, leaving R1 unchanged', () => {
    const sessions = [s(7), s(5)];
    const r1 = calculateReadiness(sessions, NOW);
    const before = JSON.stringify(r1);
    const body = buildRecoveryRequest(r1, sessions, { name: 'Secret', weight: 80, primaryGoal: 'Strength' } as any, null);
    expect(JSON.stringify(body)).not.toMatch(/Secret|"weight":80/);
    expect(body.sessions[0].exercises[0].sets[0]).toEqual({ weight: 60, reps: 8 });
    expect(parseCoachReadiness(body.readiness)?.status).toBe(r1.status);
    expect(JSON.stringify(r1)).toBe(before);
  });
  it('gives honest guidance with no history', () => {
    const tips = localTips(calculateReadiness([], NOW)).join(' ');
    expect(tips).toContain('Log completed workouts');
    expect(tips).not.toMatch(/in a row|more sets than usual/);
  });
});
