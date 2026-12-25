import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';
import { reportError } from '../services/errorReporting';

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false
  };

  public static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught runtime exception in React tree:", error, errorInfo);
    reportError(error);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="min-h-screen bg-slate-950 flex items-center justify-center p-6 text-slate-100 font-sans">
          <div className="max-w-md w-full bg-slate-900 border border-white/[0.04] rounded-3xl p-8 space-y-6 text-center shadow-2xl">
            <div className="w-16 h-16 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-8 h-8" aria-hidden="true" />
            </div>

            <div className="space-y-2">
              <h1 className="text-lg font-black tracking-tight text-white">Something went wrong</h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                The problem is on our side. Reload the page first: that keeps the figures you entered in this tab.
              </p>
            </div>

            <div className="flex flex-col gap-2.5 pt-2">
              <button
                onClick={() => window.location.reload()}
                className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm rounded-xl flex items-center justify-center gap-1.5 active:scale-98 transition-all cursor-pointer shadow-lg"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>Reload the page</span>
              </button>

              <button
                onClick={() => { window.location.href = '/'; }}
                className="w-full py-2.5 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 hover:text-white border border-white/[0.04] font-bold text-sm rounded-xl flex items-center justify-center gap-1.5 active:scale-98 transition-all cursor-pointer"
              >
                <Home className="w-4 h-4" aria-hidden="true" />
                <span>Go to the home page</span>
              </button>

              <button
                onClick={() => {
                  try {
                    sessionStorage.removeItem('taxsense_session_cache');
                    localStorage.removeItem('taxsense_session_cache');
                  } catch {}
                  window.location.href = '/';
                }}
                className="w-full py-2 text-slate-400 hover:text-white text-sm underline cursor-pointer"
              >
                Still broken? Clear the figures in this tab and start again
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
