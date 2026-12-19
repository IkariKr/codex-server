import type { ThreadSummary } from './types';

// Edited threads can appear at multiple positions in the upstream listing.
// Keep the first slot and prefer the newest snapshot, preserving ties on pagination.
export function mergeThreads(current: ThreadSummary[], page: ThreadSummary[]) {
  const byId = new Map<string, ThreadSummary>();
  for (const thread of [...current, ...page]) {
    const known = byId.get(thread.id);
    if (!known || thread.updatedAt > known.updatedAt) byId.set(thread.id, thread);
  }
  return Array.from(byId.values());
}

export function moveProject(saved: string[], visible: string[], from: string, to: string) {
  const order = [...new Set([...saved, ...visible])];
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0 || a === b) return saved;
  order.splice(a, 1);
  order.splice(b, 0, from);
  return order;
}

export function sortProjects(groups: Map<string, ThreadSummary[]>, order: string[]) {
  const rank = new Map(order.map((dir, index) => [dir, index]));
  for (const rows of groups.values()) rows.sort((a, b) => b.updatedAt - a.updatedAt);
  return Array.from(groups).sort(([a, left], [b, right]) =>
    (rank.get(a) ?? order.length) - (rank.get(b) ?? order.length) ||
    right[0].updatedAt - left[0].updatedAt);
}
