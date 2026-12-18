import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFileSignature } from '../api/extract-pdf.js';
import { extractForm16Fields, extractForm16Text } from '../services/ai/form16Extraction.js';
import {
  PRIVATE_FIELDS,
  SCORED_FIELDS,
  scoreExtraction,
  summarise,
  type Expected,
  type FieldScore,
  type ScoredField,
} from '../evals/form16/score.js';
import { syntheticCases } from '../evals/form16/synthetic.js';

type BinaryMimeType = 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';

interface BaseEvalCase {
  id: string;
  source: 'synthetic' | 'private';
  typeLabel: string;
  expected: Expected;
}

interface BinaryEvalCase extends BaseEvalCase {
  kind: 'binary';
  mimeType: BinaryMimeType;
  base64Data: string;
}

interface TextEvalCase extends BaseEvalCase {
  kind: 'text';
  text: string;
}

type EvalCase = BinaryEvalCase | TextEvalCase;

interface PrivateCaseInput {
  id?: unknown;
  file?: unknown;
  expected?: unknown;
}

const BINARY_MIME_BY_EXT: Record<string, BinaryMimeType> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const SCORED_FIELD_SET = new Set<string>(SCORED_FIELDS);
const PRIVATE_FIELD_SET = new Set<string>(PRIVATE_FIELDS);

function validateExpectedObject(
  caseId: string,
  expected: unknown,
  errors: string[]
): expected is Expected {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    errors.push(`Case "${caseId}": "expected" must be an object.`);
    return false;
  }

  let valid = true;
  for (const [key, value] of Object.entries(expected as Record<string, unknown>)) {
    if (!SCORED_FIELD_SET.has(key)) {
      errors.push(`Case "${caseId}": unknown expected field "${key}" (not in SCORED_FIELDS).`);
      valid = false;
      continue;
    }
    const isValidValue =
      value === null ||
      typeof value === 'string' ||
      (typeof value === 'number' && Number.isFinite(value));
    if (!isValidValue) {
      errors.push(
        `Case "${caseId}": expected field "${key}" must be a string, finite number, or null.`
      );
      valid = false;
    }
  }

  return valid;
}

function loadAllCases(): { cases: EvalCase[]; errors: string[] } {
  const cases: EvalCase[] = [];
  const errors: string[] = [];

  for (const syn of syntheticCases()) {
    const okExpected = validateExpectedObject(syn.id, syn.expected, errors);
    const okSig = validateFileSignature(syn.base64Data, syn.mimeType);
    if (!okSig) {
      errors.push(`Case "${syn.id}": invalid PDF signature.`);
    }
    if (okExpected && okSig) {
      cases.push({
        id: syn.id,
        source: 'synthetic',
        typeLabel: 'pdf',
        kind: 'binary',
        mimeType: syn.mimeType,
        base64Data: syn.base64Data,
        expected: syn.expected,
      });
    }
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const privateDir = path.resolve(scriptDir, '..', 'evals', 'form16', 'private');
  const casesPath = path.join(privateDir, 'cases.json');

  if (!existsSync(casesPath)) {
    return { cases, errors };
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(readFileSync(casesPath, 'utf8'));
  } catch (err: unknown) {
    errors.push(`Failed to parse ${casesPath}: ${formatErrorMessage(err)}`);
    return { cases, errors };
  }

  if (!Array.isArray(rawJson)) {
    errors.push(`${casesPath} must contain a JSON array of cases.`);
    return { cases, errors };
  }

  rawJson.forEach((rawEntry: unknown, index: number) => {
    const entry = (rawEntry && typeof rawEntry === 'object' ? rawEntry : {}) as PrivateCaseInput;
    const caseId =
      typeof entry.id === 'string' && entry.id.trim() !== ''
        ? entry.id.trim()
        : `private[${index}]`;

    if (typeof entry.id !== 'string' || entry.id.trim() === '') {
      errors.push(`Case "${caseId}": "id" must be a non-empty string.`);
      return;
    }

    if (typeof entry.file !== 'string' || entry.file.trim() === '') {
      errors.push(`Case "${caseId}": "file" must be a non-empty relative path.`);
      return;
    }

    if (!validateExpectedObject(caseId, entry.expected, errors)) {
      return;
    }

    if (path.isAbsolute(entry.file)) {
      errors.push(`Case "${caseId}": "file" must be relative to evals/form16/private/.`);
      return;
    }

    const resolvedPath = path.resolve(privateDir, entry.file);
    const rel = path.relative(privateDir, resolvedPath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      errors.push(`Case "${caseId}": "file" path escapes evals/form16/private/.`);
      return;
    }

    const ext = path.extname(entry.file).toLowerCase();
    const binaryMime = BINARY_MIME_BY_EXT[ext];
    if (!binaryMime && ext !== '.txt') {
      errors.push(
        `Case "${caseId}": unsupported file extension "${ext || '(none)'}" for "${entry.file}".`
      );
      return;
    }

    if (!existsSync(resolvedPath) || !statSync(resolvedPath).isFile()) {
      errors.push(`Case "${caseId}": file not found at "${entry.file}".`);
      return;
    }

    if (ext === '.txt') {
      const text = readFileSync(resolvedPath, 'utf8');
      cases.push({
        id: caseId,
        source: 'private',
        typeLabel: 'txt',
        kind: 'text',
        text,
        expected: entry.expected as Expected,
      });
      return;
    }

    const base64Data = readFileSync(resolvedPath).toString('base64');
    if (!validateFileSignature(base64Data, binaryMime)) {
      errors.push(
        `Case "${caseId}": file "${entry.file}" failed binary signature check for ${binaryMime}.`
      );
      return;
    }

    cases.push({
      id: caseId,
      source: 'private',
      typeLabel: ext.slice(1),
      kind: 'binary',
      mimeType: binaryMime,
      base64Data,
      expected: entry.expected as Expected,
    });
  });

  return { cases, errors };
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (
    err &&
    typeof err === 'object' &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string'
  ) {
    return (err as { message: string }).message;
  }
  return String(err);
}

function formatValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') {
    const truncated = value.length > 80 ? `${value.slice(0, 77)}...` : value;
    return JSON.stringify(truncated);
  }
  return JSON.stringify(value);
}

function countScoredFields(expected: Expected): number {
  return SCORED_FIELDS.filter((field: ScoredField) => expected[field] !== undefined).length;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const unknownArgs = args.filter((arg) => arg !== '--live');
  if (unknownArgs.length > 0) {
    console.error(`Unknown argument(s): ${unknownArgs.join(', ')}. Supported flag: --live`);
    process.exit(1);
  }
  const isLive = args.includes('--live');

  if (isLive) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey.trim() === '') {
      console.error('Error: GEMINI_API_KEY is missing or empty.');
      process.exit(1);
    }
  }

  const { cases, errors } = loadAllCases();
  if (errors.length > 0) {
    for (const msg of errors) {
      console.error(`ERROR: ${msg}`);
    }
    process.exit(1);
  }

  const plannedCalls = cases.reduce((sum, c) => sum + (c.kind === 'binary' ? 2 : 1), 0);

  if (!isLive) {
    for (const c of cases) {
      console.log(`${c.id} ${c.source} ${c.typeLabel} ${countScoredFields(c.expected)}`);
    }
    console.log(`Planned Gemini calls: ${plannedCalls}`);
    process.exit(0);
  }

  console.log(`Planned Gemini calls: ${plannedCalls}`);

  const results: { caseId: string; fields: FieldScore[] }[] = [];
  let errorCount = 0;

  for (const c of cases) {
    try {
      const text =
        c.kind === 'binary'
          ? await extractForm16Text({
              base64Data: c.base64Data,
              mimeType: c.mimeType,
            })
          : c.text;

      const actual = await extractForm16Fields({ text });
      const fields = scoreExtraction(c.expected, actual);
      results.push({ caseId: c.id, fields });

      for (const item of fields) {
        if (item.ok) continue;
        if (PRIVATE_FIELD_SET.has(item.field)) {
          console.log(`${c.id} ${item.field} (private) miss`);
        } else {
          console.log(
            `${c.id} ${item.field} expected=${formatValue(item.expected)} actual=${formatValue(item.actual)}`
          );
        }
      }
    } catch (err: unknown) {
      errorCount += 1;
      console.log(`${c.id} ERROR ${formatErrorMessage(err)}`);
      const missedFields: FieldScore[] = SCORED_FIELDS.filter(
        (field) => c.expected[field] !== undefined
      ).map((field) => ({
        field,
        expected: c.expected[field],
        actual: undefined,
        ok: false,
      }));
      results.push({ caseId: c.id, fields: missedFields });
    }
  }

  const summary = summarise(results);
  console.log('');
  console.log('Field                 Correct  Scored  Accuracy');
  console.log('--------------------  -------  ------  --------');
  for (const [field, stat] of Object.entries(summary.perField)) {
    const pct = `${(stat.accuracy * 100).toFixed(1)}%`;
    console.log(
      `${field.padEnd(20)}  ${String(stat.correct).padStart(7)}  ${String(stat.scored).padStart(6)}  ${pct.padStart(8)}`
    );
  }
  console.log('--------------------  -------  ------  --------');
  const overallPct = `${(summary.overall.accuracy * 100).toFixed(1)}%`;
  console.log(
    `${'OVERALL'.padEnd(20)}  ${String(summary.overall.correct).padStart(7)}  ${String(summary.overall.scored).padStart(6)}  ${overallPct.padStart(8)}`
  );

  if (cases.length > 0 && errorCount === cases.length) {
    process.exit(1);
  }
}

void main();
