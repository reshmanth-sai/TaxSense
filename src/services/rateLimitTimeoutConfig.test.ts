import { describe, expect, it } from 'vitest';
import { resolveRedisTimeoutMs } from '../../services/rateLimit';

// K1-F3: a malformed RATE_LIMIT_TIMEOUT_MS must fall back to the default, not
// be half-parsed into a tiny timeout (a self-inflicted 503 outage).
describe('RATE_LIMIT_TIMEOUT_MS parsing', () => {
  const cases: Array<[string | undefined, number]> = [
    [undefined, 1500],
    ['', 1500],
    ['800', 800],
    [' 800 ', 800],
    ['1.5e3', 1500],
    ['1500ms', 1500],
    ['abc', 1500],
    ['-5', 1500],
    ['10', 100],
    ['99999', 10000],
  ];
  for (const [raw, want] of cases) {
    it(`${JSON.stringify(raw)} -> ${want} ms`, () => {
      expect(resolveRedisTimeoutMs({ RATE_LIMIT_TIMEOUT_MS: raw } as NodeJS.ProcessEnv)).toBe(want);
    });
  }
});
