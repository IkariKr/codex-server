import type { PendingServerRequest, ServerStatus, UploadedAttachment } from '../types';

export interface RPCError {
  code: number;
  message: string;
  data?: unknown;
}

export class UnauthorizedError extends Error {
  constructor(message = 'Session expired or unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export interface Envelope {
  kind:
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

  connect(): void {
    this.closedManually = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/api/ws`);
    this.ws = ws;

    ws.onopen = () => {
      for (const fn of this.connListeners) {
        fn(true);
      }
    };

    ws.onmessage = (ev) => {
      try {
        const env = JSON.parse(String(ev.data)) as Envelope;
        if (env.kind === 'rpc_result' && typeof env.id === 'number') {
          const entry = this.pending.get(env.id);
          if (entry) {
            window.clearTimeout(entry.timer);
            this.pending.delete(env.id);
            if (env.error) {
              entry.reject(new Error(env.error.message || 'RPC error'));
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
              entry.reject(new Error(env.error.message || 'Approval delivery failed'));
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

    ws.onclose = () => {
      for (const fn of this.connListeners) {
        fn(false);
      }
      for (const [id, entry] of this.pending.entries()) {
        window.clearTimeout(entry.timer);
        entry.reject(new Error('WebSocket disconnected'));
        this.pending.delete(id);
      }
      for (const [key, entry] of this.pendingResponses.entries()) {
        window.clearTimeout(entry.timer);
        entry.reject(new Error('WebSocket disconnected'));
        this.pendingResponses.delete(key);
      }
      if (!this.closedManually) {
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect.
    };
  }

  disconnect(): void {
    this.closedManually = true;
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
      return Promise.reject(new Error('Not connected to codex-server WebSocket'));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout: ${method}`));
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
      return Promise.reject(new Error('WebSocket is not connected'));
    }
    if (!epoch) {
      return Promise.reject(new Error('Missing upstream connection epoch'));
    }
    const key = responseKey(id, epoch);
    if (this.pendingResponses.has(key)) {
      return Promise.reject(new Error('Response already in flight'));
    }
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingResponses.delete(key);
        reject(new Error('Timed out waiting for approval acknowledgement'));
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
        reject(err instanceof Error ? err : new Error('Failed to send approval response'));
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
    }, 1500);
  }
}

export async function getAuthStatus(): Promise<{ authEnabled: boolean; hasPassword: boolean; authenticated: boolean }> {
  const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) throw new Error(`Auth check HTTP ${res.status}`);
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
    const err = await res.json().catch(() => ({ error: 'Login failed' }));
    throw new Error(err.error || 'Login failed');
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
    const err = await res.json().catch(() => ({ error: 'Upload failed' }));
    throw new Error(err.error || 'Upload failed');
  }
  return res.json();
}
