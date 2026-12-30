import { useCallback, useEffect, useRef, useState } from 'react';

import { usePreferences, preferences } from './preferences';

export type ReplySpeed = { first?: number; rate?: number };

const RATE_INTERVAL = 3000;
type Measurement = {
  id: string; start: number; item?: string; first?: number; done?: boolean;
  rateAt?: number; pendingRate?: number; timer?: number;
};

export function useReplySpeed() {
  const [speeds, setSpeeds] = useState<Record<string, ReplySpeed>>({});
  const turns = useRef(new Map<string, Measurement>());
  const worker = useRef<Worker | null>(null);
  const { showReplySpeed } = usePreferences();
  useEffect(() => {
    if (!showReplySpeed) setSpeeds({});
    return () => {
      for (const turn of turns.current.values()) window.clearTimeout(turn.timer);
      turns.current.clear();
      worker.current?.terminate();
      worker.current = null;
    };
  }, [showReplySpeed]);

  const trackReply = useCallback((method: string, p: Record<string, any>) => {
    if (!preferences().showReplySpeed) return;
    const thread = p.threadId;
    const turn = turns.current.get(thread);
    if (method === 'turn/started' && p.turn?.id && turn?.id !== p.turn.id) {
      window.clearTimeout(turn?.timer);
      turns.current.set(thread, { id: p.turn.id, start: performance.now(), rateAt: turn?.rateAt });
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
      if (turn.first === undefined) {
        const first = (now - turn.start) / 1000;
        turn.first = first;
        setSpeeds(prev => ({ ...prev, [thread]: { ...prev[thread], first } }));
      }
    }
    if (!worker.current) {
      let w: Worker;
      try {
        w = new Worker(new URL('./replySpeed.worker.ts', import.meta.url), { type: 'module' });
      } catch { return; }
      w.onmessage = ({ data }) => {
        const current = turns.current.get(data.thread);
        if (!current || current.id !== data.id || current.item !== data.item) return;
        const key = data.thread;
        current.pendingRate = data.rate;
        if (current.timer !== undefined) return;
        // Coalesce samples, including the final sample after streaming stops.
        const publish = () => {
          if (turns.current.get(key) !== current) return;
          current.timer = undefined;
          current.rateAt = performance.now();
          const rate = current.pendingRate;
          setSpeeds(prev => ({ ...prev, [key]: { ...prev[key], rate } }));
        };
        // Keep an existing reading until the new stream has had time to settle.
        const due = current.rateAt === undefined ? 0 :
          Math.max(current.rateAt, current.start + (current.first ?? 0) * 1000) + RATE_INTERVAL;
        const wait = due - performance.now();
        if (wait <= 0) publish();
        else current.timer = window.setTimeout(publish, Math.ceil(wait));
      };
      worker.current = w;
    }
    worker.current.postMessage({ thread, id: turn.id, item: p.itemId, delta: p.delta, now });
  }, []);
  return { speeds, trackReply };
}
