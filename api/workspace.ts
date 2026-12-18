import { AuthRepository, WorkspaceConflictError, WorkspaceValidationError } from '../services/db/authRepository.js';
import {
  enforceDistributedRateLimit,
  WORKSPACE_USER_RATE_LIMIT,
} from '../services/rateLimit.js';
import { logEvent } from '../services/log.js';
import { runApiSecurityGate, sendJson } from '../services/security/http.js';
import { handleSecurityErrorResponse } from '../services/security/session.js';

const ASSESSMENT_YEAR_REGEX = /^\d{4}-\d{2}$/;

function resolveAssessmentYear(req: any): string | null {
  const raw =
    (typeof req.query?.ay === 'string' && req.query.ay) ||
    (typeof req.body?.assessmentYear === 'string' && req.body.assessmentYear) ||
    '2026-27';

  const trimmed = raw.trim();
  return ASSESSMENT_YEAR_REGEX.test(trimmed) ? trimmed : null;
}

export async function workspaceHandler(req: any, res: any, injectedRepo?: AuthRepository) {
  const gate = await runApiSecurityGate(req, res, {
    allowedMethods: ['GET', 'PUT', 'DELETE'],
    requireSession: 'user', // strictly rejects unauthenticated (401) and GUEST sessions (403)
    authRepo: injectedRepo,
  });

  if (!gate.ok || !gate.session || gate.session.kind !== 'user') {
    return;
  }

  if (
    await enforceDistributedRateLimit(
      req,
      res,
      WORKSPACE_USER_RATE_LIMIT,
      `user:${gate.session.userId}`
    )
  ) {
    return;
  }

  const assessmentYear = resolveAssessmentYear(req);
  if (!assessmentYear) {
    sendJson(res, 400, { error: 'Invalid assessmentYear format (expected YYYY-YY).', status: 400 });
    return;
  }

  // Resource ownership always derives strictly from the verified session userId.
  // Any client-supplied userId in query or body is explicitly rejected.
  if (
    (req.query && req.query.userId !== undefined) ||
    (req.body && typeof req.body === 'object' && 'userId' in req.body)
  ) {
    sendJson(res, 403, {
      error: 'Client-supplied userId is forbidden. Workspace access is strictly bound to authenticated user.',
      status: 403,
    });
    return;
  }

  const authRepo = injectedRepo ?? new AuthRepository();
  const method = (req.method || 'GET').toUpperCase();

  try {
    if (method === 'GET') {
      const record = await authRepo.getUserWorkspace(gate.session.userId, assessmentYear);
      sendJson(res, 200, {
        assessmentYear,
        workspace: record ? record.workspaceData : null,
        updatedAt: record?.updatedAt ?? null,
        version: record?.version ?? null,
      });
      return;
    }

    if (method === 'PUT') {
      const payload = req.body?.workspace;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        sendJson(res, 400, { error: 'Request body must include a valid workspace object.', status: 400 });
        return;
      }

      // undefined: unconditional save (older clients); null: no saved workspace expected yet.
      const expectedVersion = req.body?.expectedVersion;
      if (
        expectedVersion !== undefined &&
        expectedVersion !== null &&
        !(Number.isInteger(expectedVersion) && expectedVersion >= 1)
      ) {
        sendJson(res, 400, { error: 'expectedVersion must be a positive integer or null.', status: 400 });
        return;
      }

      const saved = await authRepo.upsertUserWorkspace(
        gate.session.userId,
        assessmentYear,
        payload,
        expectedVersion
      );
      sendJson(res, 200, {
        assessmentYear: saved.assessmentYear,
        workspace: saved.workspaceData,
        updatedAt: saved.updatedAt,
        version: saved.version,
      });
      return;
    }

    if (method === 'DELETE') {
      const deleted = await authRepo.deleteUserWorkspace(gate.session.userId, assessmentYear);
      sendJson(res, 200, { deleted, assessmentYear });
      return;
    }
  } catch (err: any) {
    if (handleSecurityErrorResponse(res, err)) return;
    if (err instanceof WorkspaceConflictError) {
      sendJson(res, 409, { error: err.message, code: 'WORKSPACE_CONFLICT', status: 409 });
      return;
    }
    if (
      err instanceof WorkspaceValidationError ||
      (err?.message && err.message.includes('Workspace payload'))
    ) {
      sendJson(res, 400, { error: err.message, status: 400 });
      return;
    }
    logEvent('error', 'workspace failed', {
      requestId: gate.requestId,
      endpoint: '/api/workspace',
      errorName: err?.name,
      errorMessage: err?.message,
    });
    sendJson(res, 500, { error: 'Workspace operation failed.', status: 500 });
  }
}

export default async function handler(req: any, res: any) {
  return workspaceHandler(req, res);
}
