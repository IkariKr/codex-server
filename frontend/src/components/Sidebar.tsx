import './sidebar-menu.css';
import { SidebarResize } from './SidebarResize';
import { ScheduledTasks } from './ScheduledTasks'
import { DotEntry, type DotSession } from './DotEntry'
import { t as tr } from '../i18n.ts';
import { createPortal } from 'react-dom';
import { useProjectOrder } from '../useProjectOrder';
import { projectGroups, otherThreads, pathKey, type Catalog } from '../threadList';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { preferences as devicePrefs } from '../preferences';
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  Folder,
  GitFork,
  GripVertical,
  Mail,
  MailOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type { ThreadSummary, ModelInfo } from '../types';
import { copyText } from '../utils/clipboard';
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
  desktop?: boolean;
  connected?: boolean;
  activeTurnRunning?: boolean;
  dot?: DotSession;
  dotActive?: boolean;
  onEnterDot?: () => void;
  onDismiss?: () => void;
  taskEpoch?: number | null;
  models?: ModelInfo[];
  mobileRefresh: React.ReactNode;
  footer: React.ReactNode;
  catalog: Catalog | null;
  pageError: boolean;
  threads: ThreadSummary[];
  pins: string[];
  connection: React.ReactNode;
  hidden: boolean;
  receipts: Record<string, {firstUnread: unknown}>;
  archivedThreads: ThreadSummary[];
  activeThreadId: string | null;
  newPathModal: boolean;
  setNewPathModal: (open: boolean) => void;
  open: boolean;
  loading: boolean;
  initialLoading: boolean;
  hasMoreThreads?: boolean;
  hasMoreArchived?: boolean;
  waitingUserInputThreadIds?: Set<string>;
  waitingApprovalThreadIds?: Set<string>;
  onOpenSidebar: () => void;
  onClose: () => void;
  onLoadMore?: (archived: boolean) => void;
  onSelectThread: (threadId: string) => void;
  onNewThread: (cwd: string) => void;
  onPinThread?: (threadId: string) => Promise<void>;
  onMarkThread?: (threadId: string) => Promise<void>;
  onRenameThread?: (threadId: string, name: string) => Promise<void>;
  onDeleteThread?: (threadId: string) => Promise<void>;
  onArchiveThread: (threadId: string, unarchive?: boolean) => void | Promise<void>;
  onForkThread: (threadId: string) => void | Promise<void>;
}

type ContextMenuState = {
  rowKey: string;
  thread: ThreadSummary;
  archived: boolean;
  x: number;
  y: number;
  alignRight?: boolean;
};

type ActionModalState = {
  kind: 'rename' | 'fork' | 'delete';
  thread: ThreadSummary;
};

function restoreFocus(el: HTMLElement | null) {
  if (el && el.isConnected) {
    el.focus({ preventScroll: true });
  }
}

function threadActionTitle(t: ThreadSummary) {
  return (t.name || t.preview || tr('core.unnamed')).replace(/\s+/g, ' ').trim();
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
  'waitingApprovalThreadIds' | 'onSelectThread' | 'onClose'> & {
  item: ThreadSummary;
  rowKey: string;
  other: boolean;
  showArchived: boolean;
  desktop: boolean;
  dotActive: boolean;
  connected: boolean;
  activeTurnRunning: boolean;
  menuOpen: boolean;
  onQuickArchive: (threadId: string, unarchive?: boolean) => void;
  onQuickFork: (threadId: string) => void;
  onOpenContextMenu: (
    thread: ThreadSummary,
    rowKey: string,
    archived: boolean,
    x: number,
    y: number,
    returnEl: HTMLElement | null,
  ) => void;
  onToggleMoreMenu: (
    thread: ThreadSummary,
    rowKey: string,
    archived: boolean,
    button: HTMLButtonElement,
  ) => void;
};

function ThreadRow({
  item: t,
  rowKey,
  other,
  pins,
  receipts,
  activeThreadId,
  waitingUserInputThreadIds,
  waitingApprovalThreadIds,
  onSelectThread,
  onClose,
  onQuickArchive,
  onQuickFork,
  showArchived,
  desktop,
  dotActive,
  connected,
  activeTurnRunning,
  menuOpen,
  onOpenContextMenu,
  onToggleMoreMenu,
}: RowProps) {
  const selectBtnRef = useRef<HTMLButtonElement>(null);
  const isSelected = t.id === activeThreadId;
  const active = !dotActive && isSelected;
  const waitingInput =
    Boolean(waitingUserInputThreadIds?.has(t.id)) ||
    (t.status?.type === 'active' && Boolean(t.status.activeFlags?.includes('waitingOnUserInput')));
  const waitingApproval =
    Boolean(waitingApprovalThreadIds?.has(t.id)) ||
    (t.status?.type === 'active' && Boolean(t.status.activeFlags?.includes('waitingOnApproval')));
  const isRunning = t.status?.type === 'active' || (isSelected && activeTurnRunning);
  const label = (t.name || t.preview || tr('core.untitled')).replace(/\s+/g, ' ').trim();
  return (
    <div
      data-thread-id={t.id}
      data-menu-open={menuOpen ? 'true' : undefined}
      onContextMenu={(e) => {
        if (!desktop) return;
        e.preventDefault();
        e.stopPropagation();
        onOpenContextMenu(t, rowKey, showArchived, e.clientX, e.clientY, selectBtnRef.current);
      }}
      className={`sidebar-thread-row group flex items-center gap-1 rounded-lg px-2 py-1.5 transition ${
        active
          ? 'bg-sky-500/15 text-sky-100 ring-1 ring-sky-500/30'
          : 'text-slate-300 hover:bg-slate-800/60'
      }`}
    >
      <button
        ref={selectBtnRef}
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
      <span className="sidebar-row-time shrink-0 text-[10px] text-slate-500">
        {formatRelativeTime(t.updatedAt)}
      </span>
      <div className="sidebar-row-actions">
        <button
          type="button"
          disabled={desktop && !connected}
          onClick={(e) => {
            e.stopPropagation();
            onQuickFork(t.id);
          }}
          title={tr('core.forkThread')}
          aria-label={tr('core.forkThread')}
          className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-slate-200"
        >
          <GitFork className="h-3 w-3" />
        </button>
        <button
          type="button"
          disabled={desktop && (!connected || isRunning)}
          onClick={(e) => {
            e.stopPropagation();
            onQuickArchive(t.id, showArchived);
          }}
          title={showArchived ? tr('core.restore') : tr('core.archive')}
          aria-label={showArchived ? tr('core.restore') : tr('core.archive')}
          className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-slate-200"
        >
          {showArchived ? <ArchiveRestore className="h-3 w-3" /> : <Archive className="h-3 w-3" />}
        </button>
        <button
          type="button"
          aria-label={tr('dot.more')}
          title={tr('dot.more')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation();
            onToggleMoreMenu(t, rowKey, showArchived, e.currentTarget);
          }}
          className="sidebar-row-more shrink-0 rounded p-1 text-slate-500 hover:bg-slate-700 hover:text-slate-200"
        >
          <Ellipsis className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function Sidebar({
  desktop,
  connected = true,
  activeTurnRunning = false,
  dot,
  dotActive = false,
  onEnterDot,
  onDismiss,
  mobileRefresh, footer,
  models, catalog, pageError, taskEpoch,
  threads,
  pins, connection, hidden, receipts, archivedThreads,
  activeThreadId,
  newPathModal, setNewPathModal, open,
  loading, initialLoading,
  hasMoreThreads,
  hasMoreArchived,
  waitingUserInputThreadIds,
  waitingApprovalThreadIds,
  onOpenSidebar, onClose: closeSidebar,
  onLoadMore,
  onSelectThread,
  onNewThread,
  onPinThread,
  onMarkThread,
  onRenameThread,
  onDeleteThread,
  onArchiveThread,
  onForkThread,
}: Props) {
  const isDesktop = desktop ?? (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  const returnToDot = useRef<(() => void) | null>(null);
  function onClose() {
    returnToDot.current = null;
    closeSidebar();
  }
  function dismissSidebar() {
    const resume = returnToDot.current;
    returnToDot.current = null;
    if (onDismiss) {
      onDismiss();
    } else {
      closeSidebar();
      resume?.();
    }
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
  const newPathReturnFocusRef = useRef<HTMLElement | null>(null);
  const wasNewPathOpenRef = useRef(false);
  useEffect(() => {
    if (newPathModal) {
      if (!wasNewPathOpenRef.current) {
        newPathReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      setCustomCwd(devicePrefs().directory);
    } else if (wasNewPathOpenRef.current) {
      restoreFocus(newPathReturnFocusRef.current);
      newPathReturnFocusRef.current = null;
    }
    wasNewPathOpenRef.current = newPathModal;
  }, [newPathModal]);

  useEffect(() => {
    if (!newPathModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setNewPathModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [newPathModal, setNewPathModal]);

  const list = showArchived ? archivedThreads : threads;

  const projects = useProjectOrder(open, loading);
  const [prefs,setPrefs] = useState(preferences);
  const [managing,setManaging] = useState(false);
  const manageDialogRef = useRef<HTMLElement>(null);
  const manageReturnFocusRef = useRef<HTMLElement | null>(null);
  const wasManagingRef = useRef(false);
  useEffect(() => {
    if (managing) {
      if (!wasManagingRef.current) {
        manageReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      manageDialogRef.current?.focus({ preventScroll: true });
    } else if (wasManagingRef.current) {
      restoreFocus(manageReturnFocusRef.current);
      manageReturnFocusRef.current = null;
    }
    wasManagingRef.current = managing;
  }, [managing]);

  useEffect(() => {
    if (!managing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setManaging(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [managing]);

  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [menuBusy, setMenuBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const [modal, setModal] = useState<ActionModalState | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);
  const modalRef = useRef<HTMLElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const [toast, setToast] = useState<{ text: string; tone?: 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const showToast = (text: string, tone?: 'error') => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast({ text, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, tone === 'error' ? 2800 : 1800);
  };
  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  const closeMenu = (restore = false) => {
    setMenu(null);
    menuTriggerRef.current = null;
    if (restore) {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      requestAnimationFrame(() => restoreFocus(target));
    }
  };

  const closeModal = (restore = true) => {
    if (modalBusy) return;
    setModal(null);
    setModalError('');
    if (restore) {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      requestAnimationFrame(() => restoreFocus(target));
    } else {
      returnFocusRef.current = null;
    }
  };

  useEffect(() => {
    if (!isDesktop && menu) {
      setMenu(null);
      menuTriggerRef.current = null;
    }
  }, [isDesktop, menu]);

  useEffect(() => {
    if (!menu) return;
    const exists =
      threads.some(t => t.id === menu.thread.id) ||
      archivedThreads.some(t => t.id === menu.thread.id);
    if (!exists) {
      setMenu(null);
      menuTriggerRef.current = null;
    }
  }, [menu, threads, archivedThreads]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const el = menuRef.current;
    const pad = 8;
    const rect = el.getBoundingClientRect();
    const rawLeft = menu.alignRight ? menu.x - rect.width : menu.x;
    const left = Math.max(pad, Math.min(rawLeft, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(menu.y, window.innerHeight - rect.height - pad));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    const first = el.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
    first?.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      if (target && menuTriggerRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      }
    };
    const onDismiss = () => closeMenu(false);
    const listEl = projects.list.current;
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onDismiss);
    listEl?.addEventListener('scroll', onDismiss, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onDismiss);
      listEl?.removeEventListener('scroll', onDismiss);
    };
  }, [menu, projects.list]);

  useEffect(() => {
    if (!modal) return;
    if (modal.kind === 'rename') {
      renameInputRef.current?.focus({ preventScroll: true });
      renameInputRef.current?.select();
    } else {
      modalRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    }
  }, [modal]);

  useEffect(() => {
    if (!modal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modalBusy) {
        e.preventDefault();
        e.stopPropagation();
        closeModal(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal, modalBusy]);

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
  const handleQuickArchive = (id: string, unarchive?: boolean) => {
    void Promise.resolve(onArchiveThread(id, unarchive)).catch((err) => {
      alert(err instanceof Error ? err.message : tr('core.archiveError'));
    });
  };
  const handleQuickFork = (id: string) => {
    returnToDot.current = null;
    void Promise.resolve(onForkThread(id)).catch((err) => {
      alert(err instanceof Error ? err.message : tr('core.forkError'));
    });
  };
  const handleOpenContextMenu = (
    thread: ThreadSummary,
    rowKey: string,
    archived: boolean,
    x: number,
    y: number,
    returnEl: HTMLElement | null,
  ) => {
    menuTriggerRef.current = null;
    returnFocusRef.current = returnEl;
    setMenu({ rowKey, thread, archived, x, y });
  };
  const handleToggleMoreMenu = (
    thread: ThreadSummary,
    rowKey: string,
    archived: boolean,
    button: HTMLButtonElement,
  ) => {
    if (menu?.rowKey === rowKey && menuTriggerRef.current === button) {
      closeMenu(true);
      return;
    }
    const bounds = button.getBoundingClientRect();
    menuTriggerRef.current = button;
    returnFocusRef.current = button;
    setMenu({
      rowKey,
      thread,
      archived,
      x: bounds.right,
      y: bounds.bottom + 4,
      alignRight: true,
    });
  };
  const rowProps = {
    pins,
    receipts,
    activeThreadId,
    waitingUserInputThreadIds,
    waitingApprovalThreadIds,
    onSelectThread,
    onClose,
    showArchived,
    desktop: isDesktop,
    dotActive,
    connected,
    activeTurnRunning,
    onQuickArchive: handleQuickArchive,
    onQuickFork: handleQuickFork,
    onOpenContextMenu: handleOpenContextMenu,
    onToggleMoreMenu: handleToggleMoreMenu,
  };
  function renderThreads(items: ThreadSummary[], key: string, other = false) {
    const limitKey = (searching ? 'search:' : '') + key;
    const limit = key === 'pins' ? items.length : limits[limitKey] ?? 10;
    return (
      <div className={key.startsWith('dir:') ? 'mt-0.5 space-y-0.5 pl-3' : 'space-y-0.5 px-1'}>
        {items.slice(0, limit).map(item => {
          const rowKey = `${key}:${item.id}`;
          return <ThreadRow key={item.id} item={item} rowKey={rowKey} other={other} menuOpen={menu?.rowKey === rowKey} {...rowProps} />;
        })}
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
      <button type="button" aria-label={tr('core.closeSidebar')} data-open={open} inert={!open}
        className="sidebar-shade fixed inset-0 z-30 bg-black/60 backdrop-blur-xs lg:hidden"
        onClick={dismissSidebar}
      />
      <aside id="thread-sidebar"
        data-collapsed={hidden ? 'true' : 'false'}
        inert={hidden ? true : undefined}
        className={`sidebar-drawer fixed inset-y-0 left-0 z-40 flex w-[84vw] max-w-80 flex-col border-r border-slate-800/90 bg-[#0d131f] lg:relative lg:z-10 lg:border-r-0 lg:max-w-none lg:shrink-0 lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {mobileRefresh && <div className="flex items-center justify-between border-b border-slate-800/80 px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {connection}
            <span className="truncate text-sm font-semibold tracking-tight text-slate-100">Codex Server</span>
          </div>
          <div className="flex items-center gap-1">{mobileRefresh}</div>
        </div>}

        <div className="space-y-2 border-b border-slate-800/60 px-3 py-2.5 lg:space-y-1 lg:py-2">
          <DotEntry dot={dot} active={dotActive} onOpenSidebar={resume => {
            returnToDot.current = resume;
            onOpenSidebar();
          }} onEnter={() => { returnToDot.current = null; onEnterDot?.(); }} />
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
        <footer className="shrink-0 border-t border-(--theme-border) px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">{footer}</footer>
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
          <section ref={manageDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={tr('core.manage')} className="sidebar-modal max-h-[80dvh] w-full max-w-md overflow-auto rounded-2xl p-4 text-sm shadow-2xl outline-none">
            <div className="flex items-center justify-between font-semibold">{tr('core.manage')}<button type="button" aria-label={tr('core.closeManage')} className="sidebar-modal-close rounded-lg p-2" onClick={()=>setManaging(false)}><X size={18}/></button></div>
            <p className="sidebar-modal-muted mb-3 text-xs leading-5">{tr('core.help')}</p>
            {[...names].filter(([dir])=>dir!==otherThreads).map(([dir,name])=>{
              const hidden = prefs.hidden.includes(dir);
              return <button type="button" key={dir} className="sidebar-modal-divider sidebar-modal-row flex w-full items-center gap-2 border-b py-3 px-1 text-left rounded-md"
                onClick={()=>save({...prefs,hidden:hidden?prefs.hidden.filter(d=>d!==dir):[...prefs.hidden,dir]})}>
                <span className="min-w-0 flex-1 truncate">{name}<small className="sidebar-modal-muted block truncate">{dir}</small></span>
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
              <input className="sidebar-modal-input min-w-0 flex-1 rounded-lg p-2 text-xs" placeholder={tr('core.path')} value={path} onChange={e=>setPath(e.target.value)}/>
              <button type="submit" className="sidebar-modal-primary rounded-lg px-3 py-2 text-xs font-medium disabled:opacity-40" disabled={!/^(?:[a-z]:[\\/]|\/)/i.test(path.trim())}>{tr('core.add')}</button>
            </form>
          </section>
        </div>
      )}
      {newPathModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={e => { if (e.target === e.currentTarget) setNewPathModal(false); }}
        >
          <section role="dialog" aria-modal="true" aria-label={tr('core.new')} className="sidebar-modal w-full max-w-md rounded-2xl p-5 shadow-2xl">
            <h3 className="text-sm font-semibold">{tr('core.new')}</h3>
            <p className="sidebar-modal-muted mt-1 text-xs">{tr('core.enterDir')}</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const target = customCwd.trim();
                if (!target) return;
                setNewPathModal(false);
                onNewThread(target);
                onClose();
              }}
            >
              <input
                type="text"
                autoFocus
                value={customCwd}
                onChange={(e) => setCustomCwd(e.target.value)}
                placeholder={tr('core.example')}
                className="sidebar-modal-input mt-3 w-full rounded-xl px-3 py-2 font-mono text-xs"
              />
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewPathModal(false)}
                  className="sidebar-modal-cancel rounded-xl px-3 py-1.5 text-xs"
                >
                  {tr('core.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={!customCwd.trim()}
                  className="sidebar-modal-primary rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-40"
                >
                  {tr('core.new')}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {(() => {
        if (!menu || !isDesktop) return null;
        const thread = threads.find(t => t.id === menu.thread.id) || archivedThreads.find(t => t.id === menu.thread.id) || menu.thread;
        const isArchived = archivedThreads.some(t => t.id === thread.id) || menu.archived;
        const isPinned = pins.includes(thread.id);
        const isUnread = !!receipts[thread.id]?.firstUnread;
        const isRunning = thread.status?.type === 'active' || (thread.id === activeThreadId && activeTurnRunning);
        const title = threadActionTitle(thread);

        const runImmediate = async (action: () => Promise<void> | void, successToast?: string) => {
          if (menuBusy) return;
          setMenuBusy(true);
          try {
            await action();
            closeMenu(true);
            if (successToast) showToast(successToast);
          } catch (err) {
            closeMenu(true);
            showToast(err instanceof Error ? err.message : tr('core.failed'), 'error');
          } finally {
            setMenuBusy(false);
          }
        };

        const openSubModal = (kind: ActionModalState['kind']) => {
          setMenu(null);
          menuTriggerRef.current = null;
          setModalError('');
          if (kind === 'rename') setRenameValue(title);
          setModal({ kind, thread });
        };

        const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
          if (!items.length) return;
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            items[(index + 1 + items.length) % items.length].focus();
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            items[(index - 1 + items.length) % items.length].focus();
          } else if (e.key === 'Home') {
            e.preventDefault();
            items[0].focus();
          } else if (e.key === 'End') {
            e.preventDefault();
            items[items.length - 1].focus();
          } else if (e.key === 'Tab') {
            e.preventDefault();
            closeMenu(true);
          }
        };

        return createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={tr('core.actions')}
            data-sidebar-context-menu={thread.id}
            style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
            onKeyDown={handleMenuKeyDown}
            onContextMenu={e => e.preventDefault()}
            className="sidebar-context-menu"
          >
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item"
              disabled={!connected || menuBusy || !onRenameThread}
              onClick={() => openSubModal('rename')}
            >
              <Pencil />
              {tr('core.rename')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item"
              disabled={!connected || isArchived || menuBusy || !onPinThread}
              onClick={() => void runImmediate(() => onPinThread?.(thread.id))}
            >
              {isPinned ? <PinOff /> : <Pin />}
              {isPinned ? tr('core.unpin') : tr('core.pin')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item"
              disabled={!connected || menuBusy || !onMarkThread}
              onClick={() => void runImmediate(() => onMarkThread?.(thread.id))}
            >
              {isUnread ? <MailOpen /> : <Mail />}
              {isUnread ? tr('core.read') : tr('core.unread')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item"
              disabled={!connected || isRunning || menuBusy}
              onClick={() => void runImmediate(() => onArchiveThread(thread.id, isArchived))}
            >
              {isArchived ? <ArchiveRestore /> : <Archive />}
              {isArchived ? tr('core.restore') : tr('core.archive')}
            </button>
            <hr role="separator" />
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item"
              disabled={menuBusy}
              onClick={() => void runImmediate(() => copyText(title), tr('core.copied'))}
            >
              <Copy />
              {tr('core.copyTitle')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item"
              disabled={menuBusy}
              onClick={() => void runImmediate(() => copyText(thread.id), tr('core.copied'))}
            >
              <Copy />
              {tr('core.copyId')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item"
              disabled={menuBusy || !thread.cwd}
              onClick={() => void runImmediate(() => copyText(thread.cwd), tr('core.copied'))}
            >
              <Copy />
              {tr('core.copyDir')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item"
              disabled={!connected || menuBusy}
              onClick={() => openSubModal('fork')}
            >
              <GitFork />
              {tr('core.fork')}
            </button>
            <hr role="separator" />
            <button
              type="button"
              role="menuitem"
              className="sidebar-menu-item sidebar-menu-danger"
              disabled={!connected || isRunning || menuBusy || !onDeleteThread}
              onClick={() => openSubModal('delete')}
            >
              <Trash2 />
              {tr('core.delete')}
            </button>
          </div>,
          document.body,
        );
      })()}
      {(() => {
        if (!modal) return null;
        const thread = threads.find(t => t.id === modal.thread.id) || archivedThreads.find(t => t.id === modal.thread.id) || modal.thread;
        const title = threadActionTitle(thread);
        const isRunning = thread.status?.type === 'active' || (thread.id === activeThreadId && activeTurnRunning);

        const runModalAction = async (action: () => Promise<void> | void, restoreAfter = true) => {
          if (modalBusy) return;
          setModalBusy(true);
          setModalError('');
          try {
            await action();
            setModal(null);
            if (restoreAfter) {
              const target = returnFocusRef.current;
              returnFocusRef.current = null;
              requestAnimationFrame(() => restoreFocus(target));
            } else {
              returnFocusRef.current = null;
            }
          } catch (err) {
            setModalError(err instanceof Error ? err.message : tr('core.failed'));
          } finally {
            setModalBusy(false);
          }
        };

        const dialogLabel =
          modal.kind === 'rename'
            ? tr('core.renameChat')
            : modal.kind === 'fork'
              ? tr('core.fork')
              : tr('core.delete');

        return createPortal(
          <div
            className="fixed inset-0 z-60 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
            onClick={e => { if (e.target === e.currentTarget) closeModal(true); }}
          >
            <section
              ref={modalRef}
              role="dialog"
              aria-modal="true"
              aria-label={dialogLabel}
              className="sidebar-modal w-full max-w-sm rounded-2xl p-5 text-sm shadow-2xl"
            >
              <fieldset disabled={modalBusy} className="min-w-0">
                {modal.kind === 'rename' && (
                  <form
                    className="space-y-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const next = renameValue.trim();
                      if (!next || next === title || !onRenameThread) return;
                      void runModalAction(() => onRenameThread(thread.id, next), true);
                    }}
                  >
                    <h2 className="text-sm font-semibold">{tr('core.renameChat')}</h2>
                    <input
                      ref={renameInputRef}
                      type="text"
                      aria-label={tr('core.chatName')}
                      value={renameValue}
                      onChange={e => setRenameValue(e.target.value)}
                      className="sidebar-modal-input w-full rounded-xl px-3 py-2 text-sm"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => closeModal(true)}
                        className="sidebar-modal-cancel rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                      >
                        {tr('core.cancel')}
                      </button>
                      <button
                        type="submit"
                        disabled={!connected || !renameValue.trim() || renameValue.trim() === title}
                        className="sidebar-modal-primary rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-40"
                      >
                        {tr('core.save')}
                      </button>
                    </div>
                  </form>
                )}
                {modal.kind === 'fork' && (
                  <div className="space-y-4">
                    <h2 className="break-words text-sm font-semibold">{tr('core.forkQuestion', { title })}</h2>
                    <p className="sidebar-modal-muted text-xs leading-5">{tr('core.forkHint')}</p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => closeModal(true)}
                        className="sidebar-modal-cancel rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                      >
                        {tr('core.cancel')}
                      </button>
                      <button
                        type="button"
                        disabled={!connected}
                        onClick={() => {
                          returnToDot.current = null;
                          void runModalAction(() => onForkThread(thread.id), false);
                        }}
                        className="sidebar-modal-primary rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-40"
                      >
                        {tr('core.createFork')}
                      </button>
                    </div>
                  </div>
                )}
                {modal.kind === 'delete' && (
                  <div className="space-y-4">
                    <h2 className="break-words text-sm font-semibold">{tr('core.deleteQuestion', { title })}</h2>
                    <p className="sidebar-modal-muted text-xs leading-5">{tr('core.deleteHint')}</p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => closeModal(true)}
                        className="sidebar-modal-cancel rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                      >
                        {tr('core.cancel')}
                      </button>
                      <button
                        type="button"
                        disabled={!connected || isRunning || !onDeleteThread}
                        onClick={() => void runModalAction(() => onDeleteThread?.(thread.id), false)}
                        className="sidebar-modal-danger rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-40"
                      >
                        {tr('core.confirm')}
                      </button>
                    </div>
                  </div>
                )}
              </fieldset>
              {modalBusy && <p role="status" className="sidebar-modal-muted mt-2 text-xs">{tr('core.busy')}</p>}
              {modalError && <p role="alert" className="mt-2 break-words text-xs text-rose-400">{modalError}</p>}
            </section>
          </div>,
          document.body,
        );
      })()}
      {toast && createPortal(
        <span role={toast.tone === 'error' ? 'alert' : 'status'} data-tone={toast.tone} className="sidebar-toast">
          {toast.text}
        </span>,
        document.body,
      )}
    </>
  );
}
