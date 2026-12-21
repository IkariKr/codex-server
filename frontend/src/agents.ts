import { t } from './i18n.ts';
import type { ThreadItem, ThreadSummary, TurnRecord } from './types';

export const isAgent = (i: ThreadItem) => i.type === 'subAgentActivity' || i.type === 'collabAgentToolCall';
type State = 'started' | 'running' | 'interacted' | 'completed' | 'failed' | 'interrupted' | 'closed';
export type Activity = {
  key: string; id: string; state: State; time?: number; message?: string; name: string;
};
const terminal = new Set<State>(['completed', 'failed', 'interrupted', 'closed']);

export function agentGroup(items: ThreadItem[], threads: ThreadSummary[] = []) {
  const names = new Map<string,string>();
  const events: Activity[] = [];
  const unique = new Map(items.filter(isAgent).map(i => [i.id, i]));
  for (const item of unique.values()) {
    const native = item.type === 'subAgentActivity';
    const ids = new Set(native ? [item.agentThreadId] :
      [...(item.receiverThreadIds || []), ...Object.keys(item.agentsStates || {})]);
    if (!ids.size && item.status === 'failed') ids.add(item.id);
    for (const id of ids) {
      if (!id) continue;
      const path = item.agentPath?.split('/').filter(Boolean).at(-1);
      if (path) names.set(id, path);
      else if (!names.has(id)) names.set(id, item.agentNickname || threads.find(t => t.id === id)?.agentNickname || (id === item.id ? t('work.agent') : id.slice(-8)));
      const agent = item.agentsStates?.[id];
      const status = native ? item.kind : agent?.status;
      let state: State = 'running';
      if (item.status === 'failed' || status === 'errored' || status === 'notFound') state = 'failed';
      else if (status === 'interrupted' || item.status === 'interrupted' || item.tool === 'interruptAgent') state = 'interrupted';
      else if (status === 'completed') state = 'completed';
      else if (status === 'shutdown' || item.tool === 'closeAgent') state = 'closed';
      else if (status === 'started' || item.tool === 'spawnAgent' || item.tool === 'resumeAgent') state = 'started';
      else if (status === 'interacted' || ['sendInput','sendMessage','followupTask'].includes(item.tool || '')) state = 'interacted';
      events.push({ id, key: item.id + ':' + id, state, name: '',
        time: item.completedAtMs ?? item.startedAtMs ?? undefined,
        message: agent?.message || item.message || undefined });
    }
  }
  if (events.every(e => e.time != null)) events.sort((a,b) => a.time! - b.time!);
  const latest = new Map<string,Activity>();
  const rows: Activity[] = [];
  for (const event of events) {
    event.name = names.get(event.id)!;
    const prev = latest.get(event.id);
    if (prev && prev.state === event.state && event.state !== 'interacted' &&
        !(event.state === 'completed' && event.key.startsWith('subagent-completed-') &&
          prev.key.startsWith('subagent-completed-') && prev.key !== event.key)) {
      prev.message ||= event.message;
      continue;
    }
    if (prev && terminal.has(prev.state) && event.state === 'running') continue;
    latest.set(event.id,event);
    rows.push(event);
  }
  return { rows, agents: [...latest.values()] };
}

export function replyFor(turns: TurnRecord[], event: Activity) {
  const exact = event.key.match(/^subagent-completed-([0-9a-f-]{36}):/i)?.[1];
  const answers = turns.flatMap(turn => {
    if (exact && turn.id !== exact) return [];
    const items = [...turn.items].reverse();
    const answer = items.find(i => i.type === 'agentMessage' && i.phase === 'final_answer')
      ?? items.find(i => i.type === 'agentMessage' && !i.phase);
    if (turn.status !== 'completed' || !answer?.text) return [];
    const at = answer.completedAtMs ?? (turn.completedAt == null ? null : turn.completedAt * 1000);
    return [{at, text:answer.text}];
  });
  if (exact || event.time == null) return answers.length === 1 ? answers[0].text : undefined;
  const timed = answers.filter(a => a.at != null && a.at <= event.time! && event.time! - a.at < 5000);
  return timed.length === 1 ? timed[0].text : undefined;
}
