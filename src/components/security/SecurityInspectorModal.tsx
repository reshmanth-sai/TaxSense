import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldCheck, Lock, CheckCircle2, X, Cpu, RefreshCw, KeyRound } from 'lucide-react';
import { useDialog } from '../../hooks/useDialog';

interface SecurityInspectorModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SecurityInspectorModal: React.FC<SecurityInspectorModalProps> = ({ isOpen, onClose }) => {
  const dialogRef = useDialog(isOpen, onClose);
  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 font-sans">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-[#060A10]/80 backdrop-blur-md"
        />

        {/* Modal Container */}
        <motion.div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="security-inspector-title"
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="relative w-full max-w-lg bg-white dark:bg-[#0c121e] border border-slate-200 dark:border-white/[0.08] rounded-3xl shadow-2xl overflow-hidden z-10 p-6 md:p-8 text-left space-y-6"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.06] pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h3 id="security-inspector-title" className="text-base font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  Trust & Security Inspector
                </h3>
                <p className="text-xs text-slate-400 font-mono">
                  How your data is handled
                </p>
              </div>
            </div>

            <button
              type="button"
              aria-label="Close security inspector"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-white rounded-xl cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Security Features List */}
          <div className="space-y-3 text-xs">
            <div className="p-3.5 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-slate-200/60 dark:border-white/[0.04] space-y-1 text-left">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <Lock className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>Your PDF is read on your device first</span>
              </div>
              <p className="text-slate-500 leading-relaxed pl-6">
                A digital Form 16 PDF is read on your device; a photo, scan or unreadable PDF goes over TLS to Gemini only if you agree, then is discarded. AI copilot also sends messages, screen figures, names, and up to 1,500 Form 16 chars (PAN removed) to Gemini. Signed-in figures save on our servers.
              </p>
            </div>

            <div className="p-3.5 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-slate-200/60 dark:border-white/[0.04] space-y-1 text-left">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <CheckCircle2 className="w-4 h-4 text-blue-500 shrink-0" />
                <span>Zero Gmail & Drive Access Guarantee</span>
              </div>
              <p className="text-slate-500 leading-relaxed pl-6">
                TaxSense only uses Google OAuth for basic sign-in identity. We never request or access your private Gmail messages or Google Drive storage.
              </p>
            </div>

            <div className="p-3.5 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-slate-200/60 dark:border-white/[0.04] space-y-1 text-left">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <RefreshCw className="w-4 h-4 text-purple-500 shrink-0" />
                <span>Ephemeral Session Memory Purge</span>
              </div>
              <p className="text-slate-500 leading-relaxed pl-6">
                Guest sessions clear on tab close or 30 min idle, with nothing on our servers. Signed-in workspaces stay in our database until you delete them in Settings.
              </p>
            </div>
          </div>

          {/* Footer Seal */}
          <div className="pt-3 border-t border-slate-200 dark:border-white/[0.06] flex items-center justify-between text-[10px] text-slate-400 font-mono">
            <span className="flex items-center gap-1">
              <Cpu className="w-3.5 h-3.5 text-emerald-500" />
              Gemini API: AI copilot, and Form 16s you choose to send
            </span>
            <button
              onClick={onClose}
              className="px-4 py-2 bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-bold rounded-xl text-xs uppercase cursor-pointer"
            >
              Close
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
