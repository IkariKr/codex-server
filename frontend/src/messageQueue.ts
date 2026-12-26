import { useEffect, useRef, useState } from 'react';
import type { CodexWSClient } from './api/client';
import type { Selection } from './modelSelection';
import type { UploadedAttachment, UserInputPart } from './types';
import { t } from './i18n';

export interface QueueDraft {
  text: string;
  attachments: UploadedAttachment[];
  skills: Extract<UserInputPart, { type: 'skill' }>[];
  selection: Selection;
  mode: 'default' | 'plan';
}

export interface QueueItem {
  id: string;
  draft: QueueDraft;
  state: 'waiting' | 'sending';
}

interface Snapshot {
  threadId: string;
  revision: number;
  items: QueueItem[];
  paused: boolean;
  reason?: string;
  lastStarted?: { id: string; mode: 'plan' | 'default' };
}

export function useMessageQueue(client: CodexWSClient | null, connected: boolean, threadId: string | null) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const generation = useRef(0);
  const account = useRef(0);

  function accept(value: Snapshot, epoch: number) {
    if (generation.current !== epoch || !threadId || value?.threadId !== threadId || !Array.isArray(value.items)) return;
    setSnapshot(prev => prev?.threadId === threadId && prev.revision >= value.revision ? prev : value);
  }

  useEffect(() => {
    setSnapshot(undefined);
    if (!client || !threadId || !connected) return;
    const read = () => {
      const epoch = generation.current;
      client.rpc<Snapshot>('queue/list', { threadId }).then(value => accept(value, epoch))
        .catch(() => { /* Older servers still support ordinary turns. */ });
    };
    const off = client.onEnvelope(env => {
      if (env.kind !== 'notification') return;
      if (env.method === 'account/updated') {
        account.current++;
        generation.current++;
        setSnapshot(undefined);
        read();
      }
      if (env.method === 'queue/updated') accept(env.params as unknown as Snapshot, generation.current);
    });
    const onVisible = () => { if (!document.hidden) read(); };
    document.addEventListener('visibilitychange', onVisible);
    read();
    return () => {
      generation.current++;
      off();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [client, connected, threadId]);

  async function mutate(action: 'add' | 'remove' | 'steer' | 'resume', params: Record<string, unknown>) {
    if (!connected || !client || !threadId) throw new Error(t('core.offline'));
    const epoch = generation.current;
    const owner = account.current;
    const value = await client.rpc<Snapshot>('queue/' + action, { threadId, ...params }).catch(err => {
      switch (err.message) {
        case 'queue unavailable':
        case 'could not persist message queue': throw new Error(t('queue.unavailable'));
        case 'queue full': throw new Error(t('queue.full'));
        case 'message is no longer waiting':
        case 'turn changed':
        case 'queue is not paused': throw new Error(t('queue.changed'));
        default: throw err;
      }
    });
    if (owner !== account.current) throw new Error(t('queue.changed'));
    if (value?.threadId !== threadId || !Array.isArray(value.items)) throw new Error(t('queue.error'));
    accept(value, epoch);
  }

  const queue = snapshot?.threadId === threadId ? snapshot : undefined;
  return { queue, mutate };
}

export type MessageQueueState = ReturnType<typeof useMessageQueue>;
