import { useEffect, useState } from 'react';
import { AlertTriangle, Check, FileEdit, HelpCircle, ShieldAlert, X } from 'lucide-react';
import type { RPCError } from '../api/client';
import type { PendingServerRequest } from '../types';

interface Props {
  request: PendingServerRequest | null;
  onRespond: (id: unknown, result: unknown, epoch?: number, rpcError?: RPCError) => Promise<void>;
}

interface QuestionItem {
  id: string;
  header?: string;
  question: string;
  isOther?: boolean;
  options?: Array<{ label: string; description?: string }>;
}

function formatCommandParam(cmd: unknown): string {
  if (typeof cmd === 'string') return cmd;
  if (Array.isArray(cmd)) return cmd.map((x) => String(x)).join(' ');
  return '';
}

export function ApprovalModal({ request, onRespond }: Props) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    setAnswers({});
    setSubmitting(false);
    setErrorText(null);
  }, [request?.key, request?.epoch]);

  if (!request) return null;

  const p = request.params || {};

  const submitDecision = async (result: unknown, rpcError?: RPCError) => {
    if (submitting) return;
    setSubmitting(true);
    setErrorText(null);
    try {
      await onRespond(request.id, result, request.epoch, rpcError);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to deliver decision');
    } finally {
      setSubmitting(false);
    }
  };

  if (request.method === 'item/tool/requestUserInput') {
    const questions = Array.isArray(p.questions) ? (p.questions as QuestionItem[]) : [];
    const submitQuestions = async () => {
      if (submitting) return;
      const formatted: Record<string, { answers: string[] }> = {};
      for (const q of questions) {
        const val = (answers[q.id] || '').trim();
        formatted[q.id] = { answers: val ? [val] : [] };
      }
      setSubmitting(true);
      setErrorText(null);
      try {
        await onRespond(request.id, { answers: formatted }, request.epoch);
        setAnswers({});
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : 'Failed to submit answer');
      } finally {
        setSubmitting(false);
      }
    };

    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center">
        <div className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-[#111827] p-5 shadow-2xl">
          <div className="mb-3 flex items-center gap-2.5 text-sky-400">
            <HelpCircle className="h-5 w-5 shrink-0" />
            <h2 className="text-base font-semibold text-slate-100">Codex Needs Input</h2>
          </div>
          {errorText && (
            <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {errorText}
            </div>
          )}
          <div className="space-y-4">
            {questions.map((q) => (
              <div key={q.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                {q.header && (
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">{q.header}</div>
                )}
                <p className="text-sm text-slate-100">{q.question}</p>
                {Array.isArray(q.options) && q.options.length > 0 && (
                  <div className="space-y-1.5">
                    {q.options.map((opt) => {
                      const selected = answers[q.id] === opt.label;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          disabled={submitting}
                          onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt.label }))}
                          className={`w-full rounded-lg border px-3 py-2 text-left text-xs transition ${
                            selected
                              ? 'border-sky-500 bg-sky-500/15 text-sky-200'
                              : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <div className="font-medium">{opt.label}</div>
                          {opt.description && <div className="mt-0.5 text-[11px] text-slate-400">{opt.description}</div>}
                        </button>
                      );
                    })}
                  </div>
                )}
                <input
                  type="text"
                  disabled={submitting}
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Or type a custom answer..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                />
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitQuestions()}
              className="rounded-xl bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Answer'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isFileChange =
    request.method === 'item/fileChange/requestApproval' || request.method === 'applyPatchApproval';
  const isCommand =
    request.method === 'item/commandExecution/requestApproval' || request.method === 'execCommandApproval';

  if (!isFileChange && !isCommand) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center">
        <div className="w-full max-w-lg rounded-2xl border border-rose-500/40 bg-[#111827] p-5 shadow-2xl">
          <div className="mb-3 flex items-center gap-2.5 text-rose-400">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h2 className="text-base font-semibold text-slate-100">Unsupported Server Request</h2>
          </div>
          <p className="mb-2 text-xs text-slate-300">
            Upstream requested <code className="rounded bg-slate-800 px-1.5 py-0.5 text-rose-200">{request.method}</code>,
            which this web client cannot approve safely.
          </p>
          {errorText && (
            <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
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
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
          >
            <X className="h-4 w-4" /> Reject Unsupported Request
          </button>
        </div>
      </div>
    );
  }

  const title = isFileChange ? 'Approve File Changes' : 'Approve Command Execution';
  const commandText = formatCommandParam(p.command);
  const cwdText = typeof p.cwd === 'string' ? p.cwd : '';
  const reasonText = typeof p.reason === 'string' ? p.reason : '';
  const grantRoot = typeof p.grantRoot === 'string' ? p.grantRoot : '';
  const threadId = typeof p.threadId === 'string' ? p.threadId : '';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center">
      <div className="w-full max-w-lg rounded-2xl border border-amber-500/30 bg-[#111827] p-5 shadow-2xl">
        <div className="mb-3 flex items-center gap-2.5 text-amber-400">
          {isFileChange ? <FileEdit className="h-5 w-5 shrink-0" /> : <ShieldAlert className="h-5 w-5 shrink-0" />}
          <h2 className="text-base font-semibold text-slate-100">{title}</h2>
        </div>

        {errorText && (
          <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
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
            {cwdText && <div className="truncate">cwd: {cwdText}</div>}
            {grantRoot && <div className="truncate text-amber-300">grantRoot: {grantRoot}</div>}
            {threadId && <div className="truncate text-slate-500">thread: {threadId}</div>}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitDecision({ decision: 'accept' })}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            <Check className="h-4 w-4" /> Allow Once
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitDecision({ decision: 'acceptForSession' })}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
          >
            Allow Session
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitDecision({ decision: 'decline' })}
            className="col-span-2 flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50 sm:col-span-1"
          >
            <X className="h-4 w-4" /> Decline
          </button>
        </div>
      </div>
    </div>
  );
}
