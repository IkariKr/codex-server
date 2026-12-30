import { quoteJumpEvent } from './quoteJump';
import { QuoteInk, insertQuote } from './QuoteInk';
import type { QuoteAction } from './SelectionActions';
import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, LockKeyhole, MessageSquarePlus, PanelBottom, Plus, Send, Square, Trash2 } from 'lucide-react';
import { t } from '../i18n';

import { useSideChat, type SideChatProps } from '../useSideChat';
import { formatRelativeTime } from '../utils/markdown';
import { preferences } from '../preferences';
import { ChatView } from './ChatView';
import { ModelPicker } from './ModelPicker';

const iconButton = 'flex size-11 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700/30 disabled:opacity-40';

export function ChatTools(props: SideChatProps & { quoteRef?: React.Ref<QuoteAction> }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef(0);

  const side = useSideChat(props, open);
  const field = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [quote, setQuote] = useState('');
  useImperativeHandle(props.quoteRef, () => (text: string) => {
    setQuote(text);
    if (!side.busy) side.select('');
    setOpen(true);
  });
  const [deleting, setDeleting] = useState<string | null>(null);
  const [sequence, setSequence] = useState(0);
  const detail = side.current !== null;
  const canSend = props.connected && !side.busy && !side.loading && !side.running && !!side.draft.trim();
  const send = async () => {
    if (!canSend) return;
    field.current?.focus({ preventScroll: true });
    if (await side.send(side.draft.trim())) setSequence(n => n + 1);
  };
  const closePanel = () => {
    setDeleting(null);
    setQuote('');
    side.select(null);
    setOpen(false);
  };
  useLayoutEffect(() => {
    if (!open) return;
    document.addEventListener(quoteJumpEvent, closePanel);
    return () => document.removeEventListener(quoteJumpEvent, closePanel);
  });
  const back = () => {
    if (deleting) setDeleting(null);
    else if (detail) {
      side.select(null);
      if (history.state?.sideDetail) history.back();
    } else closePanel();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const pop = (e: PopStateEvent) => {
      if (!e.state?.chatTools) closePanel();
      else if (!e.state.sideDetail && detail) side.select(null);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  });

  useLayoutEffect(() => {
    const node = dialog.current;
    const header = trigger.current?.closest('header');
    if (!open || !node || !header) return;
    const resize = () => {
      node.style.height = (window.visualViewport?.height ?? window.innerHeight) + 'px';
      node.style.paddingTop = header.getBoundingClientRect().bottom + 'px';
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(header);
    node.showModal();
    history.pushState({ ...history.state, chatTools: true }, '');
    window.visualViewport?.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener('resize', resize);
      node.close();
      if (history.state?.chatTools) history.go(history.state.sideDetail ? -2 : -1);
    };
  }, [open]);

  // If a previous send was still finishing when the panel closed, wait for
  // its draft to move to the child thread before quoting into a new one.
  useLayoutEffect(() => {
    if (!open || !quote || side.busy) return;
    if (side.current !== '') {
      side.select('');
      return;
    }
    const { value, pos } = insertQuote(side.draft, quote, null);
    side.setDraft(value);
    pendingCaret.current = pos;
    setQuote('');
    field.current?.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    const pos = pendingCaret.current;
    if (pos !== null && !quote && field.current) {
      field.current.setSelectionRange(pos, pos);
      pendingCaret.current = null;
    }
  });

  useLayoutEffect(() => {
    if (open && detail && !history.state?.sideDetail) {
      history.pushState({ ...history.state, sideDetail: true }, '');
    }
  }, [open, detail]);

  return <>
    <button ref={trigger} type="button" aria-label={t('input.tools')} aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)}
      className="flex size-11 items-center justify-center rounded-full text-slate-200 hover:bg-slate-700/30">
      <PanelBottom size={20} strokeWidth={1.8} />
    </button>
    {open && createPortal(
      <dialog ref={dialog} aria-label={t('input.tools')} className="mp-overlay overflow-clip"
        onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); back(); } }}
        onClick={e => { if (e.target === e.currentTarget) closePanel(); }}>
        <section className="mp-sheet chat-tools">
          <button type="button" aria-label={t('input.closeTools')} onClick={closePanel}
            className="flex h-8 shrink-0 touch-none items-start justify-center pt-2.5 focus-visible:outline-offset-[-3px]"
            onPointerDown={e => { start.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerUp={e => { if (e.clientY - start.current > 45) closePanel(); }}>
            <span className="h-1 w-10 rounded-full bg-current opacity-30" />
          </button>
          {detail && <div className="flex shrink-0 items-center justify-between px-2">
            <button aria-label={t('input.sideBack')} className={iconButton} onClick={back}><ArrowLeft size={19} /></button>
            <h2 className="truncate font-medium">{t('input.sideChat')}</h2>
            <button aria-label={t('input.sideNew')} className={iconButton} disabled={!side.current || side.busy}
              onClick={() => side.select('')}><Plus size={20} /></button>
          </div>}
          {(!props.connected || side.error) && <div role="alert" className="flex max-h-24 items-center gap-2 overflow-auto px-4 py-2 text-sm text-rose-300">
            <span className="min-w-0 flex-1 break-words">{props.connected ? side.error : t('core.offline')}</span>
            {props.connected && <button className="p-2" onClick={side.reload}>{t('core.retry')}</button>}
          </div>}
          {!detail ? <div className="overflow-y-auto overscroll-contain px-4 pb-5">
            <button type="button" onClick={() => side.select('')}
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3.5 text-base text-slate-200 hover:bg-slate-700/30">
              <MessageSquarePlus size={18} strokeWidth={1.7} />{t('input.sideChat')}
              <Plus size={17} className="ml-auto text-slate-400" />
            </button>
            <p className="px-3.5 pt-1 text-sm leading-relaxed text-slate-400">{t('input.sideHint')}</p>
            {side.loading && <p role="status" className="p-3.5 text-sm text-slate-400">{t('core.loading')}</p>}
            {!!side.history.length && <h3 className="mt-6 mb-1 px-3.5 text-xs font-medium text-slate-400">{t('input.sideHistory')}</h3>}
            {side.history.map(thread => {
              const title = (thread.name || thread.preview || '').replace(/\s+/g, ' ').trim() || t('core.unnamed');
              const active = thread.status?.type === 'active';
              return deleting === thread.id ?
                <div key={thread.id} role="alertdialog" aria-label={t('input.sideDelete')} className="rounded-xl bg-slate-700/20 p-3.5">
                  <p className="truncate">{t('core.deleteQuestion', { title })}</p>
                  <p className="mt-1 text-sm text-slate-400">{t('input.sideDeleteHint')}</p>
                  <div className="flex justify-end gap-2 text-sm">
                    <button className="p-3" onClick={() => setDeleting(null)}>{t('core.cancel')}</button>
                    <button className="p-3 text-rose-400" disabled={!props.connected || side.busy || active}
                      onClick={() => { setDeleting(null); void side.remove(thread.id); }}>{t('core.delete')}</button>
                  </div>
                </div> :
                <div key={thread.id} className="flex items-center rounded-xl hover:bg-slate-700/20">
                  <button className="flex min-h-12 min-w-0 flex-1 items-center gap-2 pl-3.5 text-left" aria-label={title}
                    onClick={() => { setDeleting(null); side.select(thread.id); }}>
                    {active && <span className="size-2 shrink-0 rounded-full bg-emerald-500" />}
                    <span className="flex-1 truncate">{title}</span>
                    <span className="shrink-0 text-xs text-slate-400">{formatRelativeTime(thread.updatedAt)}</span>
                  </button>
                  <button aria-label={t('input.sideDelete')} className={iconButton} disabled={!props.connected || side.busy || active}
                    onClick={() => setDeleting(thread.id)}><Trash2 size={15} /></button>
                </div>;
            })}
          </div> : <>
            <div className="flex shrink-0 items-center justify-center gap-3 text-xs text-slate-400">
              <span className="flex items-center gap-1"><LockKeyhole size={12} />{t('input.sideReadOnly')}</span>
              {props.mainRunning && <span>{t('input.sideMainRunning')}</span>}
            </div>
            {side.turns.length ? <ChatView key={side.current} threadId={side.current!} turns={side.turns}
              pending={[]} sendSequence={sequence} agentNames={[]} readAgent={props.readAgent} /> :
              <div className="min-h-0 flex-1 overflow-auto px-6 text-center text-sm leading-relaxed text-slate-400">
                <div className="mx-auto flex min-h-full max-w-xs flex-col items-center justify-center gap-3 py-4">
                  <MessageSquarePlus size={24} strokeWidth={1.5} />
                  {side.loading ? t('core.loading') : side.running ? t('files.working') : t('input.sideHint')}
                </div>
              </div>}
            <div className="mx-3 my-2 shrink-0 rounded-3xl border border-slate-700 bg-slate-900 p-2">
              <div className="relative">
              <QuoteInk field={field} text={side.draft} />
              <textarea ref={field} rows={1} aria-label={t('input.sideChat')} value={side.draft}
                className="block max-h-[min(24dvh,10rem)] min-h-11 w-full resize-none field-sizing-content bg-transparent px-3 py-2 text-base outline-none placeholder:text-slate-500"
                placeholder={t(side.current ? 'input.sideFollow' : 'input.sideAsk')}
                onChange={e => side.setDraft(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.shiftKey && (preferences().enter || e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    if (!e.repeat) void send();
                  }
                }} />
              </div>
              <div className="flex items-center justify-between gap-2 pl-3">
                <ModelPicker models={props.models} usage={props.usage} selection={side.selection} onChange={side.setSelection} />
                {side.running ?
                  <button aria-label={t('input.sideStop')} disabled={!props.connected || side.busy}
                    className="grid size-10 shrink-0 place-items-center rounded-full bg-rose-500/20 text-rose-300 disabled:opacity-40"
                    onClick={() => void side.stop()}><Square size={15} fill="currentColor" /></button> :
                  <button aria-label={t('input.sideSend')} disabled={!canSend}
                    className="grid size-10 shrink-0 place-items-center rounded-full bg-sky-500 text-slate-950 disabled:opacity-40"
                    onMouseDown={event => event.preventDefault()} onClick={() => void send()}><Send size={18} /></button>}
              </div>
            </div>
          </>}
        </section>
      </dialog>, document.body)}
  </>;
}
