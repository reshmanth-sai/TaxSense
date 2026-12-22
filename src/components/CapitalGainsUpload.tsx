import React, { useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  UploadCloud,
  FileSpreadsheet,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Lock,
  RefreshCw,
  Info,
  TrendingDown,
} from 'lucide-react';
import { useTaxStore } from '../store/useTaxStore';
import { formatINR } from '../utils/taxCalculator';
import { SecurityBadge } from './vault/VaultComponents';
import {
  BROKER_PRESETS,
  BrokerPreset,
  LogicalField,
  ParsedStatement,
  buildGenericPreset,
  parseCsv,
  parseCsvStatement,
  validateHeaders,
} from '../utils/capitalGains/statementParser';
import { lotsFromTransactions, buildSchedule112A, summarize, isReconciledWithSummary } from '../utils/capitalGains/fifoEngine';
import { CapitalGainsSummary } from '../types';

// Sub-panel inside the /vault step (activeStep 3), alongside Form 16 upload
// -- see plan.md Section 5, decision 3. Deliberately not reusing
// VaultComponents' UploadDropzone: that component's copy and its
// paste/sample affordances are hardcoded for the Form 16 flow and don't fit
// a broker CSV upload (no "paste raw text", no demo sample in Phase 1).
// SecurityBadge is reused directly since it's genuinely generic.

const REQUIRED_GENERIC_FIELDS: { field: LogicalField; label: string }[] = [
  { field: 'scripName', label: 'Stock / scrip name' },
  { field: 'isin', label: 'ISIN' },
  { field: 'quantity', label: 'Quantity' },
  { field: 'buyDate', label: 'Buy date' },
  { field: 'buyPrice', label: 'Buy price (per unit)' },
  { field: 'sellDate', label: 'Sell date' },
  { field: 'sellPrice', label: 'Sell price (per unit)' },
];

const OPTIONAL_GENERIC_FIELDS: { field: LogicalField; label: string }[] = [
  { field: 'realizedGain', label: 'Realized gain/profit (if your file already computes it)' },
  { field: 'buyExpenses', label: 'Buy expenses / brokerage' },
  { field: 'sellExpenses', label: 'Sell expenses / brokerage' },
  { field: 'fmv31Jan2018', label: 'FMV as on 31-Jan-2018 (for grandfathering)' },
];

const FLAG_LABELS: Record<string, string> = {
  UNSUPPORTED_ASSET_TYPE: 'not equity/equity mutual fund -- not counted (different tax rules)',
  MISSING_FMV_FOR_GRANDFATHERING: 'pre-2018 purchase with no FMV on record -- gain may be overstated',
  SAME_DAY_BUY_SELL: 'looks like an intraday trade -- not counted as a capital gain',
  SELL_EXCEEDS_AVAILABLE_LOTS: "sale quantity exceeds this scrip's recorded purchases -- flagged for review",
};

export default function CapitalGainsUpload() {
  const incomeProfile = useTaxStore((s) => s.incomeProfile);
  const setCapitalGainsSummary = useTaxStore((s) => s.setCapitalGainsSummary);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const existingSummary = incomeProfile.capitalGainsSummary;
  const [showUploadFlow, setShowUploadFlow] = useState(!existingSummary);

  const [presetId, setPresetId] = useState<BrokerPreset['id']>('ZERODHA');
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawCsvText, setRawCsvText] = useState<string | null>(null);
  const [fileHeaders, setFileHeaders] = useState<string[] | null>(null);
  const [genericMapping, setGenericMapping] = useState<Partial<Record<LogicalField, string>>>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsManualMapping, setNeedsManualMapping] = useState(false);
  const [parsed, setParsed] = useState<ParsedStatement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const activePresetLabel = useMemo(() => {
    if (presetId === 'GENERIC') return 'Custom mapping';
    return BROKER_PRESETS.find((p) => p.id === presetId)?.label ?? presetId;
  }, [presetId]);

  const unverifiedNamedPreset = presetId !== 'GENERIC'
    ? BROKER_PRESETS.find((p) => p.id === presetId)?.unverifiedColumnNames
    : false;

  function resetUpload() {
    setFileName(null);
    setRawCsvText(null);
    setFileHeaders(null);
    setGenericMapping({});
    setErrorMessage(null);
    setParsed(null);
    setNeedsManualMapping(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function attemptParse(text: string, forPresetId: BrokerPreset['id'], mapping: Partial<Record<LogicalField, string>>) {
    const headerRow = parseCsv(text)[0] ?? [];
    setFileHeaders(headerRow);

    const preset = forPresetId === 'GENERIC' ? buildGenericPreset(mapping) : BROKER_PRESETS.find((p) => p.id === forPresetId)!;
    const result = parseCsvStatement(text, preset);

    if (!result.headerValidation.ok) {
      // Fail loud into inline manual mapping rather than a dead end -- the
      // file's real headers are already known at this point, so let the
      // user fix the mapping without re-uploading. See plan.md Section 6 /
      // the pre-mortem's stated mitigation for a broker format mismatch.
      setNeedsManualMapping(true);
      setParsed(null);
      return;
    }
    setNeedsManualMapping(false);
    setParsed(result);
  }

  function handleFile(file: File) {
    setErrorMessage(null);
    setParsed(null);
    setNeedsManualMapping(false);

    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
      setErrorMessage(
        'This looks like an Excel file. Open it, use "Save As" → CSV (Comma delimited), then upload the .csv file instead. Direct Excel support is coming in a later update.'
      );
      setFileName(file.name);
      return;
    }

    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      setRawCsvText(text);
      attemptParse(text, presetId, genericMapping);
    };
    reader.onerror = () => setErrorMessage('Could not read this file -- please try again.');
    reader.readAsText(file);
  }

  function handlePresetChange(nextId: BrokerPreset['id']) {
    setPresetId(nextId);
    setParsed(null);
    setErrorMessage(null);
    if (nextId === 'GENERIC') {
      setNeedsManualMapping(true);
      if (rawCsvText) attemptParse(rawCsvText, 'GENERIC', genericMapping);
    } else if (rawCsvText) {
      attemptParse(rawCsvText, nextId, genericMapping);
    }
  }

  function handleGenericMappingChange(field: LogicalField, headerName: string) {
    const nextMapping = { ...genericMapping, [field]: headerName || undefined };
    setGenericMapping(nextMapping);
    if (rawCsvText) attemptParse(rawCsvText, 'GENERIC', nextMapping);
  }

  const genericValidation = useMemo(() => {
    if (!fileHeaders) return null;
    return validateHeaders(fileHeaders, buildGenericPreset(genericMapping));
  }, [fileHeaders, genericMapping]);

  const computed = useMemo(() => {
    if (!parsed || !parsed.headerValidation.ok) return null;
    const lots = lotsFromTransactions(parsed.transactions);
    const schedule112A = buildSchedule112A(lots);
    const totals = summarize(lots);
    return { lots, schedule112A, totals };
  }, [parsed]);

  function handleConfirm() {
    if (!parsed || !computed) return;
    const summary: CapitalGainsSummary = {
      transactions: parsed.transactions,
      lots: computed.lots,
      schedule112A: computed.schedule112A,
      totalStcg: computed.totals.totalStcg,
      totalLtcg: computed.totals.totalLtcg,
      sourceBroker: activePresetLabel,
    };
    setCapitalGainsSummary(summary);
    resetUpload();
    setShowUploadFlow(false);
  }

  function handleRemove() {
    setCapitalGainsSummary(undefined);
    resetUpload();
    setShowUploadFlow(true);
  }

  const isDiverged = existingSummary
    ? !isReconciledWithSummary(incomeProfile.stcg || 0, incomeProfile.ltcg || 0, existingSummary)
    : false;

  return (
    <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.06] bg-white/80 dark:bg-[#060A10]/70 backdrop-blur-xl p-6 md:p-8 space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="space-y-1.5">
          <span className="text-[10px] text-blue-600 dark:text-blue-500 font-bold uppercase tracking-wider font-mono block">
            Capital Gains (Stocks &amp; Equity MFs)
          </span>
          <h2 className="text-xl font-black tracking-tight text-slate-900 dark:text-white">Upload your broker's Tax P&amp;L</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-xl leading-relaxed">
            We'll match every buy/sell, apply the Section 112A grandfathering rule, and fill in your STCG/LTCG automatically.
          </p>
        </div>
        <SecurityBadge icon={Lock} text="Parsed in browser; trades save if signed in" />
      </div>

      {existingSummary && !showUploadFlow && (
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
              {existingSummary.sourceBroker || 'Statement'} uploaded &middot; {existingSummary.transactions.length} transactions
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-white/60 dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/[0.05] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Short-term (STCG)</p>
              <p className="text-sm font-black text-slate-900 dark:text-white mt-1">{formatINR(incomeProfile.stcg || 0)}</p>
            </div>
            <div className="rounded-xl bg-white/60 dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/[0.05] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Long-term (LTCG)</p>
              <p className="text-sm font-black text-slate-900 dark:text-white mt-1">{formatINR(incomeProfile.ltcg || 0)}</p>
            </div>
          </div>

          {isDiverged && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium leading-relaxed">
                Your STCG/LTCG numbers have been edited since this statement was uploaded, and no longer match its computed totals
                (STCG {formatINR(existingSummary.totalStcg)}, LTCG {formatINR(existingSummary.totalLtcg)}).
              </p>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              onClick={() => setShowUploadFlow(true)}
              className="text-xs font-bold px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Replace statement
            </button>
            <button
              onClick={handleRemove}
              className="text-xs font-bold px-4 py-2 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" /> Remove
            </button>
          </div>
        </div>
      )}

      {showUploadFlow && (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            {[...BROKER_PRESETS.map((p) => ({ id: p.id, label: p.label.split(' (')[0] })), { id: 'GENERIC' as const, label: 'Other broker' }].map((p) => (
              <button
                key={p.id}
                onClick={() => handlePresetChange(p.id)}
                className={`text-xs font-bold px-4 py-2 rounded-xl border transition-colors cursor-pointer ${
                  presetId === p.id
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-100/80 dark:bg-slate-900/60 border-slate-200 dark:border-white/[0.06] text-slate-700 dark:text-slate-300 hover:border-blue-500/40'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {unverifiedNamedPreset && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-blue-500/5 border border-blue-500/20">
              <Info className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-blue-700 dark:text-blue-300 leading-relaxed">
                This broker's column layout hasn't been verified against a real export yet. If parsing fails, switch to
                "Other broker" to map your file's columns yourself.
              </p>
            </div>
          )}

          <div
            onDragEnter={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={(e) => { e.preventDefault(); setDragActive(false); }}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (e.dataTransfer.files?.[0]) handleFile(e.dataTransfer.files[0]);
            }}
            className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
              dragActive ? 'border-blue-500 bg-blue-500/5' : 'border-slate-200 dark:border-white/[0.08]'
            }`}
          >
            {fileName ? (
              <div className="flex items-center justify-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-200">
                <FileSpreadsheet className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                {fileName}
              </div>
            ) : (
              <>
                <UploadCloud className="w-8 h-8 mx-auto text-slate-400 dark:text-slate-500 mb-2" />
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Drop your {activePresetLabel} Tax P&amp;L CSV here, or
                </p>
              </>
            )}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 text-xs font-bold px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {fileName ? 'Choose a different file' : 'Browse for a CSV file'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
            />
          </div>

          {errorMessage && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/25">
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-red-700 dark:text-red-300 leading-relaxed font-medium">{errorMessage}</p>
            </div>
          )}

          <AnimatePresence>
            {needsManualMapping && fileHeaders && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="rounded-2xl border border-slate-200 dark:border-white/[0.06] p-5 space-y-4"
              >
                <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  {presetId === 'GENERIC'
                    ? 'Map your file’s columns'
                    : "We couldn't automatically match this broker's columns — map them below."}
                </p>
                <div className="grid sm:grid-cols-2 gap-3">
                  {[...REQUIRED_GENERIC_FIELDS, ...OPTIONAL_GENERIC_FIELDS].map(({ field, label }) => (
                    <label key={field} className="text-[11px] font-bold text-slate-600 dark:text-slate-400 space-y-1 block">
                      <span>{label}{OPTIONAL_GENERIC_FIELDS.some((f) => f.field === field) ? ' (optional)' : ''}</span>
                      <select
                        value={genericMapping[field] || ''}
                        onChange={(e) => handleGenericMappingChange(field, e.target.value)}
                        className="w-full text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-slate-900 px-2.5 py-2 text-slate-800 dark:text-slate-200"
                      >
                        <option value="">-- select column --</option>
                        {fileHeaders.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                {genericValidation && !genericValidation.ok && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                    Still need: {genericValidation.missingFields.join(', ')}
                  </p>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {computed && parsed && (
            <div className="rounded-2xl border border-slate-200 dark:border-white/[0.06] p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-slate-50 dark:bg-white/[0.03] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Short-term (STCG)</p>
                  <p className="text-sm font-black text-slate-900 dark:text-white mt-1">{formatINR(computed.totals.totalStcg)}</p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-white/[0.03] p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Long-term (LTCG)</p>
                  <p className="text-sm font-black text-slate-900 dark:text-white mt-1">{formatINR(computed.totals.totalLtcg)}</p>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                {parsed.transactions.length} transactions parsed &middot; {computed.schedule112A.length} scrip(s) will appear on your Schedule 112A.
              </p>

              {(computed.totals.totalStcg < 0 || computed.totals.totalLtcg < 0) && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25">
                  <TrendingDown className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                    You have a net capital loss. A short-term loss is set off against your long-term gains; a long-term
                    loss can't reduce short-term gains, and neither reduces tax on salary. What's left can be carried
                    forward for 8 years, but only if you file by the due date.
                  </p>
                </div>
              )}

              {computed.totals.excludedLots.length > 0 && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-blue-500/5 border border-blue-500/20">
                  <Info className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-blue-700 dark:text-blue-300 leading-relaxed">
                    {computed.totals.excludedLots.length} transaction(s) were not counted above:{' '}
                    {computed.totals.excludedLots
                      .map((l) => l.flags?.map((f) => FLAG_LABELS[f]).join('; '))
                      .filter((v, i, arr) => v && arr.indexOf(v) === i)
                      .join(' • ')}
                  </p>
                </div>
              )}

              {parsed.rowErrors.length > 0 && (
                <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                    {parsed.rowErrors.length} row(s) couldn't be parsed and were skipped -- review your statement for those entries.
                  </p>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  onClick={handleConfirm}
                  className="flex-1 text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" /> Use these numbers
                </button>
                <button
                  onClick={resetUpload}
                  className="text-xs font-bold px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {existingSummary && (
            <button
              onClick={() => { setShowUploadFlow(false); resetUpload(); }}
              className="text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              &larr; Back to uploaded statement
            </button>
          )}
        </div>
      )}
    </div>
  );
}
