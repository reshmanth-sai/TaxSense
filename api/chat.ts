import type { VercelRequest, VercelResponse } from '@vercel/node';
import { abortOnClose, generateContentStreamWithLogging, mapError, DEFAULT_GEMINI_MODEL } from '../services/ai/googleClient.js';
import { buildChatContents, buildSystemPrompt, validateChatContext } from '../services/ai/promptBuilder.js';
import { runApiSecurityGate, sendJson } from '../services/security/http.js';

// Bounds on what a single request may send to Gemini. The client trims its
// own history, so hitting these means a caller is bypassing the UI.
const MAX_MESSAGES = 30;
const MAX_MESSAGE_CHARS = 4_000;
// The model's hidden thinking counts towards this too, so a small cap would cut or empty normal answers.
const MAX_REPLY_TOKENS = 8_192;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  let controller: AbortController | null = null;
  try {
    const gate = await runApiSecurityGate(req as any, res as any, {
      allowedMethods: ['POST'],
      requireSession: 'any',
      rateLimitCategory: 'ai',
    });
    if (!gate.ok) return;

    const { requestId, correlationId } = gate;
    controller = abortOnClose(req, res);

    // Set streaming headers only after auth, CSRF, and rate limits succeed
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { messages, context } = body as any;

    if (!messages || !Array.isArray(messages)) {
      res.write(`data: ${JSON.stringify({ error: 'Conversation messages array is required.' })}\n\n`);
      res.end();
      return;
    }
    if (messages.length > MAX_MESSAGES) {
      res.write(`data: ${JSON.stringify({ error: `Conversation too long (max ${MAX_MESSAGES} messages).` })}\n\n`);
      res.end();
      return;
    }
    for (const msg of messages) {
      if (!msg || typeof msg.content !== 'string' || msg.content.length > MAX_MESSAGE_CHARS) {
        res.write(`data: ${JSON.stringify({ error: `Each message must be a string of at most ${MAX_MESSAGE_CHARS} characters.` })}\n\n`);
        res.end();
        return;
      }
    }

    // See services/ai/promptBuilder.ts: the system prompt is built here from
    // a fixed template plus validated context, never from a client-supplied
    // prompt string.
    const validated = validateChatContext(context);
    if (validated.valid === false) {
      const errorMessage = 'Invalid context: ' + validated.error;
      res.write(`data: ${JSON.stringify({ error: errorMessage })}\n\n`);
      res.end();
      return;
    }
    const systemPrompt = buildSystemPrompt(validated.context);

    const contents = buildChatContents(messages, validated.context);

    try {
      if (controller.signal.aborted) {
        return;
      }

      const responseStream = await generateContentStreamWithLogging({
        model: DEFAULT_GEMINI_MODEL,
        contents,
        config: {
          systemInstruction: systemPrompt,
          temperature: 0.7,
          maxOutputTokens: MAX_REPLY_TOKENS,
        },
        requestId,
        correlationId,
        signal: controller.signal,
      });

      let cutShort = false;
      for await (const chunk of responseStream) {
        if (controller.signal.aborted) {
          break;
        }
        cutShort ||= chunk.candidates?.[0]?.finishReason === 'MAX_TOKENS';
        const text = chunk.text;
        if (text) {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
          if (typeof (res as any).flush === 'function') {
            (res as any).flush();
          }
        }
      }

      if (controller.signal.aborted) {
        return;
      }

      if (cutShort) {
        const text = '\n\n_This answer was cut short because it was too long. Please ask a narrower question._';
        res.write(`data: ${JSON.stringify({ text })}\n\n`);
      }
      res.write(`data: [DONE]\n\n`);
      res.end();
    } catch (modelError: any) {
      if (controller.signal.aborted) {
        return;
      }
      // mapError is applied inside the helper, but if there's any other error we handle it
      const appErr = mapError(modelError);
      res.write(`data: ${JSON.stringify({ error: appErr.message })}\n\n`);
      res.write(`data: [DONE]\n\n`);
      res.end();
    }

  } catch (error: any) {
    if (controller?.signal.aborted) {
      return;
    }
    const appErr = mapError(error);
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ error: appErr.message })}\n\n`);
      res.write(`data: [DONE]\n\n`);
      res.end();
    } else {
      sendJson(res as any, appErr.status || 500, {
        error: appErr.message,
        status: appErr.status || 500,
      });
    }
  }
}
