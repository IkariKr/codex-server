import type { TurnRecord } from './types';

type Page = { data: TurnRecord[]; nextCursor?: string | null };
type ReadPage = (view: 'notLoaded' | 'full', limit: number) => Promise<Page>;

// Pages arrive newest first. Reuse only the verified, finished prefix.
// null means a rollback, large gap or unsupported page needs a fresh snapshot.
export async function reconcileTurns(local: TurnRecord[], read: ReadPage): Promise<TurnRecord[] | null> {
  const { data, nextCursor } = await read('notLoaded', 8);
  if (!Array.isArray(data)) return null;
  const headers = [...data].reverse();
  if (!headers.length) return local.length ? null : local;
  const start = nextCursor ? local.findIndex(t => t.id === headers[0].id) : 0;
  if (start < 0 || local.length > start + headers.length) return null;
  let keep = start;
  for (const h of headers) {
    const existing = local[keep];
    if (!existing || existing.id !== h.id || existing.status !== h.status || h.status === 'inProgress') break;
    keep++;
  }
  const count = start + headers.length - keep;
  if (!count) return local;
  const page = await read('full', count);
  const tail = [...page.data].reverse();
  if (tail.length !== count || tail.some((t, i) =>
    t.id !== headers[keep - start + i].id || !Array.isArray(t.items))) return null;
  return [...local.slice(0, keep), ...tail];
}

// A stream can start before resume returns. Preserve the live suffix while
// filling in the user message and other items already present in the snapshot.
export function hydrateLive(snapshot: TurnRecord[], live: TurnRecord[]) {
  const current = new Map(live.map(t => [t.id, t]));
  const merged = snapshot.map(t => {
    const newer = current.get(t.id);
    if (!newer) return t;
    current.delete(t.id);
    const items = new Map(t.items.map(item => [item.id, item]));
    for (const item of newer.items) {
      const old = items.get(item.id);
      items.set(item.id, { ...old, ...item });
    }
    return { ...t, ...newer, items: [...items.values()] };
  });
  return [...merged, ...current.values()];
}
