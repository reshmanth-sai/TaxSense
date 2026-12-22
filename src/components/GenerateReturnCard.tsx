import React from 'react';
import { 
  Lock, 
  ArrowRight,
  ShieldCheck,
  FileCheck2
} from 'lucide-react';
import { useTaxStore } from '../store/useTaxStore';
import { buildTaxData, calculateTax, formatINR } from '../utils/taxCalculator';
import { AIFilingWorkspaceModal } from './AIFilingWorkspaceModal';

interface GenerateReturnCardProps {
  onContinue: () => void;
  onBack: () => void;
}

export const GenerateReturnCard: React.FC<GenerateReturnCardProps> = React.memo(({ onContinue, onBack }) => {
  const [isModalOpen, setIsModalOpen] = React.useState(false);

  const confirmedDeductions = useTaxStore((state) => state.confirmedDeductions);
  const incomeProfile = useTaxStore((state) => state.incomeProfile);
  const authMode = useTaxStore((s) => s.authMode);
  const isSignedIn = authMode === 'GOOGLE';

  const taxDataForCalc = React.useMemo(
    () => buildTaxData(incomeProfile, confirmedDeductions),
    [incomeProfile, confirmedDeductions]
  );

  const calculation = React.useMemo(() => {
    return calculateTax(taxDataForCalc);
  }, [taxDataForCalc]);

  const recommendedRegime = calculation.recommendedRegime;
  const savingsAmount = calculation.savings;

  const triggerGenerate = React.useCallback(() => {
    setIsModalOpen(true);
  }, []);

  return (
    <div className="space-y-6 max-w-6xl mx-auto text-slate-900 dark:text-slate-100 py-2">
      
      {/* Centered Success Hero Card */}
      <div className="bg-white/70 dark:bg-[#060A10]/70 border border-slate-200/80 dark:border-white/[0.06] rounded-3xl p-8 backdrop-blur-xl text-center space-y-4 shadow-md relative overflow-hidden">
        <div className="absolute -top-10 left-1/2 -translate-x-1/2 w-96 h-32 bg-gradient-radial from-emerald-500/10 via-transparent to-transparent pointer-events-none blur-2xl" />

        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 dark:text-emerald-400 mb-1 shadow-inner">
          <FileCheck2 className="h-7 w-7 text-emerald-500 dark:text-emerald-400 animate-pulse" />
        </div>
        
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">Your tax summary is ready.</h1>
        <p className="text-xs md:text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto leading-relaxed font-medium">
          Open the filing workspace to view your calculated figures and export a TaxSense summary. TaxSense does not file returns.
        </p>

        {/* Final Summary Grid */}
        <div className="mt-6 bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/[0.06] rounded-2xl p-5 text-left shadow-inner">
          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest block border-b border-slate-200/60 dark:border-white/[0.04] pb-2.5 mb-4">
            Calculation Summary
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-semibold">
            <div className="bg-white/60 dark:bg-slate-950/40 p-3 rounded-xl border border-slate-200/50 dark:border-white/[0.02]">
              <span className="text-[9px] text-slate-500 uppercase tracking-wider block mb-0.5">Estimated Savings</span>
              <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400 font-mono">{formatINR(savingsAmount)}</span>
            </div>
            <div className="bg-white/60 dark:bg-slate-950/40 p-3 rounded-xl border border-slate-200/50 dark:border-white/[0.02]">
              <span className="text-[9px] text-slate-500 uppercase tracking-wider block mb-0.5">Tax Regime</span>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-200">
                {savingsAmount === 0 ? 'Same tax in both' : recommendedRegime === 'NEW' ? 'New Regime' : 'Old Regime'}
              </span>
            </div>
            <div className="bg-white/60 dark:bg-slate-950/40 p-3 rounded-xl border border-slate-200/50 dark:border-white/[0.02]">
              <span className="text-[9px] text-slate-500 uppercase tracking-wider block mb-0.5">Filing Status</span>
              <span className="text-sm font-bold text-blue-600 dark:text-blue-400">Not filed yet</span>
            </div>
          </div>
        </div>
      </div>

      {/* Filing Roadmap Checklist */}
      <div className="bg-white/70 dark:bg-[#060A10]/70 border border-slate-200/80 dark:border-white/[0.06] rounded-3xl p-6 text-left space-y-4 backdrop-blur-xl shadow-md">
        <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest block border-b border-slate-200/60 dark:border-white/[0.04] pb-2.5">
          Filing Roadmap Checklist
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          {[
            { step: '1', title: 'Open Workspace', desc: 'View your TaxSense summary' },
            { step: '2', title: 'Check Figures', desc: 'Compare with your records' },
            { step: '3', title: 'Export Summary', desc: 'Download TaxSense JSON' },
            { step: '4', title: 'File Yourself', desc: 'Submit on the Income Tax portal' }
          ].map((item, idx) => (
            <div key={item.title} className="bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/[0.04] p-4 rounded-2xl space-y-2 relative shadow-sm">
              <div className="w-6 h-6 bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/[0.06] rounded-lg flex items-center justify-center text-[10px] font-black text-slate-600 dark:text-slate-300">
                {item.step}
              </div>
              <div className="text-[11.5px] font-bold text-slate-800 dark:text-slate-200 leading-tight">{item.title}</div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-medium">{item.desc}</div>
              {idx < 3 && (
                <div className="hidden sm:flex absolute top-1/2 -translate-y-1/2 -right-3.5 z-10 items-center justify-center select-none pointer-events-none">
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-600" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Security Section (Trust Card) */}
      <div className="bg-emerald-500/10 dark:bg-emerald-500/[0.04] border border-emerald-500/20 dark:border-emerald-500/10 rounded-2xl p-4.5 flex items-start gap-3.5 text-left">
        <Lock className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block">
            {isSignedIn ? 'Saved to your TaxSense account' : 'Kept in this browser tab only'}
          </span>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed font-medium">
            {isSignedIn
              ? 'Your figures are saved to your TaxSense account. TaxSense does not submit returns — you file on the Income Tax portal yourself.'
              : 'Your figures are kept in this browser tab only and are not saved to a server. TaxSense does not submit returns — you file on the Income Tax portal yourself.'}
          </p>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="pt-6 border-t border-slate-200/80 dark:border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-4">
        <button
          onClick={onBack}
          className="h-12 px-6 border border-slate-200 dark:border-white/[0.08] hover:bg-slate-100 dark:hover:bg-white/[0.05] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white text-xs font-bold rounded-xl cursor-pointer select-none active:scale-95 transition-all w-full sm:w-auto"
        >
          Back to Review
        </button>

        <button
          onClick={triggerGenerate}
          className="h-12 px-8 bg-gradient-to-r from-emerald-500 via-teal-500 to-blue-600 hover:from-emerald-400 hover:to-blue-500 text-white text-xs font-black uppercase tracking-wider rounded-xl cursor-pointer select-none active:scale-95 transition-all flex items-center justify-center gap-2 w-full sm:w-auto group shadow-lg shadow-emerald-500/20 hover:-translate-y-0.5"
        >
          <ShieldCheck className="h-4 w-4 text-white" />
          <span>Generate My Return</span>
        </button>
      </div>

      {/* Premium AI Operating System Workspace Modal */}
      <AIFilingWorkspaceModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onContinue={() => {
          setIsModalOpen(false);
          onContinue();
        }}
        savingsAmount={savingsAmount}
        recommendedRegime={recommendedRegime}
      />

    </div>
  );
});

export default GenerateReturnCard;
