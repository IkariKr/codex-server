import { t as tr } from './i18n.ts';
import type { ThreadSummary } from './types';

// List and resume snapshots can disagree on which message is the preview.
// Keep the first usable preview as fallback, but let explicit titles change.
export function preserveTitle(previous: ThreadSummary | undefined, next: ThreadSummary) {
  if (!previous) return next;
  const preview = previous.preview?.trim() ? previous.preview : next.preview;
  const name = next.name?.trim() ? next.name : previous.name;
  if (preview === next.preview && name === next.name) return next;
  return name === next.name ? { ...next, preview } : { ...next, preview, name };
}

export function refreshThreads(current: ThreadSummary[], page: ThreadSummary[]) {
  const previous = new Map(current.map(t => [t.id, t]));
  return mergeThreads([], page).map(t => preserveTitle(previous.get(t.id), t));
}

// Edited threads can appear at multiple positions in the upstream listing.
// Keep the first slot and prefer the newest snapshot, preserving ties on pagination.
export function mergeThreads(current: ThreadSummary[], page: ThreadSummary[]) {
  const byId = new Map<string, ThreadSummary>();
  for (const thread of [...current, ...page]) {
    if (thread.attachedToThreadId) continue;
    const known = byId.get(thread.id);
    if (!known || thread.updatedAt > known.updatedAt) byId.set(thread.id, preserveTitle(known, thread));
    else if (!known.preview?.trim() && thread.preview?.trim()) byId.set(thread.id, {...known, preview:thread.preview});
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
    (right[0]?.updatedAt ?? 0) - (left[0]?.updatedAt ?? 0));
}

export type Project = { name: string; rootPaths: string[] };
export type Catalog = { projects: Project[]; assignments: Record<string,string> };
export const otherThreads = ':other:';

export function pathKey(path: string) {
  const clean = path.trim().replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '');
  return /^[a-z]:/i.test(clean) ? clean.toLowerCase() : clean;
}

export function projectGroups(list: ThreadSummary[], catalog: Catalog | null, added: string[],
  hidden: string[], order: string[], search: string, archived: boolean, pins: string[] = []) {
  const q = search.trim().toLowerCase();
  const roots = new Map<string,string>();
  const names = new Map<string,string>();
  const groups = new Map<string, ThreadSummary[]>();
  const projects = catalog?.projects ?? list.slice(0, 10).map(t => ({name:'',rootPaths:[t.cwd]}));
  for (const p of [...projects, ...added.map(path => ({name:'',rootPaths:[path]}))]) {
    const dir = p.rootPaths[0];
    if (!dir || roots.has(pathKey(dir))) continue;
    for (const path of p.rootPaths) roots.set(pathKey(path),dir);
    names.set(dir,p.name || dir.split(/[\\/]/).filter(Boolean).at(-1) || dir);
    if (!archived && !q && !hidden.includes(dir)) groups.set(dir,[]);
  }
  const recent: ThreadSummary[] = [];
  const others: ThreadSummary[] = [];
  for (const t of list) {
    const assigned = catalog?.assignments[t.id] ?? t.cwd;
    const dir = roots.get(pathKey(assigned || ''));
    const title = t.name || t.preview || tr('core.untitled');
    if (q && ![title,t.cwd,dir && names.get(dir)].some(s => s?.toLowerCase().includes(q))) continue;
    if (!archived) recent.push(t);
    if (!dir || hidden.includes(dir)) {
      if (archived) others.push(t);
    }
    else {
      if (!groups.has(dir)) groups.set(dir,[]);
      groups.get(dir)!.push(t);
    }
  }
  const rank = [...new Set([...order, ...names.keys()])];
  const rows = sortProjects(groups,rank);
  if (others.length) rows.push([otherThreads, others.sort((a,b)=>b.updatedAt-a.updatedAt)]);
  recent.sort((a,b) => b.updatedAt - a.updatedAt);
  const byId = new Map(recent.map(t => [t.id,t]));
  const pinned = [...new Set(pins)].flatMap(id => byId.get(id) ?? []);
  names.set(otherThreads,tr('core.other'));
  return {rows,names,pinned,recent};
}
