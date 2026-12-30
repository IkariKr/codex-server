import { t as tr } from '../i18n.ts';
import type { PendingServerRequest, ServerStatus, UploadedAttachment } from '../types';

export interface RPCError {
  code: number;
  message: string;
  data?: unknown;
}

export class UnauthorizedError extends Error {
  constructor(message = tr('core.expired')) {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export interface Envelope {
  kind:
    | 'pong'
    | 'status'
    | 'pending_requests'
    | 'rpc_result'
    | 'notification'
    | 'server_request'
    | 'server_response_result'
    | 'error';
  id?: unknown;
  epoch?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: RPCError;
  status?: ServerStatus;
  items?: PendingServerRequest[];
}

type Listener = (env: Envelope) => void;
type ConnectionListener = (open: boolean) => void;

function responseKey(id: unknown, epoch?: number): string {
  return `${epoch ?? 0}:${JSON.stringify(id)}`;
}

export class CodexWSClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: number }>();
  private pendingResponses = new Map<
    string,
    { resolve: () => void; reject: (e: Error) => void; timer: number }
  >();
  private listeners = new Set<Listener>();
  private connListeners = new Set<ConnectionListener>();
  private reconnectTimer: number | null = null;
  private closedManually = false;
  private retryDelay = 300;
  private expireSocket?: () => void;
  private wake = () => {
    if (!document.hidden && this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.connect();
    }
  };

  connect(): void {
    this.closedManually = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    window.addEventListener('online', this.wake);
    document.addEventListener('visibilitychange', this.wake);
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/api/ws`);
    this.ws = ws;

    // A half-open socket can otherwise stay OPEN long after a Wi-Fi handoff.
    let lastFrame = performance.now();
    let probing = false;
    const check = () => {
      if (document.hidden || ws.readyState !== WebSocket.OPEN) return;
      if (!probing && performance.now() - lastFrame < 20000) {
        visibility();
      } else if (probing) {
        expire();
      } else {
        probing = true;
        ws.send(JSON.stringify({ kind: 'ping' }));
        timer = window.setTimeout(check, 12000);
      }
    };
    const visibility = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      window.clearTimeout(timer);
      probing = false;
      if (!document.hidden) timer = window.setTimeout(check, Math.max(0, 20000 - (performance.now() - lastFrame)));
    };
    const expire = () => {
      ws.close();
      // The close handshake can itself stall on a dead network.
      closed();
    };
    let timer = window.setTimeout(expire, 12000);
    document.addEventListener('visibilitychange', visibility);
    ws.onopen = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(expire, 12000);
      for (const fn of this.connListeners) {
        fn(true);
      }
    };

    ws.onmessage = (ev) => {
      try {
        const env = JSON.parse(String(ev.data)) as Envelope;
        lastFrame = performance.now();
        if (env.kind === 'status') this.retryDelay = 300;
        if (probing || env.kind === 'status') visibility();
        if (env.kind === 'pong') return;
        if (env.kind === 'rpc_result' && typeof env.id === 'number') {
          const entry = this.pending.get(env.id);
          if (entry) {
            window.clearTimeout(entry.timer);
            this.pending.delete(env.id);
            if (env.error) {
              entry.reject(Object.assign(new Error(env.error.message || tr('core.rpcError')), {code:env.error.code}));
            } else {
              entry.resolve(env.result);
            }
            return;
          }
        }
        if (env.kind === 'server_response_result') {
          const key = responseKey(env.id, env.epoch);
          const entry = this.pendingResponses.get(key);
          if (entry) {
            window.clearTimeout(entry.timer);
            this.pendingResponses.delete(key);
            if (env.error) {
              entry.reject(new Error(env.error.message || tr('core.delivery')));
            } else {
              entry.resolve();
            }
            return;
          }
        }
        for (const fn of this.listeners) {
          fn(env);
        }
      } catch {
        // Ignore malformed frame.
      }
    };

    const closed = () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      ws.onclose = ws.onmessage = ws.onopen = null;
      if (this.ws && this.ws !== ws) return;
      this.ws = null;
      this.expireSocket = undefined;
      for (const fn of this.connListeners) {
        fn(false);
      }
      for (const [id, entry] of this.pending.entries()) {
        window.clearTimeout(entry.timer);
        entry.reject(new Error(tr('core.wsLost')));
        this.pending.delete(id);
      }
      for (const [key, entry] of this.pendingResponses.entries()) {
        window.clearTimeout(entry.timer);
        entry.reject(new Error(tr('core.wsLost')));
        this.pendingResponses.delete(key);
      }
      if (!this.closedManually) {
        this.scheduleReconnect();
      }
    };

    this.expireSocket = expire;
    ws.onclose = closed;
    ws.onerror = () => {
      // onclose handles reconnect.
    };
  }

  reconnect(): void {
    // Use normal close handling so pending requests fail once and are never replayed.
    if (this.closedManually) return;
    this.expireSocket?.();
    this.wake();
  }

  disconnect(): void {
    this.closedManually = true;
    window.removeEventListener('online', this.wake);
    document.removeEventListener('visibilitychange', this.wake);
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  onEnvelope(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onConnectionChange(fn: ConnectionListener): () => void {
    this.connListeners.add(fn);
    return () => this.connListeners.delete(fn);
  }

  rpc<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 45000): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(tr('core.wsServer')));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(tr('core.rpc', {method})));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
        timer,
      });
      this.ws!.send(JSON.stringify({ kind: 'rpc', id, method, params }));
    });
  }

  respondServerRequest(
    id: unknown,
    result: unknown,
    epoch?: number,
    rpcError?: RPCError,
    timeoutMs = 15000,
  ): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(tr('core.ws')));
    }
    if (!epoch) {
      return Promise.reject(new Error(tr('core.epoch')));
    }
    const key = responseKey(id, epoch);
    if (this.pendingResponses.has(key)) {
      return Promise.reject(new Error(tr('core.sent')));
    }
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingResponses.delete(key);
        reject(new Error(tr('core.timeout')));
      }, timeoutMs);
      this.pendingResponses.set(key, { resolve, reject, timer });
      try {
        this.ws!.send(
          JSON.stringify({
            kind: 'server_response',
            id,
            epoch,
            ...(result !== undefined ? { result } : {}),
            ...(rpcError ? { error: rpcError } : {}),
          }),
        );
      } catch (err) {
        window.clearTimeout(timer);
        this.pendingResponses.delete(key);
        reject(err instanceof Error ? err : new Error(tr('core.sendError')));
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) {
      return;
    }
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, this.retryDelay);
    this.retryDelay = Math.min(5000, this.retryDelay * 2);
  }
}

export async function getAuthStatus(): Promise<{ authEnabled: boolean; hasPassword: boolean; authenticated: boolean }> {
  const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) throw new Error(tr('core.auth', {code: res.status}));
  return res.json();
}

export async function login(password: string): Promise<void> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: tr('core.login') }));
    const retry = /^too many failed attempts; retry in (\d+) seconds$/.exec(err.error);
    if (retry) throw new Error(tr('core.rate', {seconds: retry[1]}));
    if (err.error === 'invalid password') throw new Error(tr('core.invalidPassword'));
    if (err.error === 'credentials updated; please log in again') throw new Error(tr('core.relogin'));
    if (err.error === "no password configured; run 'codex-server passwd'") throw new Error(tr('core.passwordSetup'));
    throw new Error(err.error || tr('core.login'));
  }
}

export async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
}

export async function uploadAttachment(file: File): Promise<UploadedAttachment> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/upload', {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  });
  if (res.status === 401) {
    throw new UnauthorizedError();
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: tr('core.upload') }));
    if (res.status === 413) throw new Error(tr('core.tooLarge'));
    throw new Error(err.error || tr('core.upload'));
  }
  return res.json();
}
