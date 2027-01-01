import { slideOut } from './slideOut';
import { hasAndroidFiles, exportAndroidFile } from '../androidShare';
import { t } from '../i18n.ts';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  EllipsisVertical,
  RotateCw,
  List,
  Copy,
  Download,
  Share2,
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
const DESKTOP_MEDIA = '(min-width: 1024px)';

function useDesktop() {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(DESKTOP_MEDIA).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(DESKTOP_MEDIA);
    const onChange = (e: MediaQueryListEvent) => setDesktop(e.matches);
    setDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return desktop;
}

function prefersReducedMotion() {
  if (typeof window === 'undefined') return false;
  return (
    document.documentElement.classList.contains('still') ||
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  );
}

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

export function FileViewer({ threadId, initial, onClose: finishClose }: Props) {
  const sheet = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  function dismissPanel() {
    slideOut(panel.current, () => hideOverlays());
  }
  const onClose = () => slideOut(sheet.current, finishClose);
  const desktop = useDesktop();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, setCurrent] = useState('');
  const tab = tabs.find((t) => t.doc.path === current);
  const doc = tab?.doc;
  const [menuOpen, setMenuOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const [activeHeading, setActiveHeading] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [match, setMatch] = useState(0);
  const [count, setCount] = useState(0);
  const [jump, setJump] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const outlineButtonRef = useRef<HTMLButtonElement>(null);
  const positions = useRef(new Map<string, [number, number]>());
  const sequence = useRef(0);
  const closedDuringRead = useRef(new Set<string>());
  const menuId = useId();
  const outlineId = useId();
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
  const outlineVisible = outlineOpen && Boolean(html);

  function closeMenu(restoreFocus = false) {
    setMenuOpen(false);
    if (restoreFocus && desktop) {
      moreButtonRef.current?.focus({ preventScroll: true });
    }
  }
  function closeOutline(restoreFocus = false) {
    setOutlineOpen(false);
    if (restoreFocus && desktop) {
      outlineButtonRef.current?.focus({ preventScroll: true });
    }
  }
  function hideOverlays(keepDesktopOutline = false) {
    setMenuOpen(false);
    if (!keepDesktopOutline || !desktop) setOutlineOpen(false);
    setQuery(null);
  }
  function select(path: string) {
    sequence.current++;
    setBusy(false);
    setError('');
    hideOverlays(true);
    setActiveHeading(null);
    setCurrent(path);
  }
  function update(change: Partial<Tab>) {
    setTabs((prev) => prev.map((t) => (t.doc.path === current ? { ...t, ...change } : t)));
  }
  async function open(target: FileTarget, refresh = false) {
    const token = ++sequence.current;
    closedDuringRead.current.clear();
    hideOverlays(refresh);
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
  function perform(action: () => Promise<void>, success: string, restoreMenuFocus = false) {
    if (desktop) {
      closeMenu(restoreMenuFocus);
    } else {
      hideOverlays(false);
    }
    action()
      .then(() => setToast(success))
      .catch((e) => setError(message(e)));
  }
  useEffect(() => {
    if (doc && !html && outlineOpen) setOutlineOpen(false);
  }, [doc, html, outlineOpen]);
  useEffect(() => {
    setActiveHeading(null);
  }, [current, doc, tab?.raw]);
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

  // Close desktop dropdown when clicking outside the menu and its trigger button.
  useEffect(() => {
    if (!desktop || !menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (menuRef.current?.contains(target) || moreButtonRef.current?.contains(target))
      ) {
        return;
      }
      setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [desktop, menuOpen]);

  // Focus first enabled action when opening the desktop dropdown menu.
  useLayoutEffect(() => {
    if (!desktop || !menuOpen) return;
    menuRef.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
      ?.focus({ preventScroll: true });
  }, [desktop, menuOpen]);

  const overlay = useRef(false);
  overlay.current = menuOpen || outlineVisible || query !== null;
  const dismiss = useRef(onClose);
  dismiss.current = () => {
    if (menuOpen) {
      closeMenu(true);
      return;
    }
    if (query !== null) {
      setQuery(null);
      return;
    }
    if (outlineVisible) {
      closeOutline(true);
      return;
    }
    onClose();
  };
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
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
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
    if (!outlineVisible) {
      setHeadings([]);
      return;
    }
    setHeadings(Array.from(content.current?.querySelectorAll<HTMLElement>(selector) ?? []));
  }, [outlineVisible, html, current, doc, tab?.raw]);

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
  const minHeadingLevel = useMemo(
    () =>
      headings.reduce((min, h) => {
        const level = Number(h.tagName[1]) || 1;
        return Math.min(min, level);
      }, 6),
    [headings],
  );
  const mobilePanel: Panel | undefined = !desktop
    ? menuOpen
      ? 'menu'
      : outlineVisible
        ? 'outline'
        : undefined
    : undefined;

  function handleMenuKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!desktop) return;
    if (e.key === 'Tab') {
      setMenuOpen(false);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
    );
    if (!items.length) return;
    e.preventDefault();
    if (e.key === 'Home') {
      items[0].focus();
      return;
    }
    if (e.key === 'End') {
      items[items.length - 1].focus();
      return;
    }
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = index === -1 ? (delta > 0 ? 0 : items.length - 1) : (index + delta + items.length) % items.length;
    items[nextIndex].focus();
  }

  function jumpToHeading(heading: HTMLElement, index: number) {
    setActiveHeading(index);
    heading.scrollIntoView({
      block: 'start',
      behavior: desktop && !prefersReducedMotion() ? 'smooth' : 'auto',
    });
    if (!desktop) setOutlineOpen(false);
  }

  function renderMenuItems(isDesktopMenu: boolean) {
    if (!doc) return null;
    const role = isDesktopMenu ? 'menuitem' : undefined;
    return (
      <>
        <button
          type="button"
          role={role}
          disabled={!text}
          onClick={() => perform(() => copyText(doc.content ?? ''), t('files.copiedContent'), true)}
        >
          <Copy />
          {t('files.content')}
        </button>
        <button
          type="button"
          role={role}
          onClick={() => perform(() => saveFile(threadId, current, doc.name), t('files.downloaded'), true)}
        >
          <Download />
          {t('files.download')}
        </button>
        {hasAndroidFiles && <button
          type="button"
          role={role}
          onClick={() => perform(async () => exportAndroidFile('share', threadId, current, doc.name), '', true)}
        >
          <Share2 />
          {t('files.share')}
        </button>}
        <button
          type="button"
          role={role}
          onClick={() => perform(() => copyText(current), t('files.copiedPath'), true)}
        >
          <Files />
          {t('files.path')}
        </button>
        <button
          type="button"
          role={role}
          disabled={!text}
          onClick={() => {
            if (desktop) closeMenu(true);
            else hideOverlays(false);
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
          type="button"
          role={role}
          disabled={!text}
          onClick={() => {
            closeMenu(false);
            setQuery('');
          }}
        >
          <Search />
          {t('files.search')}
        </button>
        <button
          type="button"
          role={role}
          disabled={!text}
          onClick={() => {
            if (desktop) closeMenu(true);
            else hideOverlays(false);
            update({ rtl: !tab?.rtl });
          }}
        >
          <Pilcrow />
          {t('files.direction', { dir: tab?.rtl ? 'LTR' : 'RTL' })}
        </button>
      </>
    );
  }

  return createPortal(
    <div
      className="fv-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section role="dialog" aria-label={t('files.viewer')} aria-modal="true" className="fv-sheet" ref={sheet}>
        <Grip close={onClose} />
        <div className="fv-tabs">
          <div className="fv-strip">
            {tabs.map((entry) => (
              <div key={entry.doc.path} className="fv-tab" aria-selected={current === entry.doc.path}>
                <button type="button" title={entry.doc.path} onClick={() => select(entry.doc.path)}>
                  {markdown(entry.doc.name) ? <b>M↓</b> : <FileCode />}
                  <span>{entry.doc.name}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('files.closeTab', { name: entry.doc.name })}
                  onClick={() => closeTab(entry.doc.path)}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
          <button type="button" title={t('files.closePreview')} aria-label={t('files.closePreview')} onClick={onClose}>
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
                    type="button"
                    key={label}
                    aria-pressed={tab?.raw === !!i}
                    onClick={() => update({ raw: !!i })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="fv-menu-anchor">
              <button
                ref={moreButtonRef}
                type="button"
                title={t('files.more')}
                aria-label={t('files.more')}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-controls={desktop && menuOpen ? menuId : undefined}
                onKeyDown={(e) => {
                  if (desktop && !menuOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                    e.preventDefault();
                    setMenuOpen(true);
                  }
                }}
                onClick={() => {
                  if (!desktop) setOutlineOpen(false);
                  setMenuOpen((v) => !v);
                }}
              >
                <EllipsisVertical />
              </button>
              {desktop && menuOpen && (
                <div
                  ref={menuRef}
                  id={menuId}
                  role="menu"
                  aria-label={t('files.more')}
                  className="fv-menu"
                  onKeyDown={handleMenuKeyDown}
                >
                  {renderMenuItems(true)}
                </div>
              )}
            </div>
            <button
              type="button"
              title={t('files.refresh')}
              aria-label={t('files.refresh')}
              onClick={() => void open({ path: current }, true)}
            >
              <RotateCw />
            </button>
            <button
              ref={outlineButtonRef}
              type="button"
              title={t('files.outline')}
              aria-label={t('files.outline')}
              aria-expanded={outlineVisible}
              aria-controls={desktop && outlineVisible ? outlineId : undefined}
              disabled={!html}
              onClick={() => {
                if (!desktop) setMenuOpen(false);
                setOutlineOpen((v) => !v);
              }}
            >
              <List />
            </button>
          </div>
        )}
        {busy && <div className="fv-status">{t('files.reading')}</div>}
        {error && (
          <div role="alert" className="fv-status">
            {error}
            <button type="button" aria-label={t('files.close')} onClick={() => setError('')}>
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
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && count > 0) {
                  e.preventDefault();
                  setMatch((m) => (e.shiftKey ? (m + count - 1) % count : (m + 1) % count));
                }
              }}
            />
            <small>
              {count ? match + 1 : 0}/{count}
              {count === 2000 ? '+' : ''}
            </small>
            <button
              type="button"
              disabled={!count}
              title={t('files.prev')}
              aria-label={t('files.prev')}
              onClick={() => setMatch((match + count - 1) % count)}
            >
              <ArrowUp />
            </button>
            <button
              type="button"
              disabled={!count}
              title={t('files.next')}
              aria-label={t('files.next')}
              onClick={() => setMatch((match + 1) % count)}
            >
              <ArrowDown />
            </button>
            <button
              type="button"
              title={t('files.closeSearch')}
              aria-label={t('files.closeSearch')}
              onClick={() => setQuery(null)}
            >
              <X />
            </button>
          </div>
        )}
        <div className="fv-body">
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
                <button
                  type="button"
                  onClick={() => perform(() => saveFile(threadId, current, doc.name), t('files.downloaded'))}
                >
                  <Download />
                  {t('files.download')}
                </button>
              </div>
            )}
          </div>
          {desktop && outlineVisible && (
            <aside id={outlineId} className="fv-outline" aria-label={t('files.outline')}>
              <div className="fv-outline-head">
                <span>{t('files.outline')}</span>
                <button
                  type="button"
                  title={t('files.close')}
                  aria-label={t('files.close')}
                  onClick={() => closeOutline(true)}
                >
                  <X />
                </button>
              </div>
              <div className="fv-outline-list">
                {headings.length ? (
                  headings.map((h, i) => {
                    const level = Number(h.tagName[1]) || 1;
                    const depth = Math.max(0, level - minHeadingLevel);
                    return (
                      <button
                        type="button"
                        key={i}
                        title={h.textContent || undefined}
                        aria-current={activeHeading === i ? 'location' : undefined}
                        style={{ '--fv-depth': depth } as CSSProperties}
                        onClick={() => jumpToHeading(h, i)}
                      >
                        {h.textContent}
                      </button>
                    );
                  })
                ) : (
                  <p className="fv-outline-empty">{t('files.empty')}</p>
                )}
              </div>
            </aside>
          )}
        </div>
        {toast && (
          <div role="status" className="fv-toast">
            {toast}
          </div>
        )}
        {mobilePanel && (
          <div
            className="fv-cover"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                dismissPanel();
              }
            }}
          >
            <div className="fv-panel" ref={panel}>
              <Grip close={dismissPanel}/>
              {mobilePanel === 'menu' && renderMenuItems(false)}
              {mobilePanel === 'outline' &&
                (headings.length ? (
                  headings.map((h, i) => (
                    <button
                      type="button"
                      key={i}
                      style={{ paddingInlineStart: Number(h.tagName[1]) * 16 }}
                      onClick={() => jumpToHeading(h, i)}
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
