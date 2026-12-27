import { useEffect, useRef, useState } from 'react';
import { moveProject } from './threadList';

const key = 'codex-server.projectOrder.v1';
function readOrder(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(value)) return value.filter(x => typeof x === 'string');
  } catch { /* Storage may be unavailable. */ }
  return [];
}

export function useProjectOrder(open: boolean, loading: boolean) {
  const [order, setOrder] = useState(readOrder);
  const [drag, setDrag] = useState<{ from: string; to: string }>();
  const ghost = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const blockClick = useRef(false);

  const cancelGesture = useRef<() => void>(() => {});
  useEffect(() => {
    cancelGesture.current();
  }, [open, loading]);

  useEffect(() => {
    const root = list.current!;
    let start: { x: number; y: number; dir: string } | undefined;
    let active = false, target = '', y = 0, timer = 0, frame = 0, reset = 0;
    let visible: string[] = [];
    const rows = () => Array.from(root.querySelectorAll<HTMLElement>('[data-project]'));
    function paintGhost() {
      if (!ghost.current || !start) return;
      const bounds = root.getBoundingClientRect();
      const top = Math.max(6, Math.min(y - 53, window.innerHeight - 50));
      ghost.current.style.width = bounds.width - 20 + 'px';
      ghost.current.style.transform = `translate3d(${bounds.left + 10}px, ${top}px, 0)`;
    }
    function track() {
      if (!active || !start) return;
      const bounds = root.getBoundingClientRect();
      if (y < bounds.top + 30) root.scrollTop -= 7;
      if (y > bounds.bottom - 30) root.scrollTop += 7;
      const nearest = Array.from(root.querySelectorAll<HTMLElement>('[data-slot]')).map(row => {
        const r = row.getBoundingClientRect();
        return { dir: row.dataset.slot!, distance: Math.abs(y - r.top - r.height / 2) };
      }).sort((a, b) => a.distance - b.distance)[0];
      if (nearest && target !== nearest.dir) {
        target = nearest.dir;
        setDrag({ from: start.dir, to: target });
      }
      frame = requestAnimationFrame(track);
    }
    function finish(save: boolean) {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame = 0;
      if (active && start) {
        const from = start.dir;
        if (save && from !== target) {
          const next = moveProject(order, visible, from, target);
          try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Session only. */ }
          setOrder(next);
        }
        setDrag(undefined);
        reset = window.setTimeout(() => { blockClick.current = false; }, 500);
      }
      active = false;
      start = undefined;
    }
    function down(e: PointerEvent) {
      if (!e.isPrimary || e.button !== 0) return;
      // A removed touch target may never deliver touchend to the list.
      if (start) finish(false);
      const row = (e.target as Element).closest<HTMLElement>('[data-project]');
      if (!row) return;
      clearTimeout(reset);
      blockClick.current = false;
      start = { dir: row.dataset.project!, x: e.clientX, y: e.clientY };
      timer = window.setTimeout(() => {
        if (!start || !root.contains(row)) return finish(false);
        active = blockClick.current = true;
        visible = rows().map(r => r.dataset.project!);
        target = start.dir;
        y = start.y;
        setDrag({ from: target, to: target });
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (!active || !root.contains(row)) return finish(false);
          paintGhost();
          const slot = row.closest<HTMLElement>('[data-slot]')!;
          root.scrollTop += slot.getBoundingClientRect().top + slot.offsetHeight / 2 - y;
          if (y !== start?.y) track();
        });
      }, 420);
    }
    function move(x: number, nextY: number) {
      if (!start) return;
      if (!active && Math.hypot(x - start.x, nextY - start.y) > 9) finish(false);
      if (active) {
        y = nextY;
        paintGhost();
        if (!frame) track();
      }
    }
    function touch(e: TouchEvent) {
      if (e.touches.length !== 1) return finish(false);
      if (active && e.cancelable) e.preventDefault();
      move(e.touches[0].clientX, e.touches[0].clientY);
    }
    const pointer = (e: PointerEvent) => { if (e.pointerType !== 'touch') move(e.clientX, e.clientY); };
    const up = (e: PointerEvent) => { if (e.pointerType !== 'touch') finish(true); };
    const end = () => finish(true);
    const cancel = () => finish(false);
    const controller = new AbortController();
    const signal = controller.signal;
    root.addEventListener('pointerdown', down, { signal });
    root.addEventListener('touchmove', touch, { passive: false, signal });
    root.addEventListener('touchend', end, { signal });
    root.addEventListener('touchcancel', cancel, { signal });
    window.addEventListener('pointermove', pointer, { signal });
    window.addEventListener('pointerup', up, { signal });
    cancelGesture.current = cancel;
    window.addEventListener('pointercancel', cancel, { signal });
    document.addEventListener('visibilitychange', cancel, { signal });
    window.addEventListener('blur', cancel, { signal });
    return () => {
      controller.abort();
      blockClick.current = false;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      clearTimeout(reset);
    };
  }, [order]);
  return { order, drag, list, ghost, blockClick };
}
