import { jumpToQuote } from './quoteJump';
import { useCodePreview } from '../utils/codeBlock';
import { t } from '../i18n.ts';
import { copyText } from '../utils/clipboard';
import { renderSafeMarkdown } from '../utils/markdown';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Pencil, X, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ThreadItem, TurnRecord } from '../types';
import { messageParts } from '../messageEdit';

export interface Edit {
  threadId: string;
  turns: TurnRecord[];
  index: number;
  item: ThreadItem;
  value: string;
  busy?: boolean;
  rolledBack?: boolean;
  error?: string;
}

export interface EditControls {
  draft?: Edit;
  disabled: boolean;
  begin: (item: ThreadItem, turn: TurnRecord) => void;
  change: (edit?: Edit) => void;
  submit: () => void;
}

export function UserBubble({ item, turn, controls }: {
  item: ThreadItem; turn?: TurnRecord; controls?: EditControls;
}) {
  const [result, setResult] = useState('');
  const { text, images, fileLabels: labels } = messageParts(item);
  const html = useMemo(() => text && renderSafeMarkdown(text, 'user'), [text]);
  const preview = useCodePreview(html || '');
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const hasBody = !!text || labels.length > 0;
  useLayoutEffect(() => {
    const node = body.current;
    const viewport = node?.parentElement;
    if (!node || !viewport || expanded) return;
    const measure = () => setLong(node.offsetHeight > viewport.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [hasBody, expanded]);
  function toggle() {
    const bubble = body.current?.parentElement;
    if (expanded && bubble && bubble.getBoundingClientRect().top < 0) bubble.scrollIntoView({block:'start'});
    setExpanded(!expanded);
  }
  const first = turn?.items.find(i => i.type === 'userMessage') === item;
  const action = 'inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-slate-800 hover:text-white disabled:opacity-40';
  return (
    <div data-question={turn ? item.id : undefined}
      data-time={turn?.startedAt ? turn.startedAt * 1000 : turn?.observedAtMs}
      data-preview={turn ? (text.trim() || labels.join(', ') || t('core.image')).slice(0, 500) : undefined}
      className="group/message flex flex-col items-end">
      <MessageImages images={images} />
      {hasBody && <div
        role={long ? 'button' : undefined} tabIndex={long ? 0 : undefined}
        aria-expanded={long ? expanded : undefined}
        onFocus={event => {
          if (long && !expanded && event.target !== event.currentTarget && event.target.matches(':focus-visible')) setExpanded(true);
        }}
        onClick={event => {
          const quote = (event.target as Element).closest<HTMLElement>('.sent-quote');
          if (quote) {
            jumpToQuote(quote.textContent!.slice(1, -1), quote);
            return;
          }
          const code = (event.target as Element).closest('.md-preview[aria-expanded]');
          if (code) {
            if (long && code.getAttribute('aria-expanded') === 'true') setExpanded(true);
            return;
          }
          if (!long || !window.getSelection()?.isCollapsed ||
              (event.target as Element).closest('a,button,input,textarea,select,summary')) return;
          toggle();
        }}
        onKeyDown={event => {
          if (long && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            toggle();
          }
        }}
        className="user-bubble max-w-[88%] rounded-2xl rounded-br-sm border border-sky-500/25 bg-sky-500/15 px-3.5 py-2.5 text-sm text-slate-100 sm:max-w-[78%]">
        <div className="bubble-window leading-relaxed">
          <div ref={body} className="bubble-body leading-relaxed">
            {html && <div ref={preview} data-message-id={item.id} className="prose-codex leading-relaxed" dangerouslySetInnerHTML={{ __html: html }} />}
            {labels.map((label, i) => <div key={i} className="break-all text-xs text-sky-300">{label}</div>)}
          </div>
        </div>
      </div>}
      {(text || first) && <div className="flex items-center text-slate-400 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/message:opacity-100 focus-within:opacity-100">
        {result === 'error' && <span className="text-xs text-rose-300">{t('files.copyError')}</span>}
        {text && <button type="button" title={t('files.copyMsg')} aria-label={t('files.copyMsg')} className={action}
          onClick={async () => {
            try { await copyText(text); setResult('ok'); } catch { setResult('error'); }
            window.setTimeout(() => setResult(''), 1500);
          }}>{result === 'ok' ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}</button>}
        {first && controls && turn && <button type="button" title={t('files.edit')} aria-label={t('files.edit')}
          disabled={controls.disabled || !!controls.draft} className={action}
          onClick={() => controls.begin(item, turn)}><Pencil size={15} /></button>}
      </div>}
    </div>
  );
}

export function InlineEdit({ edit, controls }: { edit: Edit; controls: EditControls }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { text, images, fileLabels: labels } = messageParts(edit.item);
  const disabled = controls.disabled || edit.busy || !edit.value.trim() || (!edit.rolledBack && edit.value.trim() === text.trim());
  const later = edit.turns.length - edit.index - 1;
  const send = 'rounded-xl bg-sky-400 px-4 py-2 font-medium text-slate-950 disabled:opacity-40';
  return (
    <div className="ml-auto w-full rounded-2xl border border-sky-500/40 bg-[#102637] p-3 text-sm text-slate-100 sm:w-[85%]">
      <MessageImages images={images} />
      <textarea autoFocus aria-label={t('files.editBody')} rows={Math.min(10, Math.max(3, edit.value.split('\n').length))}
        className="w-full resize-y bg-transparent text-base outline-none" value={edit.value} disabled={edit.busy}
        onChange={e => controls.change({ ...edit, value: e.target.value })}
        onKeyDown={e => { if (e.key === 'Escape' && !edit.busy && !e.nativeEvent.isComposing) controls.change(); }} />
      {labels.map((label, i) => <div key={i} className="break-all text-xs text-sky-300">{label}</div>)}
      {edit.error && <p role="alert" className="my-2 text-rose-300">{edit.error}</p>}
      <div className="flex justify-end gap-2">
        <button className="px-3" disabled={edit.busy} onClick={() => controls.change()}>{edit.rolledBack ? t('files.discard') : t('files.cancel')}</button>
        <button className={send} disabled={disabled} onClick={() => edit.rolledBack ? controls.submit() : dialog.current?.showModal()}>
          {edit.busy ? t('files.processing') : edit.rolledBack ? t('files.resend') : t('files.send')}
        </button>
      </div>
      <dialog ref={dialog} aria-label={t('files.confirmLabel')} className="m-auto w-[90%] max-w-md rounded-2xl border border-slate-700 bg-[#111827] p-5 text-slate-100 backdrop:bg-black/70">
        <h3 className="text-base font-semibold">{t('files.confirmTitle')}</h3>
        <p className="my-3">{later ? t('files.later', { count: later }) : t('files.rollback')}</p>
        <p className="mb-5 text-amber-200">{t('files.keep')}</p>
        <div className="flex justify-end gap-2">
          <button className="px-3" onClick={() => dialog.current?.close()}>{t('files.cancel')}</button>
          <button className={send} disabled={disabled} onClick={() => { dialog.current?.close(); controls.submit(); }}>{t('files.confirm')}</button>
        </div>
      </dialog>
    </div>
  );
}

function MessageImages({ images }: { images: { src: string; name: string }[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  if (!images.length) return null;
  const selected = images[active] || images[0];
  const move = (offset: number) => setActive(i => (i + offset + images.length) % images.length);
  const button = 'rounded-full bg-slate-800/90 p-3 text-white hover:bg-slate-700';
  return (
    <div className="mb-2 ml-auto flex w-fit max-w-[88%] gap-1.5 overflow-x-auto overscroll-x-contain">
      {images.map(({ src, name }, i) => !src || failed.includes(src)
        ? <span key={i} className="break-all rounded-xl bg-slate-800 p-2 text-xs text-slate-300">{t('files.unavailable', { name })}</span>
        : <button type="button" key={src + i} aria-label={t('files.show', { num: i + 1 })}
            className="shrink-0 overflow-hidden rounded-xl border border-slate-700 bg-slate-900 hover:border-sky-400"
            onClick={() => { setActive(i); dialog.current?.showModal(); }}>
            <img src={src} alt={name} loading="lazy" decoding="async"
              className={images.length === 1 ? 'block h-auto max-h-28 w-auto max-w-36' : 'size-[min(21vw,5rem)] object-cover'}
              onError={() => setFailed(prev => [...prev, src])} />
          </button>)}
      <dialog ref={dialog} aria-label={t('files.image')} onClick={e => {
        if (e.target === e.currentTarget) dialog.current?.close();
      }} onKeyDown={e => {
        if (e.key === 'ArrowLeft') move(-1);
        if (e.key === 'ArrowRight') move(1);
      }} className="m-auto h-dvh max-h-none w-screen max-w-none bg-transparent p-0 text-white backdrop:bg-black/95">
        <button type="button" aria-label={t('files.closePreview')} className={button + ' absolute right-4 top-4 z-10'} onClick={() => dialog.current?.close()}><X size={20} /></button>
        <img src={selected.src || undefined} alt={selected.name} loading="lazy"
          className="absolute inset-0 m-auto max-h-[80dvh] max-w-full object-contain" />
        {images.length > 1 && <div className="absolute inset-x-0 bottom-4 flex items-center justify-center gap-5 text-sm">
          <button type="button" aria-label={t('files.previous')} className={button} onClick={() => move(-1)}><ChevronLeft size={20} /></button>
          {active + 1} / {images.length}
          <button type="button" aria-label={t('files.following')} className={button} onClick={() => move(1)}><ChevronRight size={20} /></button>
        </div>}
      </dialog>
    </div>
  );
}
