import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EllipsisVertical, Globe, MessageSquarePlus, PanelBottom, Search } from 'lucide-react';
import { t } from '../i18n';

export function ChatTools() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef(0);

  useLayoutEffect(() => {
    const node = dialog.current;
    const header = trigger.current?.closest('header');
    if (!open || !node || !header) return;
    const resize = () => {
      node.style.paddingTop = header.getBoundingClientRect().bottom + 'px';
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(header);
    node.showModal();
    history.pushState({ ...history.state, chatTools: true }, '');
    const close = () => setOpen(false);
    window.addEventListener('popstate', close);
    return () => {
      observer.disconnect();
      window.removeEventListener('popstate', close);
      node.close();
      if (history.state?.chatTools) history.back();
    };
  }, [open]);

  return <>
    <button ref={trigger} type="button" aria-label={t('input.tools')} aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)}
      className="flex size-11 items-center justify-center rounded-full text-slate-200 hover:bg-slate-700/30">
      <PanelBottom size={20} strokeWidth={1.8} />
    </button>
    {open && createPortal(
      <dialog ref={dialog} aria-label={t('input.tools')} className="mp-overlay overflow-clip"
        onCancel={e => { e.preventDefault(); setOpen(false); }}
        onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}>
        <section className="mp-sheet chat-tools">
          <button type="button" aria-label={t('input.closeTools')} onClick={() => setOpen(false)}
            className="flex h-8 shrink-0 touch-none items-start justify-center pt-2.5 focus-visible:outline-offset-[-3px]"
            onPointerDown={e => { start.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerUp={e => { if (e.clientY - start.current > 45) setOpen(false); }}>
            <span className="h-1 w-10 rounded-full bg-current opacity-30" />
          </button>
          <div className="overflow-y-auto overscroll-contain px-4 pb-5">
            <div className="mb-4 flex items-center gap-1 text-slate-400">
              <label className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full border border-slate-700/70 px-3.5 py-2">
                <Search size={17} className="shrink-0" />
                <input disabled aria-label={t('input.url')} placeholder={t('input.url')}
                  className="min-w-0 flex-1 bg-transparent text-base placeholder:text-current" />
              </label>
              <button type="button" disabled aria-label={t('input.moreTools')} className="grid size-10 place-items-center">
                <EllipsisVertical size={17} />
              </button>
            </div>
            {([[Globe, 'input.browser'], [MessageSquarePlus, 'input.sideChat']] as const).map(([Icon, label]) =>
              <button key={label} type="button" disabled
                className="flex min-h-11 w-full items-center gap-3 px-3.5 text-base text-slate-200">
                <Icon size={18} strokeWidth={1.7} />{t(label)}
              </button>
            )}
          </div>
        </section>
      </dialog>, document.body)}
  </>;
}
