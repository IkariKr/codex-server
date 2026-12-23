import { t } from './i18n.ts';
import { isAgent } from './agents.ts';
import type { TurnRecord } from './types';

export function completedPlan(turns: TurnRecord[], expected?: string) {
  const turn = turns.at(-1);
  if (!turn || turn.id !== expected || turn.status !== 'completed') return '';
  return turn.items.filter(i => i.type === 'plan' && i.text?.trim()).at(-1)?.text || '';
}

export function collaboration(mode: 'default' | 'plan', model: string, effort: string) {
  return { mode, settings: { model, reasoning_effort: effort || null, developer_instructions: null } };
}

export function mergeFinalItems(live: TurnRecord['items'], final: TurnRecord['items'] = []) {
  if (!live.length) return final;
  const plan = final.filter(item => item.type === 'plan' && item.text?.trim()).at(-1);
  for (const item of final.filter(isAgent)) {
    live = live.some(i => i.id === item.id)
      ? live.map(i => i.id === item.id ? {...i, ...item} : i)
      : [...live, item];
  }
  if (!plan) return live;
  return live.some(item => item.id === plan.id)
    ? live.map(item => item.id === plan.id ? plan : item)
    : [...live, plan];
}

export const implementOption = '是，实施此计划';
export function planRequest(threadId: string, turnId: string, planContent: string) {
  const id = 'implement-plan:' + turnId;
  return {
    id, key: id, method: 'planImplementation',
    params: {
      threadId, turnId, planContent,
      questions: [{
        id: 'implementation', header: t('input.done'), question: t('input.ask'),
        options: [{ label: implementOption }, { label: '否，继续规划' }],
      }],
    },
  };
}
