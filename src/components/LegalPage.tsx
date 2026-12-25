import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { HOME_PATH } from '../routes/stepRoutes';
import { LegalSection } from './landing/LegalSection';

/** /privacy and /terms: the landing page's own legal text, one document per address. */
export default function LegalPage({ document }: { document: 'privacy' | 'terms' }) {
  return (
    <MotionConfig reducedMotion="user">
      <main className="min-h-screen bg-gradient-to-b from-sky-100 via-slate-50 to-emerald-50 dark:bg-[#020202] dark:from-transparent dark:via-transparent dark:to-transparent text-slate-900 dark:text-slate-100 font-sans">
        <div className="max-w-5xl mx-auto px-6 pt-8">
          <Link to={HOME_PATH} className="inline-flex items-center gap-2 text-sm font-bold text-blue-600 dark:text-blue-400 hover:underline">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to TaxSense</span>
          </Link>
        </div>
        <LegalSection only={document} />
      </main>
    </MotionConfig>
  );
}
