import { useEffect, useRef, useState } from 'react';
import type { CloudWorkspaceSnapshot } from '../services/CloudWorkspaceSync';
import { formatINR } from '../utils/taxCalculator';

interface Props {
  local: CloudWorkspaceSnapshot;
  cloud: Record<string, any> | null;
  cloudUpdatedAt: string | null;
  accountEmail: string;
  onUseLocal: () => void;
  onUseAccount: () => void;
  onClose: () => void;
}

function Summary({ title, workspace, note }: { title: string; workspace: Record<string, any> | null; note: string }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-xs space-y-1">
      <p className="font-semibold text-sm">{title}</p>
      <p>Gross salary: {formatINR(workspace?.incomeProfile?.grossSalary || 0)}</p>
      <p>Deductions entered: {Object.values(workspace?.confirmedDeductions || {}).filter(Boolean).length}</p>
      <p>Uploaded documents: {workspace?.uploadedFiles?.length || 0}</p>
      <p>Saved returns: {workspace?.filingHistory?.length || 0}</p>
      <p>Chat messages: {workspace?.chatHistory?.length || 0}</p>
      <p className="text-slate-600 dark:text-slate-300">{note}</p>
    </div>
  );
}

const BUTTON =
  'w-full px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer';

export function SignInConflictDialog({ local, cloud, cloudUpdatedAt, accountEmail, onUseLocal, onUseAccount, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(local, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'taxsense-session-work.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="sign-in-conflict-title"
      className="m-auto w-full max-w-lg rounded-2xl p-6 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 backdrop:bg-slate-950/80"
    >
      <div className="space-y-4">
        <h2 id="sign-in-conflict-title" className="text-lg font-bold">
          {confirmingDiscard ? "Discard this session's work?" : 'Which tax data do you want to keep?'}
        </h2>
        {confirmingDiscard ? (
          <>
            <p className="text-sm">
              This session's work will be discarded and cannot be recovered. Your saved account data will be loaded.
            </p>
            <button type="button" className={BUTTON} onClick={() => setConfirmingDiscard(false)}>Go back</button>
            <button type="button" className={BUTTON} onClick={onUseAccount}>Discard this session's work</button>
          </>
        ) : (
          <>
            <p className="text-sm">
              {accountEmail} already has saved tax data that differs from what is on screen. Nothing changes until you choose.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Summary title="This session" workspace={local} note="Not saved to your account" />
              <Summary
                title="Your account"
                workspace={cloud}
                note={cloudUpdatedAt ? `Last saved ${new Date(cloudUpdatedAt).toLocaleString('en-IN')}` : 'Saved earlier'}
              />
            </div>
            {/* First, because the dialog focuses it: a stray Enter must not overwrite anything. */}
            <button type="button" className={BUTTON} onClick={download}>Download this session's work first</button>
            <button type="button" className={BUTTON} onClick={onUseLocal}>Replace account data with this session's work</button>
            <button type="button" className={BUTTON} onClick={() => setConfirmingDiscard(true)}>Keep my saved account data</button>
            <button type="button" className={BUTTON} onClick={() => ref.current?.close()}>Decide later</button>
          </>
        )}
      </div>
    </dialog>
  );
}
