import { t } from '../i18n.ts';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Eye,
  EyeOff,
  HelpCircle,
  SkipForward,
} from 'lucide-react';
import type {
  PendingServerRequest,
  ToolRequestUserInputQuestion,
  ToolRequestUserInputResponse,
} from '../types';

interface Props {
  request: PendingServerRequest;
  queueCount: number;
  onRespond: (id: unknown, result: ToolRequestUserInputResponse, epoch?: number) => Promise<void>;
}

const AUTO_ADVANCE_MS = 150;

function parseQuestions(params: Record<string, unknown>): ToolRequestUserInputQuestion[] {
  if (!Array.isArray(params.questions)) return [];
  return params.questions.filter(
    (q): q is ToolRequestUserInputQuestion =>
      Boolean(q) && typeof q === 'object' && typeof (q as ToolRequestUserInputQuestion).id === 'string' && typeof (q as ToolRequestUserInputQuestion).question === 'string',
  );
}

function questionHasOptions(q: ToolRequestUserInputQuestion): boolean {
  return Array.isArray(q.options) && q.options.length > 0;
}

export function UserInputPrompt({ request, queueCount, onRespond }: Props) {
  const isPlan = request.method === 'planImplementation';
  const questions = useMemo(() => parseQuestions(request.params || {}), [request.params]);

  const [stepIndex, setStepIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<Record<string, string>>({});
  const [otherText, setOtherText] = useState<Record<string, string>>({});
  const [useOther, setUseOther] = useState<Record<string, boolean>>({});
  const [revealSecret, setRevealSecret] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const advanceTimerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearAdvanceTimer();
    setStepIndex(0);
    setSelectedOption({});
    setOtherText({});
    setUseOther({});
    setRevealSecret({});
    setSubmitting(false);
    setErrorText(null);
  }, [request.key, request.epoch, clearAdvanceTimer]);

  useEffect(() => clearAdvanceTimer, [clearAdvanceTimer]);

  const safeStep = questions.length > 0 ? Math.min(stepIndex, questions.length - 1) : 0;
  const currentQ = questions[safeStep];
  const isFirst = safeStep === 0;
  const isLast = safeStep >= questions.length - 1;
  const hasOptions = currentQ ? questionHasOptions(currentQ) : false;
  const allowsOther = currentQ ? !hasOptions || Boolean(currentQ.isOther) : false;
  const isOtherActive = currentQ ? !hasOptions || Boolean(useOther[currentQ.id]) : false;

  const getAnswerValue = useCallback(
    (q: ToolRequestUserInputQuestion): string => {
      const qHasOptions = questionHasOptions(q);
      if (!qHasOptions || useOther[q.id]) {
        return (otherText[q.id] || '').trim();
      }
      return (selectedOption[q.id] || '').trim();
    },
    [otherText, selectedOption, useOther],
  );

  const hasAnyAnswer = useMemo(
    () => questions.some((q) => getAnswerValue(q).length > 0),
    [questions, getAnswerValue],
  );

  const currentHasAnswer = currentQ ? getAnswerValue(currentQ).length > 0 : false;

  const submit = useCallback(
    async (skip = false) => {
      if (submitting) return;
      clearAdvanceTimer();
      const answers: Record<string, { answers: string[] }> = {};
      for (const q of questions) {
        if (skip) {
          answers[q.id] = { answers: [] };
        } else {
          const val = getAnswerValue(q);
          answers[q.id] = { answers: val ? [val] : [] };
        }
      }
      setSubmitting(true);
      setErrorText(null);
      try {
        await onRespond(request.id, { answers }, request.epoch);
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : t('input.answerFail'));
      } finally {
        setSubmitting(false);
      }
    },
    [clearAdvanceTimer, getAnswerValue, onRespond, questions, request.epoch, request.id, submitting],
  );

  const goToStep = useCallback(
    (idx: number) => {
      clearAdvanceTimer();
      if (idx < 0 || idx >= questions.length) return;
      setStepIndex(idx);
    },
    [clearAdvanceTimer, questions.length],
  );

  const selectPresetOption = useCallback(
    (q: ToolRequestUserInputQuestion, label: string) => {
      if (submitting) return;
      clearAdvanceTimer();
      setSelectedOption((prev) => ({ ...prev, [q.id]: label }));
      setUseOther((prev) => ({ ...prev, [q.id]: false }));
      if (!isLast) {
        advanceTimerRef.current = window.setTimeout(() => {
          advanceTimerRef.current = null;
          setStepIndex((prev) => (prev === safeStep && prev < questions.length - 1 ? prev + 1 : prev));
        }, AUTO_ADVANCE_MS);
      }
    },
    [clearAdvanceTimer, isLast, questions.length, safeStep, submitting],
  );

  const activateOtherOption = useCallback(
    (q: ToolRequestUserInputQuestion) => {
      if (submitting) return;
      clearAdvanceTimer();
      setUseOther((prev) => ({ ...prev, [q.id]: true }));
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
    },
    [clearAdvanceTimer, submitting],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (submitting) return;

      const target = e.target as HTMLElement | null;
      const inEditable =
        target != null &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape') {
        e.preventDefault();
        void submit(true);
        return;
      }

      if (!currentQ) return;

      if (!inEditable) {
        if (e.key === 'ArrowLeft' && questions.length > 1 && !isFirst) {
          e.preventDefault();
          goToStep(safeStep - 1);
          return;
        }
        if (e.key === 'ArrowRight' && questions.length > 1 && !isLast) {
          e.preventDefault();
          goToStep(safeStep + 1);
          return;
        }
        if (/^[1-9]$/.test(e.key) && hasOptions && Array.isArray(currentQ.options)) {
          const num = Number(e.key);
          if (num <= currentQ.options.length) {
            e.preventDefault();
            selectPresetOption(currentQ, currentQ.options[num - 1].label);
            return;
          }
          if (currentQ.isOther && num === currentQ.options.length + 1) {
            e.preventDefault();
            activateOtherOption(currentQ);
            return;
          }
        }
        if (e.key === 'Enter') {
          if (!isLast && currentHasAnswer) {
            e.preventDefault();
            goToStep(safeStep + 1);
          } else if (isLast && hasAnyAnswer) {
            e.preventDefault();
            void submit(false);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activateOtherOption,
    currentHasAnswer,
    currentQ,
    goToStep,
    hasAnyAnswer,
    hasOptions,
    isFirst,
    isLast,
    questions.length,
    safeStep,
    selectPresetOption,
    submit,
    submitting,
  ]);

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!isLast) {
        goToStep(safeStep + 1);
      } else if (hasAnyAnswer) {
        void submit(false);
      }
    }
  };

  if (questions.length === 0) {
    return (
      <div className={`border-t border-slate-800/80 bg-[#0d131f] px-3 pt-2.5 sm:px-6 ${isPlan ? 'max-h-[45dvh] shrink-0 overflow-y-auto' : ''}`}>
        <div className="mx-auto max-w-3xl rounded-2xl border border-sky-500/35 bg-[#101827] p-3.5 shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sky-400">
              <HelpCircle className="h-4 w-4 shrink-0" />
              <span className="text-xs font-semibold text-slate-100">{t('input.empty')}</span>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submit(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              <SkipForward className="h-3.5 w-3.5" /> {t('input.skip')}
            </button>
          </div>
          {errorText && (
            <div className="mt-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
              {errorText}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`border-t border-slate-800/80 bg-[#0d131f] px-3 pt-2.5 sm:px-6 ${isPlan ? 'max-h-[45dvh] shrink-0 overflow-y-auto' : ''}`}>
      <div className="mx-auto max-w-3xl rounded-2xl border border-sky-500/35 bg-[#101827] shadow-lg">
        {/* Header bar */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <HelpCircle className="h-4 w-4 shrink-0 text-sky-400" />
            <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-sky-300">
              {currentQ.header || t('input.needed')}
            </span>
            {queueCount > 1 && (
              <span className="shrink-0 rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                {t('input.queuePosition', {count: queueCount})}
              </span>
            )}
          </div>

          {questions.length > 1 && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={isFirst || submitting}
                onClick={() => goToStep(safeStep - 1)}
                title={t('input.prev')}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[2.5rem] text-center font-mono text-[11px] text-slate-300">
                {safeStep + 1} / {questions.length}
              </span>
              <button
                type="button"
                disabled={isLast || submitting}
                onClick={() => goToStep(safeStep + 1)}
                title={t('input.nextQ')}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-35"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        {/* Question body */}
        <div className="max-h-[45dvh] space-y-2.5 overflow-y-auto px-3.5 py-3">
          {errorText && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
              {errorText}
            </div>
          )}

          <p className="text-sm font-medium leading-snug text-slate-100">{currentQ.question}</p>

          {hasOptions && Array.isArray(currentQ.options) && (
            <div className="space-y-1.5">
              {currentQ.options.map((opt, idx) => {
                const isSelected = !useOther[currentQ.id] && selectedOption[currentQ.id] === opt.label;
                return (
                  <button
                    key={`${currentQ.id}:${opt.label}`}
                    type="button"
                    disabled={submitting}
                    onClick={() => selectPresetOption(currentQ, opt.label)}
                    className={`flex min-h-[40px] w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition disabled:opacity-50 ${
                      isSelected
                        ? 'border-sky-400 bg-sky-500/15 text-sky-100'
                        : 'border-slate-700/80 bg-slate-950/60 text-slate-200 hover:border-slate-600 hover:bg-slate-900/70'
                    }`}
                  >
                    <span
                      className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-semibold ${
                        isSelected
                          ? 'bg-sky-500 text-slate-950'
                          : 'border border-slate-700 bg-slate-900 text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium leading-snug">{isPlan ? (idx === 0 ? t('input.implement') : t('input.continue')) : opt.label}</div>
                      {opt.description && (
                        <div className="mt-0.5 text-[11px] leading-snug text-slate-400">{opt.description}</div>
                      )}
                    </div>
                  </button>
                );
              })}

              {currentQ.isOther && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => activateOtherOption(currentQ)}
                  className={`flex min-h-[40px] w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition disabled:opacity-50 ${
                    useOther[currentQ.id]
                      ? 'border-sky-400 bg-sky-500/15 text-sky-100'
                      : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600 hover:bg-slate-900/70'
                  }`}
                >
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-semibold ${
                      useOther[currentQ.id]
                        ? 'bg-sky-500 text-slate-950'
                        : 'border border-slate-700 bg-slate-900 text-slate-400'
                    }`}
                  >
                    {currentQ.options.length + 1}
                  </span>
                  <span className="text-xs font-medium">{t('input.other')}</span>
                </button>
              )}
            </div>
          )}

          {allowsOther && isOtherActive && (
            <div className="relative flex items-center">
              <input
                ref={inputRef}
                type={currentQ.isSecret && !revealSecret[currentQ.id] ? 'password' : 'text'}
                autoComplete="off"
                autoFocus={!hasOptions || Boolean(useOther[currentQ.id])}
                disabled={submitting}
                value={otherText[currentQ.id] || ''}
                onChange={(e) => setOtherText((prev) => ({ ...prev, [currentQ.id]: e.target.value }))}
                onKeyDown={handleInputKeyDown}
                placeholder={currentQ.isSecret ? t('input.secret') : t('input.type')}
                className={`w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500 ${
                  currentQ.isSecret ? 'pr-9' : ''
                }`}
              />
              {currentQ.isSecret && (
                <button
                  type="button"
                  onClick={() => setRevealSecret((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }))}
                  title={revealSecret[currentQ.id] ? t('input.hide') : t('input.show')}
                  className="absolute right-2 rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                >
                  {revealSecret[currentQ.id] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submit(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
            >
              <SkipForward className="h-3.5 w-3.5" />
              <span>{t('input.skip')}</span>
            </button>
            <span className="hidden text-[10px] text-slate-500 sm:inline">
              {hasOptions ? t('input.keys') : 'Enter · Esc'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {questions.length > 1 && (
              <div className="hidden items-center gap-1 sm:flex" aria-hidden="true">
                {questions.map((q, idx) => {
                  const answered = getAnswerValue(q).length > 0;
                  const active = idx === safeStep;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => goToStep(idx)}
                      title={t('input.question', { n: idx + 1 })}
                      className={`h-1.5 rounded-full transition-all ${
                        active
                          ? 'w-4 bg-sky-400'
                          : answered
                            ? 'w-1.5 bg-sky-400/50 hover:bg-sky-400/80'
                            : 'w-1.5 bg-slate-600 hover:bg-slate-500'
                      }`}
                    />
                  );
                })}
              </div>
            )}

            {!isLast ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => goToStep(safeStep + 1)}
                className="inline-flex items-center gap-1 rounded-xl bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
              >
                <span>{t('input.next')}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting || !hasAnyAnswer}
                onClick={() => void submit(false)}
                className="inline-flex items-center gap-1 rounded-xl bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span>{submitting ? t('input.submitting') : isPlan ? t('input.confirm') : t('input.submit')}</span>
                {!submitting && <CornerDownLeft className="h-3 w-3" />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
