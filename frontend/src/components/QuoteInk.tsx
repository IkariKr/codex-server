import { useLayoutEffect, useRef, type RefObject } from 'react';

export function insertQuote(text: string, selected: string, field: Pick<HTMLTextAreaElement, 'selectionStart' | 'selectionEnd'> | null) {
  const start = field?.selectionStart ?? text.length;
  const end = field?.selectionEnd ?? start;
  const quote = '❝' + selected.replace(/\r\n?/g, '\n') + '❞';
  return { value: text.slice(0, start) + quote + text.slice(end), pos: start + quote.length };
}

// Keep editing, selection, clipboard and IME in the native textarea. Only paint
// the text here, matching its wrapping and scroll offset without intercepting input.
export function QuoteInk({ text, field }: { text: string; field: RefObject<HTMLTextAreaElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const parts = text.split(/(❝[^❝❞]*❞)/u);
  const active = parts.length > 1;
  useLayoutEffect(() => {
    const ink = ref.current;
    const input = field.current;
    if (!ink || !input) return;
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
      observer.disconnect();
      input.removeEventListener('scroll', sync);
    };
  }, [active, field]);
  useLayoutEffect(() => {
    if (ref.current && field.current) ref.current.scrollTop = field.current.scrollTop;
  }, [text, field]);
  if (!active) return null;
  return <div aria-hidden="true" ref={ref} className="quote-ink">
    {parts.map((part, i) => i % 2 ? <span key={i}>{part}</span> : part)}{text.endsWith('\n') && '\u200b'}
  </div>;
}
