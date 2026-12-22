import React from 'react';
import { 
  Sparkles, 
  CheckCircle2, 
  ChevronRight, 
  ChevronDown, 
  ShieldCheck, 
  Minus, 
  Plus, 
  ArrowRight,
  CheckCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useTaxStore } from '../store/useTaxStore';
import { buildTaxData, calculateTax, formatINR } from '../utils/taxCalculator';

// ---------------------------------------------------------
// REUSABLE ENGINEERING COMPONENTS
// ---------------------------------------------------------

// Animated Counter for dynamic numbers (savings, claimed, etc.)
const AnimatedCounter: React.FC<{ value: number }> = React.memo(({ value }) => {
  const [displayValue, setDisplayValue] = React.useState(value);

  React.useEffect(() => {
    let start = displayValue;
    const end = value;
    if (start === end) return;
    const duration = 250; // 250ms counting animation
    const startTime = performance.now();
    let animationFrameId: number;

    const updateCount = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const easeProgress = progress * (2 - progress); // Ease out quad
      const current = Math.round(start + (end - start) * easeProgress);
      setDisplayValue(current);

      if (progress < 1) {
        animationFrameId = requestAnimationFrame(updateCount);
      }
    };

    animationFrameId = requestAnimationFrame(updateCount);
    return () => cancelAnimationFrame(animationFrameId);
  }, [value]);

  return <span className="font-mono">{formatINR(displayValue)}</span>;
});

// Premium Savings Hero (centered, maximum width ~1200px)
interface SavingsHeroProps {
  savings: number;
  recommendedRegime: 'OLD' | 'NEW';
  isTie: boolean;
  eligibleCount: number;
  docCount: number;
}

const SavingsHero: React.FC<SavingsHeroProps> = React.memo(({ savings, recommendedRegime, isTie, eligibleCount, docCount }) => {
  return (
    <div className="bg-white dark:bg-[#0A0D1A]/90 border border-slate-200 dark:border-white/[0.06] rounded-3xl p-6 md:p-8 text-left relative overflow-hidden backdrop-blur-md max-w-[1200px] mx-auto shadow-sm dark:shadow-[0_32px_80px_rgba(0,0,0,0.35)]">
      {/* Subtle dark gradient overlay */}
      <div className="absolute inset-0 bg-gradient-to-br from-slate-100/10 via-transparent to-slate-100/10 dark:from-slate-950/20 dark:to-slate-950/20 opacity-50 pointer-events-none" />
      
      {/* Soft radial glow behind savings amount */}
      <div className="absolute -top-12 -left-12 w-64 h-64 bg-gradient-radial from-emerald-500/5 via-transparent to-transparent pointer-events-none blur-3xl" />
      <div className="absolute -bottom-12 -right-12 w-64 h-64 bg-gradient-radial from-blue-500/5 via-transparent to-transparent pointer-events-none blur-3xl" />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center relative z-10">
        
        {/* Left Column: Savings counter & trend chip (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[10px] font-extrabold uppercase tracking-wider">
            <CheckCircle className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            <span>Deduction Summary</span>
          </div>

          <div className="space-y-1">
            <span className="text-4xl md:text-5xl font-black text-emerald-600 dark:text-[#34D399] tracking-tight font-mono block">
              <AnimatedCounter value={savings} />
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-widest font-extrabold block">
              Estimated Annual Savings
            </span>
          </div>

          {/* Trend badge */}
          {savings > 0 && (
            <div className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/5 border border-emerald-500/10 px-2.5 py-0.5 rounded">
              <span>▲ Better than {recommendedRegime === 'NEW' ? 'Old Regime' : 'New Regime'}</span>
            </div>
          )}
        </div>

        {/* Right Column: KPIs Grid (5 cols) */}
        <div className="lg:col-span-5 grid grid-cols-2 gap-4">
          
          {/* KPI 1: Best Regime */}
          <div className="col-span-2 bg-slate-50/80 dark:bg-[#0E1324] border border-slate-200/50 dark:border-white/[0.04] p-3.5 rounded-2xl flex flex-col justify-between hover:border-slate-350 dark:hover:border-white/[0.08] transition-colors">
            <span className="text-[9px] text-slate-500 dark:text-slate-450 uppercase tracking-wider font-extrabold">Best Regime</span>
            <span className="text-lg font-black text-blue-600 dark:text-blue-400 mt-1">
              {isTie || savings === 0 ? 'Same tax' : recommendedRegime === 'NEW' ? 'New Regime' : 'Old Regime'}
            </span>
          </div>

          {/* KPI 2: Active Deductions */}
          <div className="bg-slate-50/80 dark:bg-[#0E1324] border border-slate-200/50 dark:border-white/[0.04] p-3.5 rounded-2xl flex flex-col justify-between hover:border-slate-350 dark:hover:border-white/[0.08] transition-colors">
            <span className="text-[9px] text-slate-500 dark:text-slate-450 uppercase tracking-wider font-extrabold">Active Deductions</span>
            <span className="text-lg font-black text-slate-800 dark:text-slate-200 mt-1">{eligibleCount}</span>
          </div>

          {/* KPI 3: Documents */}
          <div className="bg-slate-50/80 dark:bg-[#0E1324] border border-slate-200/50 dark:border-white/[0.04] p-3.5 rounded-2xl flex flex-col justify-between hover:border-slate-350 dark:hover:border-white/[0.08] transition-colors">
            <span className="text-[9px] text-slate-500 dark:text-slate-450 uppercase tracking-wider font-extrabold">Documents</span>
            <span className="text-lg font-black text-slate-800 dark:text-slate-200 mt-1">{docCount}</span>
          </div>

        </div>

      </div>
    </div>
  );
});

// Deduction & Regime Summary Card
interface RecommendationCardProps {
  title: string;
  badge: string;
  amountText: string;
  footerLabel?: string;
  whyExplanation: string;
  isPrimary?: boolean;
  type?: 'STANDARD' | '80C' | 'NPS' | 'REGIME';
  oldValue?: string;
  newValue?: string;
  winnerText?: string;
}

const RecommendationCard: React.FC<RecommendationCardProps> = React.memo(({ 
  title, 
  badge, 
  amountText, 
  footerLabel,
  whyExplanation, 
  isPrimary = false, 
  type = 'STANDARD',
  oldValue,
  newValue,
  winnerText
}) => {
  const isOpportunity = type === 'NPS';
  const isRegime = type === 'REGIME';
  const isNeutralBadge = badge.includes('Auto') || badge.startsWith('Not ') || badge === 'Same Tax';

  const resolvedFooterLabel = footerLabel || (type === '80C' ? 'Claimed Amount' : 'Eligible Amount');

  return (
    <div className={`border rounded-2xl p-[16px] flex flex-col justify-between hover:shadow-[0_12px_24px_rgba(0,0,0,0.12)] dark:hover:shadow-none transition-all hover:-translate-y-[3px] duration-200 group ${
      isPrimary 
        // `via-` needs its own dark override: without it the gradient passes
        // through pure white in dark mode and paints a diagonal white streak.
        ? 'md:col-span-2 md:p-[20px] bg-gradient-to-br from-emerald-50/40 via-white to-white dark:from-[#0B1020] dark:via-[#0E131B] dark:to-[#0E131B] border-emerald-550/20 dark:border-emerald-500/15 dark:hover:border-emerald-500/35' 
        : isOpportunity 
          ? 'bg-blue-50/20 dark:bg-[#0E1527] border-blue-200 dark:border-blue-500/20 shadow-[0_0_12px_rgba(37,99,235,0.02)] dark:hover:border-blue-500/40' 
          : 'bg-white dark:bg-[#0E131B] border-slate-200 dark:border-white/[0.04] hover:border-slate-300 dark:hover:border-white/[0.12]'
    }`}>
      
      {/* Header */}
      <div className="space-y-2 text-left">
        <div className="flex items-center justify-between gap-2.5 flex-nowrap shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {isOpportunity && <Sparkles className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400 shrink-0" />}
            <span className="font-bold text-slate-800 dark:text-slate-200 tracking-wider text-[11px] uppercase truncate">
              {title}
            </span>
          </div>
          <span className={`text-[8.5px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider border align-middle transition-colors shrink-0 ${
            isOpportunity && !isNeutralBadge
              ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-500/20' 
              : isNeutralBadge 
                ? 'bg-slate-100 dark:bg-slate-800 text-slate-650 dark:text-slate-400 border-slate-200 dark:border-white/[0.04] group-hover:bg-slate-200 dark:group-hover:bg-slate-700' 
                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/20'
          }`}>
            {badge}
          </span>
        </div>
        
        {/* Description */}
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
          {whyExplanation}
        </p>

        {/* Comparison view for Regime card */}
        {isRegime && (
          <div className="mt-3 bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-white/[0.03] rounded-xl p-3 space-y-1.5 text-[11px] text-left">
            <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
              <span>Old Regime Liability:</span>
              <span className="font-mono font-bold text-slate-900 dark:text-slate-300">{oldValue}</span>
            </div>
            <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
              <span>New Regime Liability:</span>
              <span className="font-mono font-bold text-slate-900 dark:text-slate-350">{newValue}</span>
            </div>
            <div className="flex justify-between items-center pt-1.5 border-t border-slate-200 dark:border-white/[0.03] font-bold">
              <span className="text-emerald-600 dark:text-emerald-450">Winner:</span>
              <span className="text-emerald-655 dark:text-emerald-450 bg-emerald-500/10 px-2 py-0.2 rounded uppercase text-[9px] tracking-wider">{winnerText}</span>
            </div>
          </div>
        )}
      </div>

      {/* Separator line */}
      <div className="w-full h-px bg-slate-200 dark:bg-white/[0.06] my-3" />

      {/* Footer Row */}
      <div className="flex justify-between items-center text-xs">
        <div className="text-left">
          <span className="text-[8.5px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-extrabold block">
            {resolvedFooterLabel}
          </span>
          <span className="font-mono font-black text-slate-900 dark:text-slate-100 text-[13px] tracking-tight">
            {amountText}
          </span>
        </div>
      </div>

    </div>
  );
});

// ---------------------------------------------------------
// MAIN EXPORTED DEDUCTIONS WORKSPACE
// ---------------------------------------------------------

interface DeductionCardProps {
  onContinue?: () => void;
  onBack?: () => void;
}

type SubStage = '3A' | '3B' | '3C';

export const DeductionCard: React.FC<DeductionCardProps> = React.memo(({ onContinue }) => {
  const [subStage, setSubStage] = React.useState<SubStage>('3A');
  const [expandedAccordion, setExpandedAccordion] = React.useState<string | null>('80C');

  const handleContinueTo3C = React.useCallback(() => {
    setSubStage('3C');
  }, []);

  // Load centralized states & actions from Zustand store
  const confirmedDeductions = useTaxStore((state) => state.confirmedDeductions);
  const updateDeduction = useTaxStore((state) => state.updateDeduction);
  const isExtracting = useTaxStore((state) => state.isExtracting);
  const incomeProfile = useTaxStore((state) => state.incomeProfile);
  const uploadedFiles = useTaxStore((state) => state.uploadedFiles) || [];
  const setIsFloatingAIChatOpen = useTaxStore((s) => s.setIsFloatingAIChatOpen);

  // Calculate dynamic outputs
  const taxDataForCalc = React.useMemo(
    () => buildTaxData(incomeProfile, confirmedDeductions),
    [incomeProfile, confirmedDeductions]
  );

  const calculation = React.useMemo(() => {
    return calculateTax(taxDataForCalc);
  }, [taxDataForCalc]);

  const oldTax = calculation.oldRegime.totalTaxPayable;
  const newTax = calculation.newRegime.totalTaxPayable;
  const isTie = oldTax === newTax;
  const recommendedRegime = calculation.recommendedRegime || 'NEW';

  const val80C = confirmedDeductions?.['80C'] || 0;
  const val80D = confirmedDeductions?.['80D'] || 0;
  const valHRA = confirmedDeductions?.['HRA exemption'] || confirmedDeductions?.hraExemption || 0;
  const valNPS = confirmedDeductions?.['80CCD(1B)'] || 0;
  const val80CCD2 = confirmedDeductions?.['80CCD(2)'] || 0;
  const val80CCH = confirmedDeductions?.['80CCH'] || 0;
  const valSection24bLetOut = confirmedDeductions?.['section24bLetOut'] || 0;

  // Limits
  const LIMIT_80C = 150000;
  const LIMIT_80D = 75000;
  const LIMIT_HRA = 300000;
  const LIMIT_24B_LETOUT = 200000;

  const grossSalary = incomeProfile?.grossSalary || 0;
  const totalClaimed = val80C + val80D + valHRA + valNPS + val80CCD2 + valSection24bLetOut + val80CCH;
  const stdDeduction = grossSalary > 0 ? Math.min(grossSalary, recommendedRegime === 'NEW' ? 75000 : 50000) : 0;
  const claimedCount =
    (stdDeduction > 0 ? 1 : 0) +
    (val80C > 0 ? 1 : 0) +
    (val80D > 0 ? 1 : 0) +
    (valHRA > 0 ? 1 : 0) +
    (valNPS > 0 ? 1 : 0) +
    (val80CCD2 > 0 ? 1 : 0) +
    (val80CCH > 0 ? 1 : 0) +
    (valSection24bLetOut > 0 ? 1 : 0);

  // Tax this claim actually removes in the recommended regime: zero when a rebate already clears the tax.
  const savedBy = (...keys: string[]) => {
    const without = calculateTax(
      buildTaxData(incomeProfile, { ...confirmedDeductions, ...Object.fromEntries(keys.map((key) => [key, 0])) })
    );
    return recommendedRegime === 'OLD'
      ? without.oldRegime.totalTaxPayable - oldTax
      : without.newRegime.totalTaxPayable - newTax;
  };

  const handleSliderChange = React.useCallback((key: any, maxLimit: number, valStr: string) => {
    const val = Math.min(maxLimit, Math.max(0, parseInt(valStr.replace(/,/g, '')) || 0));
    updateDeduction(key, val);
  }, [updateDeduction]);

  const handleSliderKeyDown = React.useCallback((key: any, limit: number, step: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    const val = confirmedDeductions?.[key] || 0;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      updateDeduction(key, Math.min(limit, val + step));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      updateDeduction(key, Math.max(0, val - step));
    }
  }, [confirmedDeductions, updateDeduction]);

  const setDeductionPreset = React.useCallback((key: any, value: number) => {
    updateDeduction(key, value);
  }, [updateDeduction]);

  if (isExtracting) {
    return (
      <div className="bg-white dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-3xl p-8 text-slate-700 dark:text-slate-200 h-96 flex flex-col justify-center items-center space-y-4 animate-pulse">
        <Sparkles className="h-8 w-8 text-blue-500 animate-spin" />
        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 animate-pulse">Reading figures and calculating tax...</span>
      </div>
    );
  }

  return (
    <div className="w-full text-slate-800 dark:text-slate-100 font-sans max-w-[1200px] mx-auto py-4">
      <AnimatePresence mode="wait">
        {/* PAGE 3A: Deduction Summary & Regime Comparison */}
        {subStage === '3A' && (
          <motion.div
            key="3a"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-6"
          >
            {/* Savings Hero Section */}
            <SavingsHero 
              savings={calculation.savings} 
              recommendedRegime={recommendedRegime}
              isTie={isTie}
              eligibleCount={claimedCount}
              docCount={uploadedFiles.length}
            />

            {/* Summary Checklist */}
            <div className="bg-slate-50 dark:bg-[#0E1527]/50 border border-slate-200 dark:border-white/[0.04] p-4.5 rounded-2xl max-w-[1200px] mx-auto text-left space-y-2">
              <span className="text-[9px] font-bold text-slate-550 dark:text-slate-550 uppercase tracking-widest block mb-1">Calculation Summary</span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-slate-700 dark:text-slate-300">
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{grossSalary > 0 ? `Salary income entered: ${formatINR(grossSalary)}.` : 'No salary income entered.'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{totalClaimed > 0 ? `Additional deductions claimed: ${formatINR(totalClaimed)}.` : 'No additional deductions claimed.'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{uploadedFiles.length === 0 ? 'No documents uploaded.' : `${uploadedFiles.length} ${uploadedFiles.length === 1 ? 'document' : 'documents'} uploaded.`}</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{isTie ? `Both tax regimes result in ${formatINR(newTax)}.` : `The ${recommendedRegime === 'NEW' ? 'New' : 'Old'} Regime produces the lower tax.`}</span>
                </div>
              </div>
            </div>

            {/* Section Header */}
            <div className="space-y-1 text-left max-w-[1200px] mx-auto pt-2">
              <h2 className="text-[20px] md:text-[22px] font-bold text-slate-900 dark:text-slate-100 tracking-tight">Deductions & Tax Regimes</h2>
              <p className="text-[12.5px] text-slate-500 dark:text-slate-400 font-medium">
                Summary of your entered deductions and calculated tax under both regimes.
              </p>
            </div>

            {/* Deduction & Regime Cards Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-[1200px] mx-auto">
              
              {/* Card 1: Standard Deduction */}
              <RecommendationCard
                title="Standard Deduction"
                badge={stdDeduction > 0 ? 'Applied Automatically' : 'Not Applied'}
                amountText={formatINR(stdDeduction)}
                whyExplanation={
                  stdDeduction > 0
                    ? `Standard deduction of ${formatINR(stdDeduction)} applies to salary income under Section 16(ia) (${recommendedRegime === 'NEW' ? 'New Regime' : 'Old Regime'}).`
                    : 'No salary income is entered, so no standard deduction applies.'
                }
                isPrimary={true}
                type="STANDARD"
              />

              {/* Card 2: Section 80C */}
              <RecommendationCard
                title="Section 80C Exemption"
                badge={val80C > 0 ? 'Claimed' : 'Not Claimed'}
                amountText={formatINR(val80C)}
                whyExplanation={
                  val80C > 0
                    ? `${formatINR(val80C)} is currently entered for Section 80C deductions (Provident Fund, ELSS, insurance).`
                    : 'No Section 80C deduction (Provident Fund, ELSS, insurance) is currently claimed.'
                }
                type="80C"
              />

              {/* Card 3: Corporate NPS Exemption */}
              <RecommendationCard
                title="Corporate NPS (80CCD(2))"
                badge={val80CCD2 > 0 ? 'Claimed' : 'Not Claimed'}
                amountText={val80CCD2 > 0 ? `Save ${formatINR(savedBy('80CCD(2)'))}` : 'Not claimed'}
                footerLabel={val80CCD2 > 0 ? 'Estimated Saving' : 'Employer NPS'}
                whyExplanation={
                  val80CCD2 > 0
                    ? `Employer NPS contribution of ${formatINR(val80CCD2)} is claimed under Section 80CCD(2).`
                    : 'No employer NPS contribution under Section 80CCD(2) is claimed.'
                }
                type="NPS"
              />

              {/* Card 4: Tax Regime Comparison */}
              <RecommendationCard
                title={isTie ? 'Tax Regime Comparison' : recommendedRegime === 'NEW' ? 'New Tax Regime' : 'Old Tax Regime'}
                badge={isTie ? 'Same Tax' : 'Lower Tax'}
                amountText={isTie ? formatINR(0) : formatINR(calculation.savings)}
                footerLabel={isTie ? 'Tax Difference' : 'Tax Savings'}
                whyExplanation={
                  isTie
                    ? `Both the Old Regime and New Regime give the same tax of ${formatINR(newTax)}.`
                    : recommendedRegime === 'NEW'
                      ? `The New Regime gives ${formatINR(calculation.savings)} lower tax (${formatINR(newTax)} vs ${formatINR(oldTax)} under the Old Regime).`
                      : `The Old Regime gives ${formatINR(calculation.savings)} lower tax (${formatINR(oldTax)} vs ${formatINR(newTax)} under the New Regime).`
                }
                type="REGIME"
                oldValue={formatINR(oldTax)}
                newValue={formatINR(newTax)}
                winnerText={isTie ? 'Same tax' : recommendedRegime === 'NEW' ? 'New Regime' : 'Old Regime'}
              />

            </div>

            {/* Bottom Actions */}
            <div className="pt-8 border-t border-slate-800/60 flex flex-col sm:flex-row items-center justify-between gap-4 max-w-[1200px] mx-auto">
              {/* Left Action */}
              <button
                onClick={() => setIsFloatingAIChatOpen(true)}
                className="h-11 px-5 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/[0.02] text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all flex items-center gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-450"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-500" />
                <span>Questions? Ask AI</span>
              </button>
              
              <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
                {/* Middle Action */}
                <button
                  onClick={() => setSubStage('3B')}
                  className="h-11 px-5 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/[0.02] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all w-full sm:w-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-450"
                >
                  Need changes? Edit Deductions
                </button>
                
                {/* Right Action */}
                <button
                  onClick={handleContinueTo3C}
                  className="h-11 px-6 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all flex items-center justify-center gap-2 w-full sm:w-auto group shadow-lg shadow-blue-500/10 hover:shadow-blue-500/20 hover:-translate-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-450"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
                </button>
              </div>
            </div>
          </motion.div>
        )}

        {/* PAGE 3B: Manual Deduction Planner */}
        {subStage === '3B' && (
          <motion.div
            key="3b"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start text-left"
          >
            {/* Accordion Interface Column (8 cols) */}
            <div className="lg:col-span-8 space-y-6">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Interactive Exemption Planner</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed font-medium">
                  Adjust any deduction values below to recalculate your tax. Only one category is expanded at a time.
                </p>
              </div>

              <div className="border border-slate-200 dark:border-white/[0.04] rounded-2xl overflow-hidden bg-white dark:bg-slate-900/10 backdrop-blur-md shadow-sm">
                
                {/* Accordion Item: Section 80C */}
                <div className="border-b border-slate-200 dark:border-white/[0.04]">
                  <button
                    onClick={() => setExpandedAccordion(expandedAccordion === '80C' ? null : '80C')}
                    className="w-full py-4.5 px-5 flex items-center justify-between font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.01] transition-all text-xs uppercase tracking-wider"
                  >
                    <span>Section 80C (Provident Fund, ELSS, Insurance)</span>
                    <div className="flex items-center gap-3">
                      <span className="text-slate-500 dark:text-slate-400 font-mono font-medium tracking-normal text-[11px] normal-case">{formatINR(val80C)}</span>
                      {expandedAccordion === '80C' ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
                    </div>
                  </button>

                  <AnimatePresence initial={false}>
                    {expandedAccordion === '80C' && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: 'easeInOut' }}
                        className="overflow-hidden"
                      >
                        <div className="p-6 bg-slate-50/50 dark:bg-[#070A0F] space-y-5 border-t border-slate-200 dark:border-white/[0.02] text-xs">
                          {/* 1. Current Claimed Amount */}
                          <div className="flex justify-between items-center bg-white dark:bg-white/[0.01] p-3 rounded-lg border border-slate-200 dark:border-white/[0.02]">
                            <span className="text-slate-600 dark:text-slate-400 font-semibold">Current Claimed Amount</span>
                            <span className="font-mono text-slate-900 dark:text-slate-200 font-extrabold">{formatINR(val80C)}</span>
                          </div>

                          {/* 2. Remaining Eligible Amount */}
                          <div className="flex justify-between items-center bg-white dark:bg-white/[0.01] p-3 rounded-lg border border-slate-200 dark:border-white/[0.02]">
                            <span className="text-slate-600 dark:text-slate-400 font-semibold">Remaining Eligible Amount</span>
                            <span className="font-mono text-slate-900 dark:text-slate-200 font-extrabold">{formatINR(Math.max(0, LIMIT_80C - val80C))}</span>
                          </div>

                          {/* 3. Live Savings */}
                          <div className="flex justify-between items-center bg-emerald-500/5 dark:bg-emerald-500/[0.02] p-3 rounded-lg border border-emerald-500/20 dark:border-emerald-500/10">
                            <span className="text-emerald-600 dark:text-emerald-450 font-bold">Live Section Savings</span>
                            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-black">
                              <AnimatedCounter value={savedBy('80C')} />
                            </span>
                          </div>

                          {/* 4. Slider */}
                          <div className="space-y-2 bg-white dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.03] p-4.5 rounded-xl">
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">Adjust Claim amount</span>
                              <div className="relative w-32 shrink-0">
                                <span className="absolute left-2.5 top-1.5 text-slate-400 dark:text-slate-550 text-[10px] font-bold">₹</span>
                                <input
                                  aria-label="Adjust 80C deduction amount"
                                  type="text"
                                  inputMode="numeric"
                                  value={val80C || ''}
                                  onChange={(e) => handleSliderChange('80C', LIMIT_80C, e.target.value)}
                                  placeholder="0"
                                  className="w-full pl-5 pr-2.5 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/[0.06] rounded-lg text-xs font-mono font-extrabold text-right text-slate-900 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                />
                              </div>
                            </div>

                            <div className="flex items-center gap-3 relative">
                              <button 
                                type="button"
                                onClick={() => setDeductionPreset('80C', Math.max(0, val80C - 5000))}
                                className="p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-350 rounded-md transition-colors cursor-pointer"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              
                              <div className="flex-1 relative flex items-center">
                                <input
                                  id="range-80c"
                                  type="range"
                                  min="0"
                                  max={LIMIT_80C}
                                  step="5000"
                                  value={val80C}
                                  onChange={(e) => handleSliderChange('80C', LIMIT_80C, e.target.value)}
                                  onKeyDown={(e) => handleSliderKeyDown('80C', LIMIT_80C, 5000, e)}
                                  className="w-full accent-emerald-500 h-1.5 bg-slate-200 dark:bg-slate-850 rounded-lg appearance-none cursor-pointer border border-slate-300 dark:border-white/[0.04]"
                                />
                                <div className="absolute right-0 w-2 h-2 rounded-full bg-emerald-500 pointer-events-none shadow" title="Recommended Limit" />
                              </div>

                              <button 
                                type="button"
                                onClick={() => setDeductionPreset('80C', Math.min(LIMIT_80C, val80C + 5000))}
                                className="p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-350 rounded-md transition-colors cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="flex justify-between text-[9px] text-slate-500 font-mono font-semibold pt-1">
                              <span>₹0</span>
                              <span>₹75K (50%)</span>
                              <span>{formatINR(LIMIT_80C)} Limit</span>
                            </div>
                          </div>

                          {/* 5. Suggestions (Action-oriented chips) */}
                          <div className="space-y-1.5">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold tracking-wider block">Quick Actions</span>
                            <div className="flex flex-wrap gap-2">
                              <button
                                onClick={() => setDeductionPreset('80C', Math.min(LIMIT_80C, val80C + 25000))}
                                className="px-3 py-1.5 text-[10px] font-bold bg-white hover:bg-slate-50 dark:bg-[#0E131B] dark:hover:bg-slate-800 border border-slate-200 dark:border-white/[0.04] rounded-lg text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
                              >
                                Add ₹25,000
                              </button>
                              <button
                                onClick={() => setDeductionPreset('80C', LIMIT_80C)}
                                className="px-3 py-1.5 text-[10px] font-bold bg-white hover:bg-slate-50 dark:bg-[#0E131B] dark:hover:bg-slate-800 border border-slate-200 dark:border-white/[0.04] rounded-lg text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
                              >
                                Set to Max ({formatINR(LIMIT_80C)})
                              </button>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Accordion Item: Section 80D */}
                <div className="border-b border-slate-200 dark:border-white/[0.04]">
                  <button
                    onClick={() => setExpandedAccordion(expandedAccordion === '80D' ? null : '80D')}
                    className="w-full py-4.5 px-5 flex items-center justify-between font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-55/50 dark:hover:bg-white/[0.01] transition-all text-xs uppercase tracking-wider"
                  >
                    <span>Section 80D (Medical Insurance Premium)</span>
                    <div className="flex items-center gap-3">
                      <span className="text-slate-500 dark:text-slate-400 font-mono font-medium tracking-normal text-[11px] normal-case">{formatINR(val80D)}</span>
                      {expandedAccordion === '80D' ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
                    </div>
                  </button>

                  <AnimatePresence initial={false}>
                    {expandedAccordion === '80D' && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: 'easeInOut' }}
                        className="overflow-hidden"
                      >
                        <div className="p-6 bg-slate-50/50 dark:bg-[#070A0F] space-y-5 border-t border-slate-200 dark:border-white/[0.02] text-xs">
                          {/* 1. Current Claimed Amount */}
                          <div className="flex justify-between items-center bg-white dark:bg-white/[0.01] p-3 rounded-lg border border-slate-200 dark:border-white/[0.02]">
                            <span className="text-slate-600 dark:text-slate-400 font-semibold">Current Claimed Amount</span>
                            <span className="font-mono text-slate-900 dark:text-slate-200 font-extrabold">{formatINR(val80D)}</span>
                          </div>

                          {/* 2. Remaining Eligible Amount */}
                          <div className="flex justify-between items-center bg-white dark:bg-white/[0.01] p-3 rounded-lg border border-slate-200 dark:border-white/[0.02]">
                            <span className="text-slate-600 dark:text-slate-400 font-semibold">Remaining Eligible Amount</span>
                            <span className="font-mono text-slate-900 dark:text-slate-200 font-extrabold">{formatINR(Math.max(0, LIMIT_80D - val80D))}</span>
                          </div>

                          {/* 3. Live Savings */}
                          <div className="flex justify-between items-center bg-emerald-500/5 dark:bg-emerald-500/[0.02] p-3 rounded-lg border border-emerald-500/20 dark:border-emerald-500/10">
                            <span className="text-emerald-600 dark:text-emerald-500 font-bold">Live Section Savings</span>
                            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-black">
                              <AnimatedCounter value={savedBy('80D')} />
                            </span>
                          </div>

                          {/* 4. Slider */}
                          <div className="space-y-2 bg-white dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.03] p-4.5 rounded-xl">
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">Adjust Claim amount</span>
                              <div className="relative w-32 shrink-0">
                                <span className="absolute left-2.5 top-1.5 text-slate-400 dark:text-slate-550 text-[10px] font-bold">₹</span>
                                <input
                                  aria-label="Adjust 80D deduction amount"
                                  type="text"
                                  inputMode="numeric"
                                  value={val80D || ''}
                                  onChange={(e) => handleSliderChange('80D', LIMIT_80D, e.target.value)}
                                  placeholder="0"
                                  className="w-full pl-5 pr-2.5 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/[0.06] rounded-lg text-xs font-mono font-extrabold text-right text-slate-900 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                />
                              </div>
                            </div>

                            <div className="flex items-center gap-3 relative">
                              <button 
                                type="button"
                                onClick={() => setDeductionPreset('80D', Math.max(0, val80D - 2500))}
                                className="p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-350 rounded-md transition-colors cursor-pointer"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              
                              <div className="flex-1 relative flex items-center">
                                <input
                                  id="range-80d"
                                  type="range"
                                  min="0"
                                  max={LIMIT_80D}
                                  step="2500"
                                  value={val80D}
                                  onChange={(e) => handleSliderChange('80D', LIMIT_80D, e.target.value)}
                                  onKeyDown={(e) => handleSliderKeyDown('80D', LIMIT_80D, 2500, e)}
                                  className="w-full accent-emerald-500 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer border border-slate-300 dark:border-white/[0.04]"
                                />
                                <div className="absolute right-0 w-2 h-2 rounded-full bg-emerald-500 pointer-events-none shadow" title="Recommended Limit" />
                              </div>

                              <button 
                                type="button"
                                onClick={() => setDeductionPreset('80D', Math.min(LIMIT_80D, val80D + 2500))}
                                className="p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-350 rounded-md transition-colors cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="flex justify-between text-[9px] text-slate-500 font-mono font-semibold pt-1">
                              <span>₹0</span>
                              <span>₹25K (Self/Family)</span>
                              <span>{formatINR(LIMIT_80D)} Limit</span>
                            </div>
                          </div>

                          {/* 5. Suggestions */}
                          <div className="space-y-1.5">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold tracking-wider block">Quick Actions</span>
                            <div className="flex flex-wrap gap-2">
                              <button
                                onClick={() => setDeductionPreset('80D', Math.min(LIMIT_80D, val80D + 25000))}
                                className="px-3 py-1.5 text-[10px] font-bold bg-white hover:bg-slate-50 dark:bg-[#0E131B] dark:hover:bg-slate-800 border border-slate-200 dark:border-white/[0.04] rounded-lg text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
                              >
                                Add ₹25,000
                              </button>
                              <button
                                onClick={() => setDeductionPreset('80D', Math.min(LIMIT_80D, val80D + 5000))}
                                className="px-3 py-1.5 text-[10px] font-bold bg-white hover:bg-slate-50 dark:bg-[#0E131B] dark:hover:bg-slate-800 border border-slate-200 dark:border-white/[0.04] rounded-lg text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
                              >
                                Add ₹5,000
                              </button>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Accordion Item: HRA Exemption */}
                <div className="border-b border-slate-200 dark:border-white/[0.04]">
                  <button
                    onClick={() => setExpandedAccordion(expandedAccordion === 'HRA' ? null : 'HRA')}
                    className="w-full py-4.5 px-5 flex items-center justify-between font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-55/50 dark:hover:bg-white/[0.01] transition-all text-xs uppercase tracking-wider"
                  >
                    <span>HRA (House Rent Exemption)</span>
                    <div className="flex items-center gap-3">
                      <span className="text-slate-500 dark:text-slate-400 font-mono font-medium tracking-normal text-[11px] normal-case">{formatINR(valHRA)}</span>
                      {expandedAccordion === 'HRA' ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
                    </div>
                  </button>

                  <AnimatePresence initial={false}>
                    {expandedAccordion === 'HRA' && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: 'easeInOut' }}
                        className="overflow-hidden"
                      >
                        <div className="p-6 bg-slate-50/50 dark:bg-[#070A0F] space-y-5 border-t border-slate-200 dark:border-white/[0.02] text-xs">
                          {/* 1. Current Claimed Amount */}
                          <div className="flex justify-between items-center bg-white dark:bg-white/[0.01] p-3 rounded-lg border border-slate-200 dark:border-white/[0.02]">
                            <span className="text-slate-600 dark:text-slate-400 font-semibold">Current Claimed Amount</span>
                            <span className="font-mono text-slate-900 dark:text-slate-200 font-extrabold">{formatINR(valHRA)}</span>
                          </div>

                          {/* 2. Remaining Eligible Amount */}
                          <div className="flex justify-between items-center bg-white dark:bg-white/[0.01] p-3 rounded-lg border border-slate-200 dark:border-white/[0.02]">
                            <span className="text-slate-600 dark:text-slate-400 font-semibold">Remaining Eligible Amount</span>
                            <span className="font-mono text-slate-900 dark:text-slate-200 font-extrabold">{formatINR(Math.max(0, LIMIT_HRA - valHRA))}</span>
                          </div>

                          {/* 3. Live Savings */}
                          <div className="flex justify-between items-center bg-emerald-500/5 dark:bg-emerald-500/[0.02] p-3 rounded-lg border border-emerald-500/20 dark:border-emerald-500/10">
                            <span className="text-emerald-600 dark:text-emerald-450 font-bold">Live Section Savings</span>
                            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-black">
                              <AnimatedCounter value={savedBy('HRA exemption', 'hraExemption')} />
                            </span>
                          </div>

                          {/* 4. Slider */}
                          <div className="space-y-2 bg-white dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.03] p-4.5 rounded-xl">
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">Adjust Claim amount</span>
                              <div className="relative w-32 shrink-0">
                                <span className="absolute left-2.5 top-1.5 text-slate-400 dark:text-slate-500 text-[10px] font-bold">₹</span>
                                <input
                                  aria-label="Adjust HRA deduction amount"
                                  type="text"
                                  inputMode="numeric"
                                  value={valHRA || ''}
                                  onChange={(e) => handleSliderChange('HRA exemption', LIMIT_HRA, e.target.value)}
                                  placeholder="0"
                                  className="w-full pl-5 pr-2.5 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/[0.06] rounded-lg text-xs font-mono font-extrabold text-right text-slate-900 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                />
                              </div>
                            </div>

                            <div className="flex items-center gap-3 relative">
                              <button 
                                type="button"
                                onClick={() => setDeductionPreset('HRA exemption', Math.max(0, valHRA - 10000))}
                                className="p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 rounded-md transition-colors cursor-pointer"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              
                              <div className="flex-1 relative flex items-center">
                                <input
                                  id="range-hra"
                                  type="range"
                                  min="0"
                                  max={LIMIT_HRA}
                                  step="5000"
                                  value={valHRA}
                                  onChange={(e) => handleSliderChange('HRA exemption', LIMIT_HRA, e.target.value)}
                                  onKeyDown={(e) => handleSliderKeyDown('HRA exemption', LIMIT_HRA, 5000, e)}
                                  className="w-full accent-emerald-500 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer border border-slate-300 dark:border-white/[0.04]"
                                />
                                <div className="absolute right-0 w-2 h-2 rounded-full bg-emerald-500 pointer-events-none shadow" title="Recommended Limit" />
                              </div>

                              <button 
                                type="button"
                                onClick={() => setDeductionPreset('HRA exemption', Math.min(LIMIT_HRA, valHRA + 10000))}
                                className="p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 rounded-md transition-colors cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="flex justify-between text-[9px] text-slate-500 font-mono font-semibold pt-1">
                              <span>₹0</span>
                              <span>₹1.5L</span>
                              <span>{formatINR(LIMIT_HRA)} Limit</span>
                            </div>
                          </div>

                          {/* 5. Suggestions */}
                          <div className="space-y-1.5">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold tracking-wider block">Quick Actions</span>
                            <div className="flex flex-wrap gap-2">
                              <button
                                onClick={() => setDeductionPreset('HRA exemption', 180000)}
                                className="px-3 py-1.5 text-[10px] font-bold bg-white hover:bg-slate-50 dark:bg-[#0E131B] dark:hover:bg-slate-800 border border-slate-200 dark:border-white/[0.04] rounded-lg text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
                              >
                                Set to ₹1,80,000
                              </button>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Accordion Item: Housing Loan Exemption */}
                <div className="border-b border-slate-200 dark:border-white/[0.04]">
                  <button
                    onClick={() => setExpandedAccordion(expandedAccordion === '24B' ? null : '24B')}
                    className="w-full py-4.5 px-5 flex items-center justify-between font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-55/50 dark:hover:bg-white/[0.01] transition-all text-xs uppercase tracking-wider"
                  >
                    <span>Housing Loan Interest Exemption (Section 24b)</span>
                    <div className="flex items-center gap-3">
                      <span className="text-slate-500 dark:text-slate-400 font-mono font-medium tracking-normal text-[11px] normal-case">{formatINR(valSection24bLetOut)}</span>
                      {expandedAccordion === '24B' ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
                    </div>
                  </button>

                  <AnimatePresence initial={false}>
                    {expandedAccordion === '24B' && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: 'easeInOut' }}
                        className="overflow-hidden"
                      >
                        <div className="p-6 bg-slate-50/50 dark:bg-[#070A0F] space-y-5 border-t border-slate-200 dark:border-white/[0.02] text-xs">
                          {/* 1. Current Claimed Amount */}
                          <div className="flex justify-between items-center bg-white dark:bg-white/[0.01] p-3 rounded-lg border border-slate-200 dark:border-white/[0.02]">
                            <span className="text-slate-600 dark:text-slate-400 font-semibold">Current Claimed Amount</span>
                            <span className="font-mono text-slate-900 dark:text-slate-200 font-extrabold">{formatINR(valSection24bLetOut)}</span>
                          </div>

                          {/* 2. Remaining Eligible Amount */}
                          <div className="flex justify-between items-center bg-white dark:bg-white/[0.01] p-3 rounded-lg border border-slate-200 dark:border-white/[0.02]">
                            <span className="text-slate-600 dark:text-slate-400 font-semibold">Remaining Eligible Amount</span>
                            <span className="font-mono text-slate-900 dark:text-slate-200 font-extrabold">{formatINR(Math.max(0, LIMIT_24B_LETOUT - valSection24bLetOut))}</span>
                          </div>

                          {/* 3. Live Savings */}
                          <div className="flex justify-between items-center bg-emerald-500/5 dark:bg-emerald-500/[0.02] p-3 rounded-lg border border-emerald-500/20 dark:border-emerald-500/10">
                            <span className="text-emerald-600 dark:text-emerald-450 font-bold">Live Section Savings</span>
                            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-black">
                              <AnimatedCounter value={savedBy('section24bLetOut')} />
                            </span>
                          </div>

                          {/* 4. Slider */}
                          <div className="space-y-2 bg-white dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.03] p-4.5 rounded-xl">
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">Adjust Claim amount</span>
                              <div className="relative w-32 shrink-0">
                                <span className="absolute left-2.5 top-1.5 text-slate-400 dark:text-slate-500 text-[10px] font-bold">₹</span>
                                <input
                                  aria-label="Adjust Housing Loan deduction amount"
                                  type="text"
                                  inputMode="numeric"
                                  value={valSection24bLetOut || ''}
                                  onChange={(e) => handleSliderChange('section24bLetOut', LIMIT_24B_LETOUT, e.target.value)}
                                  placeholder="0"
                                  className="w-full pl-5 pr-2.5 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/[0.06] rounded-lg text-xs font-mono font-extrabold text-right text-slate-900 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
                                />
                              </div>
                            </div>

                            <div className="flex items-center gap-3 relative">
                              <button 
                                type="button"
                                onClick={() => setDeductionPreset('section24bLetOut', Math.max(0, valSection24bLetOut - 10000))}
                                className="p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 rounded-md transition-colors cursor-pointer"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              
                              <div className="flex-1 relative flex items-center">
                                <input
                                  id="range-24b"
                                  type="range"
                                  min="0"
                                  max={LIMIT_24B_LETOUT}
                                  step="10000"
                                  value={valSection24bLetOut}
                                  onChange={(e) => handleSliderChange('section24bLetOut', LIMIT_24B_LETOUT, e.target.value)}
                                  onKeyDown={(e) => handleSliderKeyDown('section24bLetOut', LIMIT_24B_LETOUT, 10000, e)}
                                  className="w-full accent-emerald-500 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer border border-slate-300 dark:border-white/[0.04]"
                                />
                                <div className="absolute right-0 w-2 h-2 rounded-full bg-emerald-500 pointer-events-none shadow" title="Recommended Limit" />
                              </div>

                              <button 
                                type="button"
                                onClick={() => setDeductionPreset('section24bLetOut', Math.min(LIMIT_24B_LETOUT, valSection24bLetOut + 10000))}
                                className="p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 rounded-md transition-colors cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="flex justify-between text-[9px] text-slate-500 font-mono font-semibold pt-1">
                              <span>₹0</span>
                              <span>₹1L</span>
                              <span>{formatINR(LIMIT_24B_LETOUT)} Limit</span>
                            </div>
                          </div>

                          {/* 5. Suggestions */}
                          <div className="space-y-1.5">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold tracking-wider block">Quick Actions</span>
                            <div className="flex flex-wrap gap-2">
                              <button
                                onClick={() => setDeductionPreset('section24bLetOut', LIMIT_24B_LETOUT)}
                                className="px-3 py-1.5 text-[10px] font-bold bg-white hover:bg-slate-50 dark:bg-[#0E131B] dark:hover:bg-slate-800 border border-slate-200 dark:border-white/[0.04] rounded-lg text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
                              >
                                Set to Max ({formatINR(LIMIT_24B_LETOUT)})
                              </button>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

              </div>
            </div>

            {/* Desktop Sticky Summary Panel (4 cols) */}
            <div className="lg:col-span-4 lg:sticky lg:top-6 space-y-6">
              <div className="bg-white/75 dark:bg-slate-900/35 border border-slate-200/60 dark:border-white/[0.04] rounded-3xl p-6 backdrop-blur-md shadow-[0_12px_32px_rgba(0,0,0,0.03)] space-y-6 text-left">
                <span className="text-[10px] font-bold text-slate-800 dark:text-slate-200 uppercase tracking-widest block border-b border-slate-200/50 dark:border-white/[0.02] pb-3">Exemption Summary</span>
                
                <div className="space-y-4 border-b border-slate-200/50 dark:border-white/[0.04] pb-4">
                  <div>
                    <span className="text-[9px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-extrabold block">Claimed Amount</span>
                    <span className="text-base font-extrabold text-slate-800 dark:text-slate-200 font-mono">
                      <AnimatedCounter value={totalClaimed} />
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-extrabold block">Remaining Eligibility</span>
                    <span className="text-base font-extrabold text-blue-600 dark:text-blue-400 font-mono">
                      <AnimatedCounter value={Math.max(0, LIMIT_80C - val80C + LIMIT_80D - val80D + LIMIT_HRA - valHRA)} />
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-extrabold block">Estimated Savings</span>
                    <span className="text-base font-extrabold text-emerald-600 dark:text-emerald-450 font-mono">
                      <AnimatedCounter value={calculation.savings} />
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-extrabold block">Selected Regime</span>
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      {isTie ? 'Same tax in both regimes' : recommendedRegime === 'NEW' ? 'New Tax Slabs' : 'Old Tax Slabs'}
                    </span>
                  </div>
                </div>

                {/* Completion Checklist (80C Complete, HRA Pending etc.) */}
                <div className="space-y-2.5">
                  <span className="text-[9px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-extrabold block">Exemption Milestones</span>
                  <div className="space-y-2 text-xs font-medium text-slate-600 dark:text-slate-400">
                    <div className="flex items-center gap-2">
                      {val80C >= LIMIT_80C ? (
                        <CheckCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-450" />
                      ) : (
                        <div className="h-3.5 w-3.5 rounded-full border border-slate-300 dark:border-slate-750 flex items-center justify-center text-[8px] font-bold">○</div>
                      )}
                      <span className={val80C >= LIMIT_80C ? 'text-emerald-600 dark:text-emerald-450 font-bold' : ''}>80C {val80C >= LIMIT_80C ? 'Complete' : 'Pending'}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      {val80D >= 25000 ? (
                        <CheckCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-450" />
                      ) : (
                        <div className="h-3.5 w-3.5 rounded-full border border-slate-300 dark:border-slate-750 flex items-center justify-center text-[8px] font-bold">○</div>
                      )}
                      <span className={val80D >= 25000 ? 'text-emerald-600 dark:text-emerald-450 font-bold' : ''}>80D {val80D >= 25000 ? 'Complete' : 'Pending'}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      {valHRA > 0 ? (
                        <CheckCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-450" />
                      ) : (
                        <div className="h-3.5 w-3.5 rounded-full border border-slate-300 dark:border-slate-750 flex items-center justify-center text-[8px] font-bold">○</div>
                      )}
                      <span className={valHRA > 0 ? 'text-emerald-600 dark:text-emerald-450 font-bold' : ''}>HRA {valHRA > 0 ? 'Complete' : 'Pending'}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      {valNPS > 0 || val80CCD2 > 0 ? (
                        <CheckCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-450" />
                      ) : (
                        <div className="h-3.5 w-3.5 rounded-full border border-slate-300 dark:border-slate-750 flex items-center justify-center text-[8px] font-bold text-slate-405">○</div>
                      )}
                      <span className={valNPS > 0 || val80CCD2 > 0 ? 'text-emerald-600 dark:text-emerald-450 font-bold' : 'text-slate-500'}>
                        NPS {valNPS > 0 || val80CCD2 > 0 ? 'Claimed' : 'Optional'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-white/[0.02]">
                  <button
                    onClick={() => setSubStage('3C')}
                    className="w-full h-11 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl cursor-pointer transition-all active:scale-95 text-center flex items-center justify-center gap-1.5"
                  >
                    <span>Review Final Plan</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => setSubStage('3A')}
                    className="w-full h-11 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/[0.02] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white font-bold text-xs uppercase tracking-wider rounded-xl cursor-pointer transition-all active:scale-95 text-center"
                  >
                    Cancel Manual Review
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {subStage === '3C' && (
          <motion.div
            key="3c"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-8 max-w-xl mx-auto"
          >
            {/* Completion Success Hero */}
            <div className="text-center space-y-3 pb-2">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-450 mb-2">
                <CheckCircle className="h-6 w-6" />
              </div>
              <h2 className="text-xl font-black text-slate-900 dark:text-slate-100">Everything looks good</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-sm mx-auto font-medium">
                Your deductions are ready to review.
              </p>
            </div>

            {/* Savings Card */}
            <div className="bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-3xl p-6 text-center space-y-1">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold tracking-widest block">Estimated Tax Savings</span>
              <span className="text-3xl font-black text-emerald-600 dark:text-emerald-400 tracking-tight block font-mono">
                {formatINR(calculation.savings)}
              </span>
            </div>

            {/* Deduction Summary Checklist */}
            <div className="bg-white/75 dark:bg-slate-900/35 border border-slate-200/60 dark:border-white/[0.04] rounded-3xl p-6 backdrop-blur-md shadow-[0_12px_32px_rgba(0,0,0,0.03)] space-y-4 text-left">
              <span className="text-[10px] font-bold text-slate-800 dark:text-slate-200 uppercase tracking-widest block border-b border-slate-200/50 dark:border-white/[0.02] pb-3">Final Ledger Breakdown</span>

              <div className="flex justify-between items-center py-2.5">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Standard Deduction</span>
                </div>
                <span className="text-xs font-bold text-slate-900 dark:text-slate-300 font-mono">
                  {formatINR(stdDeduction)}
                </span>
              </div>

              {val80C > 0 && (
                <div className="flex justify-between items-center py-2.5 border-t border-slate-200/50 dark:border-white/[0.02]">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Section 80C Exemption</span>
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-300 font-mono">{formatINR(val80C)}</span>
                </div>
              )}

              {val80D > 0 && (
                <div className="flex justify-between items-center py-2.5 border-t border-slate-200/50 dark:border-white/[0.02]">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Section 80D Exemption</span>
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-300 font-mono">{formatINR(val80D)}</span>
                </div>
              )}

              {valHRA > 0 && (
                <div className="flex justify-between items-center py-2.5 border-t border-slate-200/50 dark:border-white/[0.02]">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">HRA Exemption</span>
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-300 font-mono">{formatINR(valHRA)}</span>
                </div>
              )}

              {val80CCD2 > 0 && (
                <div className="flex justify-between items-center py-2.5 border-t border-slate-200/50 dark:border-white/[0.02]">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Employer NPS (80CCD(2))</span>
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-300 font-mono">{formatINR(val80CCD2)}</span>
                </div>
              )}

              {valNPS > 0 && (
                <div className="flex justify-between items-center py-2.5 border-t border-slate-200/50 dark:border-white/[0.02]">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Voluntary NPS (80CCD(1B))</span>
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-300 font-mono">{formatINR(valNPS)}</span>
                </div>
              )}

              {val80CCH > 0 && (
                <div className="flex justify-between items-center py-2.5 border-t border-slate-200/50 dark:border-white/[0.02]">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Section 80CCH Deduction</span>
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-300 font-mono">{formatINR(val80CCH)}</span>
                </div>
              )}

              {valSection24bLetOut > 0 && (
                <div className="flex justify-between items-center py-2.5 border-t border-slate-200/50 dark:border-white/[0.02]">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Housing Loan (Sec 24b)</span>
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-300 font-mono">{formatINR(valSection24bLetOut)}</span>
                </div>
              )}

            </div>

            {/* Bottom Actions */}
            <div className="pt-6 border-t border-slate-200 dark:border-slate-800/60 flex flex-col sm:flex-row items-center justify-between gap-4">
              <button
                onClick={() => setSubStage('3A')}
                className="h-12 px-6 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/[0.02] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all w-full sm:w-auto"
              >
                Back to Summary
              </button>

              <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
                <button
                  onClick={() => setSubStage('3B')}
                  className="h-12 px-6 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/[0.02] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all w-full sm:w-auto"
                >
                  Edit deductions
                </button>
                
                <button
                  onClick={onContinue}
                  className="h-12 px-6 bg-emerald-500 hover:bg-emerald-450 text-slate-950 text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all flex items-center justify-center gap-1.5 w-full sm:w-auto group font-extrabold"
                >
                  <ShieldCheck className="h-4 w-4 text-slate-950" />
                  <span>Continue to Review</span>
                </button>
              </div>
            </div>

          </motion.div>
        )}

      </AnimatePresence>
    </div>
  );
});

export default DeductionCard;
