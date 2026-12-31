import { useEffect, useRef, useState } from 'react';

type Source = { id: string; offset: number };
type Jump = { text: string; before?: string; source?: Source };
const eventName = 'codex-quote-jump';
const key = (thread: string) => 'codex-server.composer.v1:quotes:' + thread;

export function rememberSource(container: HTMLElement, selection: Range, text: string) {
  const thread = container.dataset.mainHistory;
  const node = selection.startContainer;
  const message = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-message-id]');
  if (!thread || !message?.dataset.messageId) return;
  const prefix = document.createRange();
  prefix.selectNodeContents(message);
  prefix.setEnd(node, selection.startOffset);
  const offset = prefix.toString().length + selection.toString().search(/\S/);
  try {
    const saved = new Map<string, Source>(JSON.parse(sessionStorage.getItem(key(thread)) || '[]'));
    saved.delete(text);
    saved.set(text, { id: message.dataset.messageId, offset });
    sessionStorage.setItem(key(thread), JSON.stringify([...saved].slice(-64)));
  } catch { /* Text search still works when session storage is unavailable. */ }
}

export function jumpToQuote(text: string, from: HTMLElement) {
  const root = document.querySelector<HTMLElement>('[data-main-history]');
  if (!root) return;
  const before = root.contains(from) ? from.closest<HTMLElement>('[data-message-id]')?.dataset.messageId : undefined;
  const jump: Jump = { text, before };
  try {
    const saved = new Map<string, Source>(JSON.parse(sessionStorage.getItem(key(root.dataset.mainHistory!)) || '[]'));
    jump.source = saved.get(text);
  } catch { /* Fall back to searching earlier messages. */ }
  document.dispatchEvent(new CustomEvent(eventName, { detail: jump }));
}

function locate(root: HTMLElement, jump: Jump, complete: boolean) {
  const messages = Array.from(root.querySelectorAll<HTMLElement>('[data-message-id]'));
  const boundary = messages.findIndex(m => m.dataset.messageId === jump.before);
  const earlier = boundary < 0 ? messages : messages.slice(0, boundary);
  const source = earlier.find(m => m.dataset.messageId === jump.source?.id);
  if (jump.source && !source && !complete) return;
  for (const message of source ? [source] : earlier.reverse()) {
    const body = message.textContent || '';
    let start = jump.source?.offset ?? -1;
    let end = start + jump.text.length;
    if (message !== source || body.slice(start, end) !== jump.text) {
      start = body.lastIndexOf(jump.text);
      end = start + jump.text.length;
      if (start < 0) {
        // Browser selections include paragraph breaks absent from textContent.
        const needle = jump.text.replace(/\s/g, '');
        const flat = body.replace(/\s/g, '');
        const index = flat.lastIndexOf(needle);
        if (index < 0 || !needle) continue;
        const positions = Array.from(body.matchAll(/\S/g), match => match.index!);
        start = positions[index];
        end = positions[index + needle.length - 1] + 1;
      }
    }
    const range = document.createRange();
    const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
    let pos = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = pos + (node.nodeValue?.length ?? 0);
      if (start >= pos && start < next) range.setStart(node, start - pos);
      if (end <= next) {
        range.setEnd(node, end - pos);
        // A previous reply may quote the same passage. Prefer original text.
        if (!source && range.startContainer.parentElement?.closest('.sent-quote')) break;
        return { message, range };
      }
      pos = next;
    }
  }
}

export function useQuoteJump(container: React.RefObject<HTMLDivElement | null>, enabled: boolean,
  older?: {status?: string; load: () => void; loadAll?: () => void}) {
  const [jump, setJump] = useState<Jump>();
  const [missing, setMissing] = useState(false);
  const requested = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    const receive = (e: Event) => {
      requested.current = false;
      setMissing(false);
      setJump((e as CustomEvent<Jump>).detail);
    };
    document.addEventListener(eventName, receive);
    return () => document.removeEventListener(eventName, receive);
  }, [enabled]);
  useEffect(() => {
    if (!missing) return;
    const timer = setTimeout(() => setMissing(false), 2200);
    return () => clearTimeout(timer);
  }, [missing]);
  useEffect(() => {
    const root = container.current;
    if (!jump || !root) return;
    const match = locate(root, jump, !older);
    if (!match && older && !requested.current && !older.status) {
      requested.current = true;
      (older.loadAll ?? older.load)();
      return;
    }
    if (!match && older?.status === 'loading') return;
    setJump(undefined);
    if (!match) { setMissing(true); return; }
    const { range, message } = match;
    message.closest<HTMLElement>('.user-bubble[aria-expanded=false]')?.click();
    range.startContainer.parentElement?.closest<HTMLElement>('.md-preview[aria-expanded=false]')?.click();
    requestAnimationFrame(() => {
      if (!message.isConnected) return;
      const rect = range.getBoundingClientRect();
      const offset = Math.max(24, (root.clientHeight - rect.height) / 2);
      root.scrollTop += rect.top - root.getBoundingClientRect().top - offset;
      if (typeof Highlight !== 'undefined' && CSS.highlights) {
        const mark = new Highlight(range);
        CSS.highlights.set('quote-origin', mark);
        setTimeout(() => {
          if (CSS.highlights.get('quote-origin') === mark) CSS.highlights.delete('quote-origin');
        }, 2300);
      } else message.animate([{ backgroundColor: '#69abe055' }, { backgroundColor: 'transparent' }], 2200);
    });
  }, [jump, older, container]);
  return missing;
}

export const quoteJumpEvent = eventName;
