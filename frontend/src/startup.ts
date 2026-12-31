import type { ThreadSummary } from './types';

const storageKey = 'codex-server.last-thread';
const draftCwdKey = 'codex-server.draft-cwd';

export function lastThread() {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}

export function rememberThread(id: string | null) {
  try {
    if (id) localStorage.setItem(storageKey, id);
    else localStorage.removeItem(storageKey);
  } catch { /* Storage can be disabled in private browsing. */ }
}

export function lastDraftCwd() {
  try { return localStorage.getItem(draftCwdKey) || null; } catch { return null; }
}

export function rememberDraftCwd(cwd: string | null) {
  try {
    if (cwd) localStorage.setItem(draftCwdKey, cwd);
    else localStorage.removeItem(draftCwdKey);
  } catch { /* Storage can be disabled in private browsing. */ }
}

export async function findLastThread(id: string | null, active: ThreadSummary[], archived: ThreadSummary[],
  lookup: (id: string) => Promise<ThreadSummary[]>) {
  if (!id || archived.some(t => t.id === id)) return;
  return active.find(t => t.id === id) ?? (await lookup(id)).find(t => t.id === id);
}
