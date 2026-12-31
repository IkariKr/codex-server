import { useLayoutEffect, useRef, useState } from 'react';

export interface PanelResizeProps {
  edge: 'left' | 'right';
  storageKey: string;
  cssVar: string;
  min: number;
  initial: number;
  hardMax: number;
  computeMax: (workspace: HTMLElement | null) => number;
  controlsId: string;
  label: string;
  title: string;
}

export function PanelResize({
  edge,
  storageKey,
  cssVar,
  min,
  initial,
  hardMax,
  computeMax,
  controlsId,
  label,
  title,
}: PanelResizeProps) {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const computeMaxRef = useRef(computeMax);
  computeMaxRef.current = computeMax;

  const [max, setMax] = useState(() => Math.max(min, computeMax(null)));
  const [preferred, setPreferred] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (saved >= min && saved <= hardMax) return saved;
    } catch { /* Local storage is optional. */ }
    return initial;
  });

  const width = Math.max(min, Math.min(preferred, max));
  const sign = edge === 'left' ? -1 : 1;

  useLayoutEffect(() => {
    const workspace = handle.current?.closest<HTMLElement>('[data-workspace]') ?? null;
    const recalc = () => setMax(Math.max(min, computeMaxRef.current(workspace)));
    recalc();
    window.addEventListener('resize', recalc);
    if (!workspace || typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', recalc);
    }
    const observer = new ResizeObserver(recalc);
    observer.observe(workspace);
    const sidebar = workspace.querySelector<HTMLElement>('#thread-sidebar');
    if (sidebar && sidebar.id !== controlsId) observer.observe(sidebar);
    return () => {
      window.removeEventListener('resize', recalc);
      observer.disconnect();
    };
  }, [min, controlsId]);

  useLayoutEffect(() => {
    handle.current?.closest<HTMLElement>('[data-workspace]')?.style.setProperty(cssVar, width + 'px');
  }, [cssVar, width]);

  const setResizing = (active: boolean) => {
    const workspace = handle.current?.closest<HTMLElement>('[data-workspace]');
    if (!workspace) return;
    if (active) workspace.dataset.resizing = controlsId;
    else if (workspace.dataset.resizing === controlsId) delete workspace.dataset.resizing;
  };

  useLayoutEffect(() => () => setResizing(false), [controlsId]);

  function update(value: number, save = true) {
    const next = Math.max(min, Math.min(max, Math.round(value)));
    setPreferred(next);
    if (save) {
      try { localStorage.setItem(storageKey, String(next)); } catch { /* Keep in memory. */ }
    }
  }

  return (
    <div
      ref={handle}
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      aria-label={label}
      aria-controls={controlsId}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      title={title}
      className={`absolute inset-y-0 ${edge === 'left' ? '-left-1' : '-right-1'} z-20 hidden w-2 cursor-col-resize touch-none select-none lg:block
        after:absolute after:inset-y-0 after:left-1/2 after:-translate-x-1/2 after:w-0.5 after:rounded-full hover:after:bg-(--theme-muted)
        active:after:bg-(--theme-accent) focus-visible:after:bg-(--theme-accent) focus:outline-none`}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setResizing(true);
        drag.current = { id: e.pointerId, x: e.clientX, width };
      }}
      onPointerMove={e => {
        const from = drag.current;
        if (from?.id === e.pointerId) update(from.width + sign * (e.clientX - from.x), false);
      }}
      onPointerUp={e => {
        const from = drag.current;
        if (from?.id !== e.pointerId) return;
        drag.current = null;
        setResizing(false);
        if (from.x !== e.clientX) update(from.width + sign * (e.clientX - from.x));
      }}
      onLostPointerCapture={() => {
        drag.current = null;
        setResizing(false);
      }}
      onDoubleClick={() => update(initial)}
      onKeyDown={e => {
        const step = e.shiftKey ? 40 : 10;
        if (e.key === 'ArrowLeft') update(width - sign * step);
        else if (e.key === 'ArrowRight') update(width + sign * step);
        else if (e.key === 'Home') update(min);
        else if (e.key === 'End') update(max);
        else if (e.key === 'Enter') update(initial);
        else return;
        e.preventDefault();
      }}
    />
  );
}
