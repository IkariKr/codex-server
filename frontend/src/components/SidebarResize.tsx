import { useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';

const key = 'codex-server.sidebarWidth';
const min = 260;
const initial = 320;
const maximum = () => Math.min(520, Math.floor(window.innerWidth * 0.45));

export function SidebarResize() {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [max, setMax] = useState(maximum);
  const [preferred, setPreferred] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      if (saved >= min && saved <= 520) return saved;
    } catch { /* Local storage is optional. */ }
    return initial;
  });
  const width = Math.min(preferred, max);
  useLayoutEffect(() => {
    const resize = () => setMax(maximum());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useLayoutEffect(() => {
    handle.current?.closest<HTMLElement>('[data-workspace]')?.style.setProperty('--sidebar-width', width + 'px');
  }, [width]);

  function update(value: number, save = true) {
    const next = Math.max(min, Math.min(max, Math.round(value)));
    setPreferred(next);
    if (save) {
      try { localStorage.setItem(key, String(next)); } catch { /* Keep in memory. */ }
    }
  }
  return <div ref={handle} role="separator" aria-orientation="vertical" tabIndex={0}
    aria-label={t('core.sidebarWidth')} aria-controls="thread-sidebar"
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} title={t('core.resizeSidebar')}
    className="absolute inset-y-0 -right-1 z-20 hidden w-2 cursor-col-resize touch-none select-none lg:block
      after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:rounded-full hover:after:bg-(--theme-muted)
      active:after:bg-(--theme-accent) focus-visible:after:bg-(--theme-accent) focus:outline-none"
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { id: e.pointerId, x: e.clientX, width };
    }}
    onPointerMove={e => {
      const from = drag.current;
      if (from?.id === e.pointerId) update(from.width + e.clientX - from.x, false);
    }}
    onPointerUp={e => {
      const from = drag.current;
      if (from?.id !== e.pointerId) return;
      drag.current = null;
      if (from.x !== e.clientX) update(from.width + e.clientX - from.x);
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onDoubleClick={() => update(initial)}
    onKeyDown={e => {
      const step = e.shiftKey ? 40 : 10;
      if (e.key === 'ArrowLeft') update(width - step);
      else if (e.key === 'ArrowRight') update(width + step);
      else if (e.key === 'Home') update(min);
      else if (e.key === 'End') update(max);
      else if (e.key === 'Enter') update(initial);
      else return;
      e.preventDefault();
    }}
  />;
}
