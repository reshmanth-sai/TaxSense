import React from 'react';
import { useTaxStore } from '../store/useTaxStore';
import { TaxData } from '../types';
import { formatINR } from '../utils/taxCalculator';
import {
  initialConfirmValues,
  applyConfirmedValues,
  type ExtractionConfirmValues,
} from './extractionConfirmValues';
import { 
  AlertCircle, 
  CheckCircle2, 
  RefreshCw, 
  FileText, 
  Building, 
  Coins, 
  Receipt, 
  ShieldCheck,
  TrendingUp,
  HelpCircle,
  LineChart
} from 'lucide-react';

interface ExtractionConfirmProps {
  extractedData: Partial<TaxData> | null;
  onConfirm: (confirmedData: TaxData) => void;
  onCancel: () => void;
  isProcessing: boolean;
}

export default function ExtractionConfirm({
  extractedData,
  onConfirm,
  onCancel,
  isProcessing,
}: ExtractionConfirmProps) {
  // Grab state and setters from our Zustand store
  const storeIncomeProfile = useTaxStore((state) => state.incomeProfile);
  const storeConfirmedDeductions = useTaxStore((state) => state.confirmedDeductions);
  const setStep = useTaxStore((state) => state.setStep);

  // Initialize interactive local state with parsed data falling back to store values
  const initialValues = initialConfirmValues(
    extractedData,
    storeIncomeProfile,
    storeConfirmedDeductions
  );
  const [employerName, setEmployerName] = React.useState<string>(initialValues.employerName);
  const [grossSalary, setGrossSalary] = React.useState<number>(initialValues.grossSalary);
  const [tdsDeducted, setTdsDeducted] = React.useState<number>(initialValues.tdsDeducted);
  const [pfContribution, setPfContribution] = React.useState<number>(initialValues.pfContribution);
  const [hraExemption, setHraExemption] = React.useState<number>(initialValues.hraExemption);

  // Optional secondary fields for high User Agency
  const [otherIncome, setOtherIncome] = React.useState<number>(initialValues.otherIncome);
  const [deduction80C, setDeduction80C] = React.useState<number>(initialValues.deduction80C);
  const [deduction80D, setDeduction80D] = React.useState<number>(initialValues.deduction80D);
  const [deduction80CCD1B, setDeduction80CCD1B] = React.useState<number>(initialValues.deduction80CCD1B);
  const [deduction80E, setDeduction80E] = React.useState<number>(initialValues.deduction80E);
  const [deduction80G, setDeduction80G] = React.useState<number>(initialValues.deduction80G);
  const [deduction80TTA, setDeduction80TTA] = React.useState<number>(initialValues.deduction80TTA);
  const [section24b, setSection24b] = React.useState<number>(initialValues.section24b);
  const [basicSalary, setBasicSalary] = React.useState<number>(initialValues.basicSalary);

  // Validation Flags for Smart Error & Missing Data Highlighting
  const isGrossSalaryEmpty = grossSalary === null || grossSalary === undefined || grossSalary === 0;
  const isTdsDeductedEmpty = tdsDeducted === null || tdsDeducted === undefined || tdsDeducted === 0;
  const isEmployerNameEmpty = !employerName || employerName.trim() === '';
  const isPfContributionEmpty = pfContribution === null || pfContribution === undefined || pfContribution === 0;
  const isHraExemptionEmpty = hraExemption === null || hraExemption === undefined || hraExemption === 0;

  // Let the user know if critical fields are zero or blank
  const hasCriticalWarning = isGrossSalaryEmpty || isTdsDeductedEmpty;

  // Clean numeric change handler with local string formatting support
  const handleNumericStateChange = (
    setter: React.Dispatch<React.SetStateAction<number>>,
    val: string
  ) => {
    const cleaned = parseInt(val.replace(/[^0-9]/g, '')) || 0;
    setter(Math.max(0, cleaned));
  };

  const handleApply = () => {
    // Numeric validation routine
    if (isNaN(grossSalary) || isNaN(tdsDeducted) || isNaN(pfContribution) || isNaN(hraExemption) || isNaN(otherIncome)) {
      alert('Please fill in valid numerical values before finalizing.');
      return;
    }

    const values: ExtractionConfirmValues = {
      employerName,
      grossSalary,
      tdsDeducted,
      pfContribution,
      hraExemption,
      otherIncome,
      deduction80C,
      deduction80D,
      deduction80CCD1B,
      deduction80E,
      deduction80G,
      deduction80TTA,
      section24b,
      basicSalary,
    };

    // Build the confirmed complete TaxData structure
    const confirmedData: TaxData = {
      assessmentYear: extractedData?.assessmentYear || '2026-27',
      grossSalary,
      hraExemption,
      ltaExemption: extractedData?.ltaExemption || 0,
      standardDeductionOld: 50000,
      standardDeductionNew: 75000,
      otherIncome,
      deduction80C: deduction80C > 0 ? deduction80C : pfContribution, // fallback to PF if 80C not explicitly filled
      deduction80D,
      deduction80TTA,
      deduction80CCD1B,
      deduction80E,
      deduction80G,
      section24b,
      tdsDeducted,
      employerName: employerName || 'Not Declared',
      pfContribution
    };

    // 1. Commit edited values to Zustand store
    applyConfirmedValues(values);

    // 2. Advance Step State to conversant copilot mode
    setStep('CHAT_QA');

    // 3. Trigger parent callback to process UI actions and greeting
    onConfirm(confirmedData);
  };

  // Live Math calculation for Snapshot card
  const standardDeductionOld = Math.min(50000, grossSalary || 0);
  const standardDeductionNew = Math.min(75000, grossSalary || 0);
  const netTaxableSalaryOld = Math.max(0, grossSalary - standardDeductionOld);
  const netTaxableSalaryNew = Math.max(0, grossSalary - standardDeductionNew);

  if (isProcessing) {
    return (
      <div id="extraction-loading-state" className="flex flex-col items-center justify-center p-12 bg-transparent text-center space-y-4">
        <RefreshCw className="h-10 w-10 text-emerald-600 dark:text-emerald-400 animate-spin mb-4" />
        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Analyzing Form 16 Structure</h3>
        <p className="text-xs text-slate-600 dark:text-slate-450 max-w-sm font-medium leading-relaxed">
          Reading the salary structure, standard deductions, Section 80C investments and TDS details from your document...
        </p>
      </div>
    );
  }

  return (
    <div id="extraction-confirm-card" className="bg-transparent text-slate-900 dark:text-slate-100 space-y-6 animate-fade-in font-sans">
      {/* Header Info Block */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b border-slate-200 dark:border-white/[0.06] pb-5 mb-6 gap-3">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-slate-100 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-300 rounded-xl">
            <FileText className="h-6 w-6" />
          </div>
          <div className="space-y-0.5 text-left">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Check Your Form 16 Figures</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
              Check every value. Edit any field to correct it before starting.
            </p>
          </div>
        </div>
        <span className="text-xs font-mono px-3.5 py-1 bg-slate-100 dark:bg-white/[0.03] border border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-300 font-bold rounded-full">
          AY {extractedData?.assessmentYear || '2026-27'}
        </span>
      </div>

      {/* Warning/Action Required Callout */}
      {hasCriticalWarning && (
        <div className="mb-6 p-4 bg-amber-50 dark:bg-amber-500/[0.03] border border-amber-200 dark:border-amber-500/15 rounded-xl flex items-start gap-3 text-amber-800 dark:text-amber-300 text-left">
          <AlertCircle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
          <div className="space-y-1">
            <h5 className="text-xs font-bold text-amber-900 dark:text-amber-200">Manual verification required</h5>
            <p className="text-[11px] leading-relaxed font-semibold">
              Our Form 16 AI extractor identified some missing, unreadable, or zero fields in your document. Please verify and manually input your correct <strong>Gross Salary</strong> and <strong>TDS</strong> values in the highlighted fields below.
            </p>
          </div>
        </div>
      )}

      {/* Main Form Rows */}
      <div className="space-y-5">
        <h4 className="text-[9px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest border-b border-slate-200 dark:border-white/[0.04] pb-1.5 mb-2 text-left">
          AI Extracted Parameters vs Manual Corrections
        </h4>

        {/* 1. Employer Name Row */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center border-b border-slate-200 dark:border-white/[0.04] pb-4">
          <div className="md:col-span-5 space-y-1 text-left">
            <div className="flex items-center gap-2">
              <Building className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Employer Name</span>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">Company name listed on your Form 16 Annexure</p>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="text-[9px] font-semibold text-slate-550 dark:text-slate-400 uppercase tracking-wider">AI Extracted:</span>
              {extractedData?.employerName ? (
                <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/5 px-2 py-0.5 rounded border border-emerald-500/10">
                  "{extractedData.employerName}"
                </span>
              ) : (
                <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-white/[0.02] px-2 py-0.5 rounded border border-slate-200 dark:border-white/[0.04]">
                  Not detected
                </span>
              )}
            </div>
          </div>
          <div className="md:col-span-7">
            <input
              aria-label="Employer name"
              type="text"
              value={employerName}
              onChange={(e) => setEmployerName(e.target.value)}
              className={`w-full bg-slate-100 dark:bg-slate-950/60 border rounded-xl py-2 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none dark:focus:bg-slate-950 transition-all ${
                isEmployerNameEmpty ? 'border-amber-500/50 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/[0.02]' : 'border-slate-300 dark:border-white/[0.08] focus:border-emerald-500/50'
              }`}
              placeholder="Enter employer company name"
            />
            {isEmployerNameEmpty && (
              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/5 border border-amber-300 dark:border-amber-500/10 px-2 py-0.5 rounded mt-1.5">
                ⚠️ Action Required: Please fill manually
              </span>
            )}
          </div>
        </div>

        {/* 2. Gross Salary Row */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center border-b border-slate-200 dark:border-white/[0.04] pb-4">
          <div className="md:col-span-5 space-y-1 text-left">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Gross Salary (Section 17)</span>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">Annual base pay inclusive of allowances and taxable perks</p>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="text-[9px] font-semibold text-slate-550 dark:text-slate-400 uppercase tracking-wider">AI Extracted:</span>
              {extractedData?.grossSalary ? (
                <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-450 bg-emerald-500/5 px-2 py-0.5 rounded border border-emerald-500/10 font-mono">
                  {formatINR(extractedData.grossSalary)}
                </span>
              ) : (
                <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-white/[0.02] px-2 py-0.5 rounded border border-slate-200 dark:border-white/[0.04]">
                  Not detected
                </span>
              )}
            </div>
          </div>
          <div className="md:col-span-7">
            <div className="relative">
              <span className="absolute left-3.5 top-2.5 text-slate-500 text-xs font-semibold">₹</span>
              <input
                aria-label="Gross salary"
                type="text"
                inputMode="numeric"
                value={grossSalary || ''}
                onChange={(e) => handleNumericStateChange(setGrossSalary, e.target.value)}
                className={`w-full bg-slate-100 dark:bg-slate-900/60 border rounded-xl py-2 pl-8 pr-3.5 text-sm text-slate-900 dark:text-white font-mono focus:outline-none dark:focus:bg-slate-900 transition-all ${
                  isGrossSalaryEmpty ? 'border-amber-500/50 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/[0.02]' : 'border-slate-300 dark:border-white/[0.08] focus:border-emerald-500/50'
                }`}
                placeholder="Enter annual gross salary"
              />
            </div>
            {isGrossSalaryEmpty && (
              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/5 border border-amber-300 dark:border-amber-500/10 px-2 py-0.5 rounded mt-1.5">
                ⚠️ Action Required: Please fill manually
              </span>
            )}
          </div>
        </div>

        {/* 3. TDS Deducted Row */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center border-b border-slate-200 dark:border-white/[0.04] pb-4">
          <div className="md:col-span-5 space-y-1 text-left">
            <div className="flex items-center gap-2">
              <Receipt className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">TDS Deducted (Sec 192)</span>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">Total income tax deposited on your behalf by your employer</p>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="text-[9px] font-semibold text-slate-550 dark:text-slate-400 uppercase tracking-wider">AI Extracted:</span>
              {extractedData?.tdsDeducted ? (
                <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-500 bg-emerald-500/5 px-2 py-0.5 rounded border border-emerald-500/10 font-mono">
                  {formatINR(extractedData.tdsDeducted)}
                </span>
              ) : (
                <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-white/[0.02] px-2 py-0.5 rounded border border-slate-200 dark:border-white/[0.04]">
                  Not detected
                </span>
              )}
            </div>
          </div>
          <div className="md:col-span-7">
            <div className="relative">
              <span className="absolute left-3.5 top-2.5 text-slate-500 text-xs font-semibold">₹</span>
              <input
                aria-label="Tax deducted at source (TDS)"
                type="text"
                inputMode="numeric"
                value={tdsDeducted || ''}
                onChange={(e) => handleNumericStateChange(setTdsDeducted, e.target.value)}
                className={`w-full bg-slate-100 dark:bg-slate-900/60 border rounded-xl py-2 pl-8 pr-3.5 text-sm text-slate-900 dark:text-white font-mono focus:outline-none dark:focus:bg-slate-900 transition-all ${
                  isTdsDeductedEmpty ? 'border-amber-500/50 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/[0.02]' : 'border-slate-300 dark:border-white/[0.08] focus:border-emerald-500/50'
                }`}
                placeholder="Enter tax deducted at source"
              />
            </div>
            {isTdsDeductedEmpty && (
              <span className="inline-flex items-center gap-1 text-[9px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/5 border border-amber-300 dark:border-amber-500/10 px-2 py-0.5 rounded mt-1.5">
                ⚠️ Action Required: Please fill manually
              </span>
            )}
          </div>
        </div>

        {/* 4. PF Contribution Row */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center border-b border-slate-200 dark:border-white/[0.04] pb-4">
          <div className="md:col-span-5 space-y-1 text-left">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">PF Contribution (80C Eligible)</span>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">Employee Provident Fund deducted from your base pay (annualized)</p>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="text-[9px] font-semibold text-slate-550 dark:text-slate-400 uppercase tracking-wider">AI Extracted:</span>
              {extractedData?.deduction80C ? (
                <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-500 bg-emerald-500/5 px-2 py-0.5 rounded border border-emerald-500/10 font-mono">
                  {formatINR(extractedData.deduction80C)}
                </span>
              ) : (
                <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-white/[0.02] px-2 py-0.5 rounded border border-slate-200 dark:border-white/[0.04]">
                  Not detected
                </span>
              )}
            </div>
          </div>
          <div className="md:col-span-7">
            <div className="relative">
              <span className="absolute left-3.5 top-2.5 text-slate-500 text-xs font-semibold">₹</span>
              <input
                aria-label="Provident fund"
                type="text"
                inputMode="numeric"
                value={pfContribution || ''}
                onChange={(e) => handleNumericStateChange(setPfContribution, e.target.value)}
                className="w-full bg-slate-100 dark:bg-slate-950/60 border border-slate-300 dark:border-white/[0.08] focus:border-emerald-500/50 dark:focus:bg-slate-950 rounded-xl py-2 pl-8 pr-3.5 text-sm text-slate-900 dark:text-white font-mono transition-all"
                placeholder="Enter provident fund amount"
              />
            </div>
            {isPfContributionEmpty && (
              <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-slate-600 dark:text-slate-500 bg-slate-100 dark:bg-white/[0.02] border border-slate-200 dark:border-white/[0.04] px-2 py-0.5 rounded mt-1.5">
                ⚠️ Action Required: Please fill manually
              </span>
            )}
          </div>
        </div>

        {/* 5. HRA Exemption Row */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center border-b border-slate-200 dark:border-white/[0.04] pb-4">
          <div className="md:col-span-5 space-y-1 text-left">
            <div className="flex items-center gap-2">
              <Building className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">HRA Exemption (Section 10(13A))</span>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">Exempt part of House Rent Allowance under Section 10(13A), as used in the tax calculation</p>
            <div className="flex items-center gap-1.5 mt-1">
              <span className="text-[9px] font-semibold text-slate-550 dark:text-slate-400 uppercase tracking-wider">AI Extracted:</span>
              {extractedData?.hraExemption ? (
                <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-500 bg-emerald-500/5 px-2 py-0.5 rounded border border-emerald-500/10 font-mono">
                  {formatINR(extractedData.hraExemption)}
                </span>
              ) : (
                <span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-white/[0.02] px-2 py-0.5 rounded border border-slate-200 dark:border-white/[0.04]">
                  Not detected
                </span>
              )}
            </div>
          </div>
          <div className="md:col-span-7">
            <div className="relative">
              <span className="absolute left-3.5 top-2.5 text-slate-500 text-xs font-semibold">₹</span>
              <input
                aria-label="HRA exemption"
                type="text"
                inputMode="numeric"
                value={hraExemption || ''}
                onChange={(e) => handleNumericStateChange(setHraExemption, e.target.value)}
                className="w-full bg-slate-100 dark:bg-slate-900/60 border border-slate-300 dark:border-white/[0.08] focus:border-emerald-500/50 dark:focus:bg-slate-950 rounded-xl py-2 pl-8 pr-3.5 text-sm text-slate-900 dark:text-white font-mono transition-all"
                placeholder="Enter HRA exemption"
              />
            </div>
            {isHraExemptionEmpty && (
              <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-slate-600 dark:text-slate-500 bg-slate-100 dark:bg-white/[0.02] border border-slate-200 dark:border-white/[0.04] px-2 py-0.5 rounded mt-1.5">
                ⚠️ Action Required: Please fill manually
              </span>
            )}
          </div>
        </div>

        {/* Additional Optional Section for full control */}
        <div className="bg-slate-50 dark:bg-slate-900/40 p-5 rounded-2xl border border-slate-200 dark:border-white/[0.06] space-y-4 text-left">
          <span className="text-[9px] font-bold tracking-wider text-slate-500 dark:text-slate-400 uppercase font-mono block">Secondary Adjustments</span>
          <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Other Income</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="Other Income"
                  type="text"
                  inputMode="numeric"
                  value={otherIncome || ''}
                  onChange={(e) => handleNumericStateChange(setOtherIncome, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Deduction 80C</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="Deduction 80C"
                  type="text"
                  inputMode="numeric"
                  value={deduction80C || ''}
                  onChange={(e) => handleNumericStateChange(setDeduction80C, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Deduction 80D</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="Deduction 80D"
                  type="text"
                  inputMode="numeric"
                  value={deduction80D || ''}
                  onChange={(e) => handleNumericStateChange(setDeduction80D, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Basic Salary</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="Basic Salary"
                  type="text"
                  inputMode="numeric"
                  value={basicSalary || ''}
                  onChange={(e) => handleNumericStateChange(setBasicSalary, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">NPS (80CCD(1B))</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="NPS (80CCD(1B))"
                  type="text"
                  inputMode="numeric"
                  value={deduction80CCD1B || ''}
                  onChange={(e) => handleNumericStateChange(setDeduction80CCD1B, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Edu Loan (80E)</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="Edu Loan (80E)"
                  type="text"
                  inputMode="numeric"
                  value={deduction80E || ''}
                  onChange={(e) => handleNumericStateChange(setDeduction80E, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Donations (80G)</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="Donations (80G)"
                  type="text"
                  inputMode="numeric"
                  value={deduction80G || ''}
                  onChange={(e) => handleNumericStateChange(setDeduction80G, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Savings Int (80TTA)</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="Savings Int (80TTA)"
                  type="text"
                  inputMode="numeric"
                  value={deduction80TTA || ''}
                  onChange={(e) => handleNumericStateChange(setDeduction80TTA, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">Home Loan Int (24b)</label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">₹</span>
                <input
                  aria-label="Home Loan Int (24b)"
                  type="text"
                  inputMode="numeric"
                  value={section24b || ''}
                  onChange={(e) => handleNumericStateChange(setSection24b, e.target.value)}
                  className="w-full bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-white/[0.08] rounded-lg py-1.5 pl-6 pr-2.5 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500/50 dark:focus:bg-slate-950"
                  placeholder="0"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live calculation preview */}
      <div className="bg-slate-50 dark:bg-slate-950/40 text-slate-900 dark:text-white rounded-2xl p-5 border border-slate-200 dark:border-white/[0.06] shadow-md mt-6 text-left">
        <div className="flex items-center gap-2 mb-3">
          <TrendingUp className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-450" />
          <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 font-mono">Live Calculation Preview</h4>
        </div>
        
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Old Regime Card */}
          <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.04] rounded-xl p-3.5 flex flex-col justify-between">
            <div>
              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Old Tax Regime</span>
              <div className="text-base font-black text-slate-900 dark:text-white mt-1 font-mono">
                {formatINR(netTaxableSalaryOld)}
              </div>
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-2 border-t border-slate-200 dark:border-white/[0.04] pt-2 flex justify-between">
              <span>Standard Deduction:</span>
              <span className="font-mono text-slate-600 dark:text-slate-400">-{formatINR(standardDeductionOld)}</span>
            </div>
          </div>

          {/* New Regime Card */}
          <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.04] rounded-xl p-3.5 flex flex-col justify-between">
            <div>
              <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">New Tax Regime</span>
              <div className="text-base font-black text-emerald-700 dark:text-emerald-400 mt-1 font-mono">
                {formatINR(netTaxableSalaryNew)}
              </div>
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-2 border-t border-slate-200 dark:border-white/[0.04] pt-2 flex justify-between">
              <span>Standard Deduction:</span>
              <span className="font-mono text-emerald-700 dark:text-emerald-350">-{formatINR(standardDeductionNew)}</span>
            </div>
          </div>
        </div>
        
        <p className="text-[9px] text-slate-550 dark:text-slate-400 mt-3 text-center leading-normal">
          Net Taxable Salary = Gross Salary - Standard Deduction. Adjusting the inputs above will immediately update these values.
        </p>
      </div>

      {/* Capital Gains -- Schedule 112A, read-only here. Populated from
          CapitalGainsUpload's sub-panel in the Document Vault step; this
          screen never edits it, only surfaces it for a final sanity check
          before the user moves on. See plan.md Section 5. */}
      {storeIncomeProfile.capitalGainsSummary && (
        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-white/[0.06] text-left">
          <div className="flex items-center gap-2 mb-3">
            <LineChart className="h-4.5 w-4.5 text-blue-600 dark:text-blue-400" />
            <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 font-mono">
              Capital Gains &mdash; Schedule 112A ({storeIncomeProfile.capitalGainsSummary.sourceBroker || 'uploaded statement'})
            </h4>
          </div>

          <div className="grid grid-cols-2 gap-3 mb-3">
            <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.04] rounded-xl p-3">
              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Short-term (STCG)</span>
              <div className="text-sm font-black text-slate-900 dark:text-white mt-1 font-mono">{formatINR(storeIncomeProfile.stcg || 0)}</div>
            </div>
            <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.04] rounded-xl p-3">
              <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Long-term (LTCG)</span>
              <div className="text-sm font-black text-slate-900 dark:text-white mt-1 font-mono">{formatINR(storeIncomeProfile.ltcg || 0)}</div>
            </div>
          </div>

          {storeIncomeProfile.capitalGainsSummary.schedule112A.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.06]">
              <table className="w-full text-[10px] text-left">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-2 font-bold">Scrip</th>
                    <th className="px-3 py-2 font-bold text-right">Qty</th>
                    <th className="px-3 py-2 font-bold text-right">Sale Value</th>
                    <th className="px-3 py-2 font-bold text-right">Cost (Grandfathered)</th>
                    <th className="px-3 py-2 font-bold text-right">LTCG</th>
                  </tr>
                </thead>
                <tbody>
                  {storeIncomeProfile.capitalGainsSummary.schedule112A.map((entry) => (
                    <tr key={entry.isin} className="border-t border-slate-200 dark:border-white/[0.04]">
                      <td className="px-3 py-2 font-semibold text-slate-800 dark:text-slate-200">{entry.scripName}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-600 dark:text-slate-400">{entry.quantitySold}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-600 dark:text-slate-400">{formatINR(entry.saleValue)}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-600 dark:text-slate-400">{formatINR(entry.costOfAcquisitionForLTCG)}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">{formatINR(entry.ltcgAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              No long-term equity gains to disclose on Schedule 112A from this statement.
            </p>
          )}
          <p className="text-[9px] text-slate-550 dark:text-slate-400 mt-2 leading-normal">
            Read-only here &mdash; to change it, go back to the Document Vault step and replace or remove the statement.
          </p>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex flex-col sm:flex-row items-center justify-end gap-3 border-t border-slate-200 dark:border-white/[0.06] pt-5 mt-6">
        <button
          id="btn-cancel-extraction"
          onClick={onCancel}
          type="button"
          className="w-full sm:w-auto px-5 py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.02] rounded-xl transition-colors text-center active:scale-98 cursor-pointer"
        >
          Cancel
        </button>
        <button
          id="btn-confirm-extraction"
          onClick={handleApply}
          type="button"
          className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl shadow-md shadow-emerald-500/10 transition-all active:scale-98 cursor-pointer"
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>Confirm & Start Chat Copilot</span>
        </button>
      </div>
    </div>
  );
}
