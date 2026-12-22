import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTaxStore } from '../store/useTaxStore';
import type { AgeGroup, EmployerType } from '../types';
import { formatINR } from '../utils/taxCalculator';

const FIELD_CLASS =
  'w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-white/[0.06] rounded-lg text-xs font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500';

const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <label className="block space-y-1.5">
    <span className="block text-slate-700 dark:text-slate-300 font-semibold">{label}</span>
    {children}
    {hint && <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{hint}</span>}
  </label>
);

const AmountField: React.FC<{
  label: string;
  hint?: string;
  value: number | undefined;
  onChange: (value: number) => void;
}> = ({ label, hint, value, onChange }) => (
  <Field label={`${label} (₹)`} hint={hint}>
    <input
      type="text"
      inputMode="numeric"
      placeholder="0"
      value={value ? value.toLocaleString('en-IN') : ''}
      onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, '')))}
      className={`${FIELD_CLASS} font-mono text-right`}
    />
  </Field>
);

interface PanelProps {
  expanded: boolean;
  onToggle: () => void;
}

const Panel: React.FC<PanelProps & { title: string; children: React.ReactNode }> = ({
  title,
  expanded,
  onToggle,
  children,
}) => (
  <div className="border-b border-slate-200 dark:border-white/[0.04]">
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      className="w-full py-4.5 px-5 flex items-center justify-between text-left font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-55/50 dark:hover:bg-white/[0.01] transition-all text-xs uppercase tracking-wider"
    >
      <span>{title}</span>
      {expanded ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
    </button>
    {expanded && (
      <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-5 bg-slate-50/50 dark:bg-[#070A0F] border-t border-slate-200 dark:border-white/[0.02] text-xs">
        {children}
      </div>
    )}
  </div>
);

/** Age, employer type and earlier losses: facts that change the tax but are not on a Form 16. */
export const AboutYouPanel: React.FC<PanelProps> = (props) => {
  const profile = useTaxStore((s) => s.incomeProfile);
  const depositInterest = useTaxStore((s) => s.confirmedDeductions['80TTB']);
  const setIncomeProfile = useTaxStore((s) => s.setIncomeProfile);
  const updateDeduction = useTaxStore((s) => s.updateDeduction);
  const ageGroup = profile.ageGroup ?? 'below60';

  return (
    <Panel title="Age, Employer & Past Losses" {...props}>
      <Field label="Age on 31 March 2026" hint="From 60, the old regime has a higher tax-free limit.">
        <select
          value={ageGroup}
          onChange={(e) => setIncomeProfile({ ageGroup: e.target.value as AgeGroup })}
          className={FIELD_CLASS}
        >
          <option value="below60">Below 60</option>
          <option value="60to79">60 to 79</option>
          <option value="80plus">80 or above</option>
        </select>
      </Field>
      <Field label="Employer" hint="Sets the old-regime limit on employer NPS: 14% of basic pay for government, 10% for others.">
        <select
          value={profile.employerType ?? 'private'}
          onChange={(e) => setIncomeProfile({ employerType: e.target.value as EmployerType })}
          className={FIELD_CLASS}
        >
          <option value="private">Private or other</option>
          <option value="government">Central or state government</option>
        </select>
      </Field>
      {ageGroup !== 'below60' && (
        <AmountField
          label="Bank and deposit interest, 80TTB"
          hint="Up to ₹50,000, old regime only. Include the same interest in Other Income."
          value={depositInterest}
          onChange={(v) => updateDeduction('80TTB', v)}
        />
      )}
      <AmountField
        label="Short-term capital loss from earlier years"
        hint="Only losses from the last 8 years, from returns filed on time."
        value={profile.broughtForwardStcl}
        onChange={(v) => setIncomeProfile({ broughtForwardStcl: v })}
      />
      <AmountField
        label="Long-term capital loss from earlier years"
        hint="Can only reduce long-term gains."
        value={profile.broughtForwardLtcl}
        onChange={(v) => setIncomeProfile({ broughtForwardLtcl: v })}
      />
    </Panel>
  );
};

export const HousePropertyPanel: React.FC<PanelProps> = (props) => {
  const rentReceived = useTaxStore((s) => s.incomeProfile.rentReceived);
  const pastPropertyLoss = useTaxStore((s) => s.incomeProfile.broughtForwardPropertyLoss);
  const deductions = useTaxStore((s) => s.confirmedDeductions);
  const setIncomeProfile = useTaxStore((s) => s.setIncomeProfile);
  const updateDeduction = useTaxStore((s) => s.updateDeduction);

  return (
    <Panel title="Home Loan & Rent (Section 24b)" {...props}>
      <AmountField
        label="Loan interest, home you live in"
        hint="Up to ₹2,00,000. Old regime only."
        value={deductions.section24b}
        onChange={(v) => updateDeduction('section24b', v)}
      />
      <AmountField
        label="Rent received in the year"
        hint="After municipal taxes. 30% is deducted automatically. Don't include it in Other Income."
        value={rentReceived}
        onChange={(v) => setIncomeProfile({ rentReceived: v })}
      />
      <AmountField
        label="Loan interest, property you rent out"
        hint="Reduces rent in both regimes. Beyond the rent, the old regime allows up to ₹2,00,000 against other income; the new regime allows none."
        value={deductions.section24bLetOut}
        onChange={(v) => updateDeduction('section24bLetOut', v)}
      />
      <AmountField
        label="House-property loss from earlier years"
        hint="Only losses from the last 8 years. Old regime only, and it can only reduce rent."
        value={pastPropertyLoss}
        onChange={(v) => setIncomeProfile({ broughtForwardPropertyLoss: v })}
      />
    </Panel>
  );
};

/**
 * The deductions form used to save all home-loan interest as rented-property interest.
 * Those users have no rent entered, because the rent field did not exist then.
 */
export const HomeLoanCheckNotice: React.FC = () => {
  const rentReceived = useTaxStore((s) => s.incomeProfile.rentReceived);
  const letOutInterest = useTaxStore((s) => s.confirmedDeductions.section24bLetOut);
  if (!letOutInterest || rentReceived) return null;

  return (
    <div
      role="note"
      className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-left text-slate-700 dark:text-slate-300 leading-relaxed space-y-1"
    >
      <p className="font-bold text-slate-900 dark:text-slate-100">Check your home-loan interest</p>
      <p>
        {formatINR(letOutInterest)} is saved as interest on a property you rent out, but no rent is entered. An earlier
        version of this form saved all home-loan interest this way.
      </p>
      <p>
        If the loan is for the home you live in, go to Edit Deductions, open Home Loan &amp; Rent, enter the amount
        under &ldquo;Loan interest, home you live in&rdquo; and clear the rented-property amount. If you do rent the
        property out, enter the rent you received.
      </p>
    </div>
  );
};
