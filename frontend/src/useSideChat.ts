import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { CodexWSClient } from './api/client';
import type { ReadAgent } from './components/AgentSummary';
import type { UsageState } from './components/ModelUsage';
import { withQuotes } from './components/QuotePreview';
import { t } from './i18n';
import { fastTier, readSelection, saveSelection, selectModel, type Selection } from './modelSelection';
import { hydrateLive } from './threadSync';
import { ensureTurn } from './timeline';
import type { ModelInfo, ThreadSummary, TurnRecord } from './types';

type Timelines = Record<string, TurnRecord[]>;
export interface SideChatProps {
  parent: ThreadSummary;
  client: CodexWSClient | null;
  connected: boolean;
  mainRunning: boolean;
  models: ModelInfo[];
  initialSelection: Selection;
  usage: UsageState;
  readAgent: ReadAgent;
  timelines: Timelines;
  setTimelines: Dispatch<SetStateAction<Timelines>>;
}

type Session = {
  thread: ThreadSummary;
  sandbox: { type: string; networkAccess?: boolean };
  approvalPolicy: string;
};

async function readOnly(api: CodexWSClient, cwd?: string) {
  const { config } = await api.rpc<{ config: { mcp_servers?: Record<string, unknown> } }>(
    'config/read', { cwd, includeLayers: false },
  );
  const servers = Object.keys(config.mcp_servers ?? {});
  return {
    excludeTurns: true, sandbox: 'read-only', approvalPolicy: 'never',
    config: {
      'features.apps': false, 'features.plugins': false, 'features.code_mode': false,
      'features.goals': false, 'agents.max_depth': 0, web_search: 'disabled',
      ...Object.fromEntries(servers.map(name => [`mcp_servers.${name}.enabled`, false])),
    },
  };
}

function verify(session: Session, parentId: string, expectedId?: string) {
  const row = session?.thread;
  if (!row?.id || row.id === parentId || row.attachedToThreadId !== parentId ||
      (expectedId && row.id !== expectedId)) throw new Error(t('input.sideMissing'));
  if (session.sandbox?.type !== 'readOnly' || session.sandbox.networkAccess ||
      session.approvalPolicy !== 'never') throw new Error(t('input.sideReadonlyError'));
  return row;
}

async function pages<T>(client: CodexWSClient, method: string, params: Record<string, unknown>, signal: AbortSignal) {
  const result: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page: { data: T[]; nextCursor?: string } = await client.rpc(method, { ...params, cursor, limit: 100 });
    signal.throwIfAborted();
    result.push(...page.data);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error(t('core.rpcError'));
    if (cursor) seen.add(cursor);
  } while (cursor);
  return result;
}

function explain(e: unknown) {
  const message = e instanceof Error ? e.message : t('core.rpcError');
  return /attachToSource|paginated parent|no rollout|attached threads is not supported/i.test(message)
    ? t('input.sideUnsupported') : message;
}

export function useSideChat(props: SideChatProps, open: boolean) {
  const { client, connected, parent, models, initialSelection, timelines, setTimelines } = props;
  const [history, setHistory] = useState<ThreadSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [citations, setCitations] = useState<Record<string, string[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Record<string, Selection>>({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  function reload() {
    ready.current = '';
    setError('');
    refresh(n => n + 1);
  }
  const sending = useRef(false);
  const ready = useRef('');
  const key = current ?? '';
  const turns = timelines[key] ?? [];
  const active = [...turns].reverse().find(turn => turn.status === 'inProgress');
  const quotes = citations[key] ?? [];
  const setQuotes = (next: string[]) => setCitations(prev => ({ ...prev, [key]: next }));
  const draft = drafts[key] ?? '';
  const setDraft = (value: string) => setDrafts(prev => ({ ...prev, [key]: value }));
  const saved = choices[key] ?? (key ? readSelection(key) : initialSelection);
  const model = models.find(m => m.model === saved.model);
  const selection = model ? selectModel(model, saved) : initialSelection;
  function setSelection(value: Selection) {
    setChoices(prev => ({ ...prev, [key]: value }));
    if (key) saveSelection(key, value);
  }
  function select(id: string | null) {
    if (sending.current) return;
    ready.current = '';
    setError('');
    setCurrent(id);
  }

  useEffect(() => {
    if (!open || !connected || !client) {
      ready.current = '';
      setLoading(false);
      return;
    }
    if (current === '' || (current && ready.current === current)) { setLoading(false); return; }
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError('');
    async function load(api: CodexWSClient) {
      if (!current) {
        if (parent.historyMode === 'legacy') throw new Error(t('input.sideUnsupported'));
        const rows = await pages<ThreadSummary>(api, 'thread/list', {
          attachedToThreadId: parent.id, sortKey: 'updated_at',
        }, signal);
        setHistory(rows.filter(row => row.attachedToThreadId === parent.id && row.id !== parent.id));
        return;
      }
      const policy = await readOnly(api, parent.cwd);
      signal.throwIfAborted();
      const res = await api.rpc<Session>('thread/resume', { ...policy, threadId: current });
      signal.throwIfAborted();
      verify(res, parent.id, current);
      const records = await pages<TurnRecord>(api, 'thread/turns/list', {
        threadId: current, sortDirection: 'desc', itemsView: 'full',
      }, signal);
      const snapshot = records.reverse();
      setTimelines(prev => {
        // Only keep events received during hydration; a disconnected turn may have finished.
        const existing = prev[current] ?? [];
        const fresh = existing.filter(turn => !before.includes(turn));
        return { ...prev, [current]: hydrateLive(snapshot, fresh) };
      });
      ready.current = current;
    }
    const before = latest.current[key] ?? [];
    load(client).catch(e => {
      if (!signal.aborted) setError(explain(e));
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [client, connected, open, current, key, revision, parent.id, parent.historyMode, parent.cwd, setTimelines]);

  const latest = useRef(timelines);
  latest.current = timelines;

  async function run(action: (api: CodexWSClient) => Promise<void>) {
    if (sending.current || !client || !connected) return false;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await action(client);
      return true;
    } catch (e) {
      setError(explain(e));
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function send(text: string) {
    const question = withQuotes(quotes, text.trim());
    if (!question || current === null || active || loading || (key && ready.current !== key)) return false;
    return run(async api => {
      let id = key;
      if (!id) {
        if (parent.historyMode === 'legacy') throw new Error(t('input.sideUnsupported'));
        const session = await api.rpc<Session>('thread/fork', {
          ...await readOnly(api, parent.cwd), threadId: parent.id, attachToSource: true,
        });
        const child = verify(session, parent.id);
        id = child.id;
        ready.current = id;
        setCurrent(id);
        setCitations(prev => ({ ...prev, '': [], [id]: prev[''] ?? [] }));
        setDrafts(prev => ({ ...prev, '': '', [id]: prev[''] ?? text }));
        setChoices(prev => ({ ...prev, [id]: selection }));
        saveSelection(id, selection);
        const name = Array.from((text.trim() || question).replace(/\s+/g, ' ')).slice(0, 50).join('');
        setHistory(prev => [{ ...child, name }, ...prev.filter(row => row.id !== id)]);
        await api.rpc('thread/name/set', { threadId: id, name });
      }
      const { turn } = await api.rpc<{ turn: TurnRecord }>('turn/start', {
        threadId: id, input: [{ type: 'text', text: question, text_elements: [] }],
        model: selection.model || undefined, effort: selection.effort || undefined,
        serviceTier: selection.fast ? fastTier(models.find(m => m.model === selection.model)) : 'default',
        additionalContext: { side_chat: { kind: 'application', value:
          'Answer this side question using the parent conversation as background. Do not continue the parent task, delegate, modify files or take actions with side effects.' } },
        sandboxPolicy: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'never',
      });
      if (!turn?.id) throw new Error(t('core.rpcError'));
      setTimelines(prev => ({ ...prev, [id]: ensureTurn(prev[id] ?? [], turn.id, turn) }));
      setCitations(prev => prev[id] === quotes ? { ...prev, [id]: [] } : prev);
      setDrafts(prev => prev[id] === draft ? { ...prev, [id]: '' } : prev);
    });
  }

  async function stop() {
    if (key && active && ready.current === key) {
      await run(api => api.rpc('turn/interrupt', { threadId: key, turnId: active.id }));
    }
  }

  async function remove(id: string) {
    const row = history.find(item => item.id === id);
    if (timelines[id]?.some(turn => turn.status === 'inProgress')) return;
    if (!row || id === parent.id || row.attachedToThreadId !== parent.id) return;
    await run(async api => {
      await api.rpc('thread/delete', { threadId: id });
      setHistory(prev => prev.filter(item => item.id !== id));
      setTimelines(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (id === current) setCurrent(null);
    });
  }

  return { history, current, turns, loading, busy, running: !!active, error, selection,
    setSelection, select, remove, send, stop, draft, setDraft, quotes, setQuotes, reload };
}
