import type { ThreadItem, TurnRecord } from './types';

export function ensureTurn(turns: TurnRecord[], id: string, initial?: TurnRecord): TurnRecord[] {
  if (turns.some(turn => turn.id === id)) return turns;
  return [...turns, { status: 'inProgress', ...initial, id, items: initial?.items || [] }];
}

export function upsertTurnItem(turns: TurnRecord[], turnId: string, item: ThreadItem): TurnRecord[] {
  return ensureTurn(turns, turnId).map((t) => {
    if (t.id !== turnId) return t;
    const idx = t.items.findIndex((i) => i.id === item.id);
    const nextItems = [...t.items];
    if (idx >= 0) {
      nextItems[idx] = { ...nextItems[idx], ...item };
    } else {
      nextItems.push(item);
    }
    return { ...t, items: nextItems };
  });
}

export function appendItemDelta(
  turns: TurnRecord[],
  turnId: string,
  itemId: string,
  field: 'text' | 'aggregatedOutput',
  delta: string,
  fallbackType: string,
): TurnRecord[] {
  return ensureTurn(turns, turnId).map((t) => {
    if (t.id !== turnId) return t;
    const idx = t.items.findIndex((i) => i.id === itemId);
    const nextItems = [...t.items];
    if (idx >= 0) {
      const prev = nextItems[idx];
      nextItems[idx] = { ...prev, [field]: `${prev[field] || ''}${delta}` };
    } else {
      nextItems.push({ id: itemId, type: fallbackType, [field]: delta });
    }
    return { ...t, items: nextItems };
  });
}

export interface LocalDraft {
  threadId: string;
  turnId?: string;
  item: ThreadItem;
  known: Set<string>;
}

function messageText(item: ThreadItem) {
  return item.content?.flatMap(p => p.type === 'text' ? [p.text.trim()] : []).join('\n') ?? '';
}

// Project local echoes separately so they never affect turn/start vs turn/steer.
export function remainingDrafts(drafts: LocalDraft[], threads: Record<string, TurnRecord[]>) {
  const used = new Set<string>();
  return drafts.filter(d => {
    const turns = threads[d.threadId] || [];
    const turn = d.turnId ? turns.find(t => t.id === d.turnId) : turns.at(-1);
    if (!turn) return true;
    const echo = turn.items.find(i => i.type === 'userMessage' &&
      !d.known.has(i.id) && !used.has(i.id) && messageText(i) === messageText(d.item));
    if (echo) used.add(echo.id);
    return !echo && (!d.turnId || turn.status === 'inProgress');
  });
}
