import React, { useState, useMemo, useCallback } from 'react';
import { 
  ShieldCheck, 
  ChevronDown, 
  ChevronUp, 
  ArrowRight, 
  BookOpen, 
  CheckCircle2
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { useTaxStore } from '../store/useTaxStore';
import { buildTaxData, calculateTax, formatINR } from '../utils/taxCalculator';
import { pathForStep } from '../routes/stepRoutes';

// Animated Counter for savings
const SavingsCounter: React.FC<{ value: number }> = React.memo(({ value }) => {
  const [displayValue, setDisplayValue] = React.useState(0);

  React.useEffect(() => {
    let start = 0;
    const end = value;
    if (start === end) {
      setDisplayValue(end);
      return;
    }

    const duration = 1200;
    const increment = end / (duration / 16);
    
    const timer = setInterval(() => {
      start += increment;
      if (start >= end) {
        clearInterval(timer);
        setDisplayValue(end);
      } else {
        setDisplayValue(Math.floor(start));
      }
    }, 16);

    return () => clearInterval(timer);
  }, [value]);

  return <span>{formatINR(displayValue)}</span>;
});

const RegimeComparison = React.memo(({ hideHero = false }: { hideHero?: boolean }) => {
  const incomeProfile = useTaxStore((state) => state.incomeProfile);
  const confirmedDeductions = useTaxStore((state) => state.confirmedDeductions);
  const { setActiveStep: rawSetActiveStep } = useTaxStore();
  const navigate = useNavigate();
  // Mirrors App.tsx's navigateToStep: this component reads setActiveStep
  // directly from the store rather than as a prop, so it needs its own
  // local wrapper to keep the URL in sync with the CTA below
  // (see App.tsx's navigateToStep comment for why).
  const setActiveStep = useCallback((step: number) => {
    rawSetActiveStep(step);
    const path = pathForStep(step);
    if (path !== window.location.pathname) navigate(path);
  }, [rawSetActiveStep, navigate]);

  const [activeSection, setActiveSection] = useState<'overview' | 'recommendation' | 'details' | 'legal'>('overview');
  const [isWhatChangedOpen, setIsWhatChangedOpen] = useState(false);

  const taxData = useMemo(
    () => buildTaxData(incomeProfile, confirmedDeductions),
    [incomeProfile, confirmedDeductions]
  );

  const calculation = useMemo(() => calculateTax(taxData), [taxData]);
  const { oldRegime, newRegime, recommendedRegime, savings, capitalGains } = calculation;
  const totalDeductionsClaimed = Math.max(0, oldRegime.totalDeductions - oldRegime.standardDeduction);
  const newNonStandardDeductions = Math.max(0, newRegime.totalDeductions - newRegime.standardDeduction);

  return (
    <div className="flex flex-col gap-6 w-full text-left">
      
      {!hideHero && (
        <>
          {/* Header Section */}
          <div className="space-y-1.5 text-left border-b border-slate-200 dark:border-white/[0.04] pb-4">
            <span className="text-[10px] bg-emerald-500/10 text-emerald-600 dark:text-emerald-450 border border-emerald-200 dark:border-emerald-500/20 px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider inline-block">
              Regime Comparison
            </span>
            <h2 className="text-xl md:text-2xl font-black text-slate-800 dark:text-slate-100">
              {savings === 0 ? 'Both regimes calculate the same tax.' : 'Compare old and new tax regimes.'}
            </h2>
          </div>

          {/* Recommendation Summary Card */}
          <motion.div 
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-3xl p-6 lg:p-8 relative overflow-hidden shadow-sm dark:shadow-2xl space-y-6"
          >
            <div className="absolute top-0 right-0 w-[250px] h-[250px] bg-emerald-500/[0.02] blur-[70px] rounded-full pointer-events-none" />

            {/* 1. Estimated Savings Hero */}
            <div className="space-y-1 text-left">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-widest font-black">Estimated Tax Savings</span>
              <div className="text-5xl lg:text-6xl font-black text-emerald-600 dark:text-emerald-400 font-mono tracking-tighter leading-none select-all">
                <SavingsCounter value={savings} />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-455 font-bold uppercase tracking-wider pt-1">
                Difference between the old and new regime
              </p>
            </div>

            <div className="h-px bg-slate-200 dark:bg-white/[0.04] w-full" />

            {/* 2. Calculated Result */}
            <div className="space-y-1.5 text-left">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-widest font-black flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-500" />
                {savings === 0 ? 'Comparison Result' : 'Lower-Tax Regime'}
              </span>
              <div className="text-lg lg:text-xl font-bold text-slate-800 dark:text-slate-100">
                {savings === 0
                  ? 'Both regimes give the same tax'
                  : recommendedRegime === 'NEW'
                    ? 'New Tax Regime'
                    : 'Old Tax Regime'}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                {savings === 0
                  ? `Both regimes give ${formatINR(newRegime.totalTaxPayable)} in calculated tax for AY 2026-27.`
                  : `Results in ${formatINR(savings)} lower calculated tax for AY 2026-27.`}
              </p>
            </div>

          </motion.div>
        </>
      )}

      {/* Segmented Pills for Tabbed Sections */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950/80 border border-slate-200 dark:border-white/[0.04] rounded-xl self-start mt-2 select-none">
        {(['overview', 'recommendation', 'details', 'legal'] as const).map(section => {
          const displayNames: Record<string, string> = {
            overview: 'Overview',
            recommendation: 'Why This Works',
            details: 'Calculation',
            legal: 'Tax Rules'
          };
          const isActive = activeSection === section;

          return (
            <button
              key={section}
              onClick={() => setActiveSection(section)}
              className={`px-4 py-2 text-[10px] font-extrabold uppercase tracking-wider rounded-lg transition-all duration-200 cursor-pointer relative ${
                isActive ? 'text-slate-800 dark:text-slate-100 bg-white dark:bg-[#0E131B] shadow-sm dark:shadow-inner' : 'text-slate-500 hover:text-slate-800 dark:text-slate-450 dark:hover:text-slate-200'
              }`}
            >
              <span>{displayNames[section]}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Panels with AnimatePresence */}
      <div className="min-h-[220px]">
        <AnimatePresence mode="wait">
          
          {/* TAB 1: OVERVIEW */}
          {activeSection === 'overview' && (
            <motion.div
              key="overview"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-6 text-left"
            >
              {/* Recommended Next Action */}
              <div className="bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-2xl p-5 space-y-4">
                <div className="flex justify-between items-start">
                  <div className="space-y-1">
                    <span className="text-[9px] text-slate-500 uppercase tracking-widest font-black block">
                      {savings === 0 ? 'Comparison Result' : 'Recommended Next Action'}
                    </span>
                    <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      {savings === 0
                        ? 'Both regimes give the same tax.'
                        : `We recommend switching to the ${recommendedRegime === 'NEW' ? 'New Tax Regime' : 'Old Tax Regime'}.`}
                    </h4>
                  </div>
                  {savings > 0 && (
                    <div className="flex items-center gap-1 text-[9px] font-bold text-emerald-600 dark:text-emerald-450 uppercase bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 px-2 py-0.5 rounded-full">
                      <span>High Impact</span>
                    </div>
                  )}
                </div>

                <div className="space-y-2 text-xs text-slate-500 dark:text-slate-400 font-semibold text-left">
                  <p className="text-[10px] text-slate-550 dark:text-slate-500 font-black uppercase tracking-wider">Why?</p>
                  <ul className="space-y-1.5 pl-4 list-disc text-slate-650 dark:text-slate-300">
                    {savings === 0 ? (
                      <li>Both regimes calculate to <span className="font-mono font-bold">{formatINR(newRegime.totalTaxPayable)}</span></li>
                    ) : (
                      <>
                        <li>Lowest calculated tax liability</li>
                        <li>Saves <span className="text-emerald-600 dark:text-emerald-450 font-mono font-bold">{formatINR(savings)}</span></li>
                      </>
                    )}
                  </ul>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-white/[0.02]">
                  <button
                    onClick={() => setActiveSection('recommendation')}
                    className="text-[10px] font-bold uppercase tracking-wider text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 transition-colors cursor-pointer border-none bg-transparent p-0"
                  >
                    See Calculation Breakdown
                  </button>
                </div>
              </div>

              {/* Expandable Regime Comparison */}
              <div className="border border-slate-200 dark:border-white/[0.04] rounded-2xl overflow-hidden">
                <button
                  onClick={() => setIsWhatChangedOpen(!isWhatChangedOpen)}
                  className="w-full p-4 flex justify-between items-center bg-slate-50/50 hover:bg-slate-50 dark:bg-[#0E131B]/50 dark:hover:bg-[#0E131B] transition-colors cursor-pointer text-left border-none"
                >
                  <span className="text-[10px] text-slate-600 dark:text-slate-350 uppercase tracking-widest font-black">Old vs New regime comparison</span>
                  {isWhatChangedOpen ? <ChevronUp className="h-4 w-4 text-slate-500 dark:text-slate-455" /> : <ChevronDown className="h-4 w-4 text-slate-500 dark:text-slate-455" />}
                </button>

                <AnimatePresence>
                  {isWhatChangedOpen && (
                    <motion.div
                      initial={{ height: 0 }}
                      animate={{ height: 'auto' }}
                      exit={{ height: 0 }}
                      className="overflow-hidden bg-slate-50/30 dark:bg-[#0D1117]/30 border-t border-slate-200 dark:border-white/[0.02]"
                    >
                      <div className="p-4 space-y-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <div className="flex justify-between items-center py-1">
                          <span>Tax difference between regimes:</span>
                          <span className="text-emerald-600 dark:text-emerald-500 font-mono font-bold">{formatINR(savings)}</span>
                        </div>
                        <div className="flex justify-between items-center py-1 border-t border-slate-200 dark:border-white/[0.02] pt-2">
                          <span>Taxable income (Old / New):</span>
                          <span className="text-slate-700 dark:text-slate-300 font-mono">
                            {formatINR(oldRegime.taxableIncome)} / {formatINR(newRegime.taxableIncome)}
                          </span>
                        </div>
                        <div className="flex justify-between items-center py-1 border-t border-slate-200 dark:border-white/[0.02] pt-2">
                          <span>Total tax (Old / New):</span>
                          <span className="text-slate-700 dark:text-slate-300 font-mono">
                            {formatINR(oldRegime.totalTaxPayable)} / {formatINR(newRegime.totalTaxPayable)}
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Continue to Filing CTA */}
              {!hideHero && (
                <div className="pt-2 text-center space-y-2 select-none">
                  <button
                    onClick={() => setActiveStep(6)}
                    className="w-full md:w-auto px-8 py-3.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-lg shadow-blue-500/10 active:scale-98 flex items-center justify-center gap-1.5 mx-auto"
                  >
                    <span>Continue to Filing</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <p className="text-[10px] text-slate-500 font-bold">
                    You can review every figure before exporting your summary.
                  </p>
                </div>
              )}

            </motion.div>
          )}

          {/* TAB 2: WHY THIS WORKS */}
          {activeSection === 'recommendation' && (
            <motion.div
              key="recommendation"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-6 text-left"
            >
              <div className="bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-2xl p-5 space-y-4">
                <span className="text-[9px] text-slate-500 uppercase tracking-widest font-black block">Comparison Summary</span>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-semibold">
                  {savings === 0 ? (
                    <>
                      Based on the figures entered for AY 2026–27, both the Old Tax Regime and the New Tax Regime give the same calculated tax of{' '}
                      <strong className="text-emerald-600 dark:text-emerald-450 font-mono font-bold">{formatINR(newRegime.totalTaxPayable)}</strong>.
                    </>
                  ) : recommendedRegime === 'NEW' ? (
                    <>
                      Based on the figures entered for AY 2026–27, the New Tax Regime calculates{' '}
                      <strong className="text-emerald-600 dark:text-emerald-450 font-mono font-bold">{formatINR(savings)}</strong> less tax than the Old Tax Regime ({formatINR(newRegime.totalTaxPayable)} vs {formatINR(oldRegime.totalTaxPayable)}). The lower slab rates and {formatINR(taxData.standardDeductionNew)} standard deduction outweigh the Old Regime deductions entered.
                    </>
                  ) : (
                    <>
                      Based on the figures entered for AY 2026–27, the Old Tax Regime calculates{' '}
                      <strong className="text-emerald-600 dark:text-emerald-450 font-mono font-bold">{formatINR(savings)}</strong> less tax than the New Tax Regime ({formatINR(oldRegime.totalTaxPayable)} vs {formatINR(newRegime.totalTaxPayable)}). Your entered deductions and exemptions outweigh the New Regime's lower slab rates.
                    </>
                  )}
                </p>
              </div>

              {/* Benefits & Trade-offs */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-left">
                <div className="bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-2xl p-5 space-y-3">
                  <span className="text-[9px] text-emerald-600 dark:text-emerald-400 uppercase tracking-widest font-black block">
                    {savings === 0 ? 'New Tax Regime' : 'Benefits'}
                  </span>
                  <div className="flex flex-wrap gap-1.5 select-none">
                    {(savings === 0 || recommendedRegime === 'NEW'
                      ? [
                          'Lower slab rates',
                          `${formatINR(taxData.standardDeductionNew)} standard deduction`
                        ]
                      : [
                          'Allows Section 80C & 80D',
                          'Allows HRA exemption',
                          `${formatINR(taxData.standardDeductionOld)} standard deduction`
                        ]
                    ).map(tag => (
                      <span key={tag} className="px-2.5 py-1 bg-emerald-500/5 border border-emerald-200 dark:border-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold rounded-lg">
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-2xl p-5 space-y-3">
                  <span className="text-[9px] text-amber-600 dark:text-amber-500 uppercase tracking-widest font-black block">
                    {savings === 0 ? 'Old Tax Regime' : recommendedRegime === 'NEW' ? 'Trade-offs (Cannot claim)' : 'Trade-offs'}
                  </span>
                  <div className="flex flex-wrap gap-1.5 select-none">
                    {(savings === 0
                      ? [
                          'Allows 80C, 80D & HRA',
                          `${formatINR(taxData.standardDeductionOld)} standard deduction`,
                          'Higher slab rates'
                        ]
                      : recommendedRegime === 'NEW'
                        ? [
                            'Section 80C',
                            'Section 80D',
                            'HRA Exemption',
                            'LTA Allowance'
                          ]
                        : [
                            'Higher slab rates',
                            `${formatINR(taxData.standardDeductionOld)} standard deduction (vs ${formatINR(taxData.standardDeductionNew)})`
                          ]
                    ).map(tag => (
                      <span key={tag} className="px-2.5 py-1 bg-slate-100/50 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.02] text-slate-600 dark:text-slate-400 text-[10px] font-bold rounded-lg">
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 3: CALCULATION */}
          {activeSection === 'details' && (
            <motion.div
              key="details"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-2xl p-5 shadow-sm"
            >
              <div className="border border-slate-200 dark:border-white/[0.03] rounded-xl overflow-hidden bg-white dark:bg-slate-950/40">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-white/[0.04] bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-500 font-semibold font-mono">
                      <th className="p-3">Tax Parameter</th>
                      <th className={`p-3 text-right ${savings > 0 && recommendedRegime === 'OLD' ? 'text-blue-600 dark:text-blue-400' : ''}`}>Old Regime</th>
                      <th className={`p-3 text-right ${savings > 0 && recommendedRegime === 'NEW' ? 'text-blue-600 dark:text-blue-400' : ''}`}>New Regime</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.02] text-slate-600 dark:text-slate-350 font-medium">
                    <tr>
                      <td className="p-3">Salary, Rent & Other Income</td>
                      <td className="p-3 text-right font-mono">{formatINR(oldRegime.grossTotalIncome - capitalGains.stcg - capitalGains.ltcg)}</td>
                      <td className="p-3 text-right font-mono">{formatINR(newRegime.grossTotalIncome - capitalGains.stcg - capitalGains.ltcg)}</td>
                    </tr>
                    <tr>
                      <td className="p-3 text-rose-600 dark:text-rose-500">Standard Deduction</td>
                      <td className="p-3 text-right font-mono text-rose-600 dark:text-rose-500">-{formatINR(oldRegime.standardDeduction)}</td>
                      <td className="p-3 text-right font-mono text-rose-600 dark:text-rose-500">-{formatINR(newRegime.standardDeduction)}</td>
                    </tr>
                    <tr>
                      <td className="p-3">Claimed Deductions (80C, 80D, home loan)</td>
                      <td className="p-3 text-right font-mono">-{formatINR(totalDeductionsClaimed)}</td>
                      <td className="p-3 text-right font-mono text-slate-500">
                        {newNonStandardDeductions > 0 ? `-${formatINR(newNonStandardDeductions)}` : 'Not Allowed'}
                      </td>
                    </tr>
                    <tr className="bg-slate-50/50 dark:bg-white/[0.01]">
                      <td className="p-3 font-semibold text-slate-800 dark:text-slate-200">Net Taxable Income</td>
                      <td className="p-3 text-right font-mono font-bold text-slate-800 dark:text-slate-200">{formatINR(oldRegime.taxableIncome)}</td>
                      <td className="p-3 text-right font-mono font-bold text-slate-800 dark:text-slate-200">{formatINR(newRegime.taxableIncome)}</td>
                    </tr>
                    <tr>
                      <td className="p-3">Base Slab Tax</td>
                      <td className="p-3 text-right font-mono">{formatINR(oldRegime.baseTax)}</td>
                      <td className="p-3 text-right font-mono">{formatINR(newRegime.baseTax)}</td>
                    </tr>
                    <tr>
                      <td className="p-3">Rebate (Sec 87A)</td>
                      <td className="p-3 text-right font-mono text-emerald-600 dark:text-emerald-450">-{formatINR(oldRegime.rebate87A)}</td>
                      <td className="p-3 text-right font-mono text-emerald-600 dark:text-emerald-450">-{formatINR(newRegime.rebate87A)}</td>
                    </tr>
                    {(oldRegime.surcharge > 0 || newRegime.surcharge > 0) && (
                      <tr>
                        <td className="p-3">Surcharge (after marginal relief)</td>
                        <td className="p-3 text-right font-mono">{formatINR(oldRegime.surcharge)}</td>
                        <td className="p-3 text-right font-mono">{formatINR(newRegime.surcharge)}</td>
                      </tr>
                    )}
                    <tr>
                      <td className="p-3">Health & Education Cess (4%)</td>
                      <td className="p-3 text-right font-mono">{formatINR(oldRegime.cess)}</td>
                      <td className="p-3 text-right font-mono">{formatINR(newRegime.cess)}</td>
                    </tr>
                    <tr className="bg-slate-100/50 dark:bg-slate-900/50">
                      <td className="p-3 font-extrabold text-slate-900 dark:text-slate-100">Total Tax Payable</td>
                      <td className={`p-3 text-right font-mono font-extrabold ${savings > 0 && recommendedRegime === 'OLD' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-slate-100'}`}>{formatINR(oldRegime.totalTaxPayable)}</td>
                      <td className={`p-3 text-right font-mono font-extrabold ${savings > 0 && recommendedRegime === 'NEW' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-slate-100'}`}>{formatINR(newRegime.totalTaxPayable)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {(capitalGains.shortTermLossCarriedForward > 0 || capitalGains.longTermLossCarriedForward > 0) && (
                <p className="mt-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Capital losses left to carry forward: {formatINR(capitalGains.shortTermLossCarriedForward)} short-term and{' '}
                  {formatINR(capitalGains.longTermLossCarriedForward)} long-term. This year's loss can only be carried forward if
                  you file by the due date.
                </p>
              )}
              {oldRegime.propertyLossCarriedForward > 0 && (
                <p className="mt-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  House-property loss left to carry forward: {formatINR(oldRegime.propertyLossCarriedForward)}, only if you file
                  under the old regime. It can reduce rental income for up to 8 years after the year of the loss.
                </p>
              )}
            </motion.div>
          )}

          {/* TAB 4: TAX RULES */}
          {activeSection === 'legal' && (
            <motion.div
              key="legal"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="bg-slate-50 dark:bg-[#0E131B] border border-slate-200 dark:border-white/[0.04] rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-center gap-3 border-b border-slate-200 dark:border-white/[0.02] pb-3 select-none">
                <BookOpen className="w-5 h-5 text-slate-500 dark:text-slate-400" />
                <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">Statutory References (AY 2026-27)</h3>
              </div>
              <ul className="space-y-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-semibold">
                <li className="flex gap-3">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-800 dark:text-slate-300 block mb-1">Section 115BAC (New Tax Regime)</strong>
                    Default tax regime offering reduced tax slab rates. Standard deduction increased to ₹75,000 for salaried employees. Forgoes most Chapter VI-A deductions except 80CCD(2).
                  </div>
                </li>
                <li className="flex gap-3">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-slate-800 dark:text-slate-300 block mb-1">Section 87A Rebate</strong>
                    Rebate up to ₹60,000 for New Regime (taxable income up to ₹12,00,000, with marginal relief just above it) and ₹12,500 for Old Regime (taxable income up to ₹5,00,000).
                  </div>
                </li>
              </ul>
            </motion.div>
          )}

        </AnimatePresence>
      </div>

    </div>
  );
});

export default RegimeComparison;
