import { t as tr } from './i18n.ts';
import type { ThreadItem, TurnRecord, UserInputPart } from './types';

export function messageParts(item: ThreadItem) {
  const parts = item.content || [];
  const raw = parts.flatMap(p => p.type === 'text' ? [p.text] : []).join('\n');
  const files = raw.match(/(?:^|\n)\[attached file: [^\n]+\](?:\n\[attached file: [^\n]+\])*$/)?.[0] || '';
  const body = raw.slice(0, raw.length - files.length);
  const images = parts.flatMap((part, index) => {
    if (part.type === 'image') {
      const src = /^data:image\/(png|jpeg|webp|gif);base64,/i.test(part.url) ? part.url : '';
      return [{ src, name: tr('core.image') }];
    }
    if (part.type !== 'localImage') return [];
    const name = part.path.split(/[\\/]/).pop() || tr('core.image');
    const upload = part.path.replace(/\\/g, '/').match(/\/uploads\/([a-f0-9]{24})\/[^/]+$/i);
    const src = upload ? '/api/uploads/' + upload[1] + '/' + encodeURIComponent(name)
      : '/api/message-images/' + encodeURIComponent(item.id) + '/' + index;
    return [{ src, name }];
  });
  const prefix = images.length && /^\s*# Files mentioned by the user:\s*[\s\S]*?^## My request:[ \t]*\r?\n/m.exec(body);
  const header = prefix && prefix.index === 0 ? prefix[0] : '';
  const text = body.slice(header.length);
  const media = parts.filter(p => p.type !== 'text');
  const labels = media.map(p => p.type === 'skill' ? p.name : p.type === 'localImage' ? p.path.split(/[\\/]/).pop() : 'image');
  for (const line of files.trim().split('\n').filter(Boolean)) {
    labels.push(line.slice(16, -1).split(/[\\/]/).pop());
  }
  return { text, labels, images, fileLabels: labels.slice(media.length), input(value: string): UserInputPart[] {
    return [...media, { type: 'text', text: header + [value.trim(), files.trim()].filter(Boolean).join('\n'), text_elements: [] }];
  }};
}

export function historyKey(turns: TurnRecord[]) {
  return JSON.stringify(turns.map(t => [t.id, t.status, t.items.filter(i => i.type === 'userMessage')
    .map(i => [i.id, i.content?.map(p => p.type === 'text' ? p.text : p.type === 'image' ? p.url : p.path)])]));
}

export function assertHistory(expected: TurnRecord[], actual?: TurnRecord[]) {
  if (!actual || actual.some(t => t.status === 'inProgress') || historyKey(expected) !== historyKey(actual)) {
    throw new Error(tr('core.editError'));
  }
}
