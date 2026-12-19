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
