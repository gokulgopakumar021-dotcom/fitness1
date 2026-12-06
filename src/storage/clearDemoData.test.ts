import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { isDemoRecord } from '../utils/demoRecord';
import { isDemoRecord as fromDataset } from '../utils/dataset';

// One record per flag value. Only the strict boolean `true` is demo.
const FLAGS: Array<[string, Record<string, unknown>]> = [
  ['true', { isDemo: true }],
  ['false', { isDemo: false }],
  ['missing', {}],
  ['null', { isDemo: null }],
  ['string "true"', { isDemo: 'true' }],
  ['number 1', { isDemo: 1 }]
];
const SURVIVORS = ['false', 'missing', 'null', 'string "true"', 'number 1'];

const tag = (label: string) => label.replace(/\W+/g, '-');
const build = (base: Record<string, unknown>) =>
  FLAGS.map(([label, flag]) => ({ ...base, id: `r-${tag(label)}`, ...flag }));

const sessions = () =>
  build({ dayName: 'Push', date: '2026-10-01', startTime: '2026-10-01T08:00:00Z', status: 'completed', exercises: [] }) as never[];
const metrics = () => build({ date: '2026-10-01', weightKg: 80 }) as never[];
const nutrition = () => build({ date: '2026-10-01', meals: [], totalCalories: 0 }) as never[];
const sleep = () => build({ date: '2026-10-01', hoursSlept: 7, quality: 80 }) as never[];

const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();
const survivorIds = SURVIVORS.map((l) => `r-${tag(l)}`).sort();

beforeEach(() => localStorage.clear());

describe('one demo predicate', () => {
  it('the storage layer and the dataset filters share the same strict predicate', () => {
    expect(fromDataset).toBe(isDemoRecord);
    for (const [label, flag] of FLAGS) {
      expect(isDemoRecord(flag), label).toBe(label === 'true');
    }
    expect(isDemoRecord(null)).toBe(false);
    expect(isDemoRecord(undefined)).toBe(false);
  });
});

describe('db.clearDemoData deletes only isDemo === true', () => {
  it('sessions: removes the strict-true record, keeps every other flag value untouched', () => {
    db.saveSessions(sessions());
    const before = db.getSessions().filter((s) => (s as { isDemo?: unknown }).isDemo !== true);
    db.setDemoModeActive(true);
    db.clearDemoData();
    expect(db.isDemoModeActive()).toBe(false);
    expect(ids(db.getSessions())).toEqual(survivorIds);
    expect(JSON.stringify(db.getSessions())).toBe(JSON.stringify(before));
  });

  it('body metrics, nutrition logs and sleep logs follow the same rule', () => {
    db.saveBodyMetrics(metrics());
    db.saveNutritionLogs(nutrition());
    db.saveSleepLogs(sleep());
    const snap = (rows: unknown[]) => JSON.stringify((rows as Array<{ isDemo?: unknown }>).filter((r) => r.isDemo !== true));
    const expected = [snap(db.getBodyMetrics()), snap(db.getNutritionLogs()), snap(db.getSleepLogs())];
    db.clearDemoData();
    expect(ids(db.getBodyMetrics())).toEqual(survivorIds);
    expect(ids(db.getNutritionLogs())).toEqual(survivorIds);
    expect(ids(db.getSleepLogs())).toEqual(survivorIds);
    expect([JSON.stringify(db.getBodyMetrics()), JSON.stringify(db.getNutritionLogs()), JSON.stringify(db.getSleepLogs())]).toEqual(expected);
  });

  it.each(SURVIVORS)('a record with isDemo %s survives and is byte-identical', (label) => {
    const rec = sessions().find((s) => (s as { id: string }).id === `r-${tag(label)}`)!;
    db.saveSessions([rec]);
    const stored = JSON.stringify(db.getSessions());
    db.clearDemoData();
    expect(JSON.stringify(db.getSessions())).toBe(stored);
  });

  it('real workout history (with and without a flag) is never mutated or deleted', () => {
    const real = [
      { id: 'real-a', dayName: 'Legs', date: '2026-09-20', startTime: '2026-09-20T08:00:00Z', status: 'completed', exercises: [] },
      { id: 'real-b', dayName: 'Pull', date: '2026-09-22', startTime: '2026-09-22T08:00:00Z', status: 'completed', isDemo: false, exercises: [] }
    ] as never[];
    db.saveSessions([...real, ...(sessions().filter((s) => (s as { isDemo?: unknown }).isDemo === true))]);
    const before = JSON.stringify(real);
    db.clearDemoData();
    expect(JSON.stringify(db.getSessions())).toBe(before);
  });
});

describe('db.loadDemoData keeps non-strict records instead of dropping them', () => {
  it('records flagged "true" or 1 are real: they are preserved when demo data is (re)loaded', () => {
    db.saveSessions(sessions());
    db.loadDemoData();
    const kept = db.getSessions().map((s) => (s as { id: string }).id);
    for (const l of SURVIVORS) expect(kept).toContain(`r-${tag(l)}`);
    // The old strict-true demo record is replaced by the fresh demo set, not duplicated.
    expect(kept.filter((id) => id === 'r-true')).toHaveLength(0);
    expect(db.getSessions().some((s) => s.isDemo === true)).toBe(true);
  });
});
