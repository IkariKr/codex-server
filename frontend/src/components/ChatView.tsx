import { QuestionRail } from './QuestionRail';
import { useQuoteJump } from './quoteJump';
import { useCodePreview } from '../utils/codeBlock';
import { SelectionActions } from './SelectionActions';
import { answeredPlanItems } from '../planMode';
import { t } from '../i18n.ts';
import { AgentSummary, AgentContext, type ReadAgent } from './AgentSummary';
import { isAgent } from '../agents';
import { copyText } from '../utils/clipboard';
import { UserBubble, InlineEdit, type EditControls } from './UserBubble';
import { memo, Component, type ReactNode, lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileDiff,
  Globe,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { ThreadItem, ThreadSummary, TurnRecord } from '../types';
import { workItems, workLabel } from '../workSummary';
import { renderSafeMarkdown } from '../utils/markdown';
import { fileClick, type FileTarget } from '../utils/files';

function toolStatus(status?: string | null) {
  switch (status) {
    case 'inProgress':
    case 'running': return t('files.running');
    case 'completed': return t('files.completed');
    case 'failed': return t('files.failure');
    case 'declined': return t('files.declined');
    default: return status || undefined;
  }
}

const FileViewer = lazy(() => import('./FileViewer').then(m => ({ default: m.FileViewer })));

class PreviewBoundary extends Component<{ children: ReactNode; close: () => void }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="fixed inset-x-4 top-20 z-50 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm shadow-xl">
        {t('files.boundary')}
        <button type="button" className="shrink-0 p-2 text-sky-300" onClick={this.props.close}>{t('files.close')}</button>
      </div>
    );
  }
}

interface Props {
  agentNames: ThreadSummary[];
  readAgent: ReadAgent;
  threadId: string;
  turns: TurnRecord[];
  controls?: EditControls;
  historyNotice?: ReactNode;
  older?: { status?: 'loading' | 'error'; load: () => void; loadAll?: () => void; fill: () => void };
  sendSequence: number;
  pending: ThreadItem[];
  quote?: Omit<React.ComponentProps<typeof SelectionActions>, 'container'>;
  livePlan?: string;
}

function CopyBtn({ text }: { text: string }) {
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await copyText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          setFailed(true);
          setTimeout(() => setFailed(false), 1500);
        }
      }}
      title={t('files.copy')}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-100"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
      <span>{failed ? t('files.copyFailed') : copied ? t('files.copied') : t('files.copy')}</span>
    </button>
  );
}

function CollapsibleTool({
  icon,
  title,
  badge,
  defaultOpen = false,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  badge?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="my-1.5 rounded-xl border border-slate-800/90 bg-slate-950/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-300 hover:bg-slate-900/60"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
        <span className="shrink-0 text-slate-400">{icon}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{title}</span>
        {badge && (
          <span className="shrink-0 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
            {badge}
          </span>
        )}
      </button>
      {open && <div className="border-t border-slate-800/80 px-3 py-2 text-xs">{children}</div>}
    </div>
  );
}

const MessageBody = memo(function MessageBody({ text }: { text: string }) {
  const html = renderSafeMarkdown(text);
  const ref = useCodePreview(html);
  return <div ref={ref} className="prose-codex break-words text-sm leading-relaxed text-slate-100"
    dangerouslySetInnerHTML={{ __html: html }} />
});

function renderItem(item: ThreadItem) {
  switch (item.type) {
    case 'userMessage':
      return <UserBubble key={item.id} item={item} />;

    case 'agentMessage': {
      return (
        <div key={item.id} data-message-id={item.id} className="space-y-1">
          <MessageBody text={item.text || ''} />
          {item.text && (
            <div className="flex justify-start">
              <CopyBtn text={item.text} />
            </div>
          )}
        </div>
      );
    }

    case 'reasoning': {
      const summaryText = Array.isArray(item.summary) ? item.summary.join('\n') : '';
      const body = [summaryText, item.text || ''].filter(Boolean).join('\n\n');
      if (!body.trim()) return null;
      return (
        <CollapsibleTool key={item.id} icon={<Brain className="h-3.5 w-3.5 text-violet-400" />} title={t('files.reasoning')}>
          <pre className="whitespace-pre-wrap break-words font-sans text-xs text-slate-300">{body}</pre>
        </CollapsibleTool>
      );
    }

    case 'commandExecution': {
      const badge =
        typeof item.exitCode === 'number'
          ? t('files.exit', { code: item.exitCode })
          : toolStatus(item.status) || t('files.running');
      return (
        <CollapsibleTool
          key={item.id}
          icon={<Terminal className="h-3.5 w-3.5 text-emerald-400" />}
          title={item.command || t('files.command')}
          badge={badge}
        >
          {item.cwd && <div className="mb-1.5 font-mono text-[10px] text-slate-500">{t('files.cwd', { path: item.cwd })}</div>}
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-200">
            {item.aggregatedOutput || t('files.noOutput')}
          </pre>
        </CollapsibleTool>
      );
    }

    case 'fileChange': {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      return (
        <CollapsibleTool
          key={item.id}
          icon={<FileDiff className="h-3.5 w-3.5 text-amber-400" />}
          title={t('files.changes', { count: changes.length })}
          badge={toolStatus(item.status)}
        >
          <div className="space-y-2">
            {changes.map((c, idx) => (
              <div key={idx}>
                <div className="font-mono text-[11px] text-amber-300">{c.path || t('files.file')}</div>
                {c.diff && (
                  <pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-900 p-2 font-mono text-[11px] text-slate-300">
                    {c.diff}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </CollapsibleTool>
      );
    }

    case 'mcpToolCall':
    case 'dynamicToolCall': {
      const label = [item.server, item.tool].filter(Boolean).join('.') || item.type;
      return (
        <CollapsibleTool
          key={item.id}
          icon={<Wrench className="h-3.5 w-3.5 text-sky-400" />}
          title={label}
          badge={toolStatus(item.status)}
        >
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-300">
            {JSON.stringify({ arguments: item.arguments, result: item.result, error: item.error }, null, 2)}
          </pre>
        </CollapsibleTool>
      );
    }

    case 'webSearch':
      return (
        <CollapsibleTool
          key={item.id}
          icon={<Globe className="h-3.5 w-3.5 text-cyan-400" />}
          title={t('files.web', { query: item.query || '' })}
        >
          <div className="text-xs text-slate-300">{item.query}</div>
        </CollapsibleTool>
      );

    case 'plan': {
      const html = renderSafeMarkdown(item.text || '');
      return (
        <div key={item.id} className="my-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-sky-300">{t('files.plan')}</div>
          <div className="prose-codex text-sm leading-relaxed text-slate-100" dangerouslySetInnerHTML={{ __html: html }} />
          {item.text && <CopyBtn text={item.text} />}
        </div>
      );
    }

    default:
      return null;
  }
}

function WorkSummary({ turn, items }: { turn: TurnRecord; items: ThreadItem[] }) {
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const firstAgent = items.find(isAgent);
  const [now, setNow] = useState(Date.now);
  const firstSeen = useRef(now);
  const running = turn.status === 'inProgress';
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => { setVisited(true); setOpen(value => !value); }}
        className="inline-flex min-h-10 items-center gap-1 rounded-md text-sm font-medium text-slate-400 transition-colors hover:text-slate-100 focus-visible:outline-sky-400"
      >
        <span className="tabular-nums">{workLabel(turn, now, firstSeen.current)}</span>
        <ChevronRight aria-hidden className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {visited && <div hidden={!open} className="space-y-3 border-l border-slate-700 pl-3">{items.map(item => item === firstAgent
        ? <AgentSummary key="agents" items={items} />
        : isAgent(item) ? null : renderItem(item))}</div>}
    </div>
  );
}

function TurnItems({ turn, controls }: { turn: TurnRecord; controls?: EditControls }) {
  const render = (item: ThreadItem) => {
    if (item.type !== 'userMessage') return renderItem(item);
    const edit = controls?.draft;
    if (controls && edit && edit.item.id === item.id && edit.turns[edit.index].id === turn.id) {
      return <InlineEdit key={item.id} edit={edit} controls={controls} />;
    }
    return <UserBubble key={item.id} item={item} turn={controls ? turn : undefined} controls={controls} />;
  };
  const items = answeredPlanItems(turn.items);
  const work = workItems(turn);
  if (!work.length) return items.map(render);
  const grouped = new Set(work);
  return items.map(item => {
    if (item === work[0]) return <WorkSummary key={turn.id + '-work'} turn={turn} items={work} />;
    return grouped.has(item) ? null : render(item);
  });
}

// Measure immediately before React prepends history, after any scrolling during the request.
class HistoryAnchor extends Component<{
  firstTurnId?: string;
  container: React.RefObject<HTMLDivElement | null>;
  restored: () => void;
  children: ReactNode;
}> {
  getSnapshotBeforeUpdate(prev: HistoryAnchor['props']) {
    if (!prev.firstTurnId || !this.props.firstTurnId || prev.firstTurnId === this.props.firstTurnId) return null;
    const el = this.props.container.current;
    if (!el) return null;
    const nodes = el.querySelectorAll<HTMLElement>('[data-chat-turn]');
    const node = Array.from(nodes).find(n => n.dataset.turnId === prev.firstTurnId) ?? nodes[0];
    return node ? { node, top: node.getBoundingClientRect().top } : null;
  }
  componentDidUpdate(_: HistoryAnchor['props'], __: unknown, anchor: { node: HTMLElement; top: number } | null) {
    const el = this.props.container.current;
    if (el && anchor?.node.isConnected) {
      el.scrollTop += anchor.node.getBoundingClientRect().top - anchor.top;
      this.props.restored();
    }
  }
  render() { return this.props.children; }
}

export function ChatView({ older, historyNotice, quote, agentNames, readAgent, threadId, turns, livePlan, sendSequence, pending, controls }: Props) {
  const [file, setFile] = useState<(FileTarget & { sourceThread?: string }) | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const missingQuote = useQuoteJump(scrollRef, !!controls, older);
  const stickBottomRef = useRef(true);
  const lastTop = useRef(0);
  const draggingScrollbar = useRef(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!older || older.status || !el) return;
    const content = el.querySelector<HTMLElement>('[data-chat-content]');
    if (!content) return;
    const observer = new ResizeObserver(() => {
      const first = content.querySelector<HTMLElement>('[data-chat-turn]');
      if (!first || !el.clientHeight) return;
      // Exclude the history button, and measure after wrapping and folding.
      const style = getComputedStyle(el);
      const available = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      if (content.getBoundingClientRect().bottom - first.getBoundingClientRect().top < available - 1)
        older.fill();
    });
    observer.observe(el);
    observer.observe(content);
    return () => observer.disconnect();
  }, [older, turns]);

  const touchY = useRef<number | null>(null);
  const requestOlder = (target: EventTarget) => {
    const el = scrollRef.current;
    if (!older || older.status || !el || (target instanceof Element && target.closest('pre,textarea'))) return;
    if (el.scrollTop > 320) return;
    older.load();
  };

  useEffect(() => {
    lastTop.current = 0;
    stickBottomRef.current = true;
  }, [sendSequence]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (!el.clientHeight) return;
    const scrollingUp = el.scrollTop < lastTop.current;
    if (scrollingUp && (draggingScrollbar.current || el.scrollTop <= 240)) requestOlder(el);
    lastTop.current = el.scrollTop;
    stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 2;
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickBottomRef.current) return;
    // A touch scroll can reach the compositor before its scroll event.
    if (!el.clientHeight || el.scrollTop < lastTop.current - 2) return;
    if (el.scrollHeight - el.clientHeight - el.scrollTop > 2) el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  }, [turns, livePlan, sendSequence]);

  return (
    <AgentContext.Provider value={{threads:agentNames, read:readAgent, render:renderItem, show:(id,target) => setFile({...target,sourceThread:id})}}>
    {missingQuote && <div role="status" className="fixed top-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-(--theme-card) px-4 py-2 text-sm shadow-lg">{t('input.quoteMissing')}</div>}
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div data-chat-history data-main-history={controls ? threadId : undefined} ref={scrollRef}
      onPointerDown={event => {
        draggingScrollbar.current = event.pointerType === 'mouse' && event.target === event.currentTarget;
      }}
      onPointerUp={() => { draggingScrollbar.current = false; }}
      onPointerLeave={() => { draggingScrollbar.current = false; }}
      onWheel={event => { if (event.deltaY < 0 && !event.ctrlKey) requestOlder(event.target); }}
      onTouchStart={event => { touchY.current = event.touches.length === 1 ? event.touches[0].clientY : null; }}
      onTouchMove={event => {
        if (event.touches.length !== 1) touchY.current = null;
        if (touchY.current !== null && event.touches[0].clientY - touchY.current > 12) {
          touchY.current = null;
          requestOlder(event.target);
        }
      }}
      onKeyDown={event => {
        if (['PageUp', 'ArrowUp', 'Home'].includes(event.key)) requestOlder(event.target);
      }}
      onClick={event => fileClick(event, setFile)} onScroll={handleScroll} className="flex-1 overflow-y-auto px-3 py-4 sm:px-6">
      {quote && <SelectionActions container={scrollRef} {...quote} />}
      <HistoryAnchor firstTurnId={turns[0]?.id} container={scrollRef} restored={handleScroll}>
      <div data-chat-content className={older ? 'mx-auto max-w-3xl space-y-5 min-h-full flex flex-col justify-end [&>*]:shrink-0' : 'mx-auto max-w-3xl space-y-5'}>
        {older && <button type="button" disabled={older.status === 'loading'} onClick={older.load}
          className="mx-auto block min-h-10 px-4 text-sm text-slate-400 hover:text-slate-200">
          {older.status === 'loading' ? t('core.loading') : older.status === 'error' ? t('core.retryLoad') : t('files.older')}
        </button>}
        {turns.length === 0 && !pending.length && !controls?.draft && (
          <div className="py-16 text-center text-sm text-slate-500">
            {historyNotice ?? t('files.start')}
          </div>
        )}

        {turns.map((turn) => (
          <div key={turn.id} data-chat-turn data-turn-id={turn.id} className="space-y-3">
            <TurnItems turn={turn} controls={controls} />
            {turn.status === 'failed' && turn.error?.message && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{turn.error.message}</span>
              </div>
            )}
            {turn.status === 'interrupted' && (
              <div className="text-[11px] italic text-slate-500">{t('files.interrupted')}</div>
            )}
          </div>
        ))}

        {controls?.draft && !turns.some(t => t.id === controls.draft!.turns[controls.draft!.index].id) &&
          <InlineEdit edit={controls.draft} controls={controls} />}

        {pending.map(item => (
          <div key={item.id} className="opacity-80">
            {renderItem(item)}
            <div className="mt-1 text-right text-xs text-slate-400" role="status">{t('files.sending')}</div>
          </div>
        ))}

        {livePlan && (
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3 text-xs text-slate-200">
            <div className="mb-1 font-semibold text-sky-300">{t('files.active')}</div>
            <div className="prose-codex text-sm leading-relaxed" dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(livePlan) }} />
            <CopyBtn text={livePlan} />
          </div>
        )}

        {turns.some(turn => turn.status === 'inProgress') && (
          <div className="flex items-center gap-2 text-xs text-sky-400">
            <span className="h-2 w-2 animate-ping rounded-full bg-sky-400" />
            <span>{t('files.working')}</span>
          </div>
        )}
      </div>
      </HistoryAnchor>
    </div>
    {controls && <QuestionRail threadId={threadId} container={scrollRef} older={older} />}
    </div>
    {file && <PreviewBoundary close={() => setFile(null)}>
      <Suspense fallback={<div role="status" className="fixed bottom-16 left-4">{t('files.opening')}</div>}>
        <FileViewer threadId={file.sourceThread || threadId} initial={file} onClose={() => setFile(null)} />
      </Suspense>
    </PreviewBoundary>}
    </AgentContext.Provider>
  );
}
