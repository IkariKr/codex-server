import { rememberSource } from './quoteJump';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';

export type QuoteAction = (text: string) => void;

type Props = {
  container: RefObject<HTMLDivElement | null>;
  main: RefObject<QuoteAction | null>;
  side: RefObject<QuoteAction | null>;
};

export function SelectionActions({ container, main, side }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<{ text: string; source: Range; rect: DOMRect; bottom: number; top: number } | null>(null);

  useEffect(() => {
    const node = container.current!;
    const viewport = window.visualViewport;
    let frame = 0;
    function measure() {
      frame = 0;
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount ||
          !node.contains(selection.anchorNode) || !node.contains(selection.focusNode)) {
        setRange(null);
        return;
      }
      const text = selection.toString().trim();
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      const clip = node.getBoundingClientRect();
      const top = Math.max(clip.top, viewport?.offsetTop ?? 0);
      const bottom = Math.min(clip.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight));
      setRange(text && rect.bottom > top && rect.top < bottom ? { text, source: selection.getRangeAt(0).cloneRange(), rect, top, bottom } : null);
    }
    function update() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    document.addEventListener('selectionchange', update);
    node.addEventListener('scroll', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', update);
      node.removeEventListener('scroll', update);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
    };
  }, [container]);

  useLayoutEffect(() => {
    const el = menu.current;
    if (!range || !el) return;
    const { rect, top, bottom } = range;
    const viewport = window.visualViewport;
    const left = (viewport?.offsetLeft ?? 0) + 6;
    const width = (viewport?.width ?? innerWidth) - 12;
    el.style.maxWidth = width + 'px';
    el.style.left = Math.max(left, Math.min(left + width - el.offsetWidth, (rect.left + rect.right - el.offsetWidth) / 2)) + 'px';
    // Avoid covering the native copy menu and selection handles on touch screens.
    const touch = matchMedia('(pointer: coarse)').matches;
    const above = rect.top - el.offsetHeight - (touch ? 52 : 6);
    const below = rect.bottom + (touch ? 28 : 6);
    const last = bottom - el.offsetHeight;
    const y = (touch && below <= last) || above < top ? below : above;
    el.style.top = Math.max(top, Math.min(last, y)) + 'px';
  }, [range]);

  if (!range) return null;
  function choose(action: QuoteAction | null) {
    if (!action || !range) return;
    if (container.current) rememberSource(container.current, range.source, range.text);
    document.getSelection()?.removeAllRanges();
    setRange(null);
    action(range.text);
  }
  return createPortal(
    <div ref={menu} role="group" onPointerDown={e => e.preventDefault()}
      className="fixed z-50 flex select-none overflow-hidden rounded-xl border border-(--theme-border) bg-(--theme-card) text-sm text-(--theme-fg) shadow-lg">
      <button className="min-h-9 px-2.5 hover:bg-(--theme-panel) pointer-coarse:min-h-11" onClick={() => choose(main.current)}>{t('input.quoteMain')}</button>
      <button className="min-h-9 border-l border-(--theme-border) px-2.5 hover:bg-(--theme-panel) pointer-coarse:min-h-11" onClick={() => choose(side.current)}>{t('input.quoteSide')}</button>
    </div>, document.body,
  );
}
