import { useRef, useState, type KeyboardEvent } from 'react';
import { Paperclip, Send, Square, X } from 'lucide-react';
import type { ModelInfo, UploadedAttachment } from '../types';
import { uploadAttachment, UnauthorizedError } from '../api/client';

interface Props {
  disabled: boolean;
  isTurnActive: boolean;
  models: ModelInfo[];
  selectedModel: string;
  effort: string;
  blockedReason?: string;
  mode: 'default' | 'plan';
  onModelChange: (m: string) => void;
  onEffortChange: (e: string) => void;
  onModeChange: (m: 'default' | 'plan') => void;
  onSend: (text: string, attachments: UploadedAttachment[]) => Promise<void>;
  onInterrupt: () => void;
  onUnauthorized?: () => void;
}

export function Composer({
  disabled,
  isTurnActive,
  models,
  selectedModel,
  effort,
  blockedReason,
  mode,
  onModelChange,
  onEffortChange,
  onModeChange,
  onSend,
  onInterrupt,
  onUnauthorized,
}: Props) {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const composingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const inputDisabled = disabled || Boolean(blockedReason);
  const activeModel = models.find((m) => m.model === selectedModel) || models[0];
  const efforts = activeModel?.supportedReasoningEfforts?.map((x) => x.reasoningEffort) || [
    'low',
    'medium',
    'high',
    'xhigh',
  ];

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || inputDisabled || sending || uploading) return;
    setSending(true);
    setErrorText(null);
    const currentAttachments = attachments;
    try {
      await onSend(trimmed, currentAttachments);
      setText('');
      setAttachments([]);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
        return;
      }
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleFileChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setErrorText(null);
    try {
      for (const file of Array.from(files)) {
        const uploaded = await uploadAttachment(file);
        setAttachments((prev) => [...prev, uploaded]);
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized?.();
      }
      setErrorText(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="border-t border-slate-800/80 bg-[#0d131f] px-3 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))] sm:px-6">
      <div className="mx-auto max-w-3xl space-y-2">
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
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {attachments.map((att) => (
              <span
                key={att.id}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
              >
                <span className="max-w-44 truncate font-mono">{att.filename}</span>
                <button
                  type="button"
                  disabled={sending || uploading}
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                  className="text-slate-400 hover:text-rose-300 disabled:opacity-40"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2 rounded-2xl border border-slate-700/80 bg-slate-950/90 p-2 focus-within:border-sky-500/70">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => void handleFileChange(e.target.files)}
          />
          <button
            type="button"
            disabled={inputDisabled || uploading}
            onClick={() => fileInputRef.current?.click()}
            title="Attach image or file"
            className="shrink-0 rounded-xl p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
          >
            <Paperclip className={`h-4 w-4 ${uploading ? 'animate-pulse text-sky-400' : ''}`} />
          </button>

          <textarea
            rows={1}
            value={text}
            disabled={inputDisabled || sending || uploading}
            onChange={(e) => {
              setText(e.target.value);
              if (errorText) setErrorText(null);
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            placeholder={blockedReason || (isTurnActive ? 'Send follow-up steer to running turn...' : 'Message Codex...')}
            className="max-h-36 min-h-[38px] flex-1 resize-none bg-transparent py-2 text-sm text-slate-100 placeholder-slate-500 outline-none"
          />

          {isTurnActive && (
            <button
              type="button"
              onClick={onInterrupt}
              title="Stop active turn"
              className="shrink-0 rounded-xl bg-rose-500/20 p-2 text-rose-300 hover:bg-rose-500/30"
            >
              <Square className="h-4 w-4 fill-current" />
            </button>
          )}

          <button
            type="button"
            disabled={inputDisabled || sending || uploading || (!text.trim() && attachments.length === 0)}
            onClick={() => void handleSubmit()}
            title="Send"
            className="shrink-0 rounded-xl bg-sky-500 p-2 text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
          {models.length > 0 && (
            <select
              value={selectedModel}
              onChange={(e) => onModelChange(e.target.value)}
              className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 outline-none"
            >
              {models.map((m) => (
                <option key={m.model} value={m.model}>
                  {m.displayName || m.model}
                </option>
              ))}
            </select>
          )}

          <select
            value={effort}
            onChange={(e) => onEffortChange(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 outline-none"
          >
            {efforts.map((ef) => (
              <option key={ef} value={ef}>
                Effort: {ef}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onModeChange(mode === 'plan' ? 'default' : 'plan')}
            className={`rounded-lg border px-2 py-1 font-medium transition ${
              mode === 'plan'
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            {mode === 'plan' ? 'Mode: Plan' : 'Mode: Default'}
          </button>
        </div>
      </div>
    </div>
  );
}
