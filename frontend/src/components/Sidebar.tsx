import { createPortal } from 'react-dom';
import { useProjectOrder } from '../useProjectOrder';
import { sortProjects } from '../threadList';
import { useMemo, useState } from 'react';
import { Archive, ChevronDown, ChevronRight, Folder, GripVertical, GitFork, Plus, RefreshCw, Search, X } from 'lucide-react';
import type { ThreadSummary } from '../types';
import { folderLabel, formatRelativeTime, normalizeCwdKey } from '../utils/markdown';

interface Props {
  threads: ThreadSummary[];
  archivedThreads: ThreadSummary[];
  activeThreadId: string | null;
  open: boolean;
  loading: boolean;
  hasMoreThreads?: boolean;
  hasMoreArchived?: boolean;
  waitingUserInputThreadIds?: Set<string>;
  waitingApprovalThreadIds?: Set<string>;
  onClose: () => void;
  onRefresh: () => void;
  onLoadMore?: (archived: boolean) => void;
  onSelectThread: (threadId: string) => void;
  onNewThread: (cwd: string) => void;
  onArchiveThread: (threadId: string, unarchive?: boolean) => void;
  onForkThread: (threadId: string) => void;
}

export function Sidebar({
  threads,
  archivedThreads,
  activeThreadId,
  open,
  loading,
  hasMoreThreads,
  hasMoreArchived,
  waitingUserInputThreadIds,
  waitingApprovalThreadIds,
  onClose,
  onRefresh,
  onLoadMore,
  onSelectThread,
  onNewThread,
  onArchiveThread,
  onForkThread,
}: Props) {
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [newPathModal, setNewPathModal] = useState(false);
  const [customCwd, setCustomCwd] = useState('');

  const list = showArchived ? archivedThreads : threads;

  const projects = useProjectOrder();
  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, ThreadSummary[]>();
    for (const t of list) {
      const title = (t.name || t.preview || 'Untitled').toLowerCase();
      const dir = normalizeCwdKey(t.cwd || '');
      if (q && !title.includes(q) && !dir.toLowerCase().includes(q)) {
        continue;
      }
      const arr = map.get(dir) || [];
      arr.push(t);
      map.set(dir, arr);
    }
    return sortProjects(map, projects.order);
  }, [list, query, projects.order]);

  const { drag } = projects;
  const from = grouped.findIndex(([dir]) => dir === drag?.from);
  const to = grouped.findIndex(([dir]) => dir === drag?.to);

  const toggleDir = (dir: string) => {
    setCollapsedDirs((prev) => ({ ...prev, [dir]: !prev[dir] }));
  };

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-xs lg:hidden"
          onClick={onClose}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[84vw] max-w-80 flex-col border-r border-slate-800/90 bg-[#0d131f] transition-transform duration-200 lg:static lg:z-auto lg:w-80 lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-800/80 px-3.5 py-3">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-400" />
            <span className="text-sm font-semibold tracking-tight text-slate-100">Codex Server</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefresh}
              title="Refresh threads"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                setCustomCwd(grouped[0]?.[0] || '');
                setNewPathModal(true);
              }}
              title="New conversation"
              className="rounded-lg p-1.5 text-sky-400 hover:bg-sky-500/15"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-2 border-b border-slate-800/60 px-3 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search projects or threads..."
              className="w-full rounded-lg border border-slate-800 bg-slate-900/90 py-1.5 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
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
              Active ({threads.length})
            </button>
            <button
              type="button"
              onClick={() => setShowArchived(true)}
              className={`rounded-md py-1 font-medium transition ${
                showArchived ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Archived ({archivedThreads.length})
            </button>
          </div>
        </div>

        <div ref={projects.list} className="flex-1 overflow-y-auto px-2 py-2">
          {grouped.length === 0 && (
            <div className="px-3 py-8 text-center text-xs text-slate-500">
              {loading ? 'Loading threads...' : 'No conversations found'}
            </div>
          )}

          {grouped.map(([dir, items], index) => {
            const shift = index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0;
            const isCollapsed = !!projects.drag || Boolean(collapsedDirs[dir]);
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
              <div key={dir} data-slot={dir} className={drag ? 'relative h-11' : 'mb-2'}>
                {drag && index === to && (
                  <div aria-hidden data-drop-slot className="absolute inset-x-0 inset-y-0.5 rounded-xl border border-dashed border-sky-400/70 bg-sky-400/10" />
                )}
                <div style={drag ? { transform: `translateY(${shift * 44}px)` } : undefined}
                  className={`flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-slate-800/50 ${drag ? 'pointer-events-none relative h-11 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out' : ''} ${index === from ? 'opacity-0' : ''}`}>
                  <button
                    type="button"
                    data-project={dir}
                    onContextMenu={e => e.preventDefault()}
                    onClick={() => { if (!projects.blockClick.current) toggleDir(dir); }}
                    className="flex min-w-0 flex-1 select-none items-center gap-1.5 rounded-md text-left [-webkit-touch-callout:none]"
                    title={dir}
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    )}
                    <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
                    <span className="truncate text-xs font-medium text-slate-200">{folderLabel(dir)}</span>
                    <span className="shrink-0 text-[10px] text-slate-500">{items.length}</span>
                    {isCollapsed && dirWaitingInput && (
                      <span
                        title="Contains thread waiting for input"
                        className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400"
                      />
                    )}
                    {isCollapsed && !dirWaitingInput && dirWaitingApproval && (
                      <span
                        title="Contains thread waiting for approval"
                        className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                      />
                    )}
                  </button>
                  {!showArchived && (
                    <button
                      type="button"
                      onClick={() => {
                        onNewThread(dir);
                        onClose();
                      }}
                      title={`New chat in ${dir}`}
                      className="shrink-0 rounded-md p-1 text-slate-400 hover:bg-sky-500/20 hover:text-sky-300"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {!isCollapsed && (
                  <div className="mt-0.5 space-y-0.5 pl-3">
                    {items.map((t) => {
                      const active = t.id === activeThreadId;
                      const waitingInput =
                        Boolean(waitingUserInputThreadIds?.has(t.id)) ||
                        (t.status?.type === 'active' && Boolean(t.status.activeFlags?.includes('waitingOnUserInput')));
                      const waitingApproval =
                        Boolean(waitingApprovalThreadIds?.has(t.id)) ||
                        (t.status?.type === 'active' && Boolean(t.status.activeFlags?.includes('waitingOnApproval')));
                      const isRunning = t.status?.type === 'active';
                      const label = (t.name || t.preview || 'New Thread').replace(/\s+/g, ' ').trim();
                      return (
                        <div
                          key={t.id}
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
                                title="Waiting for your input"
                                className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400"
                              />
                            ) : waitingApproval ? (
                              <span
                                title="Waiting for approval"
                                className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                              />
                            ) : (
                              isRunning && (
                                <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-400" />
                              )
                            )}
                            <span className="truncate text-xs">{label}</span>
                            {waitingInput && (
                              <span className="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                                Input
                              </span>
                            )}
                          </button>
                          <span className="shrink-0 text-[10px] text-slate-500">
                            {formatRelativeTime(t.updatedAt)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onForkThread(t.id)}
                            title="Fork thread"
                            className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-slate-200"
                          >
                            <GitFork className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onArchiveThread(t.id, showArchived)}
                            title={showArchived ? 'Unarchive' : 'Archive'}
                            className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-slate-200"
                          >
                            <Archive className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {(showArchived ? hasMoreArchived : hasMoreThreads) && onLoadMore && (
            <div className="px-2 py-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => onLoadMore(showArchived)}
                className="w-full rounded-lg border border-slate-800 bg-slate-900/80 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                {loading ? 'Loading...' : 'Load more threads'}
              </button>
            </div>
          )}
        </div>
      </aside>

      {drag && createPortal(
        <div ref={projects.ghost} aria-hidden data-project-ghost
          className="pointer-events-none fixed left-0 top-0 z-[100] will-change-transform"
          style={{ transform: 'translateY(-120%)' }}>
          <div className="project-preview flex h-11 items-center gap-2 rounded-xl border border-sky-400/70 bg-[#12334a]/95 px-3 text-sm text-sky-50 shadow-xl shadow-black/50">
            <Folder size={17} className="shrink-0 text-sky-300" />
            <span className="truncate font-medium">{folderLabel(drag.from)}</span>
            <span className="text-xs text-sky-200/70">{grouped[from]?.[1].length}</span>
            <GripVertical size={16} className="ml-auto shrink-0 text-sky-300" />
          </div>
        </div>,
        document.body,
      )}

      {newPathModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-[#111827] p-5 shadow-2xl">
            <h3 className="text-sm font-semibold text-slate-100">New Codex Conversation</h3>
            <p className="mt-1 text-xs text-slate-400">Workspace directory (`cwd`) on the host machine:</p>
            <input
              type="text"
              autoFocus
              value={customCwd}
              onChange={(e) => setCustomCwd(e.target.value)}
              placeholder="e.g. C:\Projects\my-app or /home/user/project"
              className="mt-3 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewPathModal(false)}
                className="rounded-xl px-3 py-1.5 text-xs text-slate-400 hover:bg-slate-800"
              >
                Cancel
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
                Start Thread
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
