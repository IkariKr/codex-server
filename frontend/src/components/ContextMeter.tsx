import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n.ts';
import { compactTokens, type ContextUsage } from '../contextUsage';
import type { ModelInfo } from '../types';
import { ModelUsage, type UsageState } from './ModelUsage';

type Props = { usage?: ContextUsage | null; limits: UsageState; model?: ModelInfo };

export function ContextMeter({ usage, limits, model }: Props) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef(0);
  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    node.showModal();
    history.pushState({...history.state, contextSheet:true}, '');
    const close = () => setOpen(false);
    window.addEventListener('popstate', close);
    return () => {
      window.removeEventListener('popstate', close);
      node.close();
      if (history.state?.contextSheet) history.back();
    };
  }, [open]);

  return (
    <div className="relative ml-auto shrink-0">
      <button type="button" aria-label={usage ? t('input.usage', { n: usage.percent }) : t('input.window')}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => { limits.refresh(); setOpen(true); }}
        className="flex size-8 items-center justify-center rounded-full text-slate-300 hover:bg-slate-800 aria-expanded:bg-slate-800">
        <svg width="15" height="15" viewBox="0 0 20 20" fill="none" strokeWidth="2.6" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" stroke="currentColor" opacity=".25" />
          {usage && <circle cx="10" cy="10" r="7.5" stroke="currentColor" pathLength="100"
            strokeDasharray={usage.percent + ' 100'} transform="rotate(-90 10 10)" />}
        </svg>
      </button>
      {open && createPortal(
        <dialog ref={dialog} className="mp-overlay" aria-label={t('input.window')}
          onCancel={e => { e.preventDefault(); setOpen(false); }}
          onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}>
          <section className="mp-sheet context-sheet">
            <header className="text-sm text-slate-400"
              onPointerDown={e => { start.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
              onPointerUp={e => { if (e.clientY - start.current > 45) setOpen(false); }}>
              {t('input.window')}
            </header>
            <div className="px-5 pb-5 text-sm tabular-nums">
              {usage ? <>
                <div className="flex flex-wrap justify-between gap-1">
                  <span>{t('input.percent', {n:usage.percent})}</span>
                  <span className="text-slate-400">{compactTokens(usage.used)} / {compactTokens(usage.limit)} tokens</span>
                </div>
                <div role="progressbar" aria-label={t('input.window')} aria-valuenow={usage.percent}
                  className="my-3 h-1.5 overflow-hidden rounded-full bg-slate-700/60">
                  <div className="h-full bg-sky-400" style={{width:usage.percent + '%'}} />
                </div>
                <div className="flex items-center gap-2">
                  <i className="size-2.5 rounded-full bg-sky-400" />{t('input.usedTokens')}
                  <span className="ml-auto">{compactTokens(usage.used)}</span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <i className="size-2.5 rounded-full border border-slate-500" />{t('input.freeTokens')}
                  <span className="ml-auto">{compactTokens(Math.max(0,usage.limit - usage.used))}</span>
                </div>
              </> : <span className="text-slate-400">{t('input.none')}</span>}
            </div>
            <ModelUsage usage={limits} model={model} heading={model?.displayName || model?.model} />
          </section>
        </dialog>, document.body)}
    </div>
  );
}
