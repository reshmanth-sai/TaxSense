import { abortOnClose, mapError } from '../services/ai/googleClient.js';
import { extractForm16Fields } from '../services/ai/form16Extraction.js';
import { runApiSecurityGate, sendJson } from '../services/security/http.js';

// A real Form 16 is 5-15k characters; this is generous headroom, not a
// budget for arbitrary prompt bodies against the Gemini quota.
const MAX_TEXT_CHARS = 100_000;

export default async function handler(req: any, res: any) {
  try {
    const gate = await runApiSecurityGate(req, res, {
      allowedMethods: ['POST'],
      requireSession: 'any',
      rateLimitCategory: 'ai',
    });
    if (!gate.ok) return;

    const { requestId, correlationId } = gate;
    const controller = abortOnClose(req, res);

    const { text } = req.body || {};
    if (!text || typeof text !== 'string') {
      return sendJson(res, 400, { error: 'Text content from Form 16 is required.' });
    }
    if (text.length > MAX_TEXT_CHARS) {
      return sendJson(res, 413, { error: `Form 16 text is too long (max ${MAX_TEXT_CHARS.toLocaleString()} characters).` });
    }

    const data = await extractForm16Fields({
      text,
      requestId,
      correlationId,
      signal: controller.signal,
    });

    return sendJson(res, 200, { success: true, data });
  } catch (error: any) {
    const appErr = mapError(error);
    return sendJson(res, appErr.status || 500, { error: appErr.message });
  }
}
