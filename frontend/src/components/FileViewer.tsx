import { t } from '../i18n.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  EllipsisVertical,
  RotateCw,
  List,
  Copy,
  Download,
  Files,
  FileText,
  Search,
  Pilcrow,
  ArrowUp,
  ArrowDown,
  FileCode,
} from 'lucide-react';
import Lightbox from 'yet-another-react-lightbox';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import 'yet-another-react-lightbox/styles.css';
import hljs from 'highlight.js/lib/common';
import 'highlight.js/styles/github-dark.css';
import { copyText } from '../utils/clipboard';
import { renderSafeMarkdown } from '../utils/markdown';
import { type FileTarget, readFile, fileClick, downloadFile, saveFile } from '../utils/files';
import './FileViewer.css';

type Doc = Awaited<ReturnType<typeof readFile>>;
type Tab = { doc: Doc; raw: boolean; rtl: boolean; line?: number; anchor?: string };
type Panel = 'menu' | 'outline';
type Props = { threadId: string; initial: FileTarget; onClose: () => void };
const markdown = (name: string) => /\.(md|markdown|mdown)$/i.test(name);
const message = (e: unknown) => (e instanceof Error ? e.message : t('files.failed'));
const selector = 'h1,h2,h3,h4,h5,h6';

function Grip({ close }: { close: () => void }) {
  const start = useRef(0);
  return (
    <div
      className="fv-grip"
      onPointerDown={(e) => {
        start.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerUp={(e) => {
        if (e.clientY - start.current > 48) close();
      }}
    />
  );
}

function ImagePreview({ threadId, path, close }: { threadId: string; path: string; close: () => void }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false,
      url = '';
    downloadFile(threadId, path)
      .then((blob) => {
        if (!disposed) setSrc((url = URL.createObjectURL(blob)));
      })
      .catch((e) => setError(message(e)));
    return () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [threadId, path]);
  return src ? (
    <Lightbox
      open
      close={close}
      slides={[{ src }]}
      labels={{ Close: t('files.close'), Previous: t('files.previous'), Next: t('files.following'),
        'Zoom in': t('files.zoomIn'), 'Zoom out': t('files.zoomOut') }}
      plugins={[Zoom]}
      carousel={{ finite: true }}
      render={{ buttonPrev: () => null, buttonNext: () => null }}
    />
  ) : (
    <p>{error || t('files.loading')}</p>
  );
}

function highlighted(doc: Doc) {
  const text = doc.content ?? '';
  const ext = doc.name.split('.').pop()?.toLowerCase() || '';
  const language =
    ({ tsx: 'typescript', jsx: 'javascript', vue: 'xml', ps1: 'powershell' } as Record<string, string>)[
      ext
    ] || ext;
  if (text.length < 300000 && hljs.getLanguage(language))
    return hljs.highlight(text, { language, ignoreIllegals: true }).value;
  return undefined;
}

export function FileViewer({ threadId, initial, onClose }: Props) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, setCurrent] = useState('');
  const tab = tabs.find((t) => t.doc.path === current);
  const doc = tab?.doc;
  const [panel, setPanel] = useState<Panel>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [match, setMatch] = useState(0);
  const [count, setCount] = useState(0);
  const [jump, setJump] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, [number, number]>());
  const sequence = useRef(0);
  const closedDuringRead = useRef(new Set<string>());
  const html = useMemo(
    () => (doc && !tab?.raw ? renderSafeMarkdown(doc.content ?? '') : undefined),
    [doc, tab?.raw],
  );
  const code = useMemo(() => (doc && tab?.raw ? highlighted(doc) : undefined), [doc, tab?.raw]);
  // Keep the innerHTML prop stable while search marks are attached.
  const articleMarkup = useMemo(() => ({ __html: html ?? '' }), [html]);
  const codeMarkup = useMemo(() => ({ __html: code ?? '' }), [code]);
  const numbers = useMemo(
    () =>
      tab?.raw
        ? Array.from({ length: (doc?.content?.match(/\n/g)?.length ?? 0) + 1 }, (_, i) => i + 1).join(
            '\n',
          )
        : '',
    [doc, tab?.raw],
  );

  function hidePanel() {
    setPanel(undefined);
    setQuery(null);
  }
  function select(path: string) {
    sequence.current++;
    setBusy(false);
    setError('');
    hidePanel();
    setCurrent(path);
  }
  function update(change: Partial<Tab>) {
    setTabs((prev) => prev.map((t) => (t.doc.path === current ? { ...t, ...change } : t)));
  }
  async function open(target: FileTarget, refresh = false) {
    const token = ++sequence.current;
    closedDuringRead.current.clear();
    hidePanel();
    setBusy(true);
    setError('');
    try {
      const file = await readFile(threadId, target);
      if (token !== sequence.current || closedDuringRead.current.has(file.path)) return;
      const old = tabs.find((t) => t.doc.path === file.path);
      const next: Tab = {
        rtl: false,
        raw: !markdown(file.name),
        ...old,
        doc: file,
        line: target.line,
        anchor: target.anchor,
      };
      if (target.line) next.raw = true;
      else if (target.anchor && markdown(file.name)) next.raw = false;
      setTabs((prev) =>
        old ? prev.map((t) => (t.doc.path === file.path ? next : t)) : [...prev, next],
      );
      setCurrent(file.path);
      if (!refresh && (target.anchor || target.line)) setJump((n) => n + 1);
    } catch (e) {
      if (token === sequence.current) setError(message(e));
    } finally {
      if (token === sequence.current) setBusy(false);
    }
  }
  function closeTab(path: string) {
    closedDuringRead.current.add(path);
    const rest = tabs.filter((t) => t.doc.path !== path);
    if (!rest.length) return onClose();
    setTabs(rest);
    if (current === path) select(rest[rest.length - 1].doc.path);
    positions.current.delete(path);
  }
  function perform(action: () => Promise<void>, success: string) {
    hidePanel();
    action()
      .then(() => setToast(success))
      .catch((e) => setError(message(e)));
  }
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(''), 2200);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  useEffect(() => {
    void open(initial);
    return () => {
      sequence.current++;
    };
  }, [threadId, initial]);

  const overlay = useRef(false);
  overlay.current = !!panel || query !== null;
  const dismiss = useRef(onClose);
  dismiss.current = panel || query !== null ? hidePanel : onClose;
  useEffect(() => {
    const root = document.getElementById('root');
    const previous = document.activeElement;
    if (root) root.inert = true;
    const key = crypto.randomUUID?.() ?? String(Date.now());
    const push = () => history.pushState({ ...history.state, viewer: key }, '');
    const pop = () => {
      if (overlay.current) push();
      dismiss.current();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        dismiss.current();
      }
    };
    const timer = setTimeout(push, 0);
    window.addEventListener('popstate', pop);
    window.addEventListener('keydown', escape, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', pop);
      window.removeEventListener('keydown', escape, true);
      if (history.state?.viewer === key) history.back();
      if (root) root.inert = false;
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !doc) return;
    const [x, y] = positions.current.get(current) ?? [0, 0];
    el.scrollTo(x, y);
    document
      .querySelector('.fv-tabs [aria-selected=true]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [current, doc, tab?.raw]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !tab) return;
    if (tab.line) el.scrollTop = Math.max(0, (tab.line - 3) * 22);
    if (tab.anchor) {
      const slug = (s: string) =>
        s
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s_-]/gu, '')
          .replace(/\s+/g, '-');
      const target = Array.from(content.current?.querySelectorAll(selector) ?? []).find(
        (h) => h.id === tab.anchor || slug(h.textContent || '') === slug(tab.anchor!),
      );
      target?.scrollIntoView({ block: 'start' });
    }
  }, [jump]);

  useLayoutEffect(() => {
    const el = content.current;
    if (!el || !query) {
      setCount(0);
      return;
    }
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    const marks: HTMLElement[] = [];
    for (const node of texts) {
      const fragment = document.createDocumentFragment();
      let last = 0;
      for (const m of node.data.matchAll(regex)) {
        const mark = document.createElement('mark');
        mark.className = 'fv-hit';
        mark.textContent = m[0];
        marks.push(mark);
        fragment.append(node.data.slice(last, m.index), mark);
        last = m.index + m[0].length;
        if (marks.length >= 2000) break;
      }
      if (last) {
        fragment.append(node.data.slice(last));
        node.replaceWith(fragment);
      }
      if (marks.length >= 2000) break;
    }
    setCount(marks.length);
    setMatch(0);
    marks[0]?.scrollIntoView({ block: 'center' });
    return () => {
      for (const m of marks) m.replaceWith(m.textContent || '');
      el.normalize();
    };
  }, [query, doc, tab?.raw]);
  useLayoutEffect(() => {
    const marks = content.current?.querySelectorAll('mark.fv-hit');
    const active = marks?.[match];
    if (query && active) {
      active.classList.add('fv-current');
      active.scrollIntoView({ block: 'center' });
      return () => active.classList.remove('fv-current');
    }
  }, [match, count, query, doc, tab?.raw]);

  const text = doc?.kind === 'text';
  const headings =
    panel === 'outline' ? Array.from(content.current?.querySelectorAll(selector) ?? []) : [];
  return createPortal(
    <div
      className="fv-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section role="dialog" aria-label={t('files.viewer')} aria-modal="true" className="fv-sheet">
        <Grip close={onClose} />
        <div className="fv-tabs">
          <div className="fv-strip">
            {tabs.map((entry) => (
              <div key={entry.doc.path} className="fv-tab" aria-selected={current === entry.doc.path}>
                <button title={entry.doc.path} onClick={() => select(entry.doc.path)}>
                  {markdown(entry.doc.name) ? <b>M↓</b> : <FileCode />}
                  <span>{entry.doc.name}</span>
                </button>
                <button aria-label={t('files.closeTab', { name: entry.doc.name })} onClick={() => closeTab(entry.doc.path)}>
                  <X />
                </button>
              </div>
            ))}
          </div>
          <button title={t('files.closePreview')} onClick={onClose}>
            <X />
          </button>
        </div>
        {doc && (
          <div className="fv-toolbar">
            <span title={current}>{doc.name}</span>
            {text && markdown(doc.name) && (
              <div className="fv-toggle">
                {[t('files.preview'), t('files.raw')].map((label, i) => (
                  <button
                    key={label}
                    aria-pressed={tab?.raw === !!i}
                    onClick={() => update({ raw: !!i })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <button title={t('files.more')} onClick={() => setPanel('menu')}>
              <EllipsisVertical />
            </button>
            <button title={t('files.refresh')} onClick={() => void open({ path: current }, true)}>
              <RotateCw />
            </button>
            <button title={t('files.outline')} disabled={!html} onClick={() => setPanel('outline')}>
              <List />
            </button>
          </div>
        )}
        {busy && <div className="fv-status">{t('files.reading')}</div>}
        {error && (
          <div role="alert" className="fv-status">
            {error}
            <button onClick={() => setError('')}>
              <X />
            </button>
          </div>
        )}
        {query !== null && (
          <div className="fv-search">
            <input
              autoFocus
              placeholder={t('files.find')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <small>
              {count ? match + 1 : 0}/{count}
              {count === 2000 ? '+' : ''}
            </small>
            <button
              disabled={!count}
              title={t('files.prev')}
              onClick={() => setMatch((match + count - 1) % count)}
            >
              <ArrowUp />
            </button>
            <button disabled={!count} title={t('files.next')} onClick={() => setMatch((match + 1) % count)}>
              <ArrowDown />
            </button>
            <button title={t('files.closeSearch')} onClick={hidePanel}>
              <X />
            </button>
          </div>
        )}
        <div
          className="fv-scroll"
          ref={scroll}
          onScroll={(e) =>
            positions.current.set(current, [e.currentTarget.scrollLeft, e.currentTarget.scrollTop])
          }
        >
          {text &&
            (tab?.raw ? (
              <div className="fv-source">
                <pre aria-hidden>{numbers}</pre>
                <div ref={content} dir={tab?.rtl ? 'rtl' : 'ltr'}>
                  {code === undefined ? (
                    <pre>{doc.content}</pre>
                  ) : (
                    <pre dangerouslySetInnerHTML={codeMarkup} />
                  )}
                </div>
              </div>
            ) : (
              <div
                className="prose-codex fv-article"
                dir={tab?.rtl ? 'rtl' : 'ltr'}
                ref={content}
                onClick={(e) => fileClick(e, (t) => void open(t), current)}
                dangerouslySetInnerHTML={articleMarkup}
              />
            ))}
          {doc?.kind === 'image' && (
            <ImagePreview
              key={current}
              threadId={threadId}
              path={current}
              close={() => closeTab(current)}
            />
          )}
          {doc?.kind === 'download' && (
            <div className="fv-article">
              {t('files.unsupported', { size: (doc.size / 1048576).toFixed(2) })}
              <button onClick={() => perform(() => saveFile(threadId, current, doc.name), t('files.downloaded'))}>
                <Download />
                {t('files.download')}
              </button>
            </div>
          )}
        </div>
        {toast && (
          <div role="status" className="fv-toast">
            {toast}
          </div>
        )}
        {panel && (
          <div
            className="fv-cover"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPanel(undefined);
            }}
          >
            <div className="fv-panel">
              <Grip close={() => setPanel(undefined)} />
              {panel === 'menu' && doc && (
                <>
                  <button
                    disabled={!text}
                    onClick={() => perform(() => copyText(doc.content ?? ''), t('files.copiedContent'))}
                  >
                    <Copy />
                    {t('files.content')}
                  </button>
                  <button
                    onClick={() => perform(() => saveFile(threadId, current, doc.name), t('files.downloaded'))}
                  >
                    <Download />
                    {t('files.download')}
                  </button>
                  <button onClick={() => perform(() => copyText(current), t('files.copiedPath'))}>
                    <Files />
                    {t('files.path')}
                  </button>
                  <button
                    disabled={!text}
                    onClick={() => {
                      hidePanel();
                      requestAnimationFrame(() => {
                        if (typeof window.print === 'function') window.print();
                        else setError(t('files.print'));
                      });
                    }}
                  >
                    <FileText />
                    {t('files.pdf')}
                  </button>
                  <button
                    disabled={!text}
                    onClick={() => {
                      setPanel(undefined);
                      setQuery('');
                    }}
                  >
                    <Search />
                    {t('files.search')}
                  </button>
                  <button
                    disabled={!text}
                    onClick={() => {
                      hidePanel();
                      update({ rtl: !tab?.rtl });
                    }}
                  >
                    <Pilcrow />
                    {t('files.direction', { dir: tab?.rtl ? 'LTR' : 'RTL' })}
                  </button>
                </>
              )}
              {panel === 'outline' &&
                (headings.length ? (
                  headings.map((h, i) => (
                    <button
                      key={i}
                      style={{ paddingInlineStart: Number(h.tagName[1]) * 16 }}
                      onClick={() => {
                        h.scrollIntoView({ block: 'start' });
                        setPanel(undefined);
                      }}
                    >
                      {h.textContent}
                    </button>
                  ))
                ) : (
                  <p>{t('files.empty')}</p>
                ))}

            </div>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
