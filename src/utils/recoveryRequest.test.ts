import { describe, expect, it } from 'vitest';
import { buildRecoveryRequest, buildRecoverySessions, selectRecentSessions } from './dashboardRecovery';
import { parseRecoverySessions } from './recoveryPayload';
import { calculateReadiness } from './readiness';

const NOW = new Date(2026, 11, 8, 12);
const set = (extra: object = {}) => ({ completed: true, type: 'working', weight: 60, reps: 8, ...extra });
const s = (offset: number, sets: any[] = [set()], extra: object = {}) => {
  const at = new Date(2026, 11, 8 + offset, 9).toISOString();
  return { id: `w${offset}`, date: at.slice(0, 10), startTime: at, status: 'completed', exercises: [{ name: 'Bench Press', sets }], ...extra } as any;
};

describe('recovery request boundary', () => {
  it.each([
    ['warm-up only', s(-1, [set({ type: 'warmup' })])],
    ['skipped only', s(-1, [set({ skipped: true })])],
    ['demo', s(-1, [set()], { isDemo: true })],
    ['in progress', s(-1, [set()], { status: 'in_progress' })],
    ['abandoned', s(-1, [set()], { status: 'abandoned' })],
    ['future', s(1)],
    ['outside the window', s(-28)],
    ['unplaceable', s(-1, [set()], { date: 'x', startTime: 'x' })],
    ['missing exercises', s(-1, [set()], { exercises: undefined })],
    ['missing numbers', s(-1, [set({ weight: undefined }), set({ reps: '8' })])],
    ['missing name', s(-1, [set()], { exercises: [null, { sets: [set()] }, { name: 'Row', sets: 'x' }] })],
    ['null record', null as any]
  ])('leaves out: %s', (_label, record) => {
    expect(buildRecoverySessions([record], NOW)).toEqual([]);
  });
  it('keeps the oldest day inside the window and orders newest first', () => {
    const input = [s(-27), s(0), s(-3)];
    expect(selectRecentSessions(input, NOW, 2).map((x) => x.id)).toEqual(['w0', 'w-3']);
    expect(buildRecoverySessions(input, NOW).map((x) => x.date)).toHaveLength(3);
    expect(buildRecoverySessions(input, NOW)[0].date > buildRecoverySessions(input, NOW)[2].date).toBe(true);
  });
  it('stays within every limit and passes the server parser', () => {
    const big = Array.from({ length: 25 }, () => ({ name: 'n'.repeat(300), sets: Array.from({ length: 30 }, () => set()) }));
    const input = Array.from({ length: 15 }, (_, i) => s(-i, [], { exercises: big }));
    const body = buildRecoveryRequest(calculateReadiness(input, NOW), input, {} as any, null, NOW);
    expect([body.sessions.length, body.sessions[0].exercises.length, body.sessions[0].exercises[0].sets.length]).toEqual([10, 20, 12]);
    expect(parseRecoverySessions(body.sessions)).not.toBeNull();
  });
});

describe('malformed nested records', () => {
  const good = { name: 'Row', sets: [set()] };
  it.each([
    ['non-array exercises', { exercises: 'x' }],
    ['non-object exercises', { exercises: [5, 'x', [], null] }],
    ['non-array sets', { exercises: [{ name: 'Row', sets: { 0: set() } }] }],
    ['null and non-object sets', { exercises: [{ name: 'Row', sets: [null, 5, 'x', []] }] }],
    ['invalid numbers', { exercises: [{ name: 'Row', sets: [set({ weight: NaN }), set({ weight: -1 }), set({ weight: null }), set({ reps: 0 }), set({ reps: 2.5 }), set({ reps: undefined })] }] }],
    ['no usable day', { startTime: 'x', originalStartTime: 'y', date: '2026-02-30' }]
  ])('excludes %s without dropping the valid record', (_label, damage) => {
    const bad = s(-1, [set()], damage);
    expect(buildRecoverySessions([bad, s(-2)], NOW).map((x) => x.date)).toEqual(['2026-12-06']);
    expect(() => calculateReadiness([bad, s(-2)], NOW)).not.toThrow();
  });
  it('keeps the valid parts of a partly damaged record and does not alter it', () => {
    const record = s(-1, [set()], { exercises: [null, { name: 'Row', sets: [null, set()] }] });
    const before = structuredClone(record);
    expect(buildRecoverySessions([record], NOW)[0].exercises).toEqual([{ name: good.name, sets: [{ weight: 60, reps: 8 }] }]);
    expect(record).toEqual(before);
  });
  it.each([
    ['invalid startTime', { startTime: 'x', date: '2026-12-05' }],
    ['invalid originalStartTime and startTime', { originalStartTime: 'y', startTime: 'x', date: '2026-12-05' }]
  ])('falls back to the stored date for %s', (_label, damage) => {
    expect(buildRecoverySessions([s(-1, [set()], damage)], NOW)[0].date).toBe('2026-12-05');
  });
});
