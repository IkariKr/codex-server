import { useEffect, useRef, useState } from 'react';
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
import type { ThreadItem, TurnRecord } from '../types';
import { workItems, workLabel } from '../workSummary';
import { renderSafeMarkdown } from '../utils/markdown';

interface Props {
  turns: TurnRecord[];
  sendSequence: number;
  pending: ThreadItem[];
  livePlan?: string;
}

function CopyBtn({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // Ignore clipboard errors in non-HTTPS contexts if blocked.
        }
      }}
      title="Copy"
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-100"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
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

function renderItem(item: ThreadItem) {
  switch (item.type) {
    case 'userMessage': {
      const parts = Array.isArray(item.content) ? item.content : [];
      const text = parts
        .filter((p) => p.type === 'text')
        .map((p) => (p as { text: string }).text)
        .join('\n');
      const images = parts.filter((p) => p.type === 'localImage' || p.type === 'image');
      return (
        <div key={item.id} className="flex justify-end">
          <div className="max-w-[88%] rounded-2xl rounded-br-sm border border-sky-500/25 bg-sky-500/15 px-3.5 py-2.5 text-sm text-slate-100 sm:max-w-[78%]">
            {text && <div className="whitespace-pre-wrap break-words">{text}</div>}
            {images.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-sky-300">
                {images.map((im, idx) => (
                  <span key={idx} className="rounded bg-sky-950/60 px-2 py-0.5 font-mono">
                    [image: {'path' in im ? im.path.split(/[\\/]/).pop() : 'attachment'}]
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    case 'agentMessage': {
      const html = renderSafeMarkdown(item.text || '');
      return (
        <div key={item.id} className="space-y-1">
          <div
            className="prose-codex break-words text-sm leading-relaxed text-slate-100"
            dangerouslySetInnerHTML={{ __html: html }}
          />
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
        <CollapsibleTool key={item.id} icon={<Brain className="h-3.5 w-3.5 text-violet-400" />} title="Reasoning">
          <pre className="whitespace-pre-wrap break-words font-sans text-xs text-slate-300">{body}</pre>
        </CollapsibleTool>
      );
    }

    case 'commandExecution': {
      const badge =
        typeof item.exitCode === 'number'
          ? `exit ${item.exitCode}`
          : item.status || 'running';
      return (
        <CollapsibleTool
          key={item.id}
          icon={<Terminal className="h-3.5 w-3.5 text-emerald-400" />}
          title={item.command || 'Command'}
          badge={badge}
        >
          {item.cwd && <div className="mb-1.5 font-mono text-[10px] text-slate-500">cwd: {item.cwd}</div>}
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-200">
            {item.aggregatedOutput || '(no output)'}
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
          title={`File changes (${changes.length})`}
          badge={item.status || undefined}
        >
          <div className="space-y-2">
            {changes.map((c, idx) => (
              <div key={idx}>
                <div className="font-mono text-[11px] text-amber-300">{c.path || 'file'}</div>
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
          badge={item.status || undefined}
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
          title={`Web search: ${item.query || ''}`}
        >
          <div className="text-xs text-slate-300">{item.query}</div>
        </CollapsibleTool>
      );

    case 'plan': {
      const html = renderSafeMarkdown(item.text || '');
      return (
        <div key={item.id} className="my-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-sky-300">Plan</div>
          <div className="prose-codex text-xs text-slate-100" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      );
    }

    default:
      return null;
  }
}

function WorkSummary({ turn, items }: { turn: TurnRecord; items: ThreadItem[] }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const running = turn.status === 'inProgress';
  useEffect(() => {
    if (!running || !turn.startedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, turn.startedAt]);

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="inline-flex min-h-10 items-center gap-1 rounded-md text-sm font-medium text-slate-400 transition-colors hover:text-slate-100 focus-visible:outline-sky-400"
      >
        {workLabel(turn, now)}
        <ChevronRight aria-hidden className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && <div className="space-y-3 border-l border-slate-700 pl-3">{items.map(renderItem)}</div>}
    </div>
  );
}

function TurnItems({ turn }: { turn: TurnRecord }) {
  const work = workItems(turn);
  if (!work.length) return turn.items.map(renderItem);
  const grouped = new Set(work);
  return turn.items.map(item => {
    if (item === work[0]) return <WorkSummary key={turn.id + '-work'} turn={turn} items={work} />;
    return grouped.has(item) ? null : renderItem(item);
  });
}

export function ChatView({ turns, livePlan, sendSequence, pending }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickBottomRef = useRef(true);

  useEffect(() => {
    stickBottomRef.current = true;
  }, [sendSequence]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [turns, livePlan, sendSequence]);

  return (
    <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto px-3 py-4 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-5">
        {turns.length === 0 && !pending.length && (
          <div className="py-16 text-center text-sm text-slate-500">
            Select a conversation or send a message to start a Codex turn.
          </div>
        )}

        {turns.map((turn) => (
          <div key={turn.id} className="space-y-3">
            <TurnItems turn={turn} />
            {turn.status === 'inProgress' && (
              <div className="flex items-center gap-2 text-xs text-sky-400">
                <span className="h-2 w-2 animate-ping rounded-full bg-sky-400" />
                <span>Codex is working...</span>
              </div>
            )}
            {turn.status === 'failed' && turn.error?.message && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{turn.error.message}</span>
              </div>
            )}
            {turn.status === 'interrupted' && (
              <div className="text-[11px] italic text-slate-500">Turn interrupted</div>
            )}
          </div>
        ))}

        {pending.map(item => (
          <div key={item.id} className="opacity-80">
            {renderItem(item)}
            <div className="mt-1 text-right text-xs text-slate-400" role="status">Sending...</div>
          </div>
        ))}

        {livePlan && (
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3 text-xs text-slate-200">
            <div className="mb-1 font-semibold text-sky-300">Active Plan</div>
            <pre className="whitespace-pre-wrap font-sans">{livePlan}</pre>
          </div>
        )}
      </div>
    </div>
  );
}
