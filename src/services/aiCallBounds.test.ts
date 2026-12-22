// @vitest-environment node
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { generateContentMock, generateContentStreamMock } = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
  generateContentStreamMock: vi.fn(),
}));

vi.mock('@google/genai', () => {
  class GoogleGenAI {
    models = {
      generateContent: generateContentMock,
      generateContentStream: generateContentStreamMock,
    };
  }

  return {
    GoogleGenAI,
    Type: {
      OBJECT: 'OBJECT',
      STRING: 'STRING',
      INTEGER: 'INTEGER',
    },
  };
});

describe('aiCallBounds', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.GEMINI_API_KEY = 'test-key';
    delete process.env.GEMINI_MODEL;
    generateContentMock.mockReset();
    generateContentStreamMock.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('calls generateContent at most 3 times total across models on repeated 503 failures', async () => {
    vi.useFakeTimers();
    process.env.GEMINI_MODEL = 'gemini-custom-pro';

    const {
      AI_MAX_ATTEMPTS,
      generateContentWithRetryAndFallback,
    } = await import('../../services/ai/googleClient');

    expect(AI_MAX_ATTEMPTS).toBe(3);

    const err503 = Object.assign(new Error('503 Service Unavailable'), { status: 503 });
    generateContentMock.mockRejectedValue(err503);

    const callPromise = generateContentWithRetryAndFallback({ contents: 'hello' });
    const rejection = expect(callPromise).rejects.toMatchObject({
      status: 503,
      category: 'SERVICE_UNAVAILABLE',
    });

    await vi.runAllTimersAsync();
    await rejection;

    expect(generateContentMock).toHaveBeenCalledTimes(3);
  });

  it('tries explicit model first and bounds non-transient fallbacks to AI_MAX_ATTEMPTS', async () => {
    process.env.GEMINI_MODEL = 'gemini-custom-pro';

    const { generateContentWithRetryAndFallback } = await import('../../services/ai/googleClient');

    const err404 = Object.assign(new Error('404 Not Found'), { status: 404 });
    generateContentMock.mockRejectedValue(err404);

    await expect(
      generateContentWithRetryAndFallback({
        model: 'gemini-pdf-model',
        contents: 'extract pdf',
      })
    ).rejects.toMatchObject({
      status: 404,
      category: 'NOT_FOUND',
    });

    expect(generateContentMock).toHaveBeenCalledTimes(3);
    expect(generateContentMock.mock.calls.map((call) => call[0].model)).toEqual([
      'gemini-pdf-model',
      'gemini-custom-pro',
      'gemini-3.6-flash',
    ]);
  });

  it('falls back from the default model to a model new API keys can still use', async () => {
    delete process.env.GEMINI_MODEL;

    const { generateContentWithRetryAndFallback } = await import('../../services/ai/googleClient');

    generateContentMock.mockRejectedValue(Object.assign(new Error('404 Not Found'), { status: 404 }));

    await expect(generateContentWithRetryAndFallback({ contents: 'x' })).rejects.toMatchObject({ status: 404 });

    // gemini-2.5-flash answers 404 "no longer available to new users" (checked 2026-12-18).
    expect(generateContentMock.mock.calls.map((call) => call[0].model)).toEqual([
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
    ]);
  });

  it.each([503, 429])('switches to the backup model right after a busy %i reply', async (status) => {
    vi.useFakeTimers();
    const { generateContentWithRetryAndFallback } = await import('../../services/ai/googleClient');

    generateContentMock
      .mockRejectedValueOnce(Object.assign(new Error('busy'), { status }))
      .mockResolvedValueOnce({ text: 'ok' });

    const call = generateContentWithRetryAndFallback({ contents: 'x' });
    await vi.runAllTimersAsync();

    await expect(call).resolves.toMatchObject({ text: 'ok' });
    expect(generateContentMock.mock.calls.map((c) => c[0].model)).toEqual([
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('keeps retrying the last model with backoff when every model is busy', async () => {
    vi.useFakeTimers();
    const { generateContentWithRetryAndFallback } = await import('../../services/ai/googleClient');

    generateContentMock.mockRejectedValue(Object.assign(new Error('busy'), { status: 503 }));

    const call = generateContentWithRetryAndFallback({ contents: 'x' });
    const rejection = expect(call).rejects.toMatchObject({ status: 503 });
    await vi.runAllTimersAsync();
    await rejection;

    expect(generateContentMock.mock.calls.map((c) => c[0].model)).toEqual([
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('rejects with status 408 and calls generateContent at most 3 times when attempts hang past budget', async () => {
    vi.useFakeTimers();

    const {
      AI_ATTEMPT_TIMEOUT_MS,
      AI_REQUEST_BUDGET_MS,
      generateContentWithRetryAndFallback,
    } = await import('../../services/ai/googleClient');

    expect(AI_REQUEST_BUDGET_MS).toBe(50_000);
    expect(AI_ATTEMPT_TIMEOUT_MS).toBe(25_000);

    const receivedSignals: AbortSignal[] = [];
    generateContentMock.mockImplementation(({ config }: { config?: { abortSignal?: AbortSignal } }) => {
      const signal = config?.abortSignal;
      if (signal) {
        receivedSignals.push(signal);
      }
      return new Promise((_resolve, reject) => {
        if (!signal) return;
        if (signal.aborted) {
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal.addEventListener(
          'abort',
          () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')),
          { once: true }
        );
      });
    });

    const callPromise = generateContentWithRetryAndFallback({ contents: 'hang' });
    const rejection = expect(callPromise).rejects.toMatchObject({
      status: 408,
      category: 'TIMEOUT',
    });

    await vi.advanceTimersByTimeAsync(AI_REQUEST_BUDGET_MS + 5_000);
    await rejection;

    expect(generateContentMock.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(generateContentMock.mock.calls.length).toBeLessThanOrEqual(3);
    expect(receivedSignals).toHaveLength(generateContentMock.mock.calls.length);
    for (const signal of receivedSignals) {
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal.aborted).toBe(true);
    }
  });

  it('stops immediately without retrying when caller signal is already aborted or aborts mid-attempt', async () => {
    const { generateContentWithRetryAndFallback } = await import('../../services/ai/googleClient');

    const preAborted = new AbortController();
    preAborted.abort();
    generateContentMock.mockRejectedValue(Object.assign(new Error('503 Unavailable'), { status: 503 }));

    await expect(
      generateContentWithRetryAndFallback({
        contents: 'test',
        signal: preAborted.signal,
      })
    ).rejects.toBeDefined();

    expect(generateContentMock.mock.calls.length).toBeLessThanOrEqual(1);

    generateContentMock.mockReset();

    const midFlightController = new AbortController();
    generateContentMock.mockImplementationOnce(async () => {
      midFlightController.abort();
      throw Object.assign(new Error('503 Unavailable'), { status: 503 });
    });

    await expect(
      generateContentWithRetryAndFallback({
        contents: 'test',
        signal: midFlightController.signal,
      })
    ).rejects.toBeDefined();

    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it('preserves caller config fields alongside abortSignal for generateContent and generateContentStream', async () => {
    const {
      generateContentStreamWithLogging,
      generateContentWithRetryAndFallback,
    } = await import('../../services/ai/googleClient');

    generateContentMock.mockResolvedValue({ text: 'ok' });

    const callerConfig = {
      temperature: 0.25,
      responseMimeType: 'application/json',
      systemInstruction: 'Return JSON only',
    };

    await generateContentWithRetryAndFallback({
      contents: 'extract',
      config: callerConfig,
    });

    expect(generateContentMock).toHaveBeenCalledTimes(1);
    const generateArg = generateContentMock.mock.calls[0][0];
    expect(generateArg.config).toMatchObject(callerConfig);
    expect(generateArg.config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(generateArg.config.abortSignal.aborted).toBe(false);

    generateContentStreamMock.mockResolvedValue(
      (async function* () {
        yield { text: 'chunk' };
      })()
    );

    const streamController = new AbortController();
    await generateContentStreamWithLogging({
      contents: 'chat',
      config: { temperature: 0.7, systemInstruction: 'Copilot' },
      signal: streamController.signal,
    });

    expect(generateContentStreamMock).toHaveBeenCalledTimes(1);
    const streamArg = generateContentStreamMock.mock.calls[0][0];
    expect(streamArg.config).toMatchObject({
      temperature: 0.7,
      systemInstruction: 'Copilot',
    });
    expect(streamArg.config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(streamArg.config.abortSignal.aborted).toBe(false);

    streamController.abort();
    expect(streamArg.config.abortSignal.aborted).toBe(true);
  });

  it.each([503, 429])('chat switches to the backup model after a busy %i reply', async (status) => {
    const { generateContentStreamWithLogging } = await import('../../services/ai/googleClient');
    const stream = (async function* () {
      yield { text: 'ok' };
    })();
    generateContentStreamMock
      .mockRejectedValueOnce(Object.assign(new Error('busy'), { status }))
      .mockResolvedValueOnce(stream);

    await expect(generateContentStreamWithLogging({ contents: 'x' })).resolves.toBe(stream);
    expect(generateContentStreamMock.mock.calls.map((c) => c[0].model)).toEqual([
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('chat reports the failure after both models are busy', async () => {
    const { generateContentStreamWithLogging } = await import('../../services/ai/googleClient');
    generateContentStreamMock.mockRejectedValue(Object.assign(new Error('busy'), { status: 503 }));

    await expect(generateContentStreamWithLogging({ contents: 'x' })).rejects.toMatchObject({ status: 503 });
    expect(generateContentStreamMock).toHaveBeenCalledTimes(2);
  });

  it('chat gives up on a model that never answers, then reports a timeout', async () => {
    vi.useFakeTimers();
    const { AI_ATTEMPT_TIMEOUT_MS, generateContentStreamWithLogging } = await import('../../services/ai/googleClient');
    // The SDK drops the abort reason, so a timeout arrives as a plain AbortError.
    generateContentStreamMock.mockImplementation(
      ({ config }) =>
        new Promise((_, reject) =>
          config.abortSignal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        )
    );

    const rejection = expect(generateContentStreamWithLogging({ contents: 'x' })).rejects.toMatchObject({ status: 408 });
    await vi.advanceTimersByTimeAsync(AI_ATTEMPT_TIMEOUT_MS * 2);
    await rejection;
    expect(generateContentStreamMock).toHaveBeenCalledTimes(2);
  });

  it('chat lets a started reply run past the first-answer limit', async () => {
    vi.useFakeTimers();
    const { AI_ATTEMPT_TIMEOUT_MS, generateContentStreamWithLogging } = await import('../../services/ai/googleClient');
    generateContentStreamMock.mockResolvedValue((async function* () {})());

    await generateContentStreamWithLogging({ contents: 'x' });
    await vi.advanceTimersByTimeAsync(AI_ATTEMPT_TIMEOUT_MS + 1_000);
    expect(generateContentStreamMock.mock.calls[0][0].config.abortSignal.aborted).toBe(false);
  });

  it('chat does not try the backup model once the user has left', async () => {
    const { generateContentStreamWithLogging } = await import('../../services/ai/googleClient');
    const caller = new AbortController();
    generateContentStreamMock.mockImplementation(async () => {
      caller.abort();
      throw Object.assign(new Error('busy'), { status: 503 });
    });

    await expect(generateContentStreamWithLogging({ contents: 'x', signal: caller.signal })).rejects.toBeDefined();
    expect(generateContentStreamMock).toHaveBeenCalledTimes(1);
  });

  it('abortOnClose aborts only when res emits close before writableEnded is true', async () => {
    const { abortOnClose } = await import('../../services/ai/googleClient');

    const openRes = new EventEmitter() as EventEmitter & { writableEnded: boolean };
    openRes.writableEnded = false;
    const openController = abortOnClose({}, openRes);
    expect(openController.signal.aborted).toBe(false);
    openRes.emit('close');
    expect(openController.signal.aborted).toBe(true);

    const endedRes = new EventEmitter() as EventEmitter & { writableEnded: boolean };
    endedRes.writableEnded = true;
    const endedController = abortOnClose({}, endedRes);
    expect(endedController.signal.aborted).toBe(false);
    endedRes.emit('close');
    expect(endedController.signal.aborted).toBe(false);

    const safeController = abortOnClose(null, {});
    expect(safeController.signal.aborted).toBe(false);
  });
});
