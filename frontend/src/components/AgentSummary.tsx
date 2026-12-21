import { t } from '../i18n.ts';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { ChevronRight, Flower, Sparkles, Triangle, Diamond, CircleAlert, CheckCircle2, MessageCircle, CirclePause } from 'lucide-react';
import { agentGroup, replyFor, type Activity } from '../agents';
import type { ThreadItem, ThreadSummary } from '../types';
import { fileClick, type FileTarget } from '../utils/files';

export type ReadAgent = (id: string) => Promise<ThreadSummary>;
export const AgentContext = createContext<{
  threads: ThreadSummary[];
  read: ReadAgent;
  show: (id:string, target:FileTarget) => void;
  render: (item: ThreadItem) => ReactNode;
} | null>(null);

const symbols = [Flower, Sparkles, Triangle, Diamond];
const colors = ['text-pink-400','text-violet-400','text-emerald-400','text-sky-400'];

function Badge({id}:{id:string}) {
  const hash = Array.from(id).reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 0);
  const Icon = symbols[hash % symbols.length];
  return <Icon aria-hidden size={15} className={'shrink-0 ' + colors[(hash >>> 3) % colors.length]} />;
}

function Reply({event}:{event:Activity}) {
  const api = useContext(AgentContext)!;
  const [open,setOpen] = useState(false);
  const [answer,setAnswer] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<'work.missing' | 'work.readError' | ''>('');
  const body = event.message || answer;
  async function load() {
    if (busy || body) return;
    setBusy(true);
    setError('');
    try {
      const thread = await api.read(event.id);
      const text = thread.id === event.id && replyFor(thread.turns || [],event);
      if (text) setAnswer(text);
      else setError('work.missing');
    } catch { setError('work.readError'); }
    finally { setBusy(false); }
  }
  return <div className="min-w-0">
    <button type="button" aria-expanded={open} className="flex min-h-10 items-center gap-1 text-left text-xs text-slate-400 hover:text-white"
      onClick={() => { setOpen(!open); if (!open) void load(); }}>
      <span>{t('work.message', { name: event.name })}</span><ChevronRight size={14} className={open ? 'rotate-90' : ''} />
    </button>
    {open && <div className="border-l border-slate-700 pl-3 text-sm text-slate-200"
      onClick={e => fileClick(e, target => api.show(event.id,target))}>
      {body ? api.render({type:'agentMessage',id:event.key,text:body}) : busy ? t('work.reading') :
        <button type="button" className="py-2 text-xs text-sky-300" onClick={() => void load()}>{error && t(error)} · {t('work.retry')}</button>}
    </div>}
  </div>;
}

export function AgentSummary({items}:{items:ThreadItem[]}) {
  const {threads} = useContext(AgentContext)!;
  const {agents,rows} = agentGroup(items, threads);
  if (!agents.length) return null;
  const names = agents.slice(0,3).map(a => a.name).join(t('work.nameSeparator'));
  const done = agents.filter(a => a.state === 'completed').length;
  const failed = agents.filter(a => a.state === 'failed').length;
  const stopped = agents.filter(a => ['interrupted','closed'].includes(a.state)).length;
  const summary = agents.length === 1 ? t(`work.${agents[0].state}`) :
    done === agents.length ? t('work.completed') : [
      t('work.progress', { done, total: agents.length }),
      failed && t('work.failures', { count: failed }),
      stopped && t('work.stopped', { count: stopped }),
    ].filter(Boolean).join(t('work.separator'));
  return <details className="group/agents min-w-0 text-sm text-slate-400 [overflow-wrap:anywhere]">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 hover:text-slate-100">
      <span className="flex shrink-0 gap-0.5">{agents.slice(0,3).map(a => <Badge key={a.id} id={a.id} />)}</span>
      <span>{agents.length > 3 ? t('work.group', { names, total: agents.length }) : names} {summary}</span>
      <ChevronRight size={15} className="shrink-0 transition-transform group-open/agents:rotate-90" />
    </summary>
    <div className="ml-1.5 space-y-2 border-l border-slate-700 pl-3 py-1">
      {rows.map(e => {
        const Status = e.state === 'completed' ? CheckCircle2 : e.state === 'failed' ? CircleAlert :
          e.state === 'interacted' ? MessageCircle : ['closed','interrupted'].includes(e.state) ? CirclePause : null;
        return <div key={e.key}>
          <div className="flex min-h-8 items-center gap-2">
            <Badge id={e.id} /><span className="text-slate-300">{e.name}</span>
            <span className={'flex shrink-0 items-center gap-1 text-xs ' + (e.state === 'failed' ? 'text-rose-400' : '')}>
              {Status && <Status size={13} />}{t(`work.${e.state}`)}
            </span>
          </div>
          {(e.state === 'completed' || e.message) && <Reply event={e} />}
        </div>;
      })}
    </div>
  </details>;
}
