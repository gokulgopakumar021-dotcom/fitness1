import { describe, expect, it } from 'vitest';
import { parseRecoverySessions } from './recoveryPayload';

const parse = (date: unknown) => parseRecoverySessions([{ date, exercises: [{ name: 'Row', sets: [{ weight: 40, reps: 8 }] }] }]);

describe('recovery payload calendar dates', () => {
  it.each(['2026-12-08', '2026-01-31', '2026-04-30', '2026-02-28', '2028-02-29', '2000-02-29'])('accepts %s', (d) => {
    expect(parse(d)).not.toBeNull();
  });
  it.each([
    '2026-02-29', '2026-02-30', '2026-02-31', '1900-02-29', '2100-02-29', '2026-04-31', '2026-00-10', '2026-13-01', '2026-12-00', '2026-12-32',
    '2026-1-08', '08-12-2026', '2026/12/08', '2026-12-08T00:00:00Z', ' 2026-12-08', '2026-12-08 ', '2026-12-08\n', '', null, undefined, 20261208, ['2026-12-08']
  ])('rejects %j', (d) => {
    expect(parse(d)).toBeNull();
  });
});
