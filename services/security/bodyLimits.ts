import express from 'express';

// K6: each route parses only as much JSON as it can use; anything else gets 16 KB.
// Vercel functions do not use this (the platform caps bodies at 4.5 MB); it guards `server.ts`.
export const JSON_BODY_LIMITS: Record<string, string> = {
  '/api/extract-pdf': '6mb', // 4 MB file as base64 (api/extract-pdf.ts MAX_BASE64_CHARS) plus JSON
  '/api/workspace': '1mb', // 512 KB workspace cap (authRepository.ts) plus JSON escaping
  '/api/chat': '512kb', // 30 messages x 4,000 chars plus context
  '/api/extract': '512kb', // 100,000 chars of Form 16 text
};

const parsers = new Map(Object.entries(JSON_BODY_LIMITS).map(([route, limit]) => [route, express.json({ limit })]));
const defaultParser = express.json({ limit: '16kb' });

export const perRouteJsonParser: express.RequestHandler = (req, res, next) =>
  (parsers.get(req.path) ?? defaultParser)(req, res, next);
