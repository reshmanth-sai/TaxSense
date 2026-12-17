import { AlertCircle, RefreshCw } from 'lucide-react';

interface SignOutPendingDialogProps {
  isRetrying: boolean;
  onRetry: () => void;
}

/** Shown instead of the app until the server confirms the sign-out. Cannot be dismissed. */
export function SignOutPendingDialog({ isRetrying, onRetry }: SignOutPendingDialogProps) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-slate-100 dark:bg-slate-950 font-sans">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sign-out-pending-title"
        aria-describedby="sign-out-pending-description"
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-6 shadow-2xl space-y-5"
      >
        <div className="flex items-start gap-3">
          <AlertCircle className="w-6 h-6 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div className="space-y-2">
            <h2 id="sign-out-pending-title" className="text-lg font-bold">
              Sign-out did not finish
            </h2>
            <p id="sign-out-pending-description" className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Your tax data was cleared from this browser, but the server has not confirmed the sign-out. Your session
              may still be active. Try again before you leave this device.
            </p>
          </div>
        </div>
        <button
          type="button"
          autoFocus
          aria-disabled={isRetrying}
          onClick={() => {
            if (!isRetrying) onRetry();
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer aria-disabled:opacity-60 aria-disabled:cursor-wait"
        >
          <RefreshCw className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span aria-live="polite">{isRetrying ? 'Signing out...' : 'Try again'}</span>
        </button>
      </div>
    </div>
  );
}
