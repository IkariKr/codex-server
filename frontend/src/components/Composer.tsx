import { receiveAndroidFiles } from '../androidShare';
import { QuoteInk, insertQuote } from './QuoteInk';
import type { QuoteAction } from './SelectionActions';
import { BranchLabel } from './BranchLabel';
import { usePrediction } from './usePrediction'
import type { CodexWSClient } from '../api/client'
import { locale } from '../i18n'
import { usePreferences } from '../preferences';
import { MessageQueue } from './MessageQueue';
import type { MessageQueueState, QueueItem } from '../messageQueue';
import type { Selection } from '../modelSelection';
import type { UsageState } from './ModelUsage';
import { ModelPicker } from './ModelPicker';
import { t } from '../i18n.ts';
import { shortcut, choices, parseCommand, referencedSkills, type Skill, type Choice } from '../shortcuts';
import { Box, Target, ListChecks, Shrink } from 'lucide-react';
import { ContextMeter } from './ContextMeter';
import type { ContextUsage } from '../contextUsage';
import { AttachmentStrip, type DraftAttachment } from './AttachmentStrip';
import { readDraft, saveDraft } from '../composerDraft';
import { useMemo, useImperativeHandle, useLayoutEffect, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ListPlus, Paperclip, Send, Square, Upload, X } from 'lucide-react';
import type { ModelInfo, UploadedAttachment } from '../types';
import { uploadAttachment, UnauthorizedError } from '../api/client';

function transferFiles(data: DataTransfer): File[] {
  // Clipboard providers may expose a screenshot only as a file item.
  if (data.files.length) return Array.from(data.files);
  return Array.from(data.items).flatMap(item => {
    const file = item.kind === 'file' && item.getAsFile();
    return file ? [file] : [];
  });
}

// Async uploads and queue edits always finish against the originating thread.
function useThreadValue<T>(threadId: string | null, initial: T) {
  const [values, setValues] = useState(new Map<string | null, T>());
  const set = (next: T | ((value: T) => T)) => setValues(prev => {
    const value = typeof next === 'function' ? (next as (value: T) => T)(prev.get(threadId) ?? initial) : next;
    return new Map(prev).set(threadId, value);
  });
  return [values.get(threadId) ?? initial, set] as const;
}

function restoredAttachment(uploaded: UploadedAttachment): DraftAttachment {
  return {
    uploaded,
    preview: uploaded.isImage ? '/api/uploads/' + encodeURIComponent(uploaded.id) + '/' + encodeURIComponent(uploaded.filename) : undefined,
  };
}

interface Props {
  quoteRef?: React.Ref<QuoteAction>;
  speed?: import('../useReplySpeed').ReplySpeed;
  branchRevision: number;
  client: CodexWSClient | null;
  messages: MessageQueueState;
  turnId?: string;
  threadId: string | null;
  draftKey?: string | null;
  usage?: ContextUsage | null;
  offline: boolean;
  disabled: boolean;
  isTurnActive: boolean;
  models: ModelInfo[];
  selection: Selection;
  modelUsage: UsageState;
  mode: 'default' | 'plan';
  blockedReason?: string;
  onSelectionChange: (next: Selection) => void;
  onModeChange: (m: 'default' | 'plan') => void;
  cwd?: string;
  rpc: <T>(method: string, params: Record<string, unknown>) => Promise<T>;
  onSend: (text: string, attachments: UploadedAttachment[], skills: ReturnType<typeof referencedSkills>, plan: boolean, enqueueId?: string) => Promise<void>;
  onInterrupt: () => void;
  onUnauthorized?: () => void;
}

export function Composer({
  quoteRef,
  speed, branchRevision, client, threadId, draftKey, usage, cwd, rpc, messages, turnId,
  disabled, offline,
  isTurnActive,
  models,
  selection, modelUsage,
  mode,
  blockedReason,
  onSelectionChange,
  onModeChange,
  onSend,
  onInterrupt,
  onUnauthorized,
}: Props) {
  const draftScope = draftKey ?? threadId;
  const restored = useMemo(() => readDraft(draftScope), [draftScope]);
  const restoredFiles = useMemo(() => restored.files.map(restoredAttachment), [restored]);
  const [text, setText] = useThreadValue(draftScope, restored.text);
  const prefs = usePreferences()
  const queuing = (isTurnActive && !prefs.steer) || (!isTurnActive && !!messages.queue?.items.length);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const fallbackText = CSS.supports('field-sizing', 'content') ? null : text;
  useLayoutEffect(() => {
    const el = textarea.current;
    const column = el?.closest<HTMLElement>('[data-chat-column]');
    const history = column?.querySelector<HTMLElement>('[data-chat-history]');
    if (!el || !column || !history) return;
    const viewport = window.visualViewport;
    const resize = () => {
      // Leave a small strip of history above the card, accounting for the
      // actual height of the toolbar, attachments, queue and other panels.
      column.style.maxHeight = viewport && document.activeElement === el ? viewport.height + 'px' : '';
      const occupied = Array.from(column.children).reduce((sum, child) =>
        child.contains(history) || getComputedStyle(child).position === 'absolute' ? sum : sum + child.getBoundingClientRect().height, 0);
      const limit = Math.max(34, Math.floor(column.clientHeight - occupied + el.getBoundingClientRect().height - 32));
      if (el.style.maxHeight !== limit + 'px') el.style.maxHeight = limit + 'px';
      if (fallbackText !== null) {
        const scroll = el.scrollTop;
        el.style.height = 'auto';
        el.style.height = Math.min(limit, el.scrollHeight) + 'px';
        el.scrollTop = scroll;
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(column);
    observer.observe(history);
    observer.observe(el.closest<HTMLElement>('[data-composer]')!);
    observer.observe(el);
    el.addEventListener('focus', resize);
    el.addEventListener('blur', resize);
    viewport?.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      el.removeEventListener('focus', resize);
      el.removeEventListener('blur', resize);
      viewport?.removeEventListener('resize', resize);
      column.style.maxHeight = '';
    };
  }, [draftScope, fallbackText]);
  useEffect(() => {
    const el = textarea.current!;
    const bar = thumb.current!;
    let timer = 0;
    function show() {
      const range = el.scrollHeight - el.clientHeight;
      if (range <= 0) return;
      const height = Math.max(18, el.clientHeight ** 2 / el.scrollHeight);
      bar.style.height = height + 'px';
      bar.style.top = (el.clientHeight - height) * el.scrollTop / range + 'px';
      bar.style.opacity = '1';
      clearTimeout(timer);
      timer = window.setTimeout(() => { bar.style.opacity = '0'; }, 600);
    }
    el.addEventListener('scroll', show);
    return () => {
      clearTimeout(timer);
      bar.style.opacity = '0';
      el.removeEventListener('scroll', show);
    };
  }, [draftScope]);
  const [attachments, setAttachments] = useThreadValue<DraftAttachment[]>(draftScope, restoredFiles);
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, []);
  const uploading = attachments.some(item => !item.uploaded && !item.error);
  const hasDraft = !!text.trim() || attachments.length > 0;
  const incomplete = attachments.some(item => !item.uploaded);
  const [restoringQueue, setRestoringQueue] = useThreadValue(draftScope, false);
  const [sending, setSending] = useThreadValue(draftScope, false);
  const [errorText, setErrorText] = useThreadValue<string | null>(draftScope, null);
  const composingRef = useRef(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const dragDepth = useRef(0);
  function clearDrag() {
    dragDepth.current = 0;
    setDraggingFiles(false);
  }
  useEffect(clearDrag, [draftScope]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedModel = selection.model;
  // Disabling a focused textarea dismisses mobile keyboards, even for one frame.
  const editorDisabled = disabled || Boolean(blockedReason);
  const inputDisabled = offline || editorDisabled;

  const {prediction, discard} = usePrediction(client, threadId,
    prefs.predictions && !inputDisabled && !sending && !text && !attachments.length && !messages.queue?.items.length);
  const suggestion = !isTurnActive && prediction;
  const [caret, setCaret] = useState(0);
  const [dismissed, dismiss] = useState(false);
  const [index, highlight] = useState(0);
  const [catalog, setCatalog] = useState<{ cwd?: string; skills: Skill[] }>();
  const [chosen, choose] = useThreadValue<Skill[]>(draftScope, restored.skills);
  // The visible input clears optimistically. Keep the last saved draft until acknowledgement.
  useLayoutEffect(() => {
    if (sending) return;
    saveDraft(draftScope, {
      text, skills: chosen,
      files: attachments.flatMap(item => item.uploaded ? [item.uploaded] : []),
    });
  }, [draftScope, text, chosen, attachments, sending]);
  const [notice, setNotice] = useState('');
  const token = !dismissed && !inputDisabled && !sending && shortcut(text, caret);
  const visible = !!token;
  const options = token ? choices(token, catalog?.cwd === cwd ? catalog?.skills || [] : []) : [];
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  useEffect(() => {
    setNotice('');
    dismiss(true);
  }, [draftScope]);
  useEffect(() => {
    if (!visible) return;
    let stale = false;
    const reload = () => rpcRef.current<{ data: { skills: Skill[] }[] }>('skills/list', { cwds: cwd ? [cwd] : [] })
      .then(r => { if (!stale) setCatalog({cwd, skills:r.data.flatMap(d => d.skills)}); })
      .catch(() => { if (!stale) setErrorText(t('input.skillsFail')); });
    void reload()
    window.addEventListener('codex-skills-changed',reload)
    return () => { stale = true; window.removeEventListener('codex-skills-changed',reload) };
  }, [visible, cwd, draftScope]);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!visible) return;
    const close = (event: PointerEvent) => {
      if (event.target !== textarea.current && !menu.current?.contains(event.target as Node)) dismiss(true);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [visible]);
  useLayoutEffect(() => {
    menu.current?.children[index]?.scrollIntoView({block:'nearest'});
  }, [index, visible]);

  // Restore the caret in the same commit, before the user can type again.
  // Selecting a message can reset the native textarea selection to zero.
  const insertion = useRef<{ threadId: string | null; text: string; selectionStart: number; selectionEnd: number } | null>(null);
  function rememberSelection(field: HTMLTextAreaElement) {
    const { selectionStart, selectionEnd } = field;
    insertion.current = { threadId: draftScope, text: field.value, selectionStart, selectionEnd };
    setCaret(selectionStart);
  }
  const pendingCaret = useRef<{ threadId: string | null; pos: number } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingCaret.current;
    pendingCaret.current = null;
    if (pending && pending.threadId === draftScope) {
      textarea.current?.setSelectionRange(pending.pos, pending.pos);
    }
  });

  useImperativeHandle(quoteRef, () => (selected: string) => {
    const range = insertion.current;
    const { value, pos } = insertQuote(text, selected, range?.threadId === draftScope && range.text === text ? range : null);
    insertion.current = { threadId: draftScope, text: value, selectionStart: pos, selectionEnd: pos };
    setText(value);
    setCaret(pos);
    dismiss(true);
    pendingCaret.current = {threadId: draftScope, pos};
    textarea.current?.focus({ preventScroll: true });
  });

  function selectOption(option: Choice) {
    if (!token) return;
    const skill = option.skill;
    if (!skill && option.key !== 'skills' && option.key !== 'plan' && queuing) {
      dismiss(true);
      setErrorText(t('input.wait'));
      return;
    }
    if (skill) choose(prev => [...prev.filter(s => s.name !== skill.name), skill]);
    if (option.key === 'plan') onModeChange('plan');
    const value = skill ? '$' + skill.name + ' ' : option.key === 'skills' ? '@' :
      option.key === 'plan' ? '' : '/' + option.key + ' ';
    const pos = token.start + value.length;
    setText(text.slice(0,token.start) + value + text.slice(token.end));
    setCaret(pos);
    highlight(0);
    dismiss(option.key !== 'skills');
    textarea.current?.focus();
    pendingCaret.current = {threadId: draftScope, pos};
  }

  const lastEnqueue = useRef<{draft: string; id: string} | undefined>(undefined);
  async function editQueued({id, draft}: QueueItem) {
    if (text || attachments.length) throw new Error(t('queue.draft'));
    if (inputDisabled || sending) return;
    const field = textarea.current;
    setRestoringQueue(true);
    setSending(true);
    try {
      await messages.mutate('remove', {id});
      setText(draft.text);
      setAttachments((draft.attachments || []).map(restoredAttachment));
      choose((draft.skills || []).map(skill => ({ ...skill, enabled: true, description: '' })));
      onSelectionChange(draft.selection);
      onModeChange(draft.mode);
      dismiss(true);
      requestAnimationFrame(() => {
        if (field?.dataset.thread !== threadId || field.value !== draft.text) return;
        field.focus();
        field.setSelectionRange(draft.text.length, draft.text.length);
      });
    } finally {
      setRestoringQueue(false);
      setSending(false);
    }
  }

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || inputDisabled || sending || incomplete) return;
    // Focus during the user gesture, never on async completion: the user may have moved on.
    textarea.current?.focus({ preventScroll: true });
    const command = trimmed.includes('「') ? null : parseCommand(trimmed);
    if (command && command.key !== 'plan' && command.key !== 'skills' && queuing) return setErrorText(t('input.wait'));
    if (command?.key === 'skills') {
      setText('@' + command.arg); setCaret(command.arg.length + 1); dismiss(false); textarea.current?.focus(); return;
    }
    if (command?.key === 'plan') {
      onModeChange('plan');
      if (!command.arg) { setText(''); return; }
    }
    if (command && command.key !== 'plan' && attachments.length) return setErrorText(t('input.attachments'));
    if (command?.key === 'compact' && command.arg) return setErrorText(t('input.noArgs'));
    if ((command?.key === 'compact' || command?.key === 'goal') && !threadId) return setErrorText(t('core.sendFirst'));
    setNotice('');
    setSending(true);
    setText('');
    setErrorText(null);
    const currentAttachments = attachments;
    const originScope = draftScope;
    try {
      if (command?.key === 'compact') {
        await rpc('thread/compact/start', {threadId});
        saveDraft(originScope);
        setNotice(t('input.requested'));
        return;
      }
      if (command?.key === 'goal') {
        const { goal } = await rpc<{goal?: {objective:string}}>(command.arg ? 'thread/goal/set' : 'thread/goal/get',
          command.arg ? {threadId, origin:'user', objective:command.arg, status:'active'} : {threadId});
        saveDraft(originScope);
        setNotice(goal ? t('input.goalNow', { goal: goal.objective }) : t('input.noGoal'));
        return;
      }
      const body = command?.arg || trimmed;
      const files = currentAttachments.map(item => item.uploaded!);
      const skills = referencedSkills(command?.arg || trimmed, chosen);
      const plan = command?.key === 'plan';
      let enqueueId: string | undefined;
      if (queuing) {
        const draft = JSON.stringify([threadId, body, files, skills, selection, plan ? 'plan' : mode]);
        if (lastEnqueue.current?.draft !== draft) {
          const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
          lastEnqueue.current = {draft, id};
        }
        enqueueId = lastEnqueue.current.id;
      }
      await onSend(body, files, skills, plan, enqueueId);
      saveDraft(originScope);
      lastEnqueue.current = undefined;
      choose([]);
      currentAttachments.forEach(releasePreview);
      setAttachments([]);
    } catch (err) {
      // Keep any selection added while the send was awaiting acknowledgement.
      setText(next => next ? text + '\n' + next : text);
      setErrorText(err instanceof Error ? err.message : t('input.sendFail'));
    } finally {
      setSending(false);
    }
  };

  function acceptPrediction() {
    if (!suggestion || composingRef.current) return;
    setText(suggestion);
    setCaret(suggestion.length);
    dismiss(true);
    discard();
    textarea.current?.focus();
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (suggestion && e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); acceptPrediction(); return;
    }
    if (suggestion && e.key === 'Escape') { e.preventDefault(); discard(); return; }
    if (visible && e.key === 'Escape') { e.preventDefault(); dismiss(true); return; }
    if (options.length && !e.shiftKey) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); highlight((index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && options[index]) {
        e.preventDefault(); selectOption(options[index]); return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && (prefs.enter || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  function releasePreview(item: DraftAttachment) {
    if (item.preview && previews.current.delete(item.preview)) URL.revokeObjectURL(item.preview);
  }

  async function uploadBatch(batch: DraftAttachment[]) {
    let unauthorized = false;
    for (const item of batch) {
      if (!item.file) continue;
      try {
        if (unauthorized) throw new UnauthorizedError();
        const uploaded = await uploadAttachment(item.file);
        setAttachments(list => list.map(entry => entry === item ? { ...entry, uploaded } : entry));
      } catch (err) {
        if (!unauthorized && err instanceof UnauthorizedError) {
          unauthorized = true;
          onUnauthorized?.();
        }
        const error = err instanceof Error && err.message || t('input.uploadFail');
        setAttachments(list => list.map(entry => entry === item ? { ...entry, error } : entry));
      }
    }
  }

  function handleFileChange(files: FileList | File[] | null) {
    if (!files?.length || editorDisabled || sending) return;
    if (offline) return setErrorText(t('core.offline'));
    const batch = Array.from(files, file => {
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
      if (preview) previews.current.add(preview);
      return { file, preview };
    });
    setAttachments(list => [...list, ...batch]);
    if (fileInputRef.current) fileInputRef.current.value = '';
    void uploadBatch(batch);
  useEffect(() => {
    if (inputDisabled || sending) return;
    return receiveAndroidFiles((incoming, files) => {
      if (incoming) {
        setText(previous => previous ? previous + '\n' + incoming : incoming);
        dismiss(true);
      }
      if (files.length) handleFileChange(files);
    });
  }, [draftScope, inputDisabled, sending]);

  }

  return (
    <div data-composer className="px-2 pt-0.5 pb-[max(0.15rem,env(safe-area-inset-bottom))] sm:px-6">
      <div className="mx-auto max-w-3xl space-y-2">
        <MessageQueue state={messages} turnId={turnId} disabled={inputDisabled || sending}
          onEdit={editQueued} onError={setErrorText} />
        {notice && <button type="button" role="status" onClick={() => setNotice('')} className="block max-h-20 overflow-auto max-w-full break-words text-left text-xs text-sky-300">{notice} ×</button>}
        {errorText && (
          <div className="flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
            <span>{errorText}</span>
            <button
              type="button"
              onClick={() => setErrorText(null)}
              className="ml-2 text-rose-300 hover:text-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <div
          onDragEnter={event => {
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            dragDepth.current++;
            setDraggingFiles(true);
          }}
          onDragOver={event => {
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = inputDisabled || sending ? 'none' : 'copy';
          }}
          onDragLeave={() => {
            if (dragDepth.current && --dragDepth.current === 0) clearDrag();
          }}
          onDrop={event => {
            clearDrag();
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            handleFileChange(transferFiles(event.dataTransfer));
            textarea.current?.focus({ preventScroll: true });
          }}
          className="composer-shell rounded-[23px] bg-[var(--theme-panel)] p-0.5 pb-0">
          <div className="composer-card relative rounded-[20px] border border-slate-700/45 bg-[color-mix(in_srgb,var(--theme-card)_42%,var(--theme-panel))] px-2 pt-1.5 pb-1 focus-within:border-sky-500/40">
            {draggingFiles && !inputDisabled && !sending && (
              <div role="status" className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center gap-2 rounded-[20px] border-2 border-[var(--theme-accent)] bg-[color-mix(in_srgb,var(--theme-accent)_14%,var(--theme-panel))] text-sm font-medium text-[var(--theme-fg)]">
                <Upload className="size-4" />{t('input.dropFiles')}
              </div>
            )}
            {visible && options.length > 0 && (
              <div ref={menu} role="listbox" id="quick-actions" aria-label={t('input.suggest')}
                className="absolute inset-x-0 bottom-full z-30 mb-2 max-h-[min(34dvh,17rem)] overflow-y-auto overscroll-contain rounded-2xl border border-slate-700 bg-[#151d2c] p-1 shadow-xl">
                {options.map((o,i) => {
                  const Icon = o.key === 'compact' ? Shrink : o.key === 'goal' ? Target : o.key === 'plan' ? ListChecks : Box;
                  return <button type="button" key={o.key} id={'quick-' + i} role="option" aria-selected={i === index}
                    onMouseDown={e => e.preventDefault()} onClick={() => selectOption(o)}
                    className={'flex w-full items-center gap-2 rounded-xl px-2.5 py-3 text-left text-sm text-slate-100 hover:bg-slate-700 ' + (i === index ? 'bg-slate-700/80' : '')}>
                    <Icon size={16} className="shrink-0 text-sky-300" />
                    <span className="max-w-[60%] shrink-0 truncate">{o.title}</span>
                    <span className="truncate text-xs text-slate-400">{o.skill ? o.hint : '/' + o.key + ' · ' + o.hint}</span>
                  </button>;
                })}
              </div>
            )}
            {attachments.length > 0 && (
              <AttachmentStrip
                items={attachments}
                sending={sending}
                retryDisabled={inputDisabled || uploading || sending}
                onRemove={item => {
                  releasePreview(item);
                  setAttachments(list => list.filter(entry => entry !== item));
                }}
                onRetry={item => {
                  const pending = { ...item, error: undefined };
                  setAttachments(list => list.map(entry => entry === item ? pending : entry));
                  void uploadBatch([pending]);
                }}
              />
            )}
            <div className="relative mx-2 flex min-w-0">
              {suggestion && <button type="button" tabIndex={-1} data-testid="prediction"
                title={locale === 'en' ? 'Tap or press Tab to use suggestion' : locale === 'zh-TW' ? '點按或按 Tab 採用建議' : '点击或按 Tab 采用建议'}
                onMouseDown={e=>e.preventDefault()} onClick={acceptPrediction}
                className="absolute inset-y-0 left-0 max-w-[85%] truncate text-left text-sm text-slate-400">
                {suggestion}
              </button>}
              <QuoteInk field={textarea} text={text} />
              <textarea
                ref={textarea}
                data-thread={threadId || undefined}
                rows={1}
                value={text}
                disabled={editorDisabled}
                readOnly={restoringQueue}
                onPaste={event => {
                  const files = transferFiles(event.clipboardData);
                  if (!files.length) return;
                  event.preventDefault();
                  handleFileChange(files);
                }}
                onChange={(e) => {
                  setText(e.target.value);
                  rememberSelection(e.currentTarget);
                  dismiss(false); highlight(0); setNotice('');
                  if (errorText) setErrorText(null);
                }}
                aria-autocomplete="list"
                aria-controls={options.length ? 'quick-actions' : undefined}
                aria-activedescendant={options[index] ? 'quick-' + index : undefined}
                onSelect={e => {
                  const node = document.getSelection()?.anchorNode;
                  if (!node || !e.currentTarget.closest('[data-chat-column]')?.querySelector('[data-chat-history]')?.contains(node))
                    rememberSelection(e.currentTarget);
                }}
                onKeyDown={handleKeyDown}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                placeholder={
                  suggestion ? '' : blockedReason || (queuing ? t('input.follow') : t('input.message'))
                }
                className="composer-field overflow-y-auto overscroll-contain min-w-0 min-h-[34px] flex-1 resize-none bg-transparent py-1.5 text-sm text-slate-100 placeholder-slate-500 outline-none disabled:cursor-not-allowed disabled:opacity-60"
              />
              <span ref={thumb} aria-hidden="true" className="pointer-events-none absolute -right-2 w-1.5 rounded-full bg-slate-400/40 opacity-0 transition-opacity duration-150" />
            </div>
            <div className="flex items-center gap-1 text-slate-400">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => void handleFileChange(e.target.files)}
              />
              <button
                type="button"
                disabled={inputDisabled || uploading || sending}
                onClick={() => fileInputRef.current?.click()}
                title={t('input.attach')}
                className="shrink-0 rounded-xl p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
              >
                <Paperclip className={`size-3.5 ${uploading ? 'animate-pulse text-sky-400' : ''}`} />
              </button>

              <ModelPicker models={models} selection={selection} onChange={onSelectionChange} usage={modelUsage} />

              <div className="flex-1" />
              <ContextMeter key={threadId} usage={usage} limits={modelUsage} model={models.find(m => m.model === selectedModel)} />
              {isTurnActive && !hasDraft ? (
                <button
                  type="button"
                  key="stop"
                  data-testid="turn-stop"
                  disabled={offline}
                  onClick={onInterrupt}
                  title={t('input.stop')}
                  className="relative flex size-[26px] shrink-0 items-center justify-center rounded-full after:absolute after:-inset-1.5 bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                >
                  <Square className="size-2.5 fill-current" />
                </button>
              ) : (
                <button key="send"
                  type="button"
                  disabled={inputDisabled || sending || incomplete || !hasDraft}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => void handleSubmit()}
                  data-testid={queuing ? 'queue-add' : undefined}
                  title={queuing ? t('queue.add') : t('input.send')}
                  className="relative flex size-[26px] shrink-0 items-center justify-center rounded-full after:absolute after:-inset-1.5 bg-sky-500 text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {queuing ? <ListPlus className="size-3.5" /> : <Send className="size-3.5" />}
                </button>
              )}
            </div>
          </div>
          <div data-testid="composer-status" className="flex min-h-7 items-center gap-2 px-3 text-xs text-slate-400 empty:hidden">
            {prefs.showMode && <button
              type="button"
              disabled={disabled || !selectedModel || sending}
              onClick={() => onModeChange(mode === 'plan' ? 'default' : 'plan')}
              className={`shrink-0 whitespace-nowrap rounded-lg border px-2 py-1 font-medium transition ${
                mode === 'plan'
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                  : 'border-transparent bg-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="hidden sm:inline">{t('input.mode')}: </span>{mode === 'plan' ? t('input.plan') : t('input.default')}
            </button>}
            {prefs.showBranch && threadId && <BranchLabel key={threadId} threadId={threadId} revision={branchRevision} />}
            {prefs.showReplySpeed && <span data-testid="reply-speed" className="ml-auto shrink-0 whitespace-nowrap tabular-nums text-[11px] sm:text-xs">
              {t('input.firstToken')} {speed?.first == null ? '—' : speed.first.toFixed(2) + 's'}
              {' · '}{t('input.bodyRate')} {speed?.rate == null ? '—' : speed.rate.toFixed(1)} token/s
            </span>}
          </div>
        </div>
      </div>
    </div>
  );
}
