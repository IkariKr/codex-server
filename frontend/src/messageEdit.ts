import type { ThreadItem, TurnRecord, UserInputPart } from './types';

export function messageParts(item: ThreadItem) {
  const parts = item.content || [];
  const raw = parts.flatMap(p => p.type === 'text' ? [p.text] : []).join('\n');
  const files = raw.match(/(?:^|\n)\[attached file: [^\n]+\](?:\n\[attached file: [^\n]+\])*$/)?.[0] || '';
  const text = raw.slice(0, raw.length - files.length);
  const media = parts.filter(p => p.type !== 'text');
  const labels = media.map(p => p.type === 'localImage' ? p.path.split(/[\\/]/).pop() : 'image');
  for (const line of files.trim().split('\n').filter(Boolean)) {
    labels.push(line.slice(16, -1).split(/[\\/]/).pop());
  }
  return { text, labels, input(value: string): UserInputPart[] {
    return [...media, { type: 'text', text: [value.trim(), files.trim()].filter(Boolean).join('\n'), text_elements: [] }];
  }};
}

export function historyKey(turns: TurnRecord[]) {
  return JSON.stringify(turns.map(t => [t.id, t.status, t.items.filter(i => i.type === 'userMessage')
    .map(i => [i.id, i.content?.map(p => p.type === 'text' ? p.text : p.type === 'localImage' ? p.path : p.url)])]));
}

export function assertHistory(expected: TurnRecord[], actual?: TurnRecord[]) {
  if (!actual || actual.some(t => t.status === 'inProgress') || historyKey(expected) !== historyKey(actual)) {
    throw new Error('会话已变化或正在运行，请重新打开会话后再编辑。');
  }
}
