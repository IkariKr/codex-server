import { jumpToQuote } from './quoteJump';
import { useLayoutEffect, useRef, type RefObject } from 'react';

export function insertQuote(text: string, selected: string, field: Pick<HTMLTextAreaElement, 'selectionStart' | 'selectionEnd'> | null) {
  const start = field?.selectionStart ?? text.length;
  const end = field?.selectionEnd ?? start;
  const quote = '「' + selected.replace(/\r\n?/g, '\n') + '」';
  return { value: text.slice(0, start) + quote + text.slice(end), pos: start + quote.length };
}

// Match balanced pairs so an inner quotation remains part of its outer quote.
function quoteRanges(text: string) {
  const ranges: { start: number; end: number }[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '「' && depth++ === 0) start = i;
    if (text[i] === '」' && depth > 0 && --depth === 0) ranges.push({ start, end: i + 1 });
  }
  return ranges;
}

function bindQuoteSelection(input: HTMLTextAreaElement) {
  // Expand native selections before the browser copies, cuts or replaces them.
  // Keeping the actual edit native preserves undo and mobile clipboard controls.
  function expand(action = '') {
    const { selectionStart: from, selectionEnd: to, selectionDirection } = input;
    if (from === to && !action) return;
    let start = from, end = to;
    for (const range of quoteRanges(input.value)) {
      if (from === to && (action === 'deleteContentBackward' && from === range.end ||
          action === 'deleteContentForward' && from === range.start)) {
        start = range.start;
        end = range.end;
        break;
      }
      if (from < range.end && to > range.start) {
        start = Math.min(start, range.start);
        end = Math.max(end, range.end);
      }
    }
    if (start !== from || end !== to) input.setSelectionRange(start, end, selectionDirection);
  }
  const select = () => expand();
  const tap = (event: MouseEvent) => {
    expand('tap');
    const spans = input.previousElementSibling?.querySelectorAll<HTMLElement>('.quote-ink > span');
    if (!spans) return;
    for (const span of spans) {
      if (Array.from(span.getClientRects()).some(r => event.clientX >= r.left && event.clientX <= r.right &&
          event.clientY >= r.top && event.clientY <= r.bottom)) {
        jumpToQuote(span.textContent!.slice(1, -1), input);
        return;
      }
    }
  };
  const before = (event: Event) => {
    const e = event as InputEvent;
    if (!e.isComposing) expand(e.inputType);
  };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === 'Backspace') expand('deleteContentBackward');
    if (e.key === 'Delete') expand('deleteContentForward');
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || input.selectionStart !== input.selectionEnd) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const left = e.key === 'ArrowLeft';
    const range = quoteRanges(input.value).find(r => (left ? r.end : r.start) === input.selectionStart);
    if (range) {
      e.preventDefault();
      const pos = left ? range.start : range.end;
      input.setSelectionRange(pos, pos);
    }
  };
  const copy = (event: ClipboardEvent) => {
    if (!event.clipboardData || input.selectionStart === input.selectionEnd) return;
    expand();
    const selected = input.value.slice(input.selectionStart, input.selectionEnd);
    if (!selected.includes('「')) return;
    event.clipboardData.setData('text/plain', selected);
    event.preventDefault();
  };
  input.addEventListener('copy', copy);
  const events = ['select', 'cut', 'paste'] as const;
  for (const name of events) input.addEventListener(name, select);
  input.addEventListener('click', tap);
  input.addEventListener('beforeinput', before);
  input.addEventListener('keydown', key);
  return () => {
    for (const name of events) input.removeEventListener(name, select);
    input.removeEventListener('copy', copy);
    input.removeEventListener('click', tap);
    input.removeEventListener('beforeinput', before);
    input.removeEventListener('keydown', key);
  };
}

// Keep editing, selection, clipboard and IME in the native textarea. Only paint
// the text here, matching its wrapping and scroll offset without intercepting input.
export function QuoteInk({ text, field }: { text: string; field: RefObject<HTMLTextAreaElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const ranges = quoteRanges(text);
  const active = ranges.length > 0;
  useLayoutEffect(() => {
    const ink = ref.current;
    const input = field.current;
    if (!ink || !input) return;
    const unbind = bindQuoteSelection(input);
    const sync = () => {
      ink.scrollTop = input.scrollTop;
      ink.scrollLeft = input.scrollLeft;
    };
    const resize = () => {
      const css = getComputedStyle(input);
      ink.style.font = css.font;
      ink.style.lineHeight = css.lineHeight;
      ink.style.letterSpacing = css.letterSpacing;
      ink.style.padding = css.padding;
      ink.style.color = 'var(--theme-fg)';
      ink.style.width = input.clientWidth + 'px';
      ink.style.height = input.clientHeight + 'px';
      sync();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(input);
    input.addEventListener('scroll', sync);
    return () => {
      unbind();
      observer.disconnect();
      input.removeEventListener('scroll', sync);
    };
  }, [active, field]);
  useLayoutEffect(() => {
    if (ref.current && field.current) ref.current.scrollTop = field.current.scrollTop;
  }, [text, field]);
  if (!active) return null;
  return <div aria-hidden="true" ref={ref} className="quote-ink">
    {ranges.map(({start, end}, i) => [
      text.slice(ranges[i - 1]?.end ?? 0, start), <span key={start}>{text.slice(start, end)}</span>,
    ])}{text.slice(ranges[ranges.length - 1].end)}{text.endsWith('\n') && '\u200b'}
  </div>;
}
