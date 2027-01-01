import { slideOut } from './slideOut';
import { quoteJumpEvent } from './quoteJump';
import { QuoteInk, insertQuote } from './QuoteInk';
import type { QuoteAction } from './SelectionActions';
import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, LockKeyhole, MessageSquarePlus, PanelBottom, PanelRight, Plus, Send, Square, Trash2, X } from 'lucide-react';
import { locale, t } from '../i18n';

import { useSideChat, type SideChatProps } from '../useSideChat';
import { formatRelativeTime } from '../utils/markdown';
import { preferences } from '../preferences';
import { ChatView } from './ChatView';
import { ModelPicker } from './ModelPicker';
import { PanelResize } from './PanelResize';
import './side-chat.css';

const iconButton = 'flex size-11 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-slate-700/30 disabled:opacity-40';

const sideChatMin = 320;
const sideChatInitial = 400;
const sideChatHardMax = 640;
const mainColumnMin = 360;

const resizeCopy = {
  'zh-CN': { label: '侧边提问面板宽度', title: '拖动调整面板宽度，双击恢复默认' },
  'zh-TW': { label: '側邊提問面板寬度', title: '拖曳調整面板寬度，按兩下恢復預設' },
  en: { label: 'Side chat panel width', title: 'Drag to resize panel, double-click to reset' },
}[locale];

function sideChatMaxWidth(workspace: HTMLElement | null) {
  const total = workspace?.clientWidth || window.innerWidth;
  const sidebar = workspace?.querySelector<HTMLElement>('#thread-sidebar');
  const sidebarWidth = sidebar ? sidebar.offsetWidth : 0;
  return Math.max(
    sideChatMin,
    Math.min(sideChatHardMax, Math.floor(window.innerWidth * 0.48), total - sidebarWidth - mainColumnMin),
  );
}

export function ChatToolsTrigger({ triggerRef, open, desktop, onToggle }: {
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  open: boolean;
  desktop: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      ref={triggerRef}
      type="button"
      aria-label={t('input.tools')}
      title={desktop ? t('input.sideChat') : undefined}
      aria-haspopup={desktop ? undefined : 'dialog'}
      aria-controls={desktop && open ? 'side-chat-panel' : undefined}
      aria-expanded={open}
      onClick={onToggle}
      className="flex size-11 items-center justify-center rounded-full text-slate-200 hover:bg-slate-700/30 lg:size-7 lg:rounded-lg lg:text-(--theme-fg) lg:hover:bg-(--theme-card) lg:aria-expanded:bg-(--theme-card)"
    >
      {desktop ? <PanelRight size={16} strokeWidth={1.8} /> : <PanelBottom size={20} strokeWidth={1.8} />}
    </button>
  );
}

export type ChatToolsProps = SideChatProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  desktop: boolean;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  quoteRef?: React.Ref<QuoteAction>;
};

export function ChatTools(props: ChatToolsProps) {
  const { open, onOpenChange, desktop, triggerRef } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLElement>(null);
  const start = useRef(0);

  const side = useSideChat(props, open);
  const field = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [quote, setQuote] = useState('');
  useImperativeHandle(props.quoteRef, () => (text: string) => {
    setQuote(text);
    if (!side.busy) side.select('');
    onOpenChange(true);
  });
  const [deleting, setDeleting] = useState<string | null>(null);
  const [sequence, setSequence] = useState(0);
  const [desktopPhase, setDesktopPhase] = useState<'closed' | 'entering' | 'open' | 'closing'>(() =>
    open && desktop ? 'open' : 'closed',
  );
  const detail = side.current !== null;
  const reducedMotion = () =>
    document.documentElement.classList.contains('still') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useLayoutEffect(() => {
    if (!desktop) {
      setDesktopPhase('closed');
      return;
    }
    if (open) {
      if (reducedMotion()) {
        setDesktopPhase('open');
        return;
      }
      setDesktopPhase(prev => (prev === 'open' ? 'open' : 'entering'));
      let innerFrame = 0;
      const frame = requestAnimationFrame(() => {
        // Ensure browser commits width: 0 before transitioning to open.
        void panel.current?.offsetWidth;
        innerFrame = requestAnimationFrame(() => setDesktopPhase('open'));
      });
      return () => {
        cancelAnimationFrame(frame);
        if (innerFrame) cancelAnimationFrame(innerFrame);
      };
    }
    setDesktopPhase(prev => {
      if (prev === 'closed') return 'closed';
      return reducedMotion() ? 'closed' : 'closing';
    });
  }, [open, desktop]);

  useLayoutEffect(() => {
    if (!desktop || desktopPhase !== 'closing') return;
    const timer = window.setTimeout(() => setDesktopPhase('closed'), 320);
    return () => window.clearTimeout(timer);
  }, [desktop, desktopPhase]);
  const canSend = props.connected && !side.busy && !side.loading && !side.running && !!side.draft.trim();
  const send = async () => {
    if (!canSend) return;
    field.current?.focus({ preventScroll: true });
    if (await side.send(side.draft.trim())) setSequence(n => n + 1);
  };
  const [leaving,setLeaving] = useState(false);
  const closePanel = (restoreFocus = false) => {
    if (!desktop && !leaving) {
      setLeaving(true);
      slideOut(dialog.current?.querySelector<HTMLElement>('.mp-sheet') ?? null, () => setLeaving(false));
    }
    onOpenChange(false);
    if (restoreFocus && desktop) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  };

  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (open && leaving) {
      // A rapid reopen must not inherit the previous sheet's inert state.
      const node = dialog.current;
      if (node) {
        delete node.dataset.exiting;
        node.inert = false;
        const sheet = node.querySelector<HTMLElement>('[data-leaving]');
        if (sheet) {
          delete sheet.dataset.leaving;
          sheet.getAnimations().forEach(animation => animation.cancel());
        }
      }
      setLeaving(false);
    }
    if (wasOpen.current && ((!open && !leaving) || (open && leaving))) {
      setDeleting(null);
      setQuote('');
      side.select(null);
    }
    wasOpen.current = open || leaving;
  }, [open, leaving]);

  // Mobile bottom sheet closes on quote jump so the user sees the highlighted source;
  // desktop side-by-side keeps the panel open for simultaneous comparison.
  useLayoutEffect(() => {
    if (!open || desktop) return;
    const onQuoteJump = () => closePanel();
    document.addEventListener(quoteJumpEvent, onQuoteJump);
    return () => document.removeEventListener(quoteJumpEvent, onQuoteJump);
  });

  const back = () => {
    if (deleting) setDeleting(null);
    else if (detail) {
      side.select(null);
      if (!desktop && history.state?.sideDetail) history.back();
    } else closePanel(desktop);
  };

  // Mobile browser back integration only; desktop never mutates browser history.
  useLayoutEffect(() => {
    if (!open || desktop) return;
    const pop = (e: PopStateEvent) => {
      if (!e.state?.chatTools) closePanel();
      else if (!e.state.sideDetail && detail) side.select(null);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  });

  useLayoutEffect(() => {
    const node = dialog.current;
    const header = triggerRef.current?.closest('header');
    if (!open || desktop || !node || !header) return;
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
  }, [open, desktop, triggerRef]);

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
    if (open && !desktop && detail && !history.state?.sideDetail) {
      history.pushState({ ...history.state, sideDetail: true }, '');
    }
  }, [open, desktop, detail]);

  // Desktop focus management: keep focus inside the panel across opens and view transitions
  // without stealing focus from sidebar thread switching.
  const prevDesktopOpen = useRef(false);
  const prevDesktopDetail = useRef(detail);
  useLayoutEffect(() => {
    if (!open || !desktop) {
      prevDesktopOpen.current = false;
      prevDesktopDetail.current = detail;
      return;
    }
    const justOpened = !prevDesktopOpen.current;
    const detailChanged = prevDesktopDetail.current !== detail;
    prevDesktopOpen.current = true;
    prevDesktopDetail.current = detail;
    const fromTriggerOrBody =
      !document.activeElement ||
      document.activeElement === document.body ||
      document.activeElement === triggerRef.current;
    if (detail) {
      if ((detailChanged || (justOpened && fromTriggerOrBody)) && !quote) {
        field.current?.focus({ preventScroll: true });
      }
    } else if (detailChanged || (justOpened && fromTriggerOrBody)) {
      panel.current?.focus({ preventScroll: true });
    }
  }, [open, desktop, detail, quote, triggerRef]);

  const prevDeleting = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (open && desktop && prevDeleting.current && !deleting && !panel.current?.contains(document.activeElement)) {
      panel.current?.focus({ preventScroll: true });
    }
    prevDeleting.current = deleting;
  }, [open, desktop, deleting]);

  const handleDesktopKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
    const target = e.target as Node | null;
    // Ignore Escape bubbled through React portals (e.g. ModelPicker dialog, FileViewer).
    if (!target || !e.currentTarget.contains(target)) return;
    if (document.querySelector('dialog[open], :popover-open')) return;
    e.preventDefault();
    e.stopPropagation();
    back();
  };

  if (desktop ? desktopPhase === 'closed' : !open && !leaving) return null;

  const body = <>
    {side.error && <div role="alert" className="flex max-h-24 items-center gap-2 overflow-auto px-4 py-2 text-sm text-rose-300">
      <span className="min-w-0 flex-1 break-words">{side.error}</span>
      {props.connected && <button className="p-2" onClick={side.reload}>{t('core.retry')}</button>}
    </div>}
    {!detail ? <div className={desktop ? 'side-chat-list' : 'overflow-y-auto overscroll-contain px-4 pb-5'}>
      <button type="button" onClick={() => side.select('')}
        className={desktop
          ? 'side-chat-new-btn'
          : 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3.5 text-base text-slate-200 hover:bg-slate-700/30'}>
        <MessageSquarePlus size={desktop ? 16 : 18} strokeWidth={1.7} />{t('input.sideChat')}
        <Plus size={desktop ? 15 : 17} className="ml-auto text-slate-400" />
      </button>
      <p className={desktop ? 'side-chat-hint' : 'px-3.5 pt-1 text-sm leading-relaxed text-slate-400'}>{t('input.sideHint')}</p>
      {side.loading && <p role="status" className="p-3.5 text-sm text-slate-400">{t('core.loading')}</p>}
      {!!side.history.length && <h3 className={desktop ? 'side-chat-section-label' : 'mt-6 mb-1 px-3.5 text-xs font-medium text-slate-400'}>{t('input.sideHistory')}</h3>}
      {side.history.map(thread => {
        const title = (thread.name || thread.preview || '').replace(/\s+/g, ' ').trim() || t('core.unnamed');
        const active = thread.status?.type === 'active';
        return deleting === thread.id ?
          <div key={thread.id} role="alertdialog" aria-label={t('input.sideDelete')}
            className={desktop ? 'side-chat-delete-card' : 'rounded-xl bg-slate-700/20 p-3.5'}>
            <p className="truncate">{t('core.deleteQuestion', { title })}</p>
            <p className={desktop ? 'side-chat-delete-hint' : 'mt-1 text-sm text-slate-400'}>{t('input.sideDeleteHint')}</p>
            <div className={desktop ? 'side-chat-delete-actions' : 'flex justify-end gap-2 text-sm'}>
              <button className={desktop ? '' : 'p-3'} onClick={() => setDeleting(null)}>{t('core.cancel')}</button>
              <button className={(desktop ? '' : 'p-3 ') + 'text-rose-400'} disabled={!props.connected || side.busy || active}
                onClick={() => { setDeleting(null); void side.remove(thread.id); }}>{t('core.delete')}</button>
            </div>
          </div> :
          <div key={thread.id} className={desktop ? 'side-chat-row' : 'flex items-center rounded-xl hover:bg-slate-700/20'}>
            <button className={desktop ? 'side-chat-row-btn' : 'flex min-h-12 min-w-0 flex-1 items-center gap-2 pl-3.5 text-left'} aria-label={title}
              onClick={() => { setDeleting(null); side.select(thread.id); }}>
              {active && <span className="size-2 shrink-0 rounded-full bg-emerald-500" />}
              <span className="flex-1 truncate">{title}</span>
              <span className={desktop ? 'side-chat-row-time' : 'shrink-0 text-xs text-slate-400'}>{formatRelativeTime(thread.updatedAt)}</span>
            </button>
            <button aria-label={t('input.sideDelete')} className={desktop ? 'side-chat-icon-btn' : iconButton} disabled={!props.connected || side.busy || active}
              onClick={() => setDeleting(thread.id)}><Trash2 size={15} /></button>
          </div>;
      })}
    </div> : <>
      <div className={desktop ? 'side-chat-status' : 'flex shrink-0 items-center justify-center gap-3 text-xs text-slate-400'}>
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
      <div className={desktop ? 'side-chat-composer' : 'mx-3 my-2 shrink-0 rounded-3xl border border-slate-700 bg-slate-900 p-2'}>
        <div className="relative">
          <QuoteInk field={field} text={side.draft} />
          <textarea ref={field} rows={1} aria-label={t('input.sideChat')} value={side.draft}
            className={desktop
              ? 'side-chat-textarea'
              : 'block max-h-[min(24dvh,10rem)] min-h-11 w-full resize-none field-sizing-content bg-transparent px-3 py-2 text-base outline-none placeholder:text-slate-500'}
            placeholder={t(side.current ? 'input.sideFollow' : 'input.sideAsk')}
            onChange={e => side.setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.shiftKey && (preferences().enter || e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                if (!e.repeat) void send();
              }
            }} />
        </div>
        <div className={desktop ? 'side-chat-composer-bar' : 'flex items-center justify-between gap-2 pl-3'}>
          <ModelPicker models={props.models} usage={props.usage} selection={side.selection} onChange={side.setSelection} />
          {side.running ?
            <button aria-label={t('input.sideStop')} disabled={!props.connected || side.busy}
              className={desktop
                ? 'side-chat-stop'
                : 'relative grid size-[26px] shrink-0 place-items-center rounded-full after:absolute after:-inset-2 bg-rose-500/20 text-rose-300 disabled:opacity-40'}
              onClick={() => void side.stop()}><Square size={10} fill="currentColor" /></button> :
            <button aria-label={t('input.sideSend')} disabled={!canSend}
              className={desktop
                ? 'side-chat-send'
                : 'relative grid size-[26px] shrink-0 place-items-center rounded-full after:absolute after:-inset-2 bg-sky-500 text-slate-950 disabled:opacity-40'}
              onMouseDown={event => event.preventDefault()} onClick={() => void send()}><Send size={13} /></button>}
        </div>
      </div>
    </>}
  </>;

  if (desktop) {
    const closing = desktopPhase === 'closing';
    return (
      <aside
        id="side-chat-panel"
        ref={panel}
        role="dialog"
        aria-modal="false"
        aria-label={t('input.tools')}
        tabIndex={-1}
        data-side-chat-panel
        data-state={desktopPhase}
        inert={closing ? true : undefined}
        className="side-chat-panel"
        onKeyDown={handleDesktopKeyDown}
        onTransitionEnd={e => {
          if (closing && e.target === e.currentTarget && e.propertyName === 'width') {
            setDesktopPhase('closed');
          }
        }}
      >
        <PanelResize
          edge="left"
          storageKey="codex-server.sideChatWidth"
          cssVar="--side-chat-width"
          min={sideChatMin}
          initial={sideChatInitial}
          hardMax={sideChatHardMax}
          computeMax={sideChatMaxWidth}
          controlsId="side-chat-panel"
          label={resizeCopy.label}
          title={resizeCopy.title}
        />
        <div className="side-chat-clip">
          <div className="side-chat-inner">
            <div className="side-chat-header">
              <div className="side-chat-header-start">
                {detail && (
                  <button
                    type="button"
                    aria-label={t('input.sideBack')}
                    title={t('input.sideBack')}
                    className="side-chat-icon-btn"
                    onClick={back}
                  >
                    <ArrowLeft size={16} />
                  </button>
                )}
                <h2 className="side-chat-title">{t('input.sideChat')}</h2>
              </div>
              <div className="side-chat-header-end">
                <button
                  type="button"
                  aria-label={t('input.sideNew')}
                  title={t('input.sideNew')}
                  className="side-chat-icon-btn"
                  disabled={side.busy || side.current === ''}
                  onClick={() => side.select('')}
                >
                  <Plus size={16} />
                </button>
                <button
                  type="button"
                  aria-label={t('input.closeTools')}
                  title={t('input.closeTools')}
                  className="side-chat-icon-btn"
                  onClick={() => closePanel(true)}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            {body}
          </div>
        </div>
      </aside>
    );
  }

  return createPortal(
    <dialog ref={dialog} aria-label={t('input.tools')} className="mp-overlay overflow-clip" data-release-focus
      onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); back(); } }}
      onClick={e => { if (e.target === e.currentTarget) closePanel(); }}>
      <section className="mp-sheet chat-tools">
        <button type="button" aria-label={t('input.closeTools')} onClick={() => closePanel()}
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
        {body}
      </section>
    </dialog>,
    document.body,
  );
}
