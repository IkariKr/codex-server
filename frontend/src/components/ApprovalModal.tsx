import { t } from '../i18n.ts';
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AlertTriangle, Check, FileEdit, ShieldAlert, X } from 'lucide-react';
import type { RPCError } from '../api/client';
import type { PendingServerRequest } from '../types';

interface Props {
  request: PendingServerRequest | null;
  onRespond: (id: unknown, result: unknown, epoch?: number, rpcError?: RPCError) => Promise<void>;
}

function formatCommandParam(cmd: unknown): string {
  if (typeof cmd === 'string') return cmd;
  if (Array.isArray(cmd)) return cmd.map((x) => String(x)).join(' ');
  return '';
}

export function ApprovalModal({ request, onRespond }: Props) {
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const activeKey = request ? `${request.key}:${request.epoch ?? ''}` : null;

  useEffect(() => {
    setSubmitting(false);
    setErrorText(null);
  }, [request?.key, request?.epoch]);

  useEffect(() => {
    if (!activeKey) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && !dialogRef.current?.contains(active)) {
      prevFocusRef.current = active;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [activeKey]);

  useEffect(() => {
    if (activeKey) return;
    const previous = prevFocusRef.current;
    prevFocusRef.current = null;
    if (previous && previous.isConnected) {
      previous.focus({ preventScroll: true });
    }
  }, [activeKey]);

  useEffect(() => {
    return () => {
      const previous = prevFocusRef.current;
      prevFocusRef.current = null;
      if (previous && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  if (!request) return null;

  const p = request.params || {};

  const submitDecision = async (result: unknown, rpcError?: RPCError) => {
    if (submitting) return;
    setSubmitting(true);
    setErrorText(null);
    try {
      await onRespond(request.id, result, request.epoch, rpcError);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : t('input.decision'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDialogKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      // Never auto-decline an approval on Escape; keep focus safely inside the modal.
      e.stopPropagation();
      return;
    }
    if (e.key !== 'Tab') return;
    const container = dialogRef.current;
    if (!container) return;
    const focusables = Array.from(
      container.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!focusables.length) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (e.shiftKey) {
      if (!active || active === first || !container.contains(active) || active === headingRef.current) {
        e.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !container.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  };

  const focusRing =
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--theme-accent)';

  const isFileChange =
    request.method === 'item/fileChange/requestApproval' || request.method === 'applyPatchApproval';
  const isCommand =
    request.method === 'item/commandExecution/requestApproval' || request.method === 'execCommandApproval';

  if (!isFileChange && !isCommand) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onKeyDown={handleDialogKeyDown}
          className="w-full max-w-lg rounded-2xl border border-rose-500/40 bg-[#111827] p-5 shadow-2xl ring-1 ring-(--theme-border)"
        >
          <div className="mb-3 flex items-center gap-2.5 text-rose-400">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h2
              id={titleId}
              ref={headingRef}
              tabIndex={-1}
              className="text-base font-semibold text-slate-100 focus:outline-none"
            >
              {t('input.unsupported')}
            </h2>
          </div>
          <p className="mb-2 text-xs text-slate-300">
            {t('input.unsafe', { method: request.method })}
          </p>
          {errorText && (
            <div
              role="alert"
              className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {errorText}
            </div>
          )}
          <pre className="mb-4 max-h-40 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
            {JSON.stringify(p, null, 2)}
          </pre>
          <button
            type="button"
            disabled={submitting}
            onClick={() =>
              void submitDecision(undefined, {
                code: -32601,
                message: `Unsupported server request method in web UI: ${request.method}`,
              })
            }
            className={`flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50 ${focusRing}`}
          >
            <X className="h-4 w-4" /> {t('input.reject')}
          </button>
        </div>
      </div>
    );
  }

  const title = isFileChange ? t('input.files') : t('input.command');
  const commandText = formatCommandParam(p.command);
  const cwdText = typeof p.cwd === 'string' ? p.cwd : '';
  const reasonText = typeof p.reason === 'string' ? p.reason : '';
  const grantRoot = typeof p.grantRoot === 'string' ? p.grantRoot : '';
  const threadId = typeof p.threadId === 'string' ? p.threadId : '';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleDialogKeyDown}
        className="w-full max-w-lg rounded-2xl border border-amber-500/40 bg-[#111827] p-5 shadow-2xl ring-1 ring-(--theme-border)"
      >
        <div className="mb-3 flex items-center gap-2.5 text-amber-400">
          {isFileChange ? <FileEdit className="h-5 w-5 shrink-0" /> : <ShieldAlert className="h-5 w-5 shrink-0" />}
          <h2
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className="text-base font-semibold text-slate-100 focus:outline-none"
          >
            {title}
          </h2>
        </div>

        {errorText && (
          <div
            role="alert"
            className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            {errorText}
          </div>
        )}

        {reasonText && <p className="mb-3 text-sm text-slate-300">{reasonText}</p>}

        {commandText && (
          <pre className="mb-3 max-h-48 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300">
            {commandText}
          </pre>
        )}

        {(cwdText || grantRoot || threadId) && (
          <div className="mb-4 space-y-1 font-mono text-[11px] text-slate-400">
            {cwdText && <div className="truncate">{t('input.cwd')}: {cwdText}</div>}
            {grantRoot && <div className="truncate text-amber-300">{t('input.root')}: {grantRoot}</div>}
            {threadId && <div className="truncate text-slate-500">{t('input.thread')}: {threadId}</div>}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitDecision({ decision: 'accept' })}
            className={`flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-semibold text-emerald-950 hover:bg-emerald-400 disabled:opacity-50 ${focusRing}`}
          >
            <Check className="h-4 w-4" /> {t('input.once')}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitDecision({ decision: 'acceptForSession' })}
            className={`rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 ${focusRing}`}
          >
            {t('input.session')}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitDecision({ decision: 'decline' })}
            className={`col-span-2 flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50 sm:col-span-1 ${focusRing}`}
          >
            <X className="h-4 w-4" /> {t('input.decline')}
          </button>
        </div>
      </div>
    </div>
  );
}
