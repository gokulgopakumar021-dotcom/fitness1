import { describe, expect, it } from 'vitest';
import { pickDataset } from './dataset';

const rows = [{ id: 'real' }, { id: 'demo', isDemo: true }, { id: 'false', isDemo: false }];

describe('pickDataset', () => {
  it('returns only real records outside demo mode', () => {
    expect(pickDataset(rows, false).map((r) => r.id)).toEqual(['real', 'false']);
  });
  it('returns only demo records in demo mode', () => {
    expect(pickDataset(rows, true).map((r) => r.id)).toEqual(['demo']);
  });
  it('never mutates or drops the source list', () => {
    const copy = [...rows];
    pickDataset(rows, true);
    expect(rows).toEqual(copy);
  });
});
