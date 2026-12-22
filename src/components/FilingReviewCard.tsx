import React from 'react';
import { 
  CheckCircle2, 
  ChevronRight, 
  ChevronDown, 
  Lock, 
  ArrowRight,
  X,
  FileCheck2,
  AlertCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useTaxStore } from '../store/useTaxStore';
import { buildTaxData, calculateTax, formatINR } from '../utils/taxCalculator';
import RegimeComparison from './RegimeComparison';
import { useDialog } from '../hooks/useDialog';

// Animated Counter for dynamic savings figures
const AnimatedCounter: React.FC<{ value: number }> = React.memo(({ value }) => {
  const [displayValue, setDisplayValue] = React.useState(value);

  React.useEffect(() => {
    let start = displayValue;
    const end = value;
    if (start === end) return;
    const duration = 250;
    const startTime = performance.now();
    let animationFrameId: number;

    const updateCount = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const easeProgress = progress * (2 - progress);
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

// Checklist item row
interface ChecklistRowProps {
  label: string;
  valueText: string;
  explanation: string;
  isExpanded: boolean;
  onToggle: () => void;
  isWarning?: boolean;
}

const ChecklistRow: React.FC<ChecklistRowProps> = React.memo(({ 
  label, 
  valueText, 
  explanation, 
  isExpanded, 
  onToggle,
  isWarning = false
}) => {
  return (
    <div className="border-b border-slate-200 dark:border-white/[0.03] last:border-b-0 py-3 text-left">
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between py-2 text-xs md:text-sm font-semibold text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer select-none"
      >
        <div className="flex items-center gap-2">
          {isWarning ? (
            <AlertCircle className="h-4 w-4 text-amber-500 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-450 shrink-0" />
          )}
          <span>{label}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{valueText}</span>
          {isExpanded ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
        </div>
      </button>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="overflow-hidden"
          >
            <div className="mt-1 pb-3 pl-6 space-y-2">
              <span className="text-[10px] text-emerald-600 dark:text-emerald-450 uppercase font-bold tracking-wider block">Details</span>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.02] p-4 rounded-xl">
                {explanation}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

// Main Step 4 Component
interface FilingReviewCardProps {
  onContinue: () => void;
  onBack: () => void;
}

export const FilingReviewCard: React.FC<FilingReviewCardProps> = React.memo(({ onContinue, onBack }) => {
  const [expandedRow, setExpandedRow] = React.useState<string | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = React.useState(false);
  const closeDrawer = React.useCallback(() => setIsDrawerOpen(false), []);
  const drawerRef = useDialog(isDrawerOpen, closeDrawer);

  const confirmedDeductions = useTaxStore((state) => state.confirmedDeductions);
  const incomeProfile = useTaxStore((state) => state.incomeProfile);

  const taxDataForCalc = React.useMemo(
    () => buildTaxData(incomeProfile, confirmedDeductions),
    [incomeProfile, confirmedDeductions]
  );

  const calculation = React.useMemo(() => {
    return calculateTax(taxDataForCalc);
  }, [taxDataForCalc]);

  const recommendedRegime = calculation.recommendedRegime;
  const savingsAmount = calculation.savings;

  const hasPan = Boolean(incomeProfile?.pan?.trim());
  const grossSalary = incomeProfile?.grossSalary || 0;
  const standardDeduction =
    recommendedRegime === 'NEW'
      ? taxDataForCalc.standardDeductionNew
      : taxDataForCalc.standardDeductionOld;
  const val80C = confirmedDeductions?.['80C'] || 0;
  const val80D = confirmedDeductions?.['80D'] || 0;

  const rowExplanations = {
    personal: hasPan
      ? 'PAN is entered in your profile. TaxSense does not verify PAN details with the Income Tax Department.'
      : 'No PAN is entered in your profile yet. Add your PAN before filing on the Income Tax portal.',
    salary:
      grossSalary > 0
        ? `Gross salary of ${formatINR(grossSalary)} from your entered or extracted figures is used to calculate both regimes.`
        : `No gross salary has been entered yet (${formatINR(0)}).`,
    standard: `Standard deduction of ${formatINR(standardDeduction)} is subtracted under the ${recommendedRegime === 'NEW' ? 'New' : 'Old'} Regime (${formatINR(taxDataForCalc.standardDeductionNew)} in New Regime, ${formatINR(taxDataForCalc.standardDeductionOld)} in Old Regime).`,
    c80:
      val80C > 0
        ? `Entered Section 80C amount is ${formatINR(val80C)} (capped at ${formatINR(150000)} in the Old Regime; not deducted in the New Regime).`
        : `No Section 80C amount has been entered (${formatINR(0)}).`,
    d80:
      val80D > 0
        ? `Entered Section 80D amount is ${formatINR(val80D)} (applied in the Old Regime; not deducted in the New Regime).`
        : `No Section 80D amount has been entered (${formatINR(0)}).`,
    regime:
      savingsAmount === 0
        ? `Both regimes give the same calculated tax (${formatINR(calculation.newRegime.totalTaxPayable)}).`
        : `Based on the figures entered, the ${recommendedRegime === 'NEW' ? 'New Regime' : 'Old Regime'} gives ${formatINR(savingsAmount)} lower calculated tax.`
  };

  const toggleRow = React.useCallback((row: string) => {
    setExpandedRow((prev) => (prev === row ? null : row));
  }, []);

  return (
    <div className="space-y-6 max-w-6xl mx-auto text-slate-800 dark:text-slate-100 py-2">
      
      {/* Centered Review Hero */}
      <div className="bg-white/70 dark:bg-[#060A10]/70 border border-slate-200/80 dark:border-white/[0.06] rounded-3xl p-8 backdrop-blur-xl space-y-3 text-center shadow-md relative overflow-hidden">
        <div className="absolute -top-10 left-1/2 -translate-x-1/2 w-96 h-32 bg-gradient-radial from-blue-500/10 via-transparent to-transparent pointer-events-none blur-2xl" />
        
        <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-600 dark:text-blue-400 text-[10.5px] font-bold uppercase tracking-wider mb-1">
          <FileCheck2 className="h-3.5 w-3.5" />
          <span>Review your figures</span>
        </div>
        
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">Check your figures before generating.</h1>
        <p className="text-xs md:text-sm text-slate-500 dark:text-slate-400 max-w-xl mx-auto leading-relaxed font-medium">
          Review your income, deductions, and regime numbers below to make sure everything matches your records.
        </p>

        {/* Estimated Savings Inner Card */}
        <div className="mt-6 max-w-lg mx-auto bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/[0.06] rounded-2xl p-6 text-center shadow-inner relative overflow-hidden">
          <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-widest font-bold block">Estimated Tax Savings</span>
          <div className="my-2">
            <span className="text-4xl md:text-5xl font-black text-transparent bg-clip-text bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 dark:from-[#34D399] dark:via-emerald-400 dark:to-cyan-400 font-mono tracking-tight privacy-blur">
              <AnimatedCounter value={savingsAmount} />
            </span>
          </div>
          <span className="inline-block text-[10px] text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-0.5 rounded-full font-bold uppercase tracking-wider">
            Difference between the old and new regime
          </span>
        </div>
      </div>

      {/* Filing Summary Checklist */}
      <div className="bg-white/70 dark:bg-[#060A10]/70 border border-slate-200/80 dark:border-white/[0.06] rounded-3xl p-6 space-y-1 backdrop-blur-xl shadow-md">
        <ChecklistRow 
          label="Personal Information" 
          valueText={hasPan ? 'PAN entered' : 'PAN missing'} 
          explanation={rowExplanations.personal}
          isExpanded={expandedRow === 'personal'}
          onToggle={() => toggleRow('personal')}
          isWarning={!hasPan}
        />
        <ChecklistRow 
          label="Salary Details" 
          valueText={formatINR(grossSalary)} 
          explanation={rowExplanations.salary}
          isExpanded={expandedRow === 'salary'}
          onToggle={() => toggleRow('salary')}
        />
        <ChecklistRow 
          label="Standard Deduction" 
          valueText={formatINR(standardDeduction)} 
          explanation={rowExplanations.standard}
          isExpanded={expandedRow === 'standard'}
          onToggle={() => toggleRow('standard')}
        />
        <ChecklistRow 
          label="Section 80C Exemption" 
          valueText={formatINR(val80C)} 
          explanation={rowExplanations.c80}
          isExpanded={expandedRow === 'c80'}
          onToggle={() => toggleRow('c80')}
        />
        <ChecklistRow 
          label="Section 80D Exemption" 
          valueText={formatINR(val80D)} 
          explanation={rowExplanations.d80}
          isExpanded={expandedRow === 'd80'}
          onToggle={() => toggleRow('d80')}
        />
        <ChecklistRow 
          label="Selected Tax Regime" 
          valueText={savingsAmount === 0 ? 'Same tax in both' : recommendedRegime === 'NEW' ? 'New Regime' : 'Old Regime'} 
          explanation={rowExplanations.regime}
          isExpanded={expandedRow === 'regime'}
          onToggle={() => toggleRow('regime')}
        />
      </div>

      {/* Manual Review Toggle Button */}
      <div className="text-center pt-2">
        <button
          onClick={() => setIsDrawerOpen(true)}
          className="text-xs font-bold uppercase tracking-wider text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300 transition-colors cursor-pointer border border-slate-200 dark:border-white/[0.08] bg-white/70 dark:bg-[#060A10]/70 px-6 py-3 rounded-xl hover:bg-slate-100 dark:hover:bg-white/[0.05]"
        >
          Review Calculation Details
        </button>
      </div>

      {/* Bottom CTA Actions */}
      <div className="pt-6 border-t border-slate-200/80 dark:border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-4">
        <button
          onClick={onBack}
          className="h-12 px-6 border border-slate-200 dark:border-white/[0.08] hover:bg-slate-100 dark:hover:bg-white/[0.05] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all w-full sm:w-auto"
        >
          Back to Deductions
        </button>

        <button
          onClick={onContinue}
          className="h-12 px-8 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all flex items-center justify-center gap-2 w-full sm:w-auto group shadow-lg shadow-blue-500/20"
        >
          <span>Continue to Generate Return</span>
          <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
        </button>
      </div>

      {/* Detailed Slabs Side Sheet Drawer */}
      <AnimatePresence>
        {isDrawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsDrawerOpen(false)}
              className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-50 transition-opacity"
            />
            <motion.div
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="filing-review-drawer-title"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 350 }}
              className="fixed right-0 top-0 bottom-0 w-full max-w-xl bg-white dark:bg-[#0A0D14] border-l border-slate-200 dark:border-white/[0.08] p-8 shadow-2xl z-50 flex flex-col justify-between overflow-y-auto text-left"
            >
              <div className="space-y-6">
                <div className="flex justify-between items-center pb-4 border-b border-slate-200 dark:border-white/[0.04]">
                  <div className="flex items-center gap-2">
                    <FileCheck2 className="h-5 w-5 text-blue-500 dark:text-blue-400" />
                    <span id="filing-review-drawer-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">Calculation details</span>
                  </div>
                  <button
                    onClick={() => setIsDrawerOpen(false)}
                    className="p-2 hover:bg-slate-100 dark:hover:bg-white/[0.04] rounded-full text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="pt-2">
                  <React.Suspense fallback={<div className="h-96 bg-slate-900/10 animate-pulse rounded-2xl" />}>
                    <RegimeComparison />
                  </React.Suspense>
                </div>
              </div>

              <div className="pt-6 border-t border-slate-200 dark:border-slate-900/60 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-[10px] text-slate-550 dark:text-slate-500 font-bold uppercase tracking-wider">
                  <Lock className="w-3.5 h-3.5 text-slate-550 dark:text-slate-650" />
                  <span>Calculated in your browser</span>
                </div>
                <button
                  onClick={() => setIsDrawerOpen(false)}
                  className="h-10 px-5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.06] dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs uppercase tracking-wider rounded-xl cursor-pointer transition-all active:scale-98"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

    </div>
  );
});

export default FilingReviewCard;
