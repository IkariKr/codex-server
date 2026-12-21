import { t } from './i18n.ts';
import type { TurnRecord } from './types';

const tools = new Set(['subAgentActivity', 'collabAgentToolCall', 'commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'webSearch', 'reasoning']);

export function workItems(turn: TurnRecord) {
  if (!turn.items.some(item => tools.has(item.type))) return [];
  return turn.items.filter(item => tools.has(item.type) ||
    (turn.status !== 'inProgress' && item.type === 'agentMessage' &&
      item.phase === 'commentary' && item.delivery !== 'async' && !item.questions?.length));
}

export function workLabel(turn: TurnRecord, now: number, firstSeen = now) {
  const running = turn.status === 'inProgress';
  const start = turn.startedAt != null ? turn.startedAt * 1000 : turn.observedAtMs;
  const ms = running
    ? Math.max(0, now - Math.min(start ?? firstSeen, turn.observedAtMs ?? firstSeen))
    : turn.durationMs ?? (start != null && turn.completedAt != null ? turn.completedAt * 1000 - start : null);
  if (ms == null || ms < 0) return t('work.details');
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const duration = minutes
    ? t('work.minutes', { minutes, seconds: seconds % 60 })
    : t('work.seconds', { seconds });
  return t(running ? 'work.elapsed' : 'work.duration', { duration });
}
