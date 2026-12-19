import type { TurnRecord } from './types';

const tools = new Set(['commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'webSearch', 'reasoning']);

export function workItems(turn: TurnRecord) {
  if (!turn.items.some(item => tools.has(item.type))) return [];
  return turn.items.filter(item => tools.has(item.type) ||
    (turn.status !== 'inProgress' && item.type === 'agentMessage' &&
      item.phase === 'commentary' && item.delivery !== 'async' && !item.questions?.length));
}

export function workLabel(turn: TurnRecord, now: number) {
  const running = turn.status === 'inProgress';
  const end = running ? now / 1000 : turn.completedAt;
  const ms = (!running ? turn.durationMs : null) ??
    (turn.startedAt != null && end != null ? (end - turn.startedAt) * 1000 : null);
  if (ms == null || ms < 0) return '执行过程';
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const duration = minutes ? minutes + '分' + seconds % 60 + '秒' : seconds + '秒';
  return (running ? '已用时 ' : '用时 ') + duration;
}
