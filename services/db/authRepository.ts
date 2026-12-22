import { maskPan } from '../maskPan.js';
import { getDbExecutor, SqlExecutor, SqlStatement } from './neonClient.js';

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

export interface LoginInput {
  googleSub: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  tokenHash: string;
  userAgentHash?: string | null;
}

export interface LoginResult {
  user: DbUserRecord;
  sessionId: string;
  expiresAt: string;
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
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  'rentReceived',
  'broughtForwardStcl',
  'broughtForwardLtcl',
  'broughtForwardPropertyLoss',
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
  'rentReceived',
  'broughtForwardStcl',
  'broughtForwardLtcl',
  'broughtForwardPropertyLoss',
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
// Capital gains are the only workspace totals that can be negative (a net loss).
const SIGNED_NUMBER_KEYS = new Set(['stcg', 'ltcg']);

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

const CHOICE_KEYS: Record<string, FieldValidator> = {
  ageGroup: oneOf('below60', '60to79', '80plus'),
  employerType: oneOf('private', 'government'),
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
      out[key] = (SIGNED_NUMBER_KEYS.has(key) ? signedAmount : validateFiniteNonNegNumber)(val, `${path}.${key}`);
      continue;
    }
    if (Object.hasOwn(CHOICE_KEYS, key)) {
      out[key] = CHOICE_KEYS[key](val, `${path}.${key}`);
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
      out[key] = (SIGNED_NUMBER_KEYS.has(key) ? signedAmount : validateFiniteNonNegNumber)(val, `${path}.${key}`);
      continue;
    }
    if (Object.hasOwn(CHOICE_KEYS, key)) {
      out[key] = CHOICE_KEYS[key](val, `${path}.${key}`);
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

function copyFilingChoices(input: Record<string, unknown>, out: Record<string, unknown>, prefix: string): void {
  if (input.formType !== undefined) {
    if (input.formType !== 'ITR-1' && input.formType !== 'ITR-2') {
      throw new WorkspaceValidationError(`Workspace payload field "${prefix}formType" must be ITR-1 or ITR-2.`);
    }
    out.formType = input.formType;
  }
  for (const key of ['multiHouse', 'foreignAssets']) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'boolean') {
      throw new WorkspaceValidationError(`Workspace payload field "${prefix}${key}" must be a boolean.`);
    }
    out[key] = input[key];
  }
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
    'chatHistory',
    'formType',
    'multiHouse',
    'foreignAssets',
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
  if (input.chatHistory !== undefined) {
    if (!Array.isArray(input.chatHistory) || input.chatHistory.length > MAX_CHAT_HISTORY_ITEMS) {
      throw new WorkspaceValidationError(`Workspace payload field "${path}.chatHistory" must be an array of at most ${MAX_CHAT_HISTORY_ITEMS} entries.`);
    }
    out.chatHistory = input.chatHistory.map((msg, idx) => validateChatMessage(msg, `${path}.chatHistory[${idx}]`));
  }
  copyFilingChoices(input, out, `${path}.`);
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
  copyFilingChoices(stripped, sanitized, '');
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

  const json = JSON.stringify(sanitized, maskPan);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > MAX_WORKSPACE_JSON_BYTES) {
    throw new WorkspaceValidationError(`Workspace payload is too large to save (limit ${MAX_WORKSPACE_JSON_BYTES / 1024} KB). A large broker statement is the usual cause.`);
  }

  return JSON.parse(json);
}

export class AuthRepository {
  constructor(private readonly db: SqlExecutor = getDbExecutor()) {}

  /**
   * R2-07: every statement on a user's rows runs in one transaction that first sets
   * app.user_id, which the RLS policies (003) read. No fallback to a plain query:
   * without the context RLS would show no rows, and writes would silently do nothing.
   */
  private async withUserContext<T>(userId: string, statement: SqlStatement): Promise<T[]> {
    if (!UUID_PATTERN.test(userId)) {
      throw new Error('Invalid user id for database context.');
    }
    const results = await this.db.transaction([
      { sql: "SELECT pg_catalog.set_config('app.user_id', $1, true)", params: [userId] },
      statement,
    ]);
    return (results[1] ?? []) as T[];
  }

  /** Upserts the Google user and creates the session in one SECURITY DEFINER call (004); the database sets the expiry. */
  async login(input: LoginInput): Promise<LoginResult> {
    const rows = await this.db.query<{
      user_id: string;
      google_sub: string;
      email: string;
      display_name: string | null;
      avatar_url: string | null;
      session_id: string;
      expires_at: string;
    }>('SELECT * FROM public.taxsense_login($1, $2, $3, $4, $5, $6)', [
      input.googleSub,
      input.email,
      input.displayName,
      input.avatarUrl,
      input.tokenHash,
      input.userAgentHash ?? null,
    ]);
    const row = rows[0];
    if (!row) {
      throw new Error('Failed to create user session record.');
    }
    return {
      user: {
        id: row.user_id,
        google_sub: row.google_sub,
        email: row.email,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
      },
      sessionId: row.session_id,
      expiresAt: row.expires_at,
    };
  }

  /** One round trip (003): finds an active session and touches last_seen_at at most every 5 minutes. */
  async findActiveUserSession(tokenHash: string): Promise<DbActiveSessionRecord | null> {
    const rows = await this.db.query<{
      session_id: string;
      user_id: string;
      expires_at: string;
      google_sub: string;
      email: string;
      display_name: string | null;
      avatar_url: string | null;
    }>('SELECT * FROM public.taxsense_find_and_touch_session($1)', [tokenHash]);

    const row = rows[0];
    if (!row) return null;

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
    const rows = await this.withUserContext<{ id: string }>(userId, {
      sql: `UPDATE public.user_sessions
       SET revoked_at = NOW()
       WHERE id = $1
         AND user_id = $2
         AND revoked_at IS NULL
       RETURNING id`,
      params: [sessionId, userId],
    });
    return rows.length > 0;
  }

  /** Deletes the user, all their sessions and their workspace (006). False: nothing matched, so nothing was deleted. */
  async deleteAccount(sessionId: string, userId: string): Promise<boolean> {
    const rows = await this.db.query<{ deleted: boolean }>('SELECT public.taxsense_delete_account($1, $2) AS deleted', [
      sessionId,
      userId,
    ]);
    return rows[0]?.deleted === true;
  }

  /** Removes expired sessions, and accounts unused for 24 months whose owner was warned (006). */
  async cleanup(): Promise<{ sessions: number; accounts: number }> {
    const rows = await this.db.query<{ sessions: string; accounts: string }>('SELECT * FROM public.taxsense_cleanup()');
    return { sessions: Number(rows[0]?.sessions ?? 0), accounts: Number(rows[0]?.accounts ?? 0) };
  }

  async getUserWorkspace(userId: string, assessmentYear: string): Promise<WorkspacePayloadRecord | null> {
    const rows = await this.withUserContext<{
      assessment_year: string;
      workspace_data: Record<string, unknown>;
      updated_at: string;
      version: number;
    }>(userId, {
      sql: `SELECT assessment_year, workspace_data, updated_at, version
       FROM public.tax_workspaces
       WHERE user_id = $1 AND assessment_year = $2
       LIMIT 1`,
      params: [userId, assessmentYear],
    });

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
      rows = await this.withUserContext<Row>(userId, {
        sql: `INSERT INTO public.tax_workspaces AS w (user_id, assessment_year, workspace_data, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (user_id, assessment_year) DO UPDATE
           SET workspace_data = EXCLUDED.workspace_data,
               updated_at = NOW(),
               version = w.version + 1
         ${returning}`,
        params: [userId, assessmentYear, cleanData],
      });
    } else if (expectedVersion === null) {
      rows = await this.withUserContext<Row>(userId, {
        sql: `INSERT INTO public.tax_workspaces (user_id, assessment_year, workspace_data, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (user_id, assessment_year) DO NOTHING
         ${returning}`,
        params: [userId, assessmentYear, cleanData],
      });
      if (!rows[0]) throw new WorkspaceConflictError();
    } else {
      rows = await this.withUserContext<Row>(userId, {
        sql: `UPDATE public.tax_workspaces
         SET workspace_data = $3::jsonb, updated_at = NOW(), version = version + 1
         WHERE user_id = $1 AND assessment_year = $2 AND version = $4
         ${returning}`,
        params: [userId, assessmentYear, cleanData, expectedVersion],
      });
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
    const rows = await this.withUserContext<{ id: string }>(userId, {
      sql: `DELETE FROM public.tax_workspaces
       WHERE user_id = $1 AND assessment_year = $2
       RETURNING id`,
      params: [userId, assessmentYear],
    });
    return rows.length > 0;
  }
}
