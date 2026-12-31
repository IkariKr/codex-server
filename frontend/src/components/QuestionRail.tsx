import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { t } from '../i18n';

const desktop = '(min-width: 768px) and (hover: hover) and (pointer: fine)';

type Question = { id: string; time: number; text: string; element?: HTMLElement };

export function QuestionRail({ container, older, threadId }: {
  threadId: string;
  container: RefObject<HTMLDivElement | null>;
  older?: { status?: 'loading' | 'error'; load: () => void; loadAll?: () => void };
}) {
  const [enabled, setEnabled] = useState(() => matchMedia(desktop).matches);
  const [nodes, setNodes] = useState<HTMLElement[]>([]);
  const [current, setCurrent] = useState(-1);
  const [preview, setPreview] = useState<{ node: Question; top: number }>();
  const [index, setIndex] = useState<Question[]>([]);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<string>();
  const partial = !!older;
  useEffect(() => {
    if (!enabled || !partial || failed || index.length) return;
    const abort = new AbortController();
    let retry: number | undefined;
    const read = async (canRetry: boolean) => {
      try {
        const response = await fetch('/api/questions?threadId=' + encodeURIComponent(threadId), { signal: abort.signal });
        const rows = response.ok ? await response.json() : null;
        if (!Array.isArray(rows) || !rows.length || !rows.every(row =>
          typeof row?.id === 'string' && row.id && typeof row.text === 'string' && typeof row.time === 'number'
        )) throw new Error('Invalid question index');
        if (!abort.signal.aborted) setIndex(rows);
      } catch {
        if (abort.signal.aborted) return;
        if (!canRetry) return setFailed(true);
        retry = window.setTimeout(() => void read(false), 400);
      }
    };
    void read(true);
    return () => {
      abort.abort();
      window.clearTimeout(retry);
    };
  }, [enabled, partial, threadId, failed, index.length]);

  const loaded: Question[] = nodes.map(element => ({
    id: element.dataset.question!, text: element.dataset.preview!, time: Number(element.dataset.time), element,
  }));
  const start = partial || target ? index.findIndex(row => row.id === loaded[0]?.id) : -1;
  const questions = start > 0 ? [...index.slice(0, start), ...loaded] : loaded;
  const jump = (node: HTMLElement) => {
    const chat = container.current!;
    chat.scrollTop += node.getBoundingClientRect().top - chat.getBoundingClientRect().top - 16;
  };
  useLayoutEffect(() => {
    if (!target) return;
    if (older?.status === 'error') { setTarget(undefined); return; }
    if (partial) return;
    const node = nodes.find(el => el.dataset.question === target);
    if (node) { jump(node); setTarget(undefined); }
  }, [nodes, partial, target, older?.status, container]);

  const dismissed = useRef<string | undefined>(undefined);
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const query = matchMedia(desktop);
    const change = () => setEnabled(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);

  useLayoutEffect(() => {
    const chat = container.current;
    if (!enabled || !chat) return;
    const content = chat.querySelector<HTMLElement>('[data-chat-content]')!;
    let entries: HTMLElement[] = [];
    const track = () => {
      const line = chat.getBoundingClientRect().top + 32;
      let low = 0, high = entries.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (entries[mid].getBoundingClientRect().top <= line) low = mid + 1;
        else high = mid;
      }
      const bottom = chat.scrollHeight - chat.scrollTop <= chat.clientHeight + 2;
      setCurrent(bottom ? entries.length - 1 : Math.max(0, low - 1));
    };
    const refresh = () => {
      entries = Array.from(content.querySelectorAll<HTMLElement>('[data-question]'));
      setNodes(entries);
      setPreview(undefined);
      track();
    };
    refresh();
    // Ignore streaming token updates inside answers.
    const changes = new MutationObserver(records => {
      if (records.some(r => r.target === content || (r.target as Element).hasAttribute('data-chat-turn'))) refresh();
    });
    changes.observe(content, { childList: true, subtree: true });
    const size = new ResizeObserver(track);
    size.observe(chat);
    size.observe(content);
    chat.addEventListener('scroll', track);
    return () => {
      changes.disconnect();
      size.disconnect();
      chat.removeEventListener('scroll', track);
    };
  }, [container, enabled]);

  useLayoutEffect(() => {
    const list = rail.current;
    const dot = list?.querySelector<HTMLElement>('[aria-current=true]');
    if (!list || !dot || list.matches(':hover, :focus-within')) return;
    list.scrollTop = dot.offsetTop - (list.clientHeight - dot.offsetHeight) / 2;
  }, [current, nodes, start]);

  if (!enabled || failed || (partial && start < 0) || questions.length < 2) return null;
  const show = (node: Question, button: HTMLElement) => {
    if (dismissed.current === node.id) return;
    dismissed.current = undefined;
    const bounds = container.current!.getBoundingClientRect();
    const top = button.getBoundingClientRect().top - bounds.top + button.offsetHeight / 2;
    setPreview({ node, top: Math.max(0, Math.min(bounds.height - 80, Math.max(80, top))) });
  };
  const time = Number(preview?.node.time);
  return <>
    <div className="question-rail" ref={rail} onMouseLeave={() => { dismissed.current = undefined; setPreview(undefined); }}
      onScroll={event => {
        const hovered = event.currentTarget.querySelector<HTMLElement>('button[data-index]:hover');
        const node = hovered && questions[Number(hovered.dataset.index)];
        if (hovered && node) show(node, hovered);
        else setPreview(undefined);
      }} onBlur={() => setPreview(undefined)}
      onKeyDown={e => { if (e.key === 'Escape') setPreview(undefined); }}>
      {questions.map((node, index) => <button type="button" key={node.id}
        data-index={index} aria-label={t('files.question') + ' ' + (index + 1)} aria-current={index === current + Math.max(0, start)} aria-busy={node.id === target}
        onMouseEnter={e => show(node, e.currentTarget)}
        onFocus={e => show(node, e.currentTarget)}
        onClick={() => {
          dismissed.current = node.id;
          setPreview(undefined);
          if (node.element) { setTarget(undefined); jump(node.element); }
          else if (older) {
            setTarget(node.id);
            if (older.status !== 'loading') (older.loadAll ?? older.load)();
          }
        }}><span /></button>)}
    </div>
    {preview && <div role="tooltip" className="question-preview" style={{ top: preview.top }}>
      <strong>{preview.node.text || t('core.image')}</strong>
      {time > 0 && <time>{new Date(time).toLocaleString(undefined, {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      })}</time>}
    </div>}
  </>;
}
