// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseExtractionReply } from '../../services/ai/form16Extraction';

function spyConsole() {
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  return { logSpy, errorSpy };
}

describe('parseExtractionReply', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws on invalid JSON without logging extracted taxpayer data', () => {
    const { logSpy, errorSpy } = spyConsole();
    const rawReply =
      '{"pan": "ABCDE1234F", "employeeName": "Synthetic Person", "grossSalary": 1234567';

    expect(() =>
      parseExtractionReply(rawReply, {
        requestId: 'req-test-1',
        correlationId: 'corr-test-1',
      })
    ).toThrow('Gemini returned a response that could not be parsed as JSON.');

    const allConsoleCalls: unknown[][] = [...logSpy.mock.calls, ...errorSpy.mock.calls];
    for (const args of allConsoleCalls) {
      const line = args
        .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
        .join(' ');
      expect(line).not.toContain('ABCDE1234F');
      expect(line).not.toContain('Synthetic Person');
      expect(line).not.toContain('1234567');
    }

    // Error-level lines go to console.error (one structured line; checked for PII above).
    expect(logSpy).not.toHaveBeenCalled();

    const logCalls: unknown[][] = errorSpy.mock.calls;
    const structuredLogs = logCalls
      .map((args) => {
        try {
          return JSON.parse(String(args[0])) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((entry): entry is Record<string, unknown> => entry !== null);

    const parseErrorLogs = structuredLogs.filter(
      (entry) => entry.message === 'Extraction reply was not valid JSON'
    );
    expect(parseErrorLogs).toHaveLength(1);
    expect(parseErrorLogs[0]).toMatchObject({
      level: 'error',
      message: 'Extraction reply was not valid JSON',
      requestId: 'req-test-1',
      correlationId: 'corr-test-1',
      endpoint: 'extract',
      errorCategory: 'PARSE_ERROR',
      errorMessage: `reply length ${rawReply.length}`,
    });
  });

  it('strips markdown code fences and parses valid JSON replies', () => {
    const { logSpy, errorSpy } = spyConsole();
    const fencedReply = '```json\n{"grossSalary": 100}\n```';

    const parsed = parseExtractionReply(fencedReply, {
      requestId: 'req-test-2',
      correlationId: 'corr-test-2',
    });

    expect(parsed).toEqual({ grossSalary: 100 });
    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
