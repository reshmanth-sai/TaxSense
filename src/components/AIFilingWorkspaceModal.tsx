import React from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { 
  CheckCircle2, 
  ShieldCheck, 
  Lock, 
  ArrowRight, 
  FileCheck2,
  Eye
} from 'lucide-react';
import { formatINR, calculateTax, buildTaxData } from '../utils/taxCalculator';
import { useTaxStore } from '../store/useTaxStore';
import { useDialog } from '../hooks/useDialog';

interface AIFilingWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onContinue: () => void;
  savingsAmount: number;
  recommendedRegime?: 'OLD' | 'NEW';
}

export const AIFilingWorkspaceModal: React.FC<AIFilingWorkspaceModalProps> = ({
  isOpen,
  onClose,
  onContinue,
  savingsAmount,
  recommendedRegime = 'NEW'
}) => {
  const dialogRef = useDialog(isOpen, onClose);

  const incomeProfile = useTaxStore((state) => state.incomeProfile);
  const confirmedDeductions = useTaxStore((state) => state.confirmedDeductions);
  const uploadedFiles = useTaxStore((state) => state.uploadedFiles) || [];
  const formType = useTaxStore((state) => state.formType);
  const authMode = useTaxStore((s) => s.authMode);
  const isSignedIn = authMode === 'GOOGLE';
  const storageText = isSignedIn ? 'Saved to your TaxSense account' : 'Kept in this browser tab only';

  // Real, data-derived summary of what was (and was not) checked. TaxSense
  // never sees the user's AIS/26AS, so it cannot claim those were reconciled.
  const reviewSummary = React.useMemo(() => {
    const taxData = buildTaxData(incomeProfile, confirmedDeductions);
    const result = calculateTax(taxData);
    const chosen = recommendedRegime === 'OLD' ? result.oldRegime : result.newRegime;
    const hasSalary = (incomeProfile.grossSalary || 0) > 0;
    const tdsDeclared = incomeProfile.tdsDeducted || 0;
    const hasDeductions = Object.values(confirmedDeductions).some((v) => (v || 0) > 0);
    const warnings: string[] = [];
    if (!hasSalary) warnings.push('no salary figure has been entered yet');
    if (hasSalary && tdsDeclared === 0) warnings.push('no TDS was found on your Form 16 -- confirm it against your 26AS');
    if (recommendedRegime === 'OLD' && !hasDeductions) warnings.push('the old regime was chosen but no deductions are recorded');
    if (chosen.totalTaxPayable > 0 && tdsDeclared > chosen.totalTaxPayable * 1.5) warnings.push('TDS is well above the computed tax -- the refund figure deserves a second look');
    return { documentCount: uploadedFiles.length, hasSalary, tdsDeclared, warnings };
  }, [incomeProfile, confirmedDeductions, uploadedFiles.length, recommendedRegime]);

  if (!isOpen) return null;

  return createPortal(
    <AnimatePresence>
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 select-none">
        
        {/* Backdrop with heavy blur and subtle vignette */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-slate-950/75 dark:bg-black/80 backdrop-blur-md transition-opacity duration-300"
          onClick={onClose}
        />

        {/* Floating Workspace Canvas */}
        <motion.div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-filing-workspace-title"
          layout
          initial={{ opacity: 0, scale: 0.94, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: 20 }}
          transition={{ type: 'spring', stiffness: 350, damping: 30 }}
          className="relative w-full max-w-[660px] max-h-[90vh] bg-white/95 dark:bg-[#0B1020]/95 border border-slate-200/80 dark:border-white/10 rounded-[32px] p-6 md:p-8 shadow-2xl dark:shadow-[0_32px_96px_rgba(0,0,0,0.65)] text-left backdrop-blur-2xl overflow-y-auto scrollbar-none text-slate-900 dark:text-white z-10 font-sans"
        >
          {/* Ambient Blue-Emerald Radial Glow */}
          <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-radial from-blue-500/10 via-purple-500/5 to-transparent pointer-events-none blur-3xl z-0" />
          <div className="absolute bottom-0 left-0 w-72 h-72 bg-gradient-radial from-emerald-500/10 via-transparent to-transparent pointer-events-none blur-3xl z-0" />

          {/* MAIN LAYOUT CONTAINER */}
          <div className="relative z-10 space-y-6">

            {/* STATUS HEADER */}
            <div className="flex items-start gap-4 pb-4 border-b border-slate-200 dark:border-white/[0.06]">
              <div className="relative w-12 h-12 rounded-2xl flex items-center justify-center shadow-xl border bg-emerald-500/20 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 shrink-0">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              </div>
              
              <div className="space-y-1 flex-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700 dark:text-emerald-400 font-mono bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 rounded-full">
                    Workspace Ready
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono font-bold">
                    AY 2026–27
                  </span>
                </div>
                
                <h2 id="ai-filing-workspace-title" className="text-xl md:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Your Filing Workspace Is Ready
                </h2>
                
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
                  Calculated using AY 2026–27 slab rules. {storageText}.
                  {savingsAmount > 0 && ` ${recommendedRegime === 'NEW' ? 'New' : 'Old'} Regime saves ${formatINR(savingsAmount)}.`}
                </p>
              </div>
            </div>

            {/* SUMMARY VIEW */}
            <div className="space-y-6">
              {/* 5 SUMMARY METRIC CARDS */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                {[
                  { label: 'Documents', val: `${uploadedFiles.length} ${uploadedFiles.length === 1 ? 'file' : 'files'}`, color: 'text-slate-900 dark:text-white' },
                  { label: 'Tax Regime', val: savingsAmount === 0 ? 'Same tax in both' : recommendedRegime === 'NEW' ? 'New Regime' : 'Old Regime', color: 'text-blue-600 dark:text-blue-400' },
                  { label: 'Return Type', val: formType || '—', color: 'text-purple-600 dark:text-purple-300' },
                  { label: 'Storage', val: storageText, color: 'text-blue-600 dark:text-cyan-400' },
                  { label: 'Workspace', val: 'Ready', color: 'text-emerald-600 dark:text-emerald-400' }
                ].map((card) => (
                  <div key={card.label} className="bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-white/[0.06] p-3 rounded-2xl text-left space-y-1">
                    <span className="text-[9px] text-slate-500 uppercase tracking-wider block font-bold">{card.label}</span>
                    <span className={`text-xs font-mono font-bold block ${card.color}`}>{card.val}</span>
                  </div>
                ))}
              </div>

              {/* WHAT WAS CHECKED BOX */}
              <div className="bg-emerald-500/10 border border-emerald-500/20 p-4 rounded-2xl text-left space-y-1.5">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="w-4 h-4" />
                  <span className="text-[10.5px] font-extrabold uppercase tracking-wider">What was checked</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
                  {reviewSummary.hasSalary
                    ? `Computed from ${reviewSummary.documentCount > 0 ? `${reviewSummary.documentCount} uploaded document${reviewSummary.documentCount === 1 ? '' : 's'} and ` : ''}the salary and deduction figures in your workspace, using AY 2026–27 slab rules.`
                    : 'Prepared from the figures currently in your workspace using AY 2026–27 slab rules.'}
                  {' '}TaxSense does not receive your AIS or Form 26AS, so TDS and tax-credit figures are <strong>not</strong> reconciled against Income Tax Department records -- compare them on the e-filing portal before you submit.
                </p>
                {reviewSummary.warnings.length > 0 && (
                  <ul className="text-[11px] text-amber-700 dark:text-amber-400 leading-relaxed font-medium list-disc pl-4 pt-1 space-y-0.5">
                    {reviewSummary.warnings.map((w) => <li key={w}>Heads up: {w}.</li>)}
                  </ul>
                )}
              </div>

              {/* GENERATED SUMMARY CHIP */}
              <div className="bg-slate-100/80 dark:bg-slate-900/80 border border-slate-200 dark:border-white/[0.06] p-3.5 rounded-2xl flex items-center justify-between gap-3 text-left">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-600 dark:text-purple-300 shrink-0">
                    <FileCheck2 className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="text-xs font-bold font-mono text-slate-900 dark:text-white block">
                      {`${formType || 'TaxSense'}_AY2026-27_JSON.json`}
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">
                      {`${formType ? `${formType} summary JSON` : 'TaxSense summary JSON'} — TaxSense's own summary; cannot be uploaded to the Income Tax portal`}
                    </span>
                  </div>
                </div>

                <span className="text-[9.5px] font-mono font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 px-2.5 py-1 rounded-lg border border-emerald-500/20 shrink-0">
                  {storageText}
                </span>
              </div>

              {/* PRIMARY CTA & MINIMAL SECONDARY TEXT ACTIONS */}
              <div className="space-y-3 pt-2">
                <button
                  onClick={onContinue}
                  className="w-full h-12 bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-bold text-xs uppercase tracking-widest rounded-xl cursor-pointer active:scale-98 transition-all flex items-center justify-center gap-2.5 shadow-lg shadow-purple-500/25 hover:shadow-purple-500/40 hover:-translate-y-0.5 group"
                >
                  <span>Open Filing Workspace</span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
                </button>

                <div className="flex items-center justify-center gap-6 text-[11px] font-bold text-slate-600 dark:text-slate-400 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Review Summary</span>
                  </button>
                </div>
              </div>
            </div>

            {/* TRUST FOOTER */}
            <div className="flex items-center justify-between text-[9.5px] font-mono text-slate-500 dark:text-slate-400 uppercase tracking-wider pt-3 border-t border-slate-200 dark:border-white/[0.04]">
              <div className="flex items-center gap-1.5">
                <Lock className="w-3 h-3 text-slate-500" />
                <span>{storageText}</span>
              </div>
              <span>AY 2026–27 Rules</span>
            </div>

          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
};

export default AIFilingWorkspaceModal;
