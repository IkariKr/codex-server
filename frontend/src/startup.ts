import type { ThreadSummary } from './types';

const storageKey = 'codex-server.last-thread';

export function lastThread() {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}

export function rememberThread(id: string | null) {
  try {
    if (id) localStorage.setItem(storageKey, id);
    else localStorage.removeItem(storageKey);
  } catch { /* Storage can be disabled in private browsing. */ }
}

export async function findLastThread(id: string | null, active: ThreadSummary[], archived: ThreadSummary[],
  lookup: (id: string) => Promise<ThreadSummary[]>) {
  if (!id || archived.some(t => t.id === id)) return;
  return active.find(t => t.id === id) ?? (await lookup(id)).find(t => t.id === id);
}
