import { getDbExecutor, SqlExecutor } from './neonClient.js';

export interface DbUserRecord {
  id: string;
  google_sub: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface DbActiveSessionRecord {
  sessionId: string;
  userId: string;
  expiresAt: string;
  user: DbUserRecord;
}

export interface UpsertGoogleUserInput {
  googleSub: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface CreateSessionInput {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  userAgentHash?: string | null;
}

export interface WorkspacePayloadRecord {
  assessmentYear: string;
  workspaceData: Record<string, unknown>;
  updatedAt: string;
  version: number;
}

const MAX_WORKSPACE_JSON_BYTES = 512 * 1024;
const MAX_NESTING_DEPTH = 10;
const MAX_CHAT_HISTORY_ITEMS = 100;
const MAX_UPLOADED_FILES = 50;
const MAX_FILING_HISTORY_ITEMS = 50;
const MAX_TAX_PROFILES = 20;
const MAX_FINANCIAL_AMOUNT = 1e13;
const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

/** The save was based on an older version than the one stored (another tab or device saved first). */
export class WorkspaceConflictError extends Error {
  constructor() {
    super('Your tax data was changed in another tab or device. Choose which version to keep.');
    this.name = 'WorkspaceConflictError';
  }
}

export class WorkspaceValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceValidationError';
  }
}

const PROHIBITED_RECURSIVE_KEYS = new Set([
  'rawForm16Text',
  '__proto__',
  'constructor',
  'prototype',
]);

const ALLOWED_WORKSPACE_TOP_KEYS = new Set([
  'incomeProfile',
  'confirmedDeductions',
  'chatHistory',
  'formType',
  'multiHouse',
  'foreignAssets',
  'filingHistory',
  'uploadedFiles',
  'taxProfiles',
  'activeProfileId',
]);

const INCOME_PROFILE_NUMBER_KEYS = new Set([
  'grossSalary',
  'tdsDeducted',
  'basicSalary',
  'hraReceived',
  'standardDeduction',
  'otherIncome',
  'pfContribution',
  'stcg',
  'ltcg',
]);

const INCOME_PROFILE_STRING_LIMITS: Record<string, number> = {
  employerName: 200,
  employeeName: 200,
  pan: 20,
  assessmentYear: 20,
};

const CONFIRMED_DEDUCTION_KEYS = new Set([
  '80C',
  '80D',
  'HRA exemption',
  '80CCD(1B)',
  '80CCD(2)',
  '80DD',
  '80U',
  '80DDB',
  '80E',
  '80EEA',
  '80GG',
  '80TTA',
  '80TTB',
  '80G',
  '80CCH',
  'section24bLetOut',
  'section24b',
  'hraExemption',
]);

const TAX_DATA_NUMBER_KEYS = new Set([
  'grossSalary',
  'hraExemption',
  'ltaExemption',
  'standardDeductionOld',
  'standardDeductionNew',
  'otherIncome',
  'deduction80C',
  'deduction80D',
  'deduction80TTA',
  'deduction80G',
  'section24b',
  'tdsDeducted',
  'pfContribution',
  'basicSalary',
  'deduction80CCD1B',
  'deduction80CCD2',
  'deduction80DD',
  'deduction80U',
  'deduction80DDB',
  'deduction80E',
  'deduction80EEA',
  'deduction80GG',
  'deduction80TTB',
  'deduction80CCH',
  'section24bLetOut',
  'stcg',
  'ltcg',
]);

const TAX_DATA_STRING_LIMITS: Record<string, number> = {
  assessmentYear: 20,
  employerName: 200,
  employeeName: 200,
  pan: 20,
};

const UPLOADED_FILE_STATUSES = new Set(['Verified', 'Attached', 'Failed', 'Processing']);
const PROFILE_RELATIONS = new Set(['Self', 'Spouse', 'Parent', 'Dependent']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function stripProhibitedKeysDeep(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (depth > MAX_NESTING_DEPTH) {
    throw new WorkspaceValidationError('Workspace payload exceeds maximum nesting depth.');
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    throw new WorkspaceValidationError('Workspace payload cannot contain circular references.');
  }
  seen.add(value);

  if (Array.isArray(value)) {
    const out = value.map((item) => stripProhibitedKeysDeep(item, depth + 1, seen));
    seen.delete(value);
    return out;
  }

  if (!isPlainObject(value)) {
    throw new WorkspaceValidationError('Workspace payload contains unsupported object instances.');
  }

  const out: Record<string, unknown> = {};
  for (const [key, entryVal] of Object.entries(value)) {
    if (PROHIBITED_RECURSIVE_KEYS.has(key)) {
      continue;
    }
    if (entryVal !== undefined) {
      out[key] = stripProhibitedKeysDeep(entryVal, depth + 1, seen);
    }
  }
  seen.delete(value);
  return out;
}

function validateFiniteNonNegNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_FINANCIAL_AMOUNT) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be a non-negative finite number.`);
  }
  return value;
}

function validateBoundedString(value: unknown, maxLen: number, path: string): string {
  if (typeof value !== 'string') {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be a string.`);
  }
  if (value.length > maxLen) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" exceeds maximum length (${maxLen}).`);
  }
  return value;
}

type FieldValidator = (value: unknown, path: string) => unknown;

// Signed: losses are negative, and charges can exceed the proceeds of a near-worthless holding.
const signedAmount: FieldValidator = (value, path) => {
  if (typeof value !== 'number' || !(Math.abs(value) <= MAX_FINANCIAL_AMOUNT)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be a finite number.`);
  }
  return value;
};

const shortText: FieldValidator = (value, path) => validateBoundedString(value, 200, path);

const oneOf = (...allowed: unknown[]): FieldValidator => (value, path) => {
  if (!allowed.includes(value)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" has an unsupported value.`);
  }
  return value;
};

const optional = (validate: FieldValidator): FieldValidator => (value, path) =>
  value === undefined ? undefined : validate(value, path);

// shortcut: only MAX_WORKSPACE_JSON_BYTES bounds lists (lots are not saved, so ~1,900 trades fit, ~950 if also in a family profile); store statements separately when larger ones must sync.
const listOf = (validate: FieldValidator): FieldValidator => (value, path) => {
  if (!Array.isArray(value)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an array.`);
  }
  return value.map((item, idx) => validate(item, `${path}[${idx}]`));
};

const record = (fields: Record<string, FieldValidator>): FieldValidator => (value, path) => {
  if (!isPlainObject(value)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an object.`);
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key)) {
      throw new WorkspaceValidationError(`Workspace payload contains unsupported property "${path}.${key}".`);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, validate] of Object.entries(fields)) {
    const validated = validate(value[key], `${path}.${key}`);
    if (validated !== undefined) out[key] = validated;
  }
  return out;
};

const assetType = oneOf('EQUITY', 'EQUITY_MF', 'DEBT_MF', 'OTHER');

// Mirrors CapitalGainsSummary in src/types.ts.
const validateCapitalGainsSummary = record({
  transactions: listOf(
    record({
      isin: shortText,
      scripName: shortText,
      assetType,
      buyDate: shortText,
      buyQty: signedAmount,
      buyPrice: signedAmount,
      buyExpenses: optional(signedAmount),
      sellDate: shortText,
      sellQty: signedAmount,
      sellPrice: signedAmount,
      sellExpenses: optional(signedAmount),
      fmv31Jan2018: optional(signedAmount),
      precomputedGain: optional(signedAmount),
    })
  ),
  // Optional: browsers rebuild lots from the trades on load and no longer save them (K11-FU1).
  lots: optional(listOf(
    record({
      isin: shortText,
      scripName: shortText,
      assetType,
      quantity: signedAmount,
      acquisitionDate: shortText,
      saleDate: shortText,
      holdingPeriodDays: signedAmount,
      term: oneOf('SHORT', 'LONG'),
      saleValue: signedAmount,
      costOfAcquisition: signedAmount,
      actualCostOfAcquisition: signedAmount,
      fmvUsed: optional(signedAmount),
      expenses: signedAmount,
      gain: signedAmount,
      flags: optional(
        listOf(
          oneOf(
            'UNSUPPORTED_ASSET_TYPE',
            'MISSING_FMV_FOR_GRANDFATHERING',
            'SAME_DAY_BUY_SELL',
            'SELL_EXCEEDS_AVAILABLE_LOTS'
          )
        )
      ),
    })
  )),
  schedule112A: listOf(
    record({
      isin: shortText,
      scripName: shortText,
      quantitySold: signedAmount,
      saleValue: signedAmount,
      costOfAcquisitionAsPerActual: signedAmount,
      fmvAsOn31Jan2018: optional(signedAmount),
      costOfAcquisitionForLTCG: signedAmount,
      ltcgAmount: signedAmount,
    })
  ),
  totalStcg: signedAmount,
  totalLtcg: signedAmount,
  sourceBroker: optional(shortText),
  statementFY: optional(shortText),
  manuallyOverridden: optional(oneOf(true, false)),
});

function validateIncomeProfile(input: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an object.`);
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (INCOME_PROFILE_NUMBER_KEYS.has(key)) {
      out[key] = validateFiniteNonNegNumber(val, `${path}.${key}`);
      continue;
    }
    if (key in INCOME_PROFILE_STRING_LIMITS) {
      out[key] = validateBoundedString(val, INCOME_PROFILE_STRING_LIMITS[key], `${path}.${key}`);
      continue;
    }
    if (key === 'capitalGainsSummary') {
      out[key] = validateCapitalGainsSummary(val, `${path}.${key}`);
      continue;
    }
    throw new WorkspaceValidationError(`Workspace payload contains unsupported property "${path}.${key}".`);
  }
  return out;
}

function validateConfirmedDeductions(input: unknown, path: string): Record<string, number> {
  if (!isPlainObject(input)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an object.`);
  }
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(input)) {
    if (!CONFIRMED_DEDUCTION_KEYS.has(key)) {
      throw new WorkspaceValidationError(`Workspace payload contains unsupported property "${path}.${key}".`);
    }
    out[key] = validateFiniteNonNegNumber(val, `${path}.${key}`);
  }
  return out;
}

function validateUploadedFile(input: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an object.`);
  }
  const allowedKeys = new Set([
    'id',
    'name',
    'size',
    'employer',
    'financialYear',
    'pages',
    'uploadTime',
    'status',
    'confidence',
  ]);
  for (const key of Object.keys(input)) {
    if (!allowedKeys.has(key)) {
      throw new WorkspaceValidationError(`Workspace payload contains unsupported property "${path}.${key}".`);
    }
  }

  const out: Record<string, unknown> = {
    id: validateBoundedString(input.id, 128, `${path}.id`),
    name: validateBoundedString(input.name, 260, `${path}.name`),
    size: validateBoundedString(input.size, 40, `${path}.size`),
    employer: validateBoundedString(input.employer, 200, `${path}.employer`),
    financialYear: validateBoundedString(input.financialYear, 32, `${path}.financialYear`),
    uploadTime: validateBoundedString(input.uploadTime, 64, `${path}.uploadTime`),
    status: input.status,
    confidence: validateFiniteNonNegNumber(input.confidence, `${path}.confidence`),
  };

  if (typeof out.status !== 'string' || !UPLOADED_FILE_STATUSES.has(out.status)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}.status" has invalid status.`);
  }
  if ((out.confidence as number) > 100) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}.confidence" cannot exceed 100.`);
  }
  if (input.pages !== undefined) {
    const pages = validateFiniteNonNegNumber(input.pages, `${path}.pages`);
    if (!Number.isInteger(pages) || pages > 10_000) {
      throw new WorkspaceValidationError(`Workspace payload field "${path}.pages" must be an integer <= 10000.`);
    }
    out.pages = pages;
  }

  return out;
}

function validateTaxData(input: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an object.`);
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (TAX_DATA_NUMBER_KEYS.has(key)) {
      out[key] = validateFiniteNonNegNumber(val, `${path}.${key}`);
      continue;
    }
    if (key in TAX_DATA_STRING_LIMITS) {
      out[key] = validateBoundedString(val, TAX_DATA_STRING_LIMITS[key], `${path}.${key}`);
      continue;
    }
    if (key === 'formType') {
      if (val !== 'ITR-1' && val !== 'ITR-2') {
        throw new WorkspaceValidationError(`Workspace payload field "${path}.formType" must be ITR-1 or ITR-2.`);
      }
      out[key] = val;
      continue;
    }
    throw new WorkspaceValidationError(`Workspace payload contains unsupported property "${path}.${key}".`);
  }
  return out;
}

function validateFilingHistoryItem(input: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an object.`);
  }
  const allowedKeys = new Set([
    'id',
    'date',
    'grossSalary',
    'totalDeductions',
    'netTaxPaid',
    'recommendedRegime',
    'formType',
    'taxData',
  ]);
  for (const key of Object.keys(input)) {
    if (!allowedKeys.has(key)) {
      throw new WorkspaceValidationError(`Workspace payload contains unsupported property "${path}.${key}".`);
    }
  }

  if (input.recommendedRegime !== 'NEW' && input.recommendedRegime !== 'OLD') {
    throw new WorkspaceValidationError(`Workspace payload field "${path}.recommendedRegime" must be NEW or OLD.`);
  }
  if (input.formType !== 'ITR-1' && input.formType !== 'ITR-2') {
    throw new WorkspaceValidationError(`Workspace payload field "${path}.formType" must be ITR-1 or ITR-2.`);
  }

  const out: Record<string, unknown> = {
    id: validateBoundedString(input.id, 128, `${path}.id`),
    date: validateBoundedString(input.date, 64, `${path}.date`),
    grossSalary: validateFiniteNonNegNumber(input.grossSalary, `${path}.grossSalary`),
    totalDeductions: validateFiniteNonNegNumber(input.totalDeductions, `${path}.totalDeductions`),
    netTaxPaid: validateFiniteNonNegNumber(input.netTaxPaid, `${path}.netTaxPaid`),
    recommendedRegime: input.recommendedRegime,
    formType: input.formType,
  };

  if (input.taxData !== undefined) {
    out.taxData = validateTaxData(input.taxData, `${path}.taxData`);
  }
  return out;
}

function validateTaxProfile(input: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an object.`);
  }
  const allowedKeys = new Set([
    'id',
    'name',
    'relation',
    'pan',
    'incomeProfile',
    'confirmedDeductions',
    'uploadedFiles',
  ]);
  for (const key of Object.keys(input)) {
    if (!allowedKeys.has(key)) {
      throw new WorkspaceValidationError(`Workspace payload contains unsupported property "${path}.${key}".`);
    }
  }

  if (typeof input.relation !== 'string' || !PROFILE_RELATIONS.has(input.relation)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}.relation" is invalid.`);
  }
  if (!Array.isArray(input.uploadedFiles) || input.uploadedFiles.length > MAX_UPLOADED_FILES) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}.uploadedFiles" must be an array of at most ${MAX_UPLOADED_FILES} items.`);
  }

  const out: Record<string, unknown> = {
    id: validateBoundedString(input.id, 128, `${path}.id`),
    name: validateBoundedString(input.name, 200, `${path}.name`),
    relation: input.relation,
    incomeProfile: validateIncomeProfile(input.incomeProfile, `${path}.incomeProfile`),
    confirmedDeductions: validateConfirmedDeductions(input.confirmedDeductions, `${path}.confirmedDeductions`),
    uploadedFiles: input.uploadedFiles.map((file, idx) =>
      validateUploadedFile(file, `${path}.uploadedFiles[${idx}]`)
    ),
  };

  if (input.pan !== undefined) {
    out.pan = validateBoundedString(input.pan, 20, `${path}.pan`);
  }
  return out;
}

function validateChatMessage(input: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new WorkspaceValidationError(`Workspace payload field "${path}" must be an object.`);
  }
  for (const key of Object.keys(input)) {
    if (key !== 'role' && key !== 'content') {
      throw new WorkspaceValidationError(`Workspace payload contains unsupported property "${path}.${key}".`);
    }
  }
  if (input.role !== 'user' && input.role !== 'assistant') {
    throw new WorkspaceValidationError(`Workspace payload field "${path}.role" must be user or assistant.`);
  }
  return {
    role: input.role,
    content: validateBoundedString(input.content, 16_000, `${path}.content`),
  };
}

/**
 * Recursively strips prohibited transient Form 16 OCR text blobs and validates
 * the workspace snapshot strictly against explicit nested domain schemas and size caps.
 */
export function sanitizeWorkspacePayload(input: unknown): Record<string, unknown> {
  const stripped = stripProhibitedKeysDeep(input);
  if (!isPlainObject(stripped)) {
    throw new WorkspaceValidationError('Workspace payload must be an object.');
  }

  for (const key of Object.keys(stripped)) {
    if (!ALLOWED_WORKSPACE_TOP_KEYS.has(key)) {
      throw new WorkspaceValidationError(`Workspace payload contains unsupported field "${key}".`);
    }
  }

  const sanitized: Record<string, unknown> = {};

  if (stripped.incomeProfile !== undefined) {
    sanitized.incomeProfile = validateIncomeProfile(stripped.incomeProfile, 'incomeProfile');
  }
  if (stripped.confirmedDeductions !== undefined) {
    sanitized.confirmedDeductions = validateConfirmedDeductions(
      stripped.confirmedDeductions,
      'confirmedDeductions'
    );
  }
  if (stripped.formType !== undefined) {
    if (stripped.formType !== 'ITR-1' && stripped.formType !== 'ITR-2') {
      throw new WorkspaceValidationError('Workspace payload field "formType" must be ITR-1 or ITR-2.');
    }
    sanitized.formType = stripped.formType;
  }
  if (stripped.multiHouse !== undefined) {
    if (typeof stripped.multiHouse !== 'boolean') {
      throw new WorkspaceValidationError('Workspace payload field "multiHouse" must be a boolean.');
    }
    sanitized.multiHouse = stripped.multiHouse;
  }
  if (stripped.foreignAssets !== undefined) {
    if (typeof stripped.foreignAssets !== 'boolean') {
      throw new WorkspaceValidationError('Workspace payload field "foreignAssets" must be a boolean.');
    }
    sanitized.foreignAssets = stripped.foreignAssets;
  }
  if (stripped.activeProfileId !== undefined) {
    sanitized.activeProfileId = validateBoundedString(stripped.activeProfileId, 128, 'activeProfileId');
  }
  if (stripped.chatHistory !== undefined) {
    if (!Array.isArray(stripped.chatHistory) || stripped.chatHistory.length > 500) {
      throw new WorkspaceValidationError('Workspace payload field "chatHistory" must be an array of at most 500 entries.');
    }
    const recentChat = stripped.chatHistory.slice(-MAX_CHAT_HISTORY_ITEMS);
    sanitized.chatHistory = recentChat.map((msg, idx) =>
      validateChatMessage(msg, `chatHistory[${idx}]`)
    );
  }
  if (stripped.uploadedFiles !== undefined) {
    if (!Array.isArray(stripped.uploadedFiles) || stripped.uploadedFiles.length > MAX_UPLOADED_FILES) {
      throw new WorkspaceValidationError(`Workspace payload field "uploadedFiles" must be an array of at most ${MAX_UPLOADED_FILES} items.`);
    }
    sanitized.uploadedFiles = stripped.uploadedFiles.map((file, idx) =>
      validateUploadedFile(file, `uploadedFiles[${idx}]`)
    );
  }
  if (stripped.filingHistory !== undefined) {
    if (!Array.isArray(stripped.filingHistory) || stripped.filingHistory.length > MAX_FILING_HISTORY_ITEMS) {
      throw new WorkspaceValidationError(`Workspace payload field "filingHistory" must be an array of at most ${MAX_FILING_HISTORY_ITEMS} items.`);
    }
    sanitized.filingHistory = stripped.filingHistory.map((item, idx) =>
      validateFilingHistoryItem(item, `filingHistory[${idx}]`)
    );
  }
  if (stripped.taxProfiles !== undefined) {
    if (!Array.isArray(stripped.taxProfiles) || stripped.taxProfiles.length > MAX_TAX_PROFILES) {
      throw new WorkspaceValidationError(`Workspace payload field "taxProfiles" must be an array of at most ${MAX_TAX_PROFILES} profiles.`);
    }
    sanitized.taxProfiles = stripped.taxProfiles.map((profile, idx) =>
      validateTaxProfile(profile, `taxProfiles[${idx}]`)
    );
  }

  const bytes = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
  if (bytes > MAX_WORKSPACE_JSON_BYTES) {
    throw new WorkspaceValidationError(`Workspace payload is too large to save (limit ${MAX_WORKSPACE_JSON_BYTES / 1024} KB). A large broker statement is the usual cause.`);
  }

  return sanitized;
}

export class AuthRepository {
  constructor(private readonly db: SqlExecutor = getDbExecutor()) {}

  async upsertUserByGoogleSub(input: UpsertGoogleUserInput): Promise<DbUserRecord> {
    const rows = await this.db.query<DbUserRecord>(
      `INSERT INTO users (google_sub, email, display_name, avatar_url, last_login_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       ON CONFLICT (google_sub) DO UPDATE
         SET email = EXCLUDED.email,
             display_name = EXCLUDED.display_name,
             avatar_url = EXCLUDED.avatar_url,
             last_login_at = NOW(),
             updated_at = NOW()
       RETURNING id, google_sub, email, display_name, avatar_url`,
      [input.googleSub, input.email, input.displayName, input.avatarUrl]
    );

    if (!rows[0]) {
      throw new Error('Failed to persist authenticated user record.');
    }
    return rows[0];
  }

  async createUserSession(input: CreateSessionInput): Promise<{ sessionId: string; expiresAt: string }> {
    const rows = await this.db.query<{ id: string; expires_at: string }>(
      `INSERT INTO user_sessions (user_id, token_hash, expires_at, user_agent_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, expires_at`,
      [input.userId, input.tokenHash, input.expiresAt.toISOString(), input.userAgentHash ?? null]
    );

    if (!rows[0]) {
      throw new Error('Failed to create user session record.');
    }
    return { sessionId: rows[0].id, expiresAt: rows[0].expires_at };
  }

  async findActiveUserSession(tokenHash: string, now = new Date()): Promise<DbActiveSessionRecord | null> {
    const rows = await this.db.query<{
      session_id: string;
      user_id: string;
      expires_at: string;
      last_seen_at?: string | null;
      google_sub: string;
      email: string;
      display_name: string | null;
      avatar_url: string | null;
    }>(
      `SELECT s.id AS session_id,
              s.user_id,
              s.expires_at,
              s.last_seen_at,
              u.google_sub,
              u.email,
              u.display_name,
              u.avatar_url
       FROM user_sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > $2
       LIMIT 1`,
      [tokenHash, now.toISOString()]
    );

    const row = rows[0];
    if (!row) return null;

    // Throttle last_seen_at writes (at most once per 5 minutes per session)
    const lastSeenMs = row.last_seen_at ? new Date(row.last_seen_at).getTime() : NaN;
    const shouldUpdateLastSeen =
      !row.last_seen_at ||
      !Number.isFinite(lastSeenMs) ||
      now.getTime() - lastSeenMs >= LAST_SEEN_THROTTLE_MS;

    if (shouldUpdateLastSeen) {
      await this.db
        .query(
          "UPDATE user_sessions SET last_seen_at = NOW() WHERE id = $1 AND revoked_at IS NULL AND (last_seen_at IS NULL OR last_seen_at < NOW() - INTERVAL '5 minutes')",
          [row.session_id]
        )
        .catch(() => {});
    }

    return {
      sessionId: row.session_id,
      userId: row.user_id,
      expiresAt: row.expires_at,
      user: {
        id: row.user_id,
        google_sub: row.google_sub,
        email: row.email,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
      },
    };
  }

  async revokeSessionById(sessionId: string, userId: string): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      `UPDATE user_sessions
       SET revoked_at = NOW()
       WHERE id = $1
         AND user_id = $2
         AND revoked_at IS NULL
       RETURNING id`,
      [sessionId, userId]
    );
    return rows.length > 0;
  }

  async getUserWorkspace(userId: string, assessmentYear: string): Promise<WorkspacePayloadRecord | null> {
    const rows = await this.db.query<{
      assessment_year: string;
      workspace_data: Record<string, unknown>;
      updated_at: string;
      version: number;
    }>(
      `SELECT assessment_year, workspace_data, updated_at, version
       FROM tax_workspaces
       WHERE user_id = $1 AND assessment_year = $2
       LIMIT 1`,
      [userId, assessmentYear]
    );

    const row = rows[0];
    if (!row) return null;

    return {
      assessmentYear: row.assessment_year,
      workspaceData: row.workspace_data,
      updatedAt: row.updated_at,
      version: row.version,
    };
  }

  /**
   * expectedVersion: the version the client last loaded or saved. null means "no saved
   * workspace yet". Omitted means an unconditional save (browsers running an older build).
   * Throws WorkspaceConflictError when the stored version differs.
   */
  async upsertUserWorkspace(
    userId: string,
    assessmentYear: string,
    workspaceData: unknown,
    expectedVersion?: number | null
  ): Promise<WorkspacePayloadRecord> {
    const cleanData = JSON.stringify(sanitizeWorkspacePayload(workspaceData));
    const returning = 'RETURNING assessment_year, workspace_data, updated_at, version';
    type Row = { assessment_year: string; workspace_data: Record<string, unknown>; updated_at: string; version: number };

    let rows: Row[];
    if (expectedVersion === undefined) {
      rows = await this.db.query<Row>(
        `INSERT INTO tax_workspaces (user_id, assessment_year, workspace_data, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (user_id, assessment_year) DO UPDATE
           SET workspace_data = EXCLUDED.workspace_data,
               updated_at = NOW(),
               version = tax_workspaces.version + 1
         ${returning}`,
        [userId, assessmentYear, cleanData]
      );
    } else if (expectedVersion === null) {
      rows = await this.db.query<Row>(
        `INSERT INTO tax_workspaces (user_id, assessment_year, workspace_data, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (user_id, assessment_year) DO NOTHING
         ${returning}`,
        [userId, assessmentYear, cleanData]
      );
      if (!rows[0]) throw new WorkspaceConflictError();
    } else {
      rows = await this.db.query<Row>(
        `UPDATE tax_workspaces
         SET workspace_data = $3::jsonb, updated_at = NOW(), version = version + 1
         WHERE user_id = $1 AND assessment_year = $2 AND version = $4
         ${returning}`,
        [userId, assessmentYear, cleanData, expectedVersion]
      );
      if (!rows[0]) throw new WorkspaceConflictError();
    }

    if (!rows[0]) {
      throw new Error('Failed to save user workspace.');
    }

    return {
      assessmentYear: rows[0].assessment_year,
      workspaceData: rows[0].workspace_data,
      updatedAt: rows[0].updated_at,
      version: rows[0].version,
    };
  }

  async deleteUserWorkspace(userId: string, assessmentYear: string): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      `DELETE FROM tax_workspaces
       WHERE user_id = $1 AND assessment_year = $2
       RETURNING id`,
      [userId, assessmentYear]
    );
    return rows.length > 0;
  }
}
