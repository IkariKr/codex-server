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
const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败');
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
      plugins={[Zoom]}
      carousel={{ finite: true }}
      render={{ buttonPrev: () => null, buttonNext: () => null }}
    />
  ) : (
    <p>{error || '正在加载图片…'}</p>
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
      <section role="dialog" aria-label="文件预览" aria-modal="true" className="fv-sheet">
        <Grip close={onClose} />
        <div className="fv-tabs">
          <div className="fv-strip">
            {tabs.map((t) => (
              <div key={t.doc.path} className="fv-tab" aria-selected={current === t.doc.path}>
                <button title={t.doc.path} onClick={() => select(t.doc.path)}>
                  {markdown(t.doc.name) ? <b>M↓</b> : <FileCode />}
                  <span>{t.doc.name}</span>
                </button>
                <button aria-label={'关闭 ' + t.doc.name} onClick={() => closeTab(t.doc.path)}>
                  <X />
                </button>
              </div>
            ))}
          </div>
          <button title="关闭预览" onClick={onClose}>
            <X />
          </button>
        </div>
        {doc && (
          <div className="fv-toolbar">
            <span title={current}>{doc.name}</span>
            {text && markdown(doc.name) && (
              <div className="fv-toggle">
                {['Preview', 'Raw'].map((label, i) => (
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
            <button title="更多操作" onClick={() => setPanel('menu')}>
              <EllipsisVertical />
            </button>
            <button title="刷新" onClick={() => void open({ path: current }, true)}>
              <RotateCw />
            </button>
            <button title="目录" disabled={!html} onClick={() => setPanel('outline')}>
              <List />
            </button>
          </div>
        )}
        {busy && <div className="fv-status">正在读取…</div>}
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
              placeholder="搜索文件"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <small>
              {count ? match + 1 : 0}/{count}
              {count === 2000 ? '+' : ''}
            </small>
            <button
              disabled={!count}
              title="上一处"
              onClick={() => setMatch((match + count - 1) % count)}
            >
              <ArrowUp />
            </button>
            <button disabled={!count} title="下一处" onClick={() => setMatch((match + 1) % count)}>
              <ArrowDown />
            </button>
            <button title="关闭搜索" onClick={hidePanel}>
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
              文件过大或不支持预览 · {(doc.size / 1048576).toFixed(2)} MB
              <button onClick={() => perform(() => saveFile(threadId, current, doc.name), '已发起下载')}>
                <Download />
                Download File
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
                    onClick={() => perform(() => copyText(doc.content ?? ''), '已复制内容')}
                  >
                    <Copy />
                    Copy Content
                  </button>
                  <button
                    onClick={() => perform(() => saveFile(threadId, current, doc.name), '已发起下载')}
                  >
                    <Download />
                    Download File
                  </button>
                  <button onClick={() => perform(() => copyText(current), '已复制路径')}>
                    <Files />
                    Copy Path
                  </button>
                  <button
                    disabled={!text}
                    onClick={() => {
                      hidePanel();
                      requestAnimationFrame(() => {
                        if (typeof window.print === 'function') window.print();
                        else setError('当前浏览器不支持打印，请在系统浏览器中打开。');
                      });
                    }}
                  >
                    <FileText />
                    Export as PDF
                  </button>
                  <button
                    disabled={!text}
                    onClick={() => {
                      setPanel(undefined);
                      setQuery('');
                    }}
                  >
                    <Search />
                    Search
                  </button>
                  <button
                    disabled={!text}
                    onClick={() => {
                      hidePanel();
                      update({ rtl: !tab?.rtl });
                    }}
                  >
                    <Pilcrow />
                    Switch to {tab?.rtl ? 'LTR' : 'RTL'} text direction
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
                  <p>没有标题</p>
                ))}

            </div>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
