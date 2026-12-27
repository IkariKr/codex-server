import { useCallback, useEffect, useRef, useState } from 'react';

import { usePreferences, preferences } from './preferences';

export type ReplySpeed = { first?: number; rate?: number };

export function useReplySpeed() {
  const [speeds, setSpeeds] = useState<Record<string, ReplySpeed>>({});
  const turns = useRef(new Map<string, { id: string; start: number; item?: string; first?: number; done?: boolean }>());
  const worker = useRef<Worker | null>(null);
  const { showReplySpeed } = usePreferences();
  useEffect(() => {
    if (!showReplySpeed) {
      turns.current.clear();
      setSpeeds({});
    }
    return () => {
      worker.current?.terminate();
      worker.current = null;
    };
  }, [showReplySpeed]);

  const trackReply = useCallback((method: string, p: Record<string, any>) => {
    if (!preferences().showReplySpeed) return;
    const thread = p.threadId;
    const turn = turns.current.get(thread);
    if (method === 'turn/started' && p.turn?.id && turn?.id !== p.turn.id) {
      turns.current.set(thread, { id: p.turn.id, start: performance.now() });
      setSpeeds(prev => ({ ...prev, [thread]: {} }));
      return;
    }
    if (!turn || turn.done) return;
    if (method === 'turn/completed' && p.turn?.id === turn.id) {
      turn.done = true;
      worker.current?.postMessage({ thread, done: true });
      return;
    }
    if ((method !== 'item/agentMessage/delta' && method !== 'item/plan/delta') ||
        turn.id !== p.turnId || !p.itemId || !p.delta) return;
    const now = performance.now();
    if (turn.item !== p.itemId) {
      if (!p.delta.trim()) return;
      turn.item = p.itemId;
      const first = turn.first ?? (now - turn.start) / 1000;
      turn.first = first;
      setSpeeds(prev => ({ ...prev, [thread]: { first } }));
    }
    if (!worker.current) {
      let w: Worker;
      try {
        w = new Worker(new URL('./replySpeed.worker.ts', import.meta.url), { type: 'module' });
      } catch { return; }
      w.onmessage = ({ data }) => {
        const current = turns.current.get(data.thread);
        if (!current || current.id !== data.id || current.item !== data.item) return;
        const first = current.first;
        setSpeeds(prev => ({ ...prev, [data.thread]: { first, rate: data.rate } }));
      };
      worker.current = w;
    }
    worker.current.postMessage({ thread, id: turn.id, item: p.itemId, delta: p.delta, now });
  }, []);
  return { speeds, trackReply };
}
