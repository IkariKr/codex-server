import { useState } from 'react';
import { ArrowRight, ChevronDown, LoaderCircle, Paperclip, Pencil, Trash2 } from 'lucide-react';
import { t } from '../i18n';
import type { MessageQueueState, QueueItem } from '../messageQueue';

const reasons = {
  stopped: 'queue.stopped', failed: 'queue.failed', identity: 'queue.identity',
  uncertain: 'queue.uncertain', unavailable: 'queue.unavailable',
  attachment: 'queue.attachment', archived: 'queue.archived',
} as const;
const icon = 'grid h-10 w-10 shrink-0 place-items-center rounded-xl text-slate-400 hover:bg-slate-700 hover:text-sky-300 disabled:opacity-35';

interface Props {
  state: MessageQueueState;
  turnId?: string;
  disabled: boolean;
  onEdit: (item: QueueItem) => Promise<void>;
  onError: (error: string) => void;
}

export function MessageQueue({state, turnId, disabled, onEdit, onError}: Props) {
  const {queue, mutate} = state;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  if (!queue?.items.length) return null;
  const {threadId, items, paused, reason} = queue;
  const folded = collapsed.has(threadId);
  const message = reason && Object.hasOwn(reasons, reason) ? t(reasons[reason as keyof typeof reasons]) : '';
  const toggle = () => setCollapsed(prev => {
    const next = new Set(prev);
    if (folded) next.delete(threadId); else next.add(threadId);
    return next;
  });
  async function perform(fn: () => Promise<void>) {
    if (disabled || busy) return;
    setBusy(true);
    onError('');
    try { await fn(); }
    catch (err) { onError(err instanceof Error ? err.message : t('queue.error')); }
    finally { setBusy(false); }
  }
  return (
    <section className="rounded-2xl border border-slate-700/80 bg-slate-900 px-2" aria-label={t('queue.title')}>
      <div className="flex items-center">
        <button type="button" data-testid="queue-toggle" aria-expanded={!folded} onClick={toggle}
          className="flex h-10 min-w-0 flex-1 items-center gap-2 ps-1 text-sm text-slate-100">
          <span className="shrink-0 font-semibold">{t('queue.title')}</span>
          <span className="rounded-full bg-slate-700/80 px-2 text-xs tabular-nums">{items.length}</span>
          <span role="status" className={'min-w-0 flex-1 truncate text-start text-xs ' + (paused ? 'text-amber-300' : 'text-slate-400')}>
            {paused ? t('queue.paused') : t('queue.wait')}
          </span>
          <ChevronDown size={16} className={'me-2 shrink-0 text-slate-400 transition-transform duration-200 ' + (folded ? '-rotate-90' : '')} />
        </button>
        {paused && <button type="button" data-testid="queue-resume" disabled={busy || disabled}
          onClick={() => perform(() => mutate('resume', {}))}
          className="h-10 px-2 text-sm font-medium text-sky-300 disabled:opacity-40">{t('queue.resume')}</button>}
      </div>
      {paused && message && <p className="px-1 pb-1 text-xs text-amber-200">{message}</p>}
      <div className={'grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ' + (folded ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]')} inert={folded}>
        <div className="min-h-0 overflow-hidden">
          <ul className="max-h-[min(7.5rem,22dvh)] overflow-y-auto overscroll-contain">
            {items.map(item => {
              const {id, draft} = item;
              const files = Array.isArray(draft.attachments) ? draft.attachments : [];
              const text = typeof draft.text === 'string' ? draft.text : '';
              const firstName = files[0]?.filename;
              const sending = item.state === 'sending';
              return <li key={id} data-testid="queue-row" className="flex h-10 items-center gap-0.5 ps-1">
                <span className="min-w-0 flex-1 truncate text-sm text-slate-100" title={text}>
                  {text || (typeof firstName === 'string' ? firstName : '—')}
                </span>
                {!!files.length && <span className="inline-flex items-center gap-0.5 text-xs text-slate-400"><Paperclip size={13}/>{files.length}</span>}
                {sending ? <LoaderCircle size={16} className="mx-3 animate-spin text-sky-400" /> :
                  <button type="button" data-testid="queue-steer" className={icon} title={t('queue.steer')} aria-label={t('queue.steer')}
                    disabled={disabled || busy || !turnId} onClick={() => perform(() => mutate('steer', {id, turnId}))}>
                    <ArrowRight size={18}/>
                  </button>}
                <button type="button" data-testid="queue-edit" className={icon} title={t('queue.edit')} aria-label={t('queue.edit')}
                  disabled={disabled || busy || sending || !draft.selection} onClick={() => perform(() => onEdit(item))}>
                  <Pencil size={16}/>
                </button>
                <button type="button" data-testid="queue-remove" className={icon + ' hover:text-rose-300'} title={t('queue.remove')} aria-label={t('queue.remove')}
                  disabled={disabled || busy || sending} onClick={() => perform(() => mutate('remove', {id}))}>
                  <Trash2 size={16}/>
                </button>
              </li>;
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
