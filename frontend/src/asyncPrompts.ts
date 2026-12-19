import type { TurnRecord, ToolRequestUserInputResponse } from './types';

export function asyncPrompts(threadId: string, turns: TurnRecord[], dismissed: ReadonlySet<string>) {
  const turn = turns.at(-1);
  if (!turn || (turn.status !== 'inProgress' && turn.status !== 'completed')) return [];
  const lastUser = turn.items.map(i => i.type).lastIndexOf('userMessage');
  return turn.items.slice(lastUser + 1).flatMap(item => {
    const key = JSON.stringify(['async', threadId, turn.id, item.id]);
    if (item.type !== 'agentMessage' || item.delivery !== 'async' ||
        !Array.isArray(item.questions) || dismissed.has(key)) return [];
    const questions = item.questions.flatMap((q, index) => {
      if (!q || typeof q.title !== 'string' || !q.title.trim()) return [];
      const options = Array.isArray(q.options) ? q.options
        .filter(label => typeof label === 'string' && label.trim())
        .map(label => ({ label })) : [];
      return [{ id: String(index), question: q.title, options, isOther: true }];
    });
    return questions.length ? [{ key, id: item.id, method: 'agentMessage/async',
      params: { threadId, turnId: turn.id, questions } }] : [];
  });
}

export function formatAnswers(questions: {id: string; question: string}[], result: ToolRequestUserInputResponse) {
  return questions.flatMap(q => {
    const value = result.answers[q.id]?.answers[0];
    return value ? [q.question + '\n' + value] : [];
  }).join('\n\n');
}
