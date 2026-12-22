import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import crypto from 'crypto';
import { logEvent } from '../log.js';

// Load environment variables
dotenv.config();

let aiClient: GoogleGenAI | null = null;
let isValidated = false;

export function validateEnvironment(): void {
  if (isValidated) return;

  // Only GEMINI_API_KEY: a VITE_-prefixed name invites someone to expose the key in the browser bundle.
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '') {
    throw new Error('CRITICAL: GEMINI_API_KEY environment variable is missing or empty.');
  }

  const isVercel = !!process.env.VERCEL;
  const nodeEnv = process.env.NODE_ENV || 'development';
  console.log(`[GoogleGenAI] Environment verified. Environment: ${isVercel ? 'Vercel Serverless' : 'Local Node'} (${nodeEnv})`);
  isValidated = true;
}

export const DEFAULT_GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
export const AI_MAX_ATTEMPTS = 3;
export const AI_REQUEST_BUDGET_MS = 50_000;
export const AI_ATTEMPT_TIMEOUT_MS = 25_000;

const AI_STREAM_TIMEOUT_MS = 55_000;
const AI_MIN_REMAINING_BUDGET_MS = 2_000;

/**
 * Returns an AbortController that aborts when `res` emits `'close'` before
 * `res.writableEnded` becomes true. Safe when `req` or `res` lack `.on`.
 */
export function abortOnClose(_req: any, res: any): AbortController {
  const controller = new AbortController();
  if (res && typeof res.on === 'function') {
    res.on('close', () => {
      if (!res.writableEnded && !controller.signal.aborted) {
        controller.abort(new DOMException('Client closed connection', 'AbortError'));
      }
    });
  }
  return controller;
}

function combineSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const active = signals.filter((signal): signal is AbortSignal => Boolean(signal));
  if (active.length === 0) return undefined;
  if (active.length === 1) return active[0];
  return AbortSignal.any(active);
}

function createAttemptAbortControl(
  timeoutMs: number,
  callerSignal?: AbortSignal
): {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  cleanup: () => void;
} {
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => {
    timeoutController.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  }, timeoutMs);
  if (typeof (timeoutId as { unref?: () => void }).unref === 'function') {
    (timeoutId as { unref: () => void }).unref();
  }

  return {
    signal: callerSignal ? AbortSignal.any([timeoutController.signal, callerSignal]) : timeoutController.signal,
    isTimedOut: () => timeoutController.signal.aborted,
    cleanup: () => clearTimeout(timeoutId),
  };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timerId);
      resolve();
    };
    const timerId = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Returns the lazily-initialized GoogleGenAI singleton client.
 * Strictly requires standard Google AI Studio API keys (AIzaSy).
 */
export function getAI(): GoogleGenAI {
  if (!aiClient) {
    validateEnvironment();
    
    const apiKey = process.env.GEMINI_API_KEY!;
    
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

export interface StructuredLogPayload {
  requestId?: string;
  correlationId?: string;
  endpoint: string;
  model?: string;
  latencyMs?: number;
  tokenUsage?: {
    promptTokens?: number;
    candidatesTokens?: number;
    totalTokens?: number;
  };
  retryCount?: number;
  errorCategory?: string;
  errorMessage?: string;
  stackTrace?: string;
}

/**
 * Structured logger for production-ready backend observability.
 */
export function logStructured(
  level: 'info' | 'warn' | 'error',
  message: string,
  payload: StructuredLogPayload
): void {
  logEvent(level, message, {
    requestId: payload.requestId || 'system',
    correlationId: payload.correlationId || 'system',
    endpoint: payload.endpoint,
    model: payload.model,
    latencyMs: payload.latencyMs,
    tokenUsage: payload.tokenUsage,
    retryCount: payload.retryCount,
    errorCategory: payload.errorCategory,
    errorMessage: payload.errorMessage,
    stackTrace: payload.stackTrace,
  });
}

export interface AppError {
  status: number;
  message: string;
  category: string;
}

/**
 * Maps raw Google API errors to client-safe HTTP error formats.
 */
export function mapError(error: any): AppError {
  const errorObject = error?.error || error;
  const statusStr = String(error?.status || error?.statusCode || errorObject?.code || errorObject?.status || '');
  const message = error?.message || errorObject?.message || String(error);

  let status = 500;
  let category = 'INTERNAL_ERROR';
  let userMessage = 'An unexpected error occurred while communicating with the AI service. Please try again.';

  if (message.includes('GEMINI_API_KEY') || message.includes('API_KEY') || message.includes('missing or empty')) {
    status = 500;
    category = 'MISSING_API_KEY';
    userMessage = process.env.NODE_ENV === 'production'
      ? 'AI service configuration is currently unavailable. Please contact support.'
      : 'GEMINI_API_KEY is not configured in your Vercel environment variables. Please add GEMINI_API_KEY to Vercel Project Settings > Environment Variables and redeploy.';
  } else if (statusStr === 'UNAUTHENTICATED' || statusStr === '401' || message.includes('401') || message.includes('UNAUTHENTICATED') || message.includes('API key')) {
    status = 401;
    category = 'UNAUTHENTICATED';
    userMessage = 'Authentication failed. Please verify your API settings and try again.';
  } else if (statusStr === 'PERMISSION_DENIED' || statusStr === '403' || message.includes('403') || message.includes('PERMISSION_DENIED')) {
    status = 403;
    category = 'PERMISSION_DENIED';
    userMessage = 'You do not have permission to access this AI resource.';
  } else if (statusStr === 'NOT_FOUND' || statusStr === '404' || message.includes('404')) {
    status = 404;
    category = 'NOT_FOUND';
    userMessage = 'The requested AI model or resource could not be found.';
  } else if (
    statusStr === 'REQUEST_TIMEOUT' ||
    statusStr === '408' ||
    message.includes('408') ||
    error?.name === 'TimeoutError' ||
    errorObject?.name === 'TimeoutError' ||
    error?.code === 'ETIMEDOUT' ||
    errorObject?.code === 'ETIMEDOUT'
  ) {
    status = 408;
    category = 'TIMEOUT';
    userMessage = 'The AI request timed out. Please try again.';
  } else if (statusStr === 'RESOURCE_EXHAUSTED' || statusStr === '429' || message.includes('429') || message.includes('RESOURCE_EXHAUSTED') || message.includes('Quota exceeded') || message.includes('rate limit')) {
    status = 429;
    category = 'RATE_LIMIT';
    userMessage = 'AI service is experiencing high traffic. Please wait a moment and try again.';
  } else if (statusStr === 'UNAVAILABLE' || statusStr === '503' || message.includes('503') || message.includes('UNAVAILABLE') || message.includes('overloaded')) {
    status = 503;
    category = 'SERVICE_UNAVAILABLE';
    userMessage = 'AI service is temporarily unavailable. We are automatically retrying, but please try again if it fails.';
  }

  return { status, message: userMessage, category };
}

/**
 * Robust wrapper around generateContent that handles transient errors with exponential backoff and fallbacks.
 */
export async function generateContentWithRetryAndFallback(params: {
  model?: string;
  contents: any;
  config?: any;
  requestId?: string;
  correlationId?: string;
  signal?: AbortSignal;
}) {
  const primaryModel = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
  const modelsToTry = Array.from(
    new Set(
      [params.model, primaryModel, 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(
        (m): m is string => Boolean(m)
      )
    )
  );
  let lastError: any = null;
  let retryCount = 0;
  let totalAttempts = 0;
  let stopAll = false;

  const reqId = params.requestId || crypto.randomUUID();
  const corrId = params.correlationId || crypto.randomUUID();
  const requestStartTime = Date.now();
  const callerSignal = combineSignals([params.signal, params.config?.abortSignal]);

  const getRemainingBudgetMs = () => AI_REQUEST_BUDGET_MS - (Date.now() - requestStartTime);

  for (const modelName of modelsToTry) {
    if (stopAll || totalAttempts >= AI_MAX_ATTEMPTS) break;

    let delay = 1000;

    while (totalAttempts < AI_MAX_ATTEMPTS) {
      if (callerSignal?.aborted) {
        if (!lastError) {
          lastError = callerSignal.reason ?? new DOMException('Request aborted', 'AbortError');
        }
        stopAll = true;
        break;
      }

      const remainingBudgetMs = getRemainingBudgetMs();
      if (remainingBudgetMs < AI_MIN_REMAINING_BUDGET_MS) {
        if (!lastError) {
          lastError = new DOMException('AI request budget exhausted', 'TimeoutError');
        }
        stopAll = true;
        break;
      }

      const attemptTimeoutMs = Math.min(AI_ATTEMPT_TIMEOUT_MS, remainingBudgetMs);
      const attemptControl = createAttemptAbortControl(attemptTimeoutMs, callerSignal);
      const attemptConfig = {
        ...(params.config ?? {}),
        abortSignal: attemptControl.signal,
      };

      const startTime = Date.now();
      totalAttempts++;

      try {
        logStructured('info', `Attempting content generation with model: ${modelName}`, {
          requestId: reqId,
          correlationId: corrId,
          endpoint: 'generateContent',
          model: modelName,
          retryCount,
        });

        const aiInstance = getAI();
        let response: any;
        try {
          response = await aiInstance.models.generateContent({
            model: modelName,
            contents: params.contents,
            config: attemptConfig,
          });
        } finally {
          attemptControl.cleanup();
        }

        const latencyMs = Date.now() - startTime;
        const tokenUsage = response.usageMetadata ? {
          promptTokens: response.usageMetadata.promptTokenCount,
          candidatesTokens: response.usageMetadata.candidatesTokenCount,
          totalTokens: response.usageMetadata.totalTokenCount,
        } : undefined;

        logStructured('info', `Successfully generated content with model: ${modelName}`, {
          requestId: reqId,
          correlationId: corrId,
          endpoint: 'generateContent',
          model: modelName,
          latencyMs,
          tokenUsage,
          retryCount,
        });

        return response;
      } catch (error: any) {
        const latencyMs = Date.now() - startTime;
        const isCallerAborted = Boolean(callerSignal?.aborted);
        const isAttemptTimedOut = !isCallerAborted && attemptControl.isTimedOut();

        let normalizedError = error;
        if (isAttemptTimedOut && mapError(error).status !== 408) {
          normalizedError = Object.assign(
            new Error(error?.message || 'The operation was aborted due to timeout'),
            { name: 'TimeoutError', status: 408, cause: error }
          );
        }

        lastError = normalizedError;
        retryCount++;

        const errorDetails = mapError(normalizedError);

        logStructured('warn', `Generation failed for model: ${modelName} on attempt ${totalAttempts}/${AI_MAX_ATTEMPTS}`, {
          requestId: reqId,
          correlationId: corrId,
          endpoint: 'generateContent',
          model: modelName,
          latencyMs,
          retryCount,
          errorCategory: errorDetails.category,
          errorMessage: normalizedError?.message || String(normalizedError),
          stackTrace: normalizedError?.stack,
        });

        if (isCallerAborted) {
          stopAll = true;
          break;
        }

        // A busy model rarely recovers within our budget; another model often has capacity.
        const isBusy = errorDetails.status === 429 || errorDetails.status === 503;
        if (isBusy && modelName !== modelsToTry[modelsToTry.length - 1]) break;

        const isTransient = isBusy || errorDetails.status === 408 || errorDetails.status === 500;
        if (isTransient && totalAttempts < AI_MAX_ATTEMPTS) {
          const remainingAfterAttemptMs = getRemainingBudgetMs();
          if (
            remainingAfterAttemptMs < AI_MIN_REMAINING_BUDGET_MS ||
            remainingAfterAttemptMs - delay < AI_MIN_REMAINING_BUDGET_MS
          ) {
            stopAll = true;
            break;
          }
          await sleepWithAbort(delay, callerSignal);
          delay *= 2.5;
        } else {
          break; // Try next model in the fallback list
        }
      }
    }
  }

  const errorDetails = mapError(lastError);
  throw errorDetails;
}

/**
 * Unified stream helper for streaming conversational endpoints.
 */
export async function generateContentStreamWithLogging(params: {
  model?: string;
  contents: any;
  config?: any;
  requestId?: string;
  correlationId?: string;
  signal?: AbortSignal;
}) {
  const modelsToTry = Array.from(new Set([params.model || DEFAULT_GEMINI_MODEL, 'gemini-3.5-flash-lite']));
  const reqId = params.requestId || crypto.randomUUID();
  const corrId = params.correlationId || crypto.randomUUID();
  const callerSignal = combineSignals([params.signal, params.config?.abortSignal]);
  // One deadline for the whole reply, shared by both models.
  const replySignal = combineSignals([AbortSignal.timeout(AI_STREAM_TIMEOUT_MS), callerSignal]);
  let lastError: any = null;

  for (const modelName of modelsToTry) {
    const startTime = Date.now();
    // Limits only the wait for the reply to start; cleared once it does.
    const attemptControl = createAttemptAbortControl(AI_ATTEMPT_TIMEOUT_MS, replySignal);

    try {
      if (callerSignal?.aborted) {
        throw callerSignal.reason ?? new DOMException('Request aborted', 'AbortError');
      }

      logStructured('info', `Attempting content stream generation with model: ${modelName}`, {
        requestId: reqId,
        correlationId: corrId,
        endpoint: 'generateContentStream',
        model: modelName,
      });

      const stream = await getAI().models.generateContentStream({
        model: modelName,
        contents: params.contents,
        config: { ...(params.config ?? {}), abortSignal: attemptControl.signal },
      });

      logStructured('info', `Successfully initialized stream with model: ${modelName}`, {
        requestId: reqId,
        correlationId: corrId,
        endpoint: 'generateContentStream',
        model: modelName,
        latencyMs: Date.now() - startTime,
      });

      return stream;
    } catch (error: any) {
      // The SDK drops the abort reason, so a timeout has to be named here.
      lastError =
        attemptControl.isTimedOut() && !callerSignal?.aborted
          ? new DOMException(error?.message || 'The operation was aborted due to timeout', 'TimeoutError')
          : error;

      logStructured('error', `Stream generation failed for model: ${modelName}`, {
        requestId: reqId,
        correlationId: corrId,
        endpoint: 'generateContentStream',
        model: modelName,
        latencyMs: Date.now() - startTime,
        errorCategory: mapError(lastError).category,
        errorMessage: error?.message || String(error),
        stackTrace: error?.stack,
      });

      if (callerSignal?.aborted) break;
    } finally {
      attemptControl.cleanup();
    }
  }

  throw mapError(lastError);
}
