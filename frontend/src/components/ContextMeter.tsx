import { slideOut } from './slideOut';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, X } from 'lucide-react';
import { t } from '../i18n.ts';
import { compactTokens, type ContextUsage } from '../contextUsage';
import type { ModelInfo } from '../types';
import { ModelUsage, type UsageState } from './ModelUsage';
import './context-meter.css';

type Props = { usage?: ContextUsage | null; limits: UsageState; model?: ModelInfo };

const DESKTOP_QUERY = '(min-width: 1024px)';
const POPOVER_WIDTH = 332;

export function ContextMeter({ usage, limits, model }: Props) {
  const [open, setOpen] = useState(false);
  const [desktop, setDesktop] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(DESKTOP_QUERY).matches,
  );
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef(0);
  const restoreFocus = useRef(false);

  const close = (returnFocus = false) => {
    restoreFocus.current = returnFocus;
    slideOut(dialog.current?.querySelector<HTMLElement>('.mp-sheet') ?? null, () => setOpen(false));
  };

  useLayoutEffect(() => {
    const button = trigger.current;
    const popup = dialog.current;
    if (!open || !button || !popup) return;
    const position = () => {
      const wide = window.matchMedia(DESKTOP_QUERY).matches;
      setDesktop(wide);
      if (!wide) {
        popup.style.removeProperty('--ctx-right');
        popup.style.removeProperty('--ctx-bottom');
        return;
      }
      const rect = button.getBoundingClientRect();
      const sheetWidth = Math.min(POPOVER_WIDTH, window.innerWidth - 16);
      const maxRight = Math.max(8, window.innerWidth - sheetWidth - 8);
      const right = Math.max(8, Math.min(maxRight, Math.round(window.innerWidth - rect.right)));
      const bottom = Math.max(
        8,
        Math.min(window.innerHeight - 200, Math.round(window.innerHeight - rect.top + 6)),
      );
      popup.style.setProperty('--ctx-right', right + 'px');
      popup.style.setProperty('--ctx-bottom', bottom + 'px');
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(button);
    const parent = button.parentElement;
    if (parent) {
      observer.observe(parent);
      if (parent.parentElement) observer.observe(parent.parentElement);
    }
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [open]);

  useEffect(() => {
    const node = dialog.current;
    if (!open || !node) return;
    if (!node.open) node.showModal();
    const isDesktop = window.matchMedia(DESKTOP_QUERY).matches;
    const onPopState = () => close();
    let pushed = false;
    if (!isDesktop) {
      history.pushState({ ...history.state, contextSheet: true }, '');
      pushed = true;
      window.addEventListener('popstate', onPopState);
    }
    return () => {
      if (pushed) window.removeEventListener('popstate', onPopState);
      if (node.open) node.close();
      if (restoreFocus.current) {
        restoreFocus.current = false;
        if (trigger.current?.isConnected) {
          trigger.current.focus({ preventScroll: true });
        }
      }
      if (pushed && history.state?.contextSheet) history.back();
    };
  }, [open]);

  return (
    <div className="relative ml-auto shrink-0">
      <button
        ref={trigger}
        type="button"
        data-testid="context-meter-trigger"
        aria-label={usage ? t('input.usage', { n: usage.percent }) : t('input.window')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            close(false);
            return;
          }
          setDesktop(window.matchMedia(DESKTOP_QUERY).matches);
          limits.refresh();
          setOpen(true);
        }}
        className="flex size-8 items-center justify-center rounded-full text-slate-300 hover:bg-slate-800 aria-expanded:bg-slate-800">
        <svg width="15" height="15" viewBox="0 0 20 20" fill="none" strokeWidth="2.6" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" stroke="currentColor" opacity=".25" />
          {usage && <circle cx="10" cy="10" r="7.5" stroke="currentColor" pathLength="100"
            strokeDasharray={usage.percent + ' 100'} transform="rotate(-90 10 10)" />}
        </svg>
      </button>
      {open && createPortal(
        <dialog
          ref={dialog}
          className="mp-overlay context-overlay"
          aria-label={t('input.window')}
          onCancel={e => { e.preventDefault(); close(true); }}
          onClick={e => { if (e.target === e.currentTarget) close(false); }}>
          <section className="mp-sheet context-sheet" data-testid="context-meter-sheet">
            <header
              className="text-sm text-slate-400"
              onPointerDown={e => {
                if (desktop || e.target !== e.currentTarget) return;
                start.current = e.clientY;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerUp={e => {
                if (desktop) return;
                if (e.clientY - start.current > 45) close(false);
              }}>
              {t('input.window')}
              {desktop && (
                <div className="context-header-actions">
                  <button
                    type="button"
                    aria-label={t('picker.refreshUsage')}
                    title={t('picker.refreshUsage')}
                    onClick={() => limits.refresh(true)}>
                    <RefreshCw size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={t('core.close')}
                    title={t('core.close')}
                    onClick={() => close(true)}>
                    <X size={14} />
                  </button>
                </div>
              )}
            </header>
            <div className="context-body px-5 pb-5 text-sm tabular-nums">
              {usage ? <>
                <div className="flex flex-wrap justify-between gap-1">
                  <span>{t('input.percent', {n:usage.percent})}</span>
                  <span className="text-slate-400">{compactTokens(usage.used)} / {compactTokens(usage.limit)} tokens</span>
                </div>
                <div role="progressbar" aria-label={t('input.window')} aria-valuenow={usage.percent} aria-valuemin={0} aria-valuemax={100}
                  className="context-bar my-3 h-1.5 overflow-hidden rounded-full bg-slate-700/60">
                  <div className="h-full bg-sky-400" style={{width:usage.percent + '%'}} />
                </div>
                <div className="context-row flex items-center gap-2">
                  <i className="size-2.5 rounded-full bg-sky-400" />{t('input.usedTokens')}
                  <span className="ml-auto">{compactTokens(usage.used)}</span>
                </div>
                <div className="context-row mt-2 flex items-center gap-2">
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
