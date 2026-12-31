import { ConnectionStatus, useConnectionStatus } from './components/ConnectionStatus';
import { clearDrafts } from './composerDraft';
import { useReplySpeed } from './useReplySpeed';
import { useMessageQueue, type QueueDraft } from './messageQueue';
import { SettingsSheet, readDefaults } from './components/SettingsSheet'
import { preferences, usePreferences } from './preferences'
import { filterEfforts, emptySelection, selectModel, fastTier, readSelection, saveSelection, type Selection } from './modelSelection';
import { useModelUsage } from './components/ModelUsage';
import { t as tr } from './i18n.ts';
import { findLastThread, lastDraftCwd, lastThread, rememberDraftCwd, rememberThread } from './startup';
import { contextUsage, type ContextUsage } from './contextUsage';
import { hydrateLive, reconcileTurns } from './threadSync';
import { collaboration, completedPlan, mergeFinalItems, planRequest, implementOption } from './planMode';
import { mergeThreads, preserveTitle, refreshThreads, type Catalog } from './threadList';
import { assertHistory, messageParts } from './messageEdit';
import type { Edit, EditControls } from './components/UserBubble';
import { remainingDrafts, type LocalDraft, ensureTurn, upsertTurnItem, appendItemDelta } from './timeline';
import { asyncPrompts, formatAnswers } from './asyncPrompts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Folder, LogOut, Menu, Monitor, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, Settings } from 'lucide-react';
import { CodexWSClient, getAuthStatus, logout, UnauthorizedError, type Envelope, type RPCError } from './api/client';
import { ApprovalModal } from './components/ApprovalModal';
import { ChatView } from './components/ChatView';
import { Composer } from './components/Composer';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar } from './components/Sidebar';
import { UserInputPrompt } from './components/UserInputPrompt';
import type {
  ModelInfo,
  PendingServerRequest,
  ServerStatus,
  ThreadItem,
  ThreadSummary,
  TurnRecord,
  UploadedAttachment,
  UserInputPart,
} from './types';
import { folderLabel } from './utils/markdown';

import { changePin, readPins } from './pins';
import type { QuoteAction } from './components/SelectionActions';
import { ChatTools, ChatToolsTrigger } from './components/ChatTools';
import { DotWorkspace, useDotSession } from './components/DotEntry';
import { ThreadMenu } from './components/ThreadMenu';

type Receipt = {revision:string; firstUnread:unknown};
type Receipts = Record<string,Receipt>;

export function App() {
  const [receipts,setReceipts] = useState<Receipts>({});
  const [pins,setPins] = useState<string[]>([]);

  const pinVersion = useRef(0);
  const [authState, setAuthState] = useState<'loading' | 'login' | 'ready'>('loading');
  const [authEnabled, setAuthEnabled] = useState(false);
  const [status, setStatus] = useState<ServerStatus>({
    connected: false,
    upstreamUrl: '',
    clientCount: 0,
    pendingApprovals: 0,
  });

  const { speeds, trackReply } = useReplySpeed();
  const [usage, setUsage] = useState<Record<string, ContextUsage | null>>({});
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [archivedThreads, setArchivedThreads] = useState<ThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [draftCwd, setDraftCwdState] = useState<string | null>(() =>
    preferences().startDot ? null : lastDraftCwd(),
  );
  const draftCwdRef = useRef<string | null>(draftCwd);
  draftCwdRef.current = draftCwd;
  const setDraftCwd = useCallback((cwd: string | null) => {
    draftCwdRef.current = cwd;
    setDraftCwdState(cwd);
    rememberDraftCwd(cwd);
  }, []);
  const draftKey = draftCwd ? 'draft:' + draftCwd : null;
  const composerKey = activeThreadId ?? draftKey;
  const [turnsByThread, setTurnsByThread] = useState<Record<string, TurnRecord[]>>({});
  const [livePlanByThread, setLivePlanByThread] = useState<Record<string, string>>({});
  const [pendingRequests, setPendingRequests] = useState<PendingServerRequest[]>([]);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [choices, setChoices] = useState(() => new Map<string, Selection>());
  const {hiddenEfforts}=usePreferences()
  const pickerModels=useMemo(()=>models.map(model=>filterEfforts(model,hiddenEfforts)),[models,hiddenEfforts])
  const selection = useMemo(() => {
    const prev = composerKey
      ? choices.get(composerKey) ?? (activeThreadId ? readSelection(activeThreadId) : emptySelection)
      : emptySelection;
    const models=pickerModels
    const saved = models.find(m => m.model === prev.model);
    const model = saved ?? models.find(m => m.isDefault) ?? models[0];
    return model ? selectModel(model, saved ? prev : emptySelection) : emptySelection;
  }, [activeThreadId, composerKey, choices, pickerModels]);
  function setSelection(next: Selection) {
    if (!composerKey) return;
    setChoices(prev => new Map(prev).set(composerKey, next));
    if (activeThreadId) saveSelection(activeThreadId, next);
  }
  const {model: selectedModel, effort} = selection;
  const [modes, setModes] = useState<Record<string, 'default' | 'plan'>>({});
  const mode = modes[composerKey || ''] || 'default';
  const setMode = (next: 'default' | 'plan') => {
    if (composerKey) setModes(prev => ({ ...prev, [composerKey]: next }));
  };
  const [planTurns, setPlanTurns] = useState<Record<string, string>>({});
  const startup = useRef(true);
  const [landing, setLanding] = useState<'loading' | 'ready' | 'error'>('loading');
  const [newPathModal, setNewPathModal] = useState(false);
  const [settingsOpen,setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('codex-server.sidebarCollapsed') === '1'; }
    catch { return false; }
  });
  function toggleDesktopSidebar(hide: boolean, search = false) {
    setCollapsed(hide);
    try { localStorage.setItem('codex-server.sidebarCollapsed', hide ? '1' : '0'); }
    catch { /* Storage is optional. */ }
    if (search) requestAnimationFrame(() => document.getElementById('thread-search')?.focus());
  }
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [pageError, setPageError] = useState(false);
  const generation = useRef(0);
  const [branchRevision, refreshBranch] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [threadsCursor, setThreadsCursor] = useState<string | null>(null);
  const [archivedCursor, setArchivedCursor] = useState<string | null>(null);

  const mainQuote = useRef<QuoteAction>(null);
  const sideQuote = useRef<QuoteAction>(null);
  const [sideChatOpen, setSideChatOpen] = useState(false);
  const sideChatTriggerRef = useRef<HTMLButtonElement>(null);
  const dot = useDotSession(authState === 'ready');
  const returnToDotRef = useRef<(() => void) | null>(null);
  const draftId = useRef(0);
  const [drafts, setDrafts] = useState<LocalDraft[]>([]);
  const pending = useMemo(() => remainingDrafts(drafts, turnsByThread), [drafts, turnsByThread]);
  useEffect(() => {
    if (pending.length !== drafts.length) {
      setDrafts(current => current === drafts ? pending : current);
    }
  }, [pending, drafts]);
  const [sent, setSent] = useState({ threadId: '', sequence: 0 });
  const archivedRef = useRef(archivedThreads);
  archivedRef.current = archivedThreads;
  const [historyStatus, setHistoryStatus] = useState<Record<string, 'loading' | 'error'>>({});
  const historyReads = useRef(new Map<string, { changed: boolean; expanding?: boolean }>());
  const clientRef = useRef<CodexWSClient | null>(null);
  const activeThreadRef = useRef<string | null>(null);
  activeThreadRef.current = activeThreadId;
  const authEnabledRef = useRef(authEnabled);
  authEnabledRef.current = authEnabled;
  const authStateRef = useRef(authState);
  authStateRef.current = authState;
  const lastStatusEpochRef = useRef(0);
  const wasUpstreamConnectedRef = useRef(false);

  const refreshAuth = useCallback(async () => {
    try {
      const res = await getAuthStatus();
      setAuthEnabled(res.authEnabled);
      setAuthState(!res.authEnabled || res.authenticated ? 'ready' : 'login');
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setAuthState('login');
      } else if (authStateRef.current === 'loading') {
        setAuthState('login');
      }
      // Keep current ready state on transient network failure while reconnecting.
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  // Missing = first visit, zero = complete history. Keep the cursor for viewport filling.
  const olderCursor = useRef(new Map<string, string>());
  const historyWindow = useRef(new Map<string, number>());
  const loadThreadHistory = useCallback(async (client: CodexWSClient, threadId: string, subscribe = false, expand = false) => {
    const limit = expand ? 0 : historyWindow.current.get(threadId) ?? 1;
    if (historyReads.current.get(threadId)?.expanding) return;
    const quiet = !expand && historyWindow.current.has(threadId);
    const token = { changed: false, expanding: expand };
    let loaded = false;
    try {
      historyReads.current.set(threadId, token);
      if (!quiet) setHistoryStatus(prev => ({ ...prev, [threadId]: 'loading' }));
      // Resume joins the app-server event stream. The Hub is shared by
      // multiple phones, so a tab must never unsubscribe another viewer.
      const read = () => client.rpc<{ thread: ThreadSummary }>('thread/read', { threadId, includeTurns: true });
      const resume = subscribe && !archivedRef.current.some(t => t.id === threadId);
      let cursor: string | null = null;
      const snapshot = async () => {
        const metadata = resume
          ? await client.rpc<{ thread: ThreadSummary }>('thread/resume',
              { threadId, ...(limit && { excludeTurns: true }) }, 12000)
          : await client.rpc<{ thread: ThreadSummary }>('thread/read', { threadId, includeTurns: false });
        if (!limit) return Array.isArray(metadata.thread.turns) ? metadata : read();
        if (metadata.thread.id !== threadId) throw new Error('Unexpected thread');
        // Older hosts may ignore excludeTurns and already supply the whole thread.
        if (metadata.thread.turns?.length) return metadata;
        const page = await client.rpc<{ data: TurnRecord[]; nextCursor?: string | null }>(
          'thread/turns/list', { threadId, itemsView: 'full', sortDirection: 'desc', limit });
        if (!Array.isArray(page.data) || page.data.some(turn => !Array.isArray(turn.items))) return read();
        cursor = page.nextCursor ?? null;
        return { thread: { ...metadata.thread, turns: [...page.data].reverse() } };
      };
      const res = !resume && !limit ? await read() : await snapshot().catch(read);
      if (historyReads.current.get(threadId) !== token || client !== clientRef.current) return;
      if (res?.thread?.id === threadId && Array.isArray(res.thread.turns)) {
        loaded = true;
        // Legacy hosts have already transferred the entire snapshot.
        const loadedTurns = res.thread.turns;
        if (cursor) olderCursor.current.set(threadId, cursor);
        else olderCursor.current.delete(threadId);
        historyWindow.current.set(threadId, cursor ? loadedTurns.length : 0);
        if (token.changed) {
          // Keep live items, but still hydrate older history on first open.
          setTurnsByThread(prev => ({
            ...prev, [threadId]: hydrateLive(loadedTurns, prev[threadId] || []),
          }));
          return loadedTurns;
        }
        setTurnsByThread((prev) => ({ ...prev, [threadId]: loadedTurns }));
        setThreads((prev) => prev.map((t) => (t.id === threadId ? preserveTitle(t, { ...t, ...res.thread, turns: loadedTurns }) : t)));
        return loadedTurns;
      }
    } catch {
      // The active reader below exposes a retry for missing history.
    } finally {
      if (historyReads.current.get(threadId) === token) {
        historyReads.current.delete(threadId);
        setHistoryStatus(prev => {
          if (!loaded && quiet && prev[threadId] !== 'loading') return prev;
          if (!loaded && !quiet) return { ...prev, [threadId]: 'error' };
          const next = { ...prev };
          delete next[threadId];
          return next;
        });
      }
    }
  }, []);

  // Load the next page of older turns via cursor pagination so scrolling up on
  // large threads stays fast instead of blocking on a full thread/read snapshot.
  const loadOlderTurns = useCallback(async (client: CodexWSClient, threadId: string, pageSize = 10) => {
    if (historyReads.current.get(threadId)?.expanding) return;
    const cursor = olderCursor.current.get(threadId);
    if (!cursor) {
      await loadThreadHistory(client, threadId, false, true);
      return;
    }
    const token = { changed: false, expanding: true };
    let loaded = false;
    let fallback = false;
    try {
      historyReads.current.set(threadId, token);
      setHistoryStatus(prev => ({ ...prev, [threadId]: 'loading' }));
      const page = await client.rpc<{ data: TurnRecord[]; nextCursor?: string | null }>(
        'thread/turns/list', { threadId, itemsView: 'full', sortDirection: 'desc', limit: pageSize, cursor });
      if (historyReads.current.get(threadId) !== token || client !== clientRef.current) return;
      if (!Array.isArray(page.data) || page.data.some(turn => !Array.isArray(turn.items))) {
        fallback = true;
        return;
      }
      loaded = true;
      const older = [...page.data].reverse();
      const nextCursor = page.nextCursor && page.nextCursor !== cursor && older.length > 0 ? page.nextCursor : null;
      if (nextCursor) olderCursor.current.set(threadId, nextCursor);
      else olderCursor.current.delete(threadId);
      setTurnsByThread(prev => {
        const visible = prev[threadId] ?? [];
        const seen = new Set(visible.map(turn => turn.id));
        const prepended = older.filter(turn => !seen.has(turn.id));
        const merged = prepended.length ? [...prepended, ...visible] : visible;
        historyWindow.current.set(threadId, nextCursor ? merged.length : 0);
        return prepended.length ? { ...prev, [threadId]: merged } : prev;
      });
    } catch {
      // Keep olderCursor intact so the retry button can resume from this page.
    } finally {
      if (historyReads.current.get(threadId) === token) {
        historyReads.current.delete(threadId);
        if (!fallback) {
          setHistoryStatus(prev => {
            if (!loaded) return { ...prev, [threadId]: 'error' };
            const next = { ...prev };
            delete next[threadId];
            return next;
          });
        }
      }
    }
    if (fallback && client === clientRef.current) {
      olderCursor.current.delete(threadId);
      await loadThreadHistory(client, threadId, false, true);
    }
  }, [loadThreadHistory]);

  // Prepend one older turn without fetching the visible suffix again. An explicit
  // scroll or reconnect supersedes this request, and live updates stay intact.
  const fillViewport = async (threadId: string) => {
    const client = clientRef.current;
    const cursor = olderCursor.current.get(threadId);
    if (!client || !cursor || historyReads.current.has(threadId)) return;
    const token = { changed: false };
    historyReads.current.set(threadId, token);
    const current = () => client === clientRef.current && historyReads.current.get(threadId) === token;
    try {
      const page = await client.rpc<{ data: TurnRecord[]; nextCursor?: string | null }>(
        'thread/turns/list', { threadId, itemsView: 'full', sortDirection: 'desc', limit: 1, cursor });
      if (!current()) return;
      const previous = page.data[0];
      if (!previous || !Array.isArray(previous.items) || page.nextCursor === cursor) {
        olderCursor.current.delete(threadId);
        return;
      }
      if (page.nextCursor) olderCursor.current.set(threadId, page.nextCursor);
      else {
        olderCursor.current.delete(threadId);
        historyWindow.current.set(threadId, 0);
      }
      setTurnsByThread(prev => {
        const visible = prev[threadId] ?? [];
        if (visible.some(turn => turn.id === previous.id)) return prev;
        return { ...prev, [threadId]: [previous, ...visible] };
      });
    } catch {
      // Keep the latest messages usable and let the user load manually.
      if (current()) olderCursor.current.delete(threadId);
    } finally {
      if (current()) historyReads.current.delete(threadId);
    }
  };

  const refreshPins = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    const version = ++pinVersion.current;
    try {
      const rows = await readPins(client);
      if (client !== clientRef.current || version !== pinVersion.current) return;
      setThreads(prev => mergeThreads(prev, rows));
      setPins(rows.map(row => row.id));
    } catch {
      // Keep the last pin order until focus, refresh or reconnect synchronizes it.
    }
  }, []);

  const loadThreadsAndModels = useCallback(async (client: CodexWSClient, manual = false) => {
    const version = ++generation.current;
    setLoadingList(true);
    setRefreshFailed(false);
    setPageError(false);
    try {
      const current = () => client === clientRef.current && version === generation.current;
      type Page = { data: ThreadSummary[]; readStates?: Receipts; nextCursor?: string | null };
      const active = client.rpc<Page>('thread/list', { sortKey: 'updated_at', archived: false, limit: 100 });
      const archive = client.rpc<Page>('thread/list', { sortKey: 'updated_at', archived: true, limit: 50 })
        .catch(() => null);
      // Neither the project catalog nor the model picker gates chat restoration.
      void client.rpc<{ data: ModelInfo[] }>('model/list', { limit: 50 }).then(result => {
        if (current() && Array.isArray(result?.data)) setModels(result.data);
      }).catch(() => {});
      void fetch('/api/projects', {cache:'no-store',redirect:'error'})
        .then(r => r.ok ? r.json() as Promise<Catalog | null> : null)
        .then(desktop => { if (current() && desktop) setCatalog(desktop); }).catch(() => {});

      const activeRes = await active;
      if (!current()) return;
      setReceipts(prev => ({...prev,...activeRes.readStates}));
      setThreads(prev => refreshThreads(prev, activeRes.data));
      setThreadsCursor(activeRes.nextCursor || null);
      const restoringDraft = startup.current && Boolean(draftCwdRef.current);
      const saved = startup.current && !restoringDraft && preferences().restore && !preferences().startDot ? lastThread() : null;
      // An active-list match is already verified. Start subscribing while archives load.
      const recent = activeRes.data.find(row => row.id === saved);
      const preload = recent ? loadThreadHistory(client, recent.id, true) : null;
      void refreshPins();
      const archived = archive.then(page => {
        if (!current()) return;
        if (!page) return;
        setReceipts(prev => ({...prev,...page.readStates}));
        setArchivedThreads(prev => refreshThreads(prev, page.data));
        setArchivedCursor(page.nextCursor || null);
      });
      if (startup.current) {
        if (draftCwdRef.current) {
          startup.current = false;
        } else {
          const older = recent ? null : await archive;
          if (!current() || !startup.current) return;
          if (!recent && !older && saved) throw new Error('archive unavailable');
          const target = recent ?? await findLastThread(saved, activeRes.data, older?.data ?? [], async id => {
            const page = await client.rpc<Page>('thread/list', {
              includedThreadIds: [id], archived: false, limit: 1,
            });
            return page.data;
          });
          if (!startup.current || !current()) return;
          if (target) {
            const ok = await (preload ?? loadThreadHistory(client, target.id, true));
            if (!startup.current || !current()) return;
            if (!ok) throw new Error('restore failed');
            setThreads(prev => mergeThreads(prev, [target]));
            setActiveThreadId(target.id);
          } else {
            if (saved && lastThread() === saved) rememberThread(null);
            setSidebarOpen(Boolean(activeRes.data.length || older?.data.length));
          }
          startup.current = false;
        }
      }
      setLanding('ready');
      await archived;
    } catch {
      if (client === clientRef.current && version === generation.current) {
        if (startup.current) setLanding('error');
        else if (manual && wasUpstreamConnectedRef.current) setRefreshFailed(true);
      }
    } finally {
      if (version === generation.current) setLoadingList(false);
    }
  }, [loadThreadHistory, refreshPins]);

  const handleEnvelope = useCallback(
    (env: Envelope) => {
      if (env.kind === 'status' && env.status) {
        setStatus(env.status);
        const epoch = env.status.epoch || 0;
        const newlyConnected =
          env.status.connected && (!wasUpstreamConnectedRef.current || (epoch > 0 && epoch !== lastStatusEpochRef.current));
        wasUpstreamConnectedRef.current = env.status.connected;
        if (!env.status.connected) {
          return;
        }
        if (newlyConnected && clientRef.current) {
          if (epoch > 0) {
            lastStatusEpochRef.current = epoch;
          }
          void loadThreadsAndModels(clientRef.current);
          if (activeThreadRef.current) {
            void loadThreadHistory(clientRef.current, activeThreadRef.current, true);
          }
        }
        return;
      }

      if (env.kind === 'pending_requests' && Array.isArray(env.items)) {
        setPendingRequests(
          env.items.map((item) => ({
            ...item,
            key: `${item.epoch ?? 0}:${JSON.stringify(item.id)}`,
          })),
        );
        return;
      }

      if (env.kind === 'server_request' && env.method) {
        const reqEpoch = env.epoch || 0;
        const item: PendingServerRequest = {
          key: `${reqEpoch}:${JSON.stringify(env.id)}`,
          epoch: reqEpoch,
          id: env.id,
          method: env.method,
          params: env.params || {},
        };
        setPendingRequests((prev) => [...prev.filter((x) => x.key !== item.key), item]);
        return;
      }

      if (env.kind !== 'notification' || !env.method) return;
      const p = (env.params || {}) as Record<string, any>;
      const m = env.method;
      if (p.threadId) trackReply(m, p);

      if (m === 'serverRequest/resolved') {
        const idStr = JSON.stringify(p.requestId);
        const resolvedThreadId = typeof p.threadId === 'string' && p.threadId ? p.threadId : null;
        setPendingRequests((prev) =>
          prev.filter((x) => {
            if (JSON.stringify(x.id) !== idStr) return true;
            const reqThreadId =
              typeof x.params?.threadId === 'string' && x.params.threadId ? x.params.threadId : null;
            if (resolvedThreadId && reqThreadId && reqThreadId !== resolvedThreadId) {
              return true;
            }
            return false;
          }),
        );
        return;
      }

      if (m === 'thread/tokenUsage/updated' && p.threadId) {
        const value = contextUsage(p.tokenUsage);
        setUsage(prev => ({ ...prev, [p.threadId]: value }));
        return;
      }

      if (m === 'thread/reverted' && p.threadId && clientRef.current) {
        void loadThreadHistory(clientRef.current, p.threadId);
        return;
      }

      if (m === 'thread/started' && p.thread) {
        const th = p.thread as ThreadSummary;
        if (th.attachedToThreadId) return;
        setThreads((prev) => [preserveTitle(prev.find(t => t.id === th.id), th), ...prev.filter((x) => x.id !== th.id)]);
        return;
      }

      if (m === 'thread/status/changed' && p.threadId && p.status) {
        setThreads((prev) => prev.map((t) => (t.id === p.threadId ? { ...t, status: p.status } : t)));
        return;
      }

      if (m === 'thread/section/changed' || m === 'thread/unarchived') {
        void refreshPins();
        return;
      }
      if (m === 'thread/readState/changed' && p.threadId && p.readState) {
        setReceipts(prev => ({...prev,[p.threadId]:p.readState}));
        return;
      }
      if (m === 'thread/name/updated' && p.threadId) {
        setThreads((prev) =>
          prev.map((t) => (t.id === p.threadId ? { ...t, name: p.threadName ?? t.name } : t)),
        );
        return;
      }

      if ((m === 'thread/archived' || m === 'thread/deleted') && p.threadId) {
        if (m === 'thread/deleted') setArchivedThreads(prev => prev.filter(t => t.id !== p.threadId));
        setPins(prev => prev.filter(id => id !== p.threadId));
        void refreshPins();
        if (lastThread() === p.threadId) {
          rememberThread(null);
          if (startup.current) {
            startup.current = false;
            setLanding('ready');
            setSidebarOpen(true);
          }
        }
        if (activeThreadRef.current === p.threadId) {
          setActiveThreadId(null);
          setSidebarOpen(true);
        }
        setThreads((prev) => prev.filter((t) => t.id !== p.threadId));
        return;
      }

      // A read started before a live update must not replace the newer timeline.
      if (p.threadId && (m.startsWith('item/') || m === 'turn/started' || m === 'turn/completed')) {
        const read = historyReads.current.get(p.threadId);
        if (read) read.changed = true;
      }

      if (p.threadId && (m === 'turn/started' || m === 'turn/completed' ||
          (m === 'item/started' && p.item?.type === 'userMessage'))) {
        const time = p.turn?.completedAt ?? p.turn?.startedAt ?? Math.floor(Date.now() / 1000);
        setThreads(prev => prev.map(t => t.id === p.threadId ? { ...t, updatedAt: Math.max(time, t.updatedAt) } : t));
      }

      if (m === 'turn/started' && p.threadId && p.turn) {
        const turn: TurnRecord = { ...p.turn, items: p.turn.items || [] };
        setTurnsByThread((prev) => {
          const cur = prev[p.threadId] || [];
          return { ...prev, [p.threadId]: ensureTurn(cur, turn.id, turn) };
        });
        return;
      }

      if (m === 'turn/completed' && p.threadId && p.turn) {
        if (p.threadId === activeThreadRef.current) refreshBranch(n => n + 1);
        setTurnsByThread((prev) => {
          const cur = prev[p.threadId] || [];
          return {
            ...prev,
            [p.threadId]: ensureTurn(cur, p.turn.id, p.turn).map((x) =>
              x.id === p.turn.id ? { ...x, ...p.turn, startedAt: p.turn.startedAt ?? x.startedAt, items: mergeFinalItems(x.items, p.turn.items) } : x,
            ),
          };
        });
        setLivePlanByThread((prev) => {
          const next = { ...prev };
          delete next[p.threadId];
          return next;
        });
        return;
      }

      if (m === 'item/started' || m === 'item/completed') {
        if (p.threadId && p.turnId && p.item) {
          setTurnsByThread((prev) => ({
            ...prev,
            [p.threadId]: upsertTurnItem(prev[p.threadId] || [], p.turnId, p.item as ThreadItem),
          }));
        }
        return;
      }

      if ((m === 'item/agentMessage/delta' || m === 'item/plan/delta') && p.threadId && p.turnId && p.itemId) {
        setTurnsByThread((prev) => ({
          ...prev,
          [p.threadId]: appendItemDelta(
            prev[p.threadId] || [],
            p.turnId,
            p.itemId,
            'text',
            String(p.delta || ''),
            m === 'item/plan/delta' ? 'plan' : 'agentMessage',
          ),
        }));
        return;
      }

      if (
        (m === 'item/reasoning/summaryTextDelta' || m === 'item/reasoning/textDelta') &&
        p.threadId &&
        p.turnId &&
        p.itemId
      ) {
        setTurnsByThread((prev) => ({
          ...prev,
          [p.threadId]: appendItemDelta(
            prev[p.threadId] || [],
            p.turnId,
            p.itemId,
            'text',
            String(p.delta || ''),
            'reasoning',
          ),
        }));
        return;
      }

      if (
        (m === 'item/commandExecution/outputDelta' || m === 'command/exec/outputDelta') &&
        p.threadId &&
        p.turnId &&
        p.itemId
      ) {
        setTurnsByThread((prev) => ({
          ...prev,
          [p.threadId]: appendItemDelta(
            prev[p.threadId] || [],
            p.turnId,
            p.itemId,
            'aggregatedOutput',
            String(p.delta || ''),
            'commandExecution',
          ),
        }));
        return;
      }

      if (m === 'turn/plan/updated' && p.threadId) {
        const steps = Array.isArray(p.plan)
          ? p.plan.map((s: any) => `- [${s.status}] ${s.step}`).join('\n')
          : '';
        const text = [p.explanation, steps].filter(Boolean).join('\n\n');
        setLivePlanByThread((prev) => ({ ...prev, [p.threadId]: text }));
      }
    },
    [loadThreadHistory, loadThreadsAndModels, refreshPins],
  );

  useEffect(() => {
    if (authState !== 'ready') return;
    const client = new CodexWSClient();
    clientRef.current = client;
    const unsub = client.onEnvelope(handleEnvelope);
    const unsubConn = client.onConnectionChange((open) => {
      setWsOpen(open);
      if (!open) setStatus(prev => ({ ...prev, connected: false }));
      if (!open) wasUpstreamConnectedRef.current = false;
      if (!open && authEnabledRef.current) {
        void refreshAuth();
      }
    });
    client.connect();
    return () => {
      unsub();
      unsubConn();
      setWsOpen(false);
      client.disconnect();
      clientRef.current = null;
    };
  }, [authState, handleEnvelope, loadThreadHistory, refreshAuth]);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) || archivedThreads.find((t) => t.id === activeThreadId) || null,
    [threads, archivedThreads, activeThreadId],
  );

  const activeTurns = activeThreadId ? turnsByThread[activeThreadId] || [] : [];
  const activeTurn = activeTurns.find(t => t.status === 'inProgress');
  const isTurnActive = !!activeTurn;

  useEffect(() => {
    if (activeThreadId) rememberThread(activeThreadId);
  }, [activeThreadId]);

  function leaveThread(id:string) {
    if (activeThreadRef.current !== id) return;
    rememberThread(null);
    setSidebarOpen(true);
    setActiveThreadId(null);
  }

  async function markThread(threadId:string, unread:boolean) {
    const client = clientRef.current;
    if (!client) throw new Error(tr('core.offline'));
    const state = receipts[threadId] ?? (await client.rpc<{readState?:Receipt}>('thread/read',{threadId,includeTurns:false})).readState;
    if (!state) throw new Error(tr('core.noRead'));
    const {readState} = await client.rpc<{readState:Receipt}>('thread/readState/update',{
      threadId,expectedRevision:state.revision,operation:{type:unread?'unread':'read'},
    });
    setReceipts(prev => ({...prev,[threadId]:readState}));
    if (unread) leaveThread(threadId);
  }

  const handleSelectThread = async (threadId: string) => {
    startup.current = false;
    setLanding('ready');
    returnToDotRef.current = null;
    dot.setOpen(false);
    setDraftCwd(null);
    setActiveThreadId(threadId);
    if (clientRef.current) {
      if (activeThreadRef.current !== threadId || !turnsByThread[threadId] || historyStatus[threadId] === 'error') {
        await loadThreadHistory(clientRef.current, threadId, true);
      }
      if (receipts[threadId]?.firstUnread) void markThread(threadId,false).catch(console.warn);
    }
  };

  useEffect(() => {
    const port = (window as Window & {CodexDevice?: {
      postMessage: (message:string) => void
      onmessage: ((event:MessageEvent<string>) => void) | null
    }}).CodexDevice;
    if (!port || authState !== 'ready' || landing !== 'ready') return;
    port.onmessage = ({data}) => {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(data)) return;
      setSidebarOpen(false);
      if (data === 'dot') dot.setOpen(true);
      else void handleSelectThread(data);
    };
    port.postMessage('ready');
    return () => { port.onmessage = null; };
  }, [authState, landing, activeThreadId]);

  const handleNewThread = (cwd: string) => {
    startup.current = false;
    setLanding('ready');
    returnToDotRef.current = null;
    dot.setOpen(false);
    setSideChatOpen(false);
    setActiveThreadId(null);
    setDraftCwd(cwd);
    requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('[data-composer] textarea')?.focus();
    });
  };

  const handleArchiveThread = async (threadId: string, unarchive?: boolean) => {
    const client = clientRef.current;
    if (!client) throw new Error(tr('core.offline'));
    const shouldUnarchive = unarchive ?? archivedRef.current.some((t) => t.id === threadId);
    await client.rpc(shouldUnarchive ? 'thread/unarchive' : 'thread/archive', { threadId });
    await loadThreadsAndModels(client);
    if (!shouldUnarchive && activeThreadRef.current === threadId) {
      if (lastThread() === threadId) rememberThread(null);
      setSidebarOpen(true);
      setActiveThreadId(null);
    }
  };

  const handleForkThread = async (threadId: string) => {
    startup.current = false;
    setLanding('ready');
    returnToDotRef.current = null;
    dot.setOpen(false);
    setDraftCwd(null);
    const client = clientRef.current;
    if (!client) throw new Error(tr('core.offline'));
    const res = await client.rpc<{ thread: ThreadSummary }>('thread/fork', {
      threadId,
      persistExtendedHistory: true,
    });
    if (res?.thread) {
      setThreads((prev) => [res.thread, ...prev.filter((x) => x.id !== res.thread.id)]);
      setTurnsByThread((prev) => ({ ...prev, [res.thread.id]: res.thread.turns || [] }));
      setActiveThreadId(res.thread.id);
    }
  };

  const handlePinThread = async (threadId: string) => {
    const client = clientRef.current;
    if (!client) throw new Error(tr('core.offline'));
    try {
      await changePin(client, threadId, !pins.includes(threadId));
    } finally {
      await refreshPins();
    }
  };

  const handleMarkThread = (threadId: string) =>
    markThread(threadId, !receipts[threadId]?.firstUnread);

  const handleRenameThread = async (threadId: string, name: string) => {
    if (!clientRef.current) throw new Error(tr('core.offline'));
    await clientRef.current.rpc('thread/name/set', { threadId, name });
    const update = (rows: ThreadSummary[]) => rows.map((t) => (t.id === threadId ? { ...t, name } : t));
    setThreads(update);
    setArchivedThreads(update);
  };

  const handleDeleteThread = async (threadId: string) => {
    if (!clientRef.current) throw new Error(tr('core.offline'));
    try {
      await clientRef.current.rpc('thread/delete', { threadId });
    } catch (err) {
      if (err instanceof Error && /attached thread|side chat/i.test(err.message)) {
        throw new Error(tr('input.sideDeleteFirst'));
      }
      throw err;
    }
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    setArchivedThreads((prev) => prev.filter((t) => t.id !== threadId));
    setPins((prev) => prev.filter((id) => id !== threadId));
    leaveThread(threadId);
  };

  const [edits, setEdits] = useState<Record<string, Edit | undefined>>({});
  const edit = activeThreadId ? edits[activeThreadId] : undefined;
  const setEdit = (next?: Edit) => {
    if (activeThreadId) setEdits(prev => ({ ...prev, [activeThreadId]: next }));
  };
  const handleSend = async (text: string, attachments: UploadedAttachment[], replacement?: UserInputPart[], sendMode = mode, skills: QueueDraft['skills'] = [], enqueueId?: string) => {
    const client = clientRef.current;
    if (!client || (!activeThreadId && !draftCwd)) throw new Error(tr('core.offline'));

    let targetThreadId = activeThreadId;
    let createdThread = false;
    if (!targetThreadId && draftCwd) {
      const res = await client.rpc<{ thread: ThreadSummary }>('thread/start', {
        cwd: draftCwd,
        persistExtendedHistory: true,
        experimentalRawEvents: false,
      });
      if (!res?.thread) throw new Error(tr('core.startError'));
      targetThreadId = res.thread.id;
      createdThread = true;
      saveSelection(targetThreadId, selection);
      setChoices((prev) => new Map(prev).set(targetThreadId!, selection));
      if (sendMode !== 'default') {
        setModes((prev) => ({ ...prev, [targetThreadId!]: sendMode }));
      }
      setThreads((prev) => [res.thread, ...prev.filter((x) => x.id !== res.thread.id)]);
      setTurnsByThread((prev) => ({ ...prev, [res.thread.id]: res.thread.turns || [] }));
      activeThreadRef.current = targetThreadId;
      setDraftCwd(null);
      setActiveThreadId(targetThreadId);
    }
    if (!targetThreadId) throw new Error(tr('core.offline'));

    const input: UserInputPart[] = replacement || [...skills];
    const fileNotes: string[] = [];
    for (const att of attachments) {
      if (att.isImage) {
        input.push({ type: 'localImage', path: att.path });
      } else {
        fileNotes.push(`[attached file: ${att.path}]`);
      }
    }
    const finalText = [text, ...fileNotes].filter(Boolean).join('\n');
    if (finalText) {
      input.push({ type: 'text', text: finalText, text_elements: [] });
    }

    const id = 'local-' + ++draftId.current;
    const current = replacement || createdThread ? undefined : activeTurn;
    const turnParams: Record<string, unknown> = {
      threadId: targetThreadId,
      input,
      effort: effort || undefined,
      serviceTier: selection.fast ? fastTier(models.find(m => m.model === selectedModel)) ?? 'default' : 'default',
    };
    if (selectedModel) {
      turnParams.model = selectedModel;
    }
    if (selectedModel) turnParams.collaborationMode = collaboration(sendMode, selectedModel, effort);

    if (enqueueId) {
      const queued: QueueDraft = {text, attachments, skills, selection, mode: sendMode};
      await messages.mutate('add', {id: enqueueId, turnId: current?.id, draft: queued, params: turnParams});
      return;
    }

    const draft: LocalDraft = {
      threadId: targetThreadId, turnId: current?.id,
      item: { id, type: 'userMessage', content: input },
      known: new Set(createdThread ? [] : activeTurns.flatMap(t => t.items.filter(i => i.type === 'userMessage').map(i => i.id))),
    };
    setDrafts(prev => [...prev, draft]);
    setSent(prev => ({ threadId: targetThreadId, sequence: prev.sequence + 1 }));
    try {
      const runningTurn = current;
      if (runningTurn) {
        await client.rpc('turn/steer', {
          threadId: targetThreadId,
          expectedTurnId: runningTurn.id,
          input,
        });
        return;
      }

      if (!replacement && !createdThread && activeThread?.status?.type === 'notLoaded') {
        await client.rpc('thread/resume', {
          threadId: targetThreadId,
          excludeTurns: true,
          persistExtendedHistory: true,
        });
      }

      const { turn } = await client.rpc<{ turn: TurnRecord }>('turn/start', turnParams);
      if (turn?.id) {
        setPlanTurns(prev => ({ ...prev, [targetThreadId]: sendMode === 'plan' ? turn.id : '' }));
        setDrafts(prev => prev.map(d => d.item.id === id ? { ...d, turnId: turn.id } : d));
        const read = historyReads.current.get(targetThreadId);
        if (read) read.changed = true;
        setTurnsByThread(prev => ({
          ...prev,
          [targetThreadId]: ensureTurn(prev[targetThreadId] || [], turn.id, turn),
        }));
      }
    } catch (error) {
      setDrafts(prev => prev.filter(d => d.item.id !== id));
      throw error;
    }
  };

  const handleInterrupt = async () => {
    const client = clientRef.current;
    const runningTurn = activeTurns.find((t) => t.status === 'inProgress');
    if (!client || !activeThreadId || !runningTurn) return;
    await client.rpc('turn/interrupt', {
      threadId: activeThreadId,
      turnId: runningTurn.id,
    });
  };

  const handleLoadMore = async (archived: boolean) => {
    const client = clientRef.current;
    const cursor = archived ? archivedCursor : threadsCursor;
    if (!client || !cursor || loadingList) return;
    const version = generation.current;
    setPageError(false);
    setLoadingList(true);
    try {
      const res = await client.rpc<{ data: ThreadSummary[]; readStates?: Receipts; nextCursor?: string | null }>('thread/list', {
          sortKey: 'updated_at',
        archived,
        limit: archived ? 50 : 100,
        cursor,
      });
      if (version !== generation.current || client !== clientRef.current) return;
      if (res.readStates) setReceipts(prev => ({...prev,...res.readStates}));
      if (res.nextCursor === cursor) throw new Error(tr('core.stalled'));
      const more = res?.data || [];
      if (archived) {
        setArchivedThreads((prev) => mergeThreads(prev, more));
        setArchivedCursor(res?.nextCursor || null);
      } else {
        setThreads((prev) => mergeThreads(prev, more));
        setThreadsCursor(res?.nextCursor || null);
      }
    } catch {
      if (version === generation.current) setPageError(true);
    } finally {
      if (version === generation.current) setLoadingList(false);
    }
  };

  const handleApprovalRespond = async (id: unknown, result: unknown, epoch?: number, rpcError?: RPCError) => {
    const client = clientRef.current;
    if (!client) throw new Error(tr('core.notConnected'));
    await client.respondServerRequest(id, result, epoch, rpcError);
    const k = `${epoch ?? 0}:${JSON.stringify(id)}`;
    setPendingRequests((prev) => prev.filter((x) => x.key !== k));
  };

  const effectiveConnected = wsOpen && status.connected;
  const connection = useConnectionStatus(authState === 'ready', effectiveConnected, sidebarOpen);
  const sidebarHidden = connection.wide && collapsed;
  const desktopDotOpen = connection.wide && dot.available && dot.open;
  const canSideChat = Boolean(!desktopDotOpen && activeThread && !activeThread.attachedToThreadId);
  useEffect(() => {
    if (!canSideChat) setSideChatOpen(false);
  }, [canSideChat]);
  const indicator = <ConnectionStatus phase={connection.phase} mobile={!connection.inSidebar}
    connected={effectiveConnected} socketOpen={wsOpen} reconnect={() => clientRef.current?.reconnect()} />;
  const messages = useMessageQueue(clientRef.current, effectiveConnected, activeThreadId);
  const lastStarted = messages.queue?.lastStarted;
  useEffect(() => {
    if (activeThreadId && lastStarted?.mode === 'plan') {
      setPlanTurns(prev => ({ ...prev, [activeThreadId]: lastStarted.id }));
    }
  }, [activeThreadId, lastStarted?.id, lastStarted?.mode]);
  const modelUsage = useModelUsage(clientRef.current, effectiveConnected);
  useEffect(() => {
    if (!effectiveConnected) return;
    const visible = () => { if (!document.hidden) void refreshPins(); };
    if (sidebarOpen) visible();
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    return () => {
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
    };
  }, [effectiveConnected, sidebarOpen, refreshPins]);

  // Events are primary. Repair quiet gaps without replaying input.
  const blocked = !!edit?.busy || pending.some(d => d.threadId === activeThreadId);
  const timeline = activeThreadId ? turnsByThread[activeThreadId] : undefined;
  useEffect(() => {
    if (activeThreadId && timeline?.length && historyWindow.current.get(activeThreadId)) {
      historyWindow.current.set(activeThreadId, timeline.length);
    }
  }, [activeThreadId, timeline]);
  useEffect(() => {
    const client = clientRef.current;
    if (!client || !effectiveConnected || !activeThreadId || blocked) return;
    const threadId = activeThreadId;
    let disposed = false;
    const sync = async () => {
      if (document.hidden || historyReads.current.has(threadId)) return;
      const token = { changed: false };
      historyReads.current.set(threadId, token);
      try {
        const updated = timeline && await reconcileTurns(timeline, (itemsView, limit) =>
          client.rpc('thread/turns/list', { threadId, itemsView, sortDirection: 'desc',
            limit: historyWindow.current.get(threadId) ? Math.min(limit, timeline.length) : limit })
        ).catch(() => null);
        if (disposed || token.changed || historyReads.current.get(threadId) !== token || document.hidden) return;
        if (!updated) {
          await loadThreadHistory(client, threadId);
        } else if (updated !== timeline) {
          setTurnsByThread(prev => prev[threadId] === timeline ? { ...prev, [threadId]: updated } : prev);
          const latest = updated[updated.length - 1];
          const time = latest?.completedAt || latest?.startedAt;
          if (time) setThreads(prev => prev.map(t => t.id === threadId ? { ...t, updatedAt: Math.max(time, t.updatedAt) } : t));
        }
      } finally {
        if (historyReads.current.get(threadId) === token) historyReads.current.delete(threadId);
      }
    };
    const resume = () => void sync();
    const timer = window.setInterval(resume, 30000);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [activeThreadId, timeline, effectiveConnected, blocked, loadThreadHistory]);

  useEffect(() => {
    const client = clientRef.current;
    if (!draftCwd || !effectiveConnected || !client || !models.length) return;
    const key = 'draft:' + draftCwd;
    void readDefaults(client, models, draftCwd).then((defaults) => {
      if (!defaults) return;
      setChoices((prev) => (prev.has(key) ? prev : new Map(prev).set(key, defaults)));
    }).catch(() => {});
  }, [draftCwd, effectiveConnected, models]);

  useEffect(() => {
    const client = clientRef.current;
    if (!effectiveConnected || !client || landing !== 'ready' || (!sidebarOpen && activeThreadId)) return;
    let disposed = false;
    let busy = false;
    const refreshRecent = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const { data } = await client.rpc<{ data: ThreadSummary[] }>('thread/list', {
          sortKey: 'updated_at', archived: false, limit: 10,
        });
        if (!disposed) setThreads(prev => mergeThreads(prev, data));
      } catch {
        // Keep the current list on transient disconnects.
      } finally {
        busy = false;
      }
    };
    void refreshRecent();
    const timer = window.setInterval(refreshRecent, 30000);
    document.addEventListener('visibilitychange', refreshRecent);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshRecent);
    };
  }, [sidebarOpen, activeThreadId, effectiveConnected, landing]);

  const editDisabled = !effectiveConnected || isTurnActive || activeThread?.status?.type === 'active' ||
    pending.some(d => d.threadId === activeThreadId);
  const controls: EditControls = {
    draft: edit?.threadId === activeThreadId ? edit : undefined,
    disabled: editDisabled || !!edit?.busy,
    async begin(item, turn) {
      if (!activeThreadId || editDisabled) return;
      // Rollback validation requires the entire prefix, even when editing the last question.
      const turns = historyWindow.current.get(activeThreadId) && clientRef.current
        ? await loadThreadHistory(clientRef.current, activeThreadId, false, true) : activeTurns;
      if (!turns || activeThreadRef.current !== activeThreadId) return;
      const index = turns.findIndex(t => t.id === turn.id);
      if (index < 0 || !turns[index].items.some(i => i.id === item.id)) return;
      setEdit({ threadId: activeThreadId, item, index, turns,
        value: messageParts(item).text });
    },
    change: setEdit,
    async submit() {
      const client = clientRef.current;
      if (!client || !edit || edit.threadId !== activeThreadId || edit.busy || editDisabled) return;
      const { threadId, turns, index, item, value } = edit;
      const prefix = turns.slice(0, index);
      let rolledBack = edit.rolledBack;
      setEdit({ ...edit, busy: true, error: undefined });
      try {
        const read = async () => {
          const { thread } = await client.rpc<{ thread: ThreadSummary }>('thread/read', { threadId, includeTurns: true });
          if (thread.id !== threadId || thread.status?.type === 'active' || activeThreadRef.current !== threadId)
            throw new Error(tr('core.changed'));
          assertHistory(rolledBack ? prefix : turns, thread.turns);
          return thread;
        };
        const latest = await read();
        if (latest.status?.type === 'notLoaded') {
          await client.rpc('thread/resume', { threadId, persistExtendedHistory: true });
          await read();
        }
        if (!rolledBack) {
          try {
            await client.rpc('thread/revert', { threadId, beforeTurnId: turns[index].id });
          } catch (error) {
            // Only an explicit protocol rejection permits a second destructive request.
            if (!(error instanceof Error) || !/unknown variant .thread\/revert.|method not found/i.test(error.message)) throw error;
            await read();
            await client.rpc('thread/rollback', { threadId, numTurns: turns.length - index });
          }
          rolledBack = true;
          historyReads.current.delete(threadId);
          const retained = await read();
          setTurnsByThread(prev => ({ ...prev, [threadId]: retained.turns! }));
          setEdit({ ...edit, busy: true, rolledBack });
        }
        setTurnsByThread(prev => ({ ...prev, [threadId]: prefix }));
        await handleSend('', [], messageParts(item).input(value));
        setEdit(undefined);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        setEdit({ ...edit, rolledBack, busy: false, error: (rolledBack ? tr('core.rolled') : '') + detail });
      }
    },
  };


  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const asyncRequests = useMemo(() => Object.entries(turnsByThread).flatMap(
    ([tid, turns]) => asyncPrompts(tid, turns, dismissed),
  ), [turnsByThread, dismissed]);
  const implementing = useRef(new Set<string>());
  const planRequests = useMemo(() => Object.entries(planTurns).flatMap(([tid, turnId]) => {
    const content = turnId && completedPlan(turnsByThread[tid] || [], turnId);
    return content ? [planRequest(tid, turnId, content)] : [];
  }), [planTurns, turnsByThread]);
  const userInputRequests = useMemo<PendingServerRequest[]>(
    () => [...pendingRequests.filter((r) => r.method === 'item/tool/requestUserInput'), ...asyncRequests, ...planRequests],
    [pendingRequests, asyncRequests, planRequests],
  );
  const modalRequests = useMemo(
    () => pendingRequests.filter((r) => r.method !== 'item/tool/requestUserInput'),
    [pendingRequests],
  );

  const requestThreadId = (r: PendingServerRequest): string | null =>
    typeof r.params?.threadId === 'string' && r.params.threadId ? r.params.threadId : null;

  const activeUserInputRequests = useMemo(
    () =>
      userInputRequests.filter((r) => {
        const tid = requestThreadId(r);
        return tid === activeThreadId || tid === null;
      }),
    [userInputRequests, activeThreadId],
  );

  const waitingUserInputThreadIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of userInputRequests) {
      const tid = requestThreadId(r);
      if (tid) set.add(tid);
    }
    return set;
  }, [userInputRequests]);

  const waitingApprovalThreadIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of modalRequests) {
      const tid = requestThreadId(r);
      if (tid) set.add(tid);
    }
    return set;
  }, [modalRequests]);

  const otherWaitingCount = useMemo(() => {
    let count = 0;
    for (const r of userInputRequests) {
      const tid = requestThreadId(r);
      if (tid && tid !== activeThreadId) count++;
    }
    return count;
  }, [userInputRequests, activeThreadId]);

  const decision = planRequests.find(r => r === activeUserInputRequests[0]);
  const showPrompt = activeUserInputRequests.length > 0 &&
    (!decision || (!isTurnActive && !controls.draft && !modalRequests.length));
  const asyncPrompt = asyncRequests.find(r => r === activeUserInputRequests[0]);
  const composerBlockedReason =
    !asyncPrompt && showPrompt ? tr('core.answer') : undefined;

  const readAgent = async (threadId: string) => {
    const client = clientRef.current;
    if (!client) throw new Error(tr('core.offline'));
    const result = await client.rpc<{thread: ThreadSummary}>('thread/read', {threadId, includeTurns:true});
    return result.thread;
  };

  if (authState === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-400">
        {tr('core.connecting')}
      </div>
    );
  }

  if (authState === 'login') {
    return <LoginScreen onSuccess={() => setAuthState('ready')} />;
  }

  const refreshButton = (
    <button
      type="button"
      onClick={() => {
        refreshBranch(n => n + 1);
        if (clientRef.current) void loadThreadsAndModels(clientRef.current, true);
      }}
      title={tr(refreshFailed ? 'core.retryLoad' : 'core.refresh')}
      disabled={!effectiveConnected}
      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
    >
      <RefreshCw className={`h-4 w-4 ${refreshFailed ? 'text-amber-400' : landing === 'loading' ? 'animate-spin' : ''}`} />
    </button>
  );
  const deviceName = status.deviceName || window.location.hostname;
  const transport = window.location.protocol === 'https:' ? 'WSS' : 'WS';
  const sidebarFooter = (
    <div className="flex items-center gap-2 text-(--theme-fg)">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-(--theme-card) text-(--theme-accent) lg:size-9">
        <Monitor size={19} />
      </span>
      <div className="min-w-0 flex-1" title={window.location.origin}>
        <div className="truncate text-sm font-medium" title={deviceName}>{deviceName}</div>
        <div className="flex items-center gap-1.5 text-xs text-(--theme-muted)">
          <span className={wsOpen ? 'size-2 rounded-full bg-emerald-400' : 'size-2 rounded-full bg-current'} />
          <span className="sr-only">{tr(wsOpen ? 'core.online' : 'core.notConnected')}</span>
          <span className="truncate">{transport} · {window.location.host}</span>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setSettingsOpen(true)}
        aria-label={tr('core.settings')}
        title={tr('core.settings')}
        className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full bg-(--theme-card) hover:bg-(--theme-panel) lg:h-9 lg:rounded-lg lg:bg-transparent lg:px-2 lg:text-[0.8125rem] lg:hover:bg-(--theme-card)"
      >
        <Settings size={connection.wide ? 16 : 20} />
        {connection.wide && tr('core.settings')}
      </button>
    </div>
  );
  const toggleLabel = tr(sidebarHidden ? 'core.openSidebar' : 'core.closeSidebar');

  return (
    <div data-workspace className="relative flex h-full w-full overflow-hidden bg-(--theme-panel) text-slate-100 lg:[--bar-height:40px] lg:pt-(--bar-height)">
      {settingsOpen && <SettingsSheet cwd={activeThread?.cwd ?? draftCwd ?? undefined} threadId={activeThreadId ?? undefined} client={clientRef.current} models={models} usage={modelUsage} selection={selection} close={()=>setSettingsOpen(false)} />}
      <Sidebar hidden={sidebarHidden} desktop={connection.wide} connected={effectiveConnected} activeTurnRunning={isTurnActive}
        dot={dot} dotActive={desktopDotOpen}
        onEnterDot={() => { returnToDotRef.current = null; setDraftCwd(null); }}
        onDismiss={() => {
          const resume = returnToDotRef.current;
          returnToDotRef.current = null;
          setSidebarOpen(false);
          resume?.();
        }}
        mobileRefresh={connection.wide ? null : refreshButton} footer={sidebarFooter} models={pickerModels} taskEpoch={effectiveConnected ? status.epoch ?? 0 : null}
        onOpenSidebar={() => { if (connection.wide) toggleDesktopSidebar(false); else setSidebarOpen(true); }}
        pins={pins} connection={connection.inSidebar && !connection.wide ? indicator : null} receipts={receipts}
        catalog={catalog}
        pageError={pageError}
        newPathModal={newPathModal}
        setNewPathModal={setNewPathModal}
        threads={threads}
        archivedThreads={archivedThreads}
        activeThreadId={activeThreadId}
        open={sidebarOpen}
        loading={loadingList} initialLoading={landing === 'loading'}
        hasMoreThreads={Boolean(threadsCursor)}
        hasMoreArchived={Boolean(archivedCursor)}
        waitingUserInputThreadIds={waitingUserInputThreadIds}
        waitingApprovalThreadIds={waitingApprovalThreadIds}
        onClose={() => { returnToDotRef.current = null; setSidebarOpen(false); }}
        onLoadMore={(arch) => void handleLoadMore(arch)}
        onSelectThread={(id) => void handleSelectThread(id)}
        onNewThread={(cwd) => handleNewThread(cwd)}
        onPinThread={handlePinThread}
        onMarkThread={handleMarkThread}
        onRenameThread={handleRenameThread}
        onDeleteThread={handleDeleteThread}
        onArchiveThread={(id, unarch) => handleArchiveThread(id, unarch)}
        onForkThread={(id) => handleForkThread(id)}
      />

      <div data-chat-column className="flex min-w-0 flex-1 flex-col bg-[#0b0f17] lg:rounded-tl-xl">
        <header className="flex items-center justify-between border-b border-slate-800/80 bg-[#0d131f]/90 px-3 py-2.5 sm:px-5 lg:absolute lg:inset-x-0 lg:top-0 lg:h-(--bar-height) lg:border-b-0 lg:bg-(--theme-panel) lg:py-0 lg:pl-0 lg:pr-3">
          <div className="flex min-w-0 items-center gap-2.5 lg:gap-3">
            <button
              type="button"
              aria-label={tr('core.openSidebar')}
              onClick={() => setSidebarOpen(true)}
              className="relative rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 lg:hidden"
            >
              <Menu className="h-5 w-5" />
              {otherWaitingCount > 0 && (
                <span
                  title={tr('core.waitingCount', {count: otherWaitingCount})}
                  className="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-semibold text-slate-950"
                >
                  {otherWaitingCount}
                </span>
              )}
            </button>
            {connection.wide && <div data-collapsed={sidebarHidden ? 'true' : 'false'} className="workspace-brand flex shrink-0 items-center gap-2 pl-4">
              {indicator}
              <span className="text-sm font-semibold tracking-tight">Codex Server</span>
              <button type="button" aria-label={toggleLabel} title={toggleLabel}
                aria-expanded={!sidebarHidden} aria-controls="thread-sidebar" onClick={() => toggleDesktopSidebar(!sidebarHidden)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100">
                {sidebarHidden ? <PanelLeftOpen size={16}/> : <PanelLeftClose size={16}/>}
              </button>
              <button type="button" aria-label={tr('core.search')} title={tr('core.search')}
                onClick={() => toggleDesktopSidebar(false, true)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100">
                <Search size={16}/>
              </button>
            </div>}
            {!connection.inSidebar && indicator}
            <div className="min-w-0">
              <div data-thread-title title={desktopDotOpen ? undefined : (activeThread?.cwd ?? draftCwd ?? undefined)} className="truncate text-sm font-medium text-slate-100">
                {!desktopDotOpen && connection.wide && (activeThread?.cwd ?? draftCwd) && <>{folderLabel((activeThread?.cwd ?? draftCwd)!)}<span className="mx-2 text-slate-400">/</span></>}
                {desktopDotOpen
                  ? null
                  : activeThread
                    ? (activeThread.name || activeThread.preview || tr('core.chat')).replace(/\s+/g, ' ').trim()
                    : draftCwd
                      ? tr('core.new')
                      : connection.wide ? null : 'Codex Server'}
              </div>
              {!connection.wide && (activeThread || draftCwd) && (
                <div className="truncate font-mono text-[11px] text-slate-400">
                  {folderLabel((activeThread?.cwd ?? draftCwd)!)} · {activeThread?.cwd ?? draftCwd}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">

            {connection.wide && refreshButton}
            {!desktopDotOpen && activeThread && <ThreadMenu desktop={connection.wide} key={activeThread.id} thread={activeThread} turns={activeTurns}
              archived={archivedThreads.some(t => t.id === activeThread.id)}
              pinned={pins.includes(activeThread.id)} unread={!!receipts[activeThread.id]?.firstUnread}
              connected={effectiveConnected} running={isTurnActive || activeThread.status?.type === 'active'}
              pin={() => handlePinThread(activeThread.id)}
              mark={() => handleMarkThread(activeThread.id)}
              archive={() => handleArchiveThread(activeThread.id, archivedThreads.some(t => t.id === activeThread.id))}
              fork={() => handleForkThread(activeThread.id)}
              rename={name => handleRenameThread(activeThread.id, name)}
              remove={() => handleDeleteThread(activeThread.id)}
            />}
            {authEnabled && (
              <button
                type="button"
                onClick={() => void logout().then(() => {
                  clearDrafts();
                  rememberDraftCwd(null);
                  rememberThread(null);
                  window.location.reload();
                })}
                title={tr('core.logout')}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
            {canSideChat && (
              <ChatToolsTrigger
                triggerRef={sideChatTriggerRef}
                open={sideChatOpen}
                desktop={connection.wide}
                onToggle={() => setSideChatOpen(prev => connection.wide ? !prev : true)}
              />
            )}
          </div>
        </header>

        {desktopDotOpen ? (
          <DotWorkspace
            dot={dot}
            desktop
            close={() => {
              returnToDotRef.current = null;
              dot.setOpen(false);
            }}
          />
        ) : !activeThreadId && draftCwd ? (
          <main data-chat-history data-welcome-screen className="flex flex-1 flex-col items-center justify-center gap-4 px-6 pb-8 text-center select-none">
            <svg
              aria-hidden="true"
              viewBox="0 0 64 64"
              className="h-12 w-12"
              fill="none"
            >
              <rect width="64" height="64" rx="16" fill="#0B0F17" />
              <rect
                x="3"
                y="3"
                width="58"
                height="58"
                rx="13"
                stroke="#38BDF8"
                strokeOpacity="0.35"
                strokeWidth="2"
              />
              <path
                d="M20 23L31 32L20 41"
                stroke="#38BDF8"
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M33 41H45"
                stroke="#FFFFFF"
                strokeWidth="4.5"
                strokeLinecap="round"
              />
            </svg>
            <h2 className="text-xl font-medium tracking-tight text-(--theme-fg) sm:text-2xl">
              {tr('core.welcomeBack')}
            </h2>
            <button
              type="button"
              onClick={() => setNewPathModal(true)}
              title={draftCwd}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-(--theme-border) bg-(--theme-card)/60 px-3 py-1 text-xs text-(--theme-muted) transition-colors hover:bg-(--theme-card) hover:text-(--theme-fg)"
            >
              <Folder className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{folderLabel(draftCwd)}</span>
            </button>
          </main>
        ) : !activeThreadId ? (
          <main className="flex flex-1 flex-col items-center justify-center gap-4 px-5 text-center">
            {landing === 'loading' ? (
              <p role="status" className="animate-pulse text-sm text-slate-400">{tr('core.loading')}</p>
            ) : <>
              <h2 className="text-lg font-semibold">{landing === 'error' ? tr('core.failedLoad') : threads.length || archivedThreads.length ? tr('core.resume') : tr('core.first')}</h2>
              <p className="text-sm text-slate-400">{threads.length || archivedThreads.length ? tr('core.selectHint') : tr('core.firstHint')}</p>
              <div className="flex flex-wrap justify-center gap-3 text-sm">
                {landing === 'error' && <button className="px-3 text-sky-300" onClick={() => {
                  setLanding('loading');
                  if (clientRef.current) void loadThreadsAndModels(clientRef.current);
                }}>{tr('core.retry')}</button>}
                <button className="rounded-xl border border-slate-700 px-4 py-3" onClick={() => {
                  if (connection.wide) toggleDesktopSidebar(false, true);
                  else setSidebarOpen(true);
                }}>{tr('core.select')}</button>
                <button className="rounded-xl bg-sky-400 px-4 py-3 font-medium text-slate-950" onClick={() => setNewPathModal(true)}>{tr('core.new')}</button>
              </div>
            </>}
          </main>
        ) : <ChatView
          quote={!controls.draft && activeThread && !activeThread.attachedToThreadId ? { main: mainQuote, side: sideQuote } : undefined}
          agentNames={threads}
          readAgent={readAgent}
          key={activeThreadId}
          threadId={activeThreadId}
          sendSequence={sent.threadId === activeThreadId ? sent.sequence : 0}
          turns={activeTurns}
          older={historyWindow.current.get(activeThreadId) ? {
            status: historyStatus[activeThreadId],
            fill: () => { if (effectiveConnected) void fillViewport(activeThreadId); },
            load: () => {
              const client = clientRef.current;
              if (client && effectiveConnected && historyStatus[activeThreadId] !== 'loading')
                void loadOlderTurns(client, activeThreadId);
            },
            loadAll: () => {
              const client = clientRef.current;
              if (client && effectiveConnected && historyStatus[activeThreadId] !== 'loading')
                void loadThreadHistory(client, activeThreadId, false, true);
            },
          } : undefined}
          historyNotice={historyStatus[activeThreadId] === 'error'
            ? <button onClick={() => void handleSelectThread(activeThreadId)}>{tr('core.retryLoad')}</button>
            : historyStatus[activeThreadId] === 'loading' || !timeline
              ? <span role="status" className="animate-pulse">{tr('core.loading')}</span>
              : undefined}
          controls={controls}
          pending={pending.filter(d => d.threadId === activeThreadId).map(d => d.item)}
          livePlan={!activeUserInputRequests.length && activeThreadId ? livePlanByThread[activeThreadId] : undefined}
        />}

        {!desktopDotOpen && showPrompt && (
          <UserInputPrompt
            key={activeUserInputRequests[0].key}
            request={activeUserInputRequests[0]}
            queueCount={activeUserInputRequests.length}
            onRespond={async (id, result, epoch) => {
              if (decision && activeThreadId) {
                const { turnId: planTurn, planContent: plan } = decision.params;
                if (implementing.current.has(decision.key)) return;
                if (result.answers.implementation?.answers[0] !== implementOption) {
                  setMode('plan');
                  setPlanTurns(prev => ({ ...prev, [activeThreadId]: '' }));
                  return;
                }
                implementing.current.add(decision.key);
                try {
                  const client = clientRef.current;
                  if (!client || !effectiveConnected || !selectedModel) throw new Error(tr('core.modelError'));
                  const { thread } = await client.rpc<{ thread: ThreadSummary }>('thread/read', {
                    threadId: activeThreadId, includeTurns: true,
                  });
                  if (activeThreadRef.current !== activeThreadId || thread.id !== activeThreadId ||
                      completedPlan(thread.turns || [], planTurn) !== plan) {
                    throw new Error(tr('core.planChanged'));
                  }
                  setMode('default');
                  try {
                    await handleSend('PLEASE IMPLEMENT THIS PLAN:\n' + plan, [], undefined, 'default');
                  } catch {
                    await loadThreadHistory(client, activeThreadId);
                    throw new Error(tr('core.noAck'));
                  }
                } finally {
                  implementing.current.delete(decision.key);
                }
                return;
              }
              if (!asyncPrompt) return handleApprovalRespond(id, result, epoch);
              const planning = mode === 'plan' || (activeThreadId && planTurns[activeThreadId] === asyncPrompt.params.turnId);
              const text = formatAnswers(asyncPrompt.params.questions, result) ||
                (planning ? tr('input.skipPlanQuestions') : '');
              if (text) {
                if (!effectiveConnected || !clientRef.current) throw new Error(tr('core.offline'));
                await handleSend(text, [], undefined, planning ? 'plan' : mode);
              }
              setDismissed(prev => new Set(prev).add(asyncPrompt.key));
            }}
          />
        )}

        <div hidden={(!activeThreadId && !draftCwd) || desktopDotOpen} className="shrink-0">
          <Composer quoteRef={mainQuote}
            speed={activeThreadId ? speeds[activeThreadId] : undefined}
            branchRevision={branchRevision}
            client={clientRef.current}
            messages={messages}
            turnId={activeTurn?.id}
            threadId={activeThreadId}
            draftKey={composerKey}
            usage={activeThreadId ? usage[activeThreadId] : null}
            offline={!effectiveConnected}
            disabled={(!activeThreadId && !draftCwd) || !!controls.draft}
            isTurnActive={isTurnActive}
            models={pickerModels}
            selection={selection} modelUsage={modelUsage}
            mode={mode}
            blockedReason={composerBlockedReason}
            onSelectionChange={setSelection}
            onModeChange={setMode}
            cwd={activeThread?.cwd ?? draftCwd ?? undefined}
            rpc={async (method, params) => {
              if (!clientRef.current) throw new Error(tr('core.offline'));
              return clientRef.current.rpc(method, params);
            }}
            onSend={(text, files, skills, plan, enqueueId) => handleSend(text, files, undefined, plan ? 'plan' : mode, skills, enqueueId)}
            onInterrupt={() => void handleInterrupt()}
            onUnauthorized={() => setAuthState('login')}
          />
        </div>
      </div>

      {canSideChat && activeThread && (
        <ChatTools
          key={'tools-' + activeThread.id}
          open={sideChatOpen}
          onOpenChange={setSideChatOpen}
          desktop={connection.wide}
          triggerRef={sideChatTriggerRef}
          quoteRef={sideQuote}
          parent={activeThread}
          client={clientRef.current}
          connected={effectiveConnected}
          mainRunning={isTurnActive || activeThread.status?.type === 'active'}
          models={pickerModels}
          initialSelection={selection}
          usage={modelUsage}
          readAgent={readAgent}
          timelines={turnsByThread}
          setTimelines={setTurnsByThread}
        />
      )}

      {dot.available && !connection.wide && (
        <DotWorkspace
          dot={dot}
          desktop={false}
          close={() => {
            dot.setOpen(false);
            returnToDotRef.current = () => dot.setOpen(true);
            setSidebarOpen(true);
          }}
        />
      )}

      <ApprovalModal
        request={modalRequests[0] || null}
        onRespond={handleApprovalRespond}
      />
    </div>
  );
}

export default App;
