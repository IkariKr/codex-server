import { t } from '../i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { compactTokens, type ContextUsage } from '../contextUsage';

export function ContextMeter({ usage }: { usage?: ContextUsage | null }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div ref={root} className="relative ml-auto shrink-0">
      <button type="button" aria-label={usage ? t('input.usage', { n: usage.percent }) : t('input.window')}
        aria-expanded={open} onClick={() => setOpen(v => !v)}
        className="flex size-9 items-center justify-center rounded-full text-slate-300 hover:bg-slate-800 aria-expanded:bg-slate-800">
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" strokeWidth="2.6" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" stroke="currentColor" opacity=".25" />
          {usage && <circle cx="10" cy="10" r="7.5" stroke="currentColor" pathLength="100"
            strokeDasharray={usage.percent + ' 100'} transform="rotate(-90 10 10)" />}
        </svg>
      </button>
      {open && <div role="status" className="absolute bottom-full right-0 z-30 mb-1 w-44 rounded-2xl border border-slate-700 bg-[#1b2230] px-3 py-2.5 text-center text-xs leading-5 text-slate-300 shadow-xl">
        <div>{t('input.window')}</div>
        {usage ? <>
          <div>{t('input.percent', { n: usage.percent })}</div>
          <div className="text-slate-50">{t('input.tokens', { used: compactTokens(usage.used), limit: compactTokens(usage.limit) })}</div>
        </> : <div>{t('input.none')}</div>}
      </div>}
    </div>
  );
}
