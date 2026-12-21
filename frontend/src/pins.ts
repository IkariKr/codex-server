import type { CodexWSClient } from './api/client';
import type { ThreadSummary } from './types';
import { t } from './i18n.ts';

// Desktop reserves this section ID regardless of the language of the UI.
export const pinnedSection = '01984de2-8f74-7c91-a3b2-5c5e937cf318';
type Client = Pick<CodexWSClient, 'rpc'>;

export async function readPins(client: Client) {
  const threads = new Map<string,ThreadSummary>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const page: {data: ThreadSummary[]; nextCursor?: string | null} = await client.rpc('thread/list', {
      sectionId: pinnedSection, sortKey: 'section_position', modelProviders: [],
      useStateDbOnly: true, archived: false, limit: 100, cursor,
    });
    for (const thread of page.data) {
      if (thread.section?.id === pinnedSection) threads.set(thread.id,thread);
    }
    cursor = page.nextCursor ?? null;
    if (cursor && cursors.has(cursor)) throw new Error(t('core.stalled'));
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return [...threads.values()];
}

export async function changePin(client: Client, threadId: string, pin: boolean) {
  const current = await readPins(client);
  if (current.some(t => t.id === threadId) === pin) return;
  const {thread} = await client.rpc<{thread: ThreadSummary}>('thread/read', {threadId, includeTurns:false});
  if (thread.section && thread.section.id !== pinnedSection) throw new Error(t('core.inSection'));
  if (thread.section === undefined) throw new Error(t('core.pinSyncError'));
  await client.rpc('thread/section/move', {
    threadId, sectionId: pin ? pinnedSection : null,
    beforeThreadId: pin ? current[0]?.id ?? null : null,
  });
}
