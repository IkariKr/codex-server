import { SidebarResize } from './SidebarResize';
import { ScheduledTasks } from './ScheduledTasks'
import { DotEntry } from './DotEntry'
import { t as tr } from '../i18n.ts';
import { createPortal } from 'react-dom';
import { useProjectOrder } from '../useProjectOrder';
import { projectGroups, otherThreads, pathKey, type Catalog } from '../threadList';
import { useEffect, useMemo, useRef, useState } from 'react';
import { preferences as devicePrefs } from '../preferences';
import { PanelLeftClose, Pin, Settings, Settings2, Archive, ChevronDown, ChevronRight, Folder, GripVertical, GitFork, Plus, RefreshCw, Search, X } from 'lucide-react';
import type { ThreadSummary, ModelInfo } from '../types';
import { folderLabel, formatRelativeTime } from '../utils/markdown';

const prefKey = 'codex-server.sidebar-projects.v1';
function preferences(): { added: string[]; hidden: string[] } {
  try {
    const value = JSON.parse(localStorage.getItem(prefKey) || 'null');
    if ([value?.added,value?.hidden].every(a=>Array.isArray(a) && a.every(x=>typeof x==='string'))) return value;
  } catch { /* Private browsing */ }
  return {added:[],hidden:[]};
}

interface Props {
  taskEpoch?: number | null;
  models?: ModelInfo[];
  onSettings: () => void;
  catalog: Catalog | null;
  pageError: boolean;
  threads: ThreadSummary[];
  pins: string[];
  connection: React.ReactNode;
  hidden: boolean;
  collapse: () => void;
  receipts: Record<string, {firstUnread: unknown}>;
  archivedThreads: ThreadSummary[];
  activeThreadId: string | null;
  newPathModal: boolean;
  setNewPathModal: (open: boolean) => void;
  open: boolean;
  loading: boolean;
  initialLoading: boolean;
  refreshFailed: boolean;
  hasMoreThreads?: boolean;
  hasMoreArchived?: boolean;
  waitingUserInputThreadIds?: Set<string>;
  waitingApprovalThreadIds?: Set<string>;
  onOpenSidebar: () => void;
  onClose: () => void;
  onRefresh: () => void;
  onLoadMore?: (archived: boolean) => void;
  onSelectThread: (threadId: string) => void;
  onNewThread: (cwd: string) => void;
  onArchiveThread: (threadId: string, unarchive?: boolean) => void;
  onForkThread: (threadId: string) => void;
}

const collapseKey = 'codex.sidebar.collapsed.v1';

function readCollapsed(): Record<string, boolean> {
  try {
    const value = JSON.parse(localStorage.getItem(collapseKey) || '{}');
    return Object.fromEntries(Object.entries(value).filter(([,v]) => typeof v === 'boolean')) as Record<string, boolean>;
  } catch { return {}; }
}

function Section({ title, expanded, toggle, children }: {
  title: string; expanded: boolean; toggle: () => void; children: React.ReactNode;
}) {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <section className="mb-2">
      <button type="button" aria-expanded={expanded} onClick={toggle}
        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-slate-400 hover:bg-slate-800/50 hover:text-slate-200">
        {title}<Chevron size={14} />
      </button>
      {expanded && children}
    </section>
  );
}

type RowProps = Pick<Props, 'pins' | 'receipts' | 'activeThreadId' | 'waitingUserInputThreadIds' |
  'waitingApprovalThreadIds' | 'onSelectThread' | 'onClose' | 'onArchiveThread' | 'onForkThread'> & {
  item: ThreadSummary; other: boolean; showArchived: boolean;
};

function ThreadRow({ item: t, other, pins, receipts, activeThreadId, waitingUserInputThreadIds,
  waitingApprovalThreadIds, onSelectThread, onClose, onArchiveThread, onForkThread, showArchived }: RowProps) {
  const active = t.id === activeThreadId;
  const waitingInput =
    Boolean(waitingUserInputThreadIds?.has(t.id)) ||
    (t.status?.type === 'active' && Boolean(t.status.activeFlags?.includes('waitingOnUserInput')));
  const waitingApproval =
    Boolean(waitingApprovalThreadIds?.has(t.id)) ||
    (t.status?.type === 'active' && Boolean(t.status.activeFlags?.includes('waitingOnApproval')));
  const isRunning = t.status?.type === 'active';
  const label = (t.name || t.preview || tr('core.untitled')).replace(/\s+/g, ' ').trim();
  return (
    <div
      data-thread-id={t.id}
      className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 transition ${
        active
          ? 'bg-sky-500/15 text-sky-100 ring-1 ring-sky-500/30'
          : 'text-slate-300 hover:bg-slate-800/60'
      }`}
    >
      <button
        type="button"
        onClick={() => {
          onSelectThread(t.id);
          onClose();
        }}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        {waitingInput ? (
          <span
            title={tr('core.waiting')}
            className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400"
          />
        ) : waitingApproval ? (
          <span
            title={tr('core.approval')}
            className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
          />
        ) : (
          isRunning && (
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" />
          )
        )}
        {pins.includes(t.id) && <Pin size={12} aria-label={tr('core.pinned')} className="shrink-0 text-slate-400"/>}
        {!!receipts[t.id]?.firstUnread && <span aria-label={tr('core.badge')} className="size-2 shrink-0 rounded-full bg-sky-400"/>}
        <span className="min-w-0 truncate text-xs">{label}{other && <small className="block truncate text-slate-500">{folderLabel(t.cwd)}</small>}</span>
        {waitingInput && (
          <span className="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
            {tr('core.inputBadge')}
          </span>
        )}
      </button>
      <span className="shrink-0 text-[10px] text-slate-500">
        {formatRelativeTime(t.updatedAt)}
      </span>
      <button
        type="button"
        onClick={() => onForkThread(t.id)}
        title={tr('core.forkThread')}
        className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-slate-200"
      >
        <GitFork className="h-3 w-3" />
      </button>
      <button
        type="button"
        onClick={() => onArchiveThread(t.id, showArchived)}
        title={showArchived ? tr('core.restore') : tr('core.archive')}
        className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-slate-200"
      >
        <Archive className="h-3 w-3" />
      </button>
    </div>
  );
}

export function Sidebar({
  onSettings,
  models, catalog, pageError, taskEpoch,
  threads,
  pins, connection, hidden, collapse, receipts, archivedThreads,
  activeThreadId,
  newPathModal, setNewPathModal, open,
  loading, initialLoading, refreshFailed,
  hasMoreThreads,
  hasMoreArchived,
  waitingUserInputThreadIds,
  waitingApprovalThreadIds,
  onOpenSidebar, onClose: closeSidebar,
  onRefresh,
  onLoadMore,
  onSelectThread,
  onNewThread,
  onArchiveThread,
  onForkThread,
}: Props) {
  const returnToDot = useRef<(() => void) | null>(null);
  function onClose() {
    returnToDot.current = null;
    closeSidebar();
  }
  function dismissSidebar() {
    const resume = returnToDot.current;
    onClose();
    resume?.();
  }
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [searchCollapsed, setSearchCollapsed] = useState<Record<string,boolean>>({});
  const searching = !!query.trim();
  useEffect(() => {
    try { localStorage.setItem(collapseKey, JSON.stringify(collapsed)); } catch { /* session only */ }
  }, [collapsed]);
  const [customCwd, setCustomCwd] = useState('');
  useEffect(() => { if (newPathModal) setCustomCwd(devicePrefs().directory) }, [newPathModal]);

  const list = showArchived ? archivedThreads : threads;

  const projects = useProjectOrder(open, loading);
  const [prefs,setPrefs] = useState(preferences);
  const [managing,setManaging] = useState(false);
  const [path,setPath] = useState('');
  const [limits,setLimits] = useState<Record<string,number>>({});
  const save = (next: typeof prefs) => {
    setPrefs(next);
    try { localStorage.setItem(prefKey,JSON.stringify(next)); } catch { /* session only */ }
  };
  const {rows:grouped,names,pinned,recent} = useMemo(() =>
    projectGroups(list,catalog,prefs.added,prefs.hidden,projects.order,query,showArchived,pins),
    [list,catalog,prefs,projects.order,query,showArchived,pins]);
  const more = showArchived ? hasMoreArchived : hasMoreThreads;
  // Desktop assignments can differ from cwd. Index summaries only while the list is visible.
  useEffect(() => {
    if (hidden || taskEpoch == null || !more || loading || pageError || !onLoadMore || (!open && !window.matchMedia('(min-width: 1024px)').matches)) return;
    const timer = window.setTimeout(() => onLoadMore(showArchived), 100);
    return () => window.clearTimeout(timer);
  }, [open,showArchived,more,loading,pageError,onLoadMore,taskEpoch,hidden]);

  const { drag } = projects;
  const from = grouped.findIndex(([dir]) => dir === drag?.from);
  const to = grouped.findIndex(([dir]) => dir === drag?.to);

  const closed = (key: string, initial = false) =>
    searching ? searchCollapsed[key] ?? false : collapsed[key] ?? initial;
  const toggle = (key: string, initial = false) => {
    const update = searching ? setSearchCollapsed : setCollapsed;
    update(prev => ({ ...prev, [key]: !(prev[key] ?? (!searching && initial)) }));
  };
  const section = (key: 'pins' | 'projects' | 'recent') => ({
    title: tr(`core.${key}`), expanded: !closed(key), toggle: () => toggle(key),
  });
  const rowProps = { pins, receipts, activeThreadId, waitingUserInputThreadIds,
    waitingApprovalThreadIds, onSelectThread, onClose, onArchiveThread, showArchived,
    onForkThread: (id: string) => { returnToDot.current = null; onForkThread(id); } };
  function renderThreads(items: ThreadSummary[], key: string, other = false) {
    const limitKey = (searching ? 'search:' : '') + key;
    const limit = key === 'pins' ? items.length : limits[limitKey] ?? 10;
    return (
      <div className={key.startsWith('dir:') ? 'mt-0.5 space-y-0.5 pl-3' : 'space-y-0.5 px-1'}>
        {items.slice(0, limit).map(item => <ThreadRow key={item.id} item={item} other={other} {...rowProps} />)}
        {items.length > limit && <button type="button" className="w-full rounded-lg py-2 text-xs text-sky-400 hover:bg-slate-800"
          onClick={() => setLimits(prev => ({...prev,[limitKey]:limit+10}))}>{tr('core.more')}</button>}
        {!items.length && !more && <p className="px-3 py-1 text-xs text-slate-500">
          {initialLoading ? tr('core.loading') : key === 'pins' ? tr('core.noPins') : tr('core.empty')}
        </p>}
      </div>
    );
  }

  const folders = grouped.map(([dir, items], index) => {
    const shift = index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0;
    const other = dir === otherThreads;
    const limitKey = 'dir:' + String(showArchived) + ':' + dir;
    const initial = !showArchived || other;
    const isCollapsed = !!projects.drag || closed(limitKey, initial);
    const dirWaitingInput = items.some(
      (t) =>
        Boolean(waitingUserInputThreadIds?.has(t.id)) ||
        (t.status?.type === 'active' && Boolean(t.status.activeFlags?.includes('waitingOnUserInput'))),
    );
    const dirWaitingApproval = items.some(
      (t) =>
        Boolean(waitingApprovalThreadIds?.has(t.id)) ||
        (t.status?.type === 'active' && Boolean(t.status.activeFlags?.includes('waitingOnApproval'))),
    );
    return (
      <div key={dir} data-slot={other ? undefined : dir} className={drag ? 'relative h-11' : 'mb-2'}>
        {drag && index === to && (
          <div aria-hidden data-drop-slot className="absolute inset-x-0 inset-y-0.5 rounded-xl border border-dashed border-sky-400/70 bg-sky-400/10" />
        )}
        <div style={drag ? { transform: `translateY(${shift * 44}px)` } : undefined}
          className={`flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-slate-800/50 ${drag ? 'pointer-events-none relative h-11 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out' : ''} ${index === from ? 'opacity-0' : ''}`}>
          <button
            type="button"
            aria-expanded={!isCollapsed}
            data-project={other ? undefined : dir}
            onContextMenu={e => e.preventDefault()}
            onClick={() => { if (!projects.blockClick.current) toggle(limitKey, initial); }}
            className="flex min-w-0 flex-1 select-none items-center gap-1.5 rounded-md text-left [-webkit-touch-callout:none]"
            title={dir}
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            )}
            <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
            <span className="truncate text-xs font-medium text-slate-200">{names.get(dir)}</span>
            <span className="shrink-0 text-[10px] text-slate-500">{items.length}</span>
            {isCollapsed && dirWaitingInput && (
              <span
                title={tr('core.needsInput')}
                className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400"
              />
            )}
            {isCollapsed && !dirWaitingInput && dirWaitingApproval && (
              <span
                title={tr('core.needsApproval')}
                className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
              />
            )}
          </button>
          {!showArchived && !other && (
            <button
              type="button"
              onClick={() => {
                onNewThread(dir);
                onClose();
              }}
              title={tr('core.newIn', {dir})}
              className="shrink-0 rounded-md p-1 text-slate-400 hover:bg-sky-500/20 hover:text-sky-300"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {!isCollapsed && renderThreads(items,limitKey,other)}
      </div>
    );
  });

  return (
    <>
      {open && (
        <button type="button" aria-label={tr('core.closeSidebar')}
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-xs lg:hidden"
          onClick={dismissSidebar}
        />
      )}
      <aside id="thread-sidebar"
        className={`fixed inset-y-0 left-0 z-40 ${hidden ? 'hidden' : 'flex'} w-[84vw] max-w-80 flex-col border-r border-slate-800/90 bg-[#0d131f] transition-transform duration-200 lg:relative lg:z-auto lg:w-(--sidebar-width) lg:max-w-none lg:shrink-0 lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-800/80 px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {connection}
            <span className="truncate text-sm font-semibold tracking-tight text-slate-100">Codex Server</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefresh}
              title={tr(refreshFailed ? 'core.retryLoad' : 'core.refresh')}
              disabled={taskEpoch == null}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <RefreshCw className={`h-4 w-4 ${refreshFailed ? 'text-amber-400' : initialLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onSettings}
              aria-label={tr('core.settings')}
              title={tr('core.settings')}
              className="rounded-lg p-1.5 text-slate-400 hover:text-slate-100"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button type="button" className="hidden rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 lg:inline-flex"
              onClick={collapse} aria-label={tr('core.closeSidebar')} title={tr('core.closeSidebar')}
              aria-expanded={true} aria-controls="thread-sidebar">
              <PanelLeftClose size={16}/>
            </button>
          </div>
        </div>

        <div className="space-y-2 border-b border-slate-800/60 px-3 py-2.5 lg:space-y-1 lg:py-2">
          <DotEntry onOpenSidebar={resume => {
            returnToDot.current = resume;
            onOpenSidebar();
          }} onEnter={() => { returnToDot.current = null; }} />
          <ScheduledTasks epoch={taskEpoch} visible={open} models={models} threads={threads} archivedThreads={archivedThreads} activeThreadId={activeThreadId}
            onOpenThread={id => { onSelectThread(id); onClose(); }} />
          <div className="relative">
            <button type="button" aria-label={tr('core.manage')} onClick={() => setManaging(true)}
              className="absolute right-0 top-0 z-10 rounded-lg p-2 text-slate-400 hover:text-sky-300"><Settings2 size={16}/></button>
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                setSearchCollapsed({});
                setLimits(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith('search:'))));
              }}
              id="thread-search" placeholder={tr('core.search')}
              className="w-full rounded-lg border border-slate-800 bg-slate-900/90 py-1.5 pr-3 pl-8 pr-9 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
            />
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-900 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setShowArchived(false)}
              className={`rounded-md py-1 font-medium transition ${
                !showArchived ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tr('core.active')} ({threads.length})
            </button>
            <button
              type="button"
              onClick={() => setShowArchived(true)}
              className={`rounded-md py-1 font-medium transition ${
                showArchived ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tr('core.archived')} ({archivedThreads.length})
            </button>
          </div>
        </div>

        <div ref={projects.list} className="flex-1 overflow-y-auto px-2 py-2">
          {(showArchived ? !grouped.length : searching && !recent.length) && (
            <div className="px-3 py-8 text-center text-xs text-slate-500">
              {initialLoading ? tr('core.loading') : tr('core.none')}
            </div>
          )}

          {showArchived ? folders : <>
            {(!searching || pinned.length > 0) && <Section {...section('pins')}>
              {renderThreads(pinned, 'pins')}
            </Section>}
            {(!searching || grouped.length > 0) && <Section {...section('projects')}>
              {folders}
              {!grouped.length && !initialLoading && !more && <p className="px-4 py-1 text-xs text-slate-500">{tr('core.noProjects')}</p>}
            </Section>}
            {(!searching || recent.length > 0) && <Section {...section('recent')}>
              {renderThreads(recent, 'recent')}
            </Section>}
          </>}
          {more && (pageError ? <button className="w-full py-2 text-xs text-sky-400" onClick={()=>onLoadMore?.(showArchived)}>{tr('core.more')}</button>
            : <p className="py-2 text-center text-xs text-slate-500">{tr('core.syncing')}</p>)}
        </div>
        <SidebarResize />
      </aside>

      {drag && createPortal(
        <div ref={projects.ghost} aria-hidden data-project-ghost
          className="pointer-events-none fixed left-0 top-0 z-[100] will-change-transform"
          style={{ transform: 'translateY(-120%)' }}>
          <div className="project-preview flex h-11 items-center gap-2 rounded-xl border border-sky-400/70 bg-[#12334a]/95 px-3 text-sm text-sky-50 shadow-xl shadow-black/50">
            <Folder size={17} className="shrink-0 text-sky-300" />
            <span className="truncate font-medium">{names.get(drag.from)}</span>
            <span className="text-xs text-sky-200/70">{grouped[from]?.[1].length}</span>
            <GripVertical size={16} className="ml-auto shrink-0 text-sky-300" />
          </div>
        </div>,
        document.body,
      )}

      {managing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={e=>{if(e.target===e.currentTarget)setManaging(false)}}>
          <section role="dialog" aria-label={tr('core.manage')} className="max-h-[80dvh] w-full max-w-md overflow-auto rounded-2xl border border-slate-700 bg-[#111827] p-4 text-sm">
            <div className="flex items-center justify-between font-semibold">{tr('core.manage')}<button aria-label={tr('core.closeManage')} className="p-2" onClick={()=>setManaging(false)}><X size={18}/></button></div>
            <p className="mb-3 text-xs leading-5 text-slate-400">{tr('core.help')}</p>
            {[...names].filter(([dir])=>dir!==otherThreads).map(([dir,name])=>{
              const hidden = prefs.hidden.includes(dir);
              return <button key={dir} className="flex w-full items-center gap-2 border-b border-slate-800 py-3 text-left"
                onClick={()=>save({...prefs,hidden:hidden?prefs.hidden.filter(d=>d!==dir):[...prefs.hidden,dir]})}>
                <span className="min-w-0 flex-1 truncate">{name}<small className="block truncate text-slate-500">{dir}</small></span>
                <span className="text-xs text-sky-400">{hidden?tr('core.show'):tr('core.hide')}</span>
              </button>;
            })}
            <form className="mt-4 flex gap-2" onSubmit={e=>{
              e.preventDefault();
              const dir=path.trim();
              const existing=[...names.keys()].find(d=>pathKey(d)===pathKey(dir));
              save({added:existing?prefs.added:[...prefs.added,dir],hidden:prefs.hidden.filter(d=>d!==existing)});
              setPath('');
            }}>
              <input className="min-w-0 flex-1 rounded-lg bg-slate-950 p-2 text-xs" placeholder={tr('core.path')} value={path} onChange={e=>setPath(e.target.value)}/>
              <button className="rounded-lg bg-sky-400 px-3 py-2 text-xs text-slate-950 disabled:opacity-40" disabled={!/^(?:[a-z]:[\\/]|\/)/i.test(path.trim())}>{tr('core.add')}</button>
            </form>
          </section>
        </div>
      )}
      {newPathModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#111827] p-5 shadow-2xl">
            <h3 className="text-sm font-semibold text-slate-100">{tr('core.new')}</h3>
            <p className="mt-1 text-xs text-slate-400">{tr('core.enterDir')}</p>
            <input
              type="text"
              autoFocus
              value={customCwd}
              onChange={(e) => setCustomCwd(e.target.value)}
              placeholder={tr('core.example')}
              className="mt-3 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewPathModal(false)}
                className="rounded-xl px-3 py-1.5 text-xs text-slate-400 hover:bg-slate-800"
              >
                {tr('core.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = customCwd.trim();
                  if (!target) return;
                  setNewPathModal(false);
                  onNewThread(target);
                  onClose();
                }}
                className="rounded-xl bg-sky-500 px-4 py-1.5 text-xs font-medium text-slate-950 hover:bg-sky-400"
              >
                {tr('core.new')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
