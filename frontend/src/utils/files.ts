import { hasAndroidFiles, exportAndroidFile } from '../androidShare.ts';
import { t } from '../i18n.ts';
import type { MouseEvent } from 'react';

export type FileTarget = { path: string; base?: string; line?: number; anchor?: string };
type DocumentInfo = {
  path: string; name: string; kind: 'text' | 'image' | 'download'; content?: string; size: number;
};
export function parseFileLink(href: string, base?: string): FileTarget | null {
  let value = href.trim();
  if (/^file:\/\/(?:localhost)?\//i.test(value)) value = value.replace(/^file:\/\/(?:localhost)?/i, '');
  else if (/^[a-z][\w+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return null;
  const hash = value.indexOf('#');
  let path: string, fragment: string;
  try {
    path = decodeURIComponent((hash < 0 ? value : value.slice(0, hash)).split('?')[0]);
    fragment = hash < 0 ? '' : decodeURIComponent(value.slice(hash + 1));
  } catch { return null; }
  path = path.replace(/\\/g, '/').replace(/^\/(?=[a-z]:\/)/i, '');
  if (path.startsWith('//') || /[\x00-\x1f]/.test(path) || (!path && !(fragment && base))) return null;
  const pos = /:(\d+)(?::\d+)?$/.exec(path);
  if (pos) path = path.slice(0, pos.index);
  const line = Number(/^L?(\d+)(?:C\d+)?(?:-L?\d+)?$/i.exec(fragment)?.[1] ?? pos?.[1]);
  const target: FileTarget = { path: path || base! };
  if (base && path) target.base = base;
  if (line > 0 && Number.isSafeInteger(line)) target.line = line;
  else if (fragment) target.anchor = fragment;
  return target;
}

const prefix = '#local-file=';
export function fileClick(event: MouseEvent, open: (target: FileTarget) => void, base?: string) {
  const link = event.target instanceof Element && event.target.closest('a');
  if (!link || event.defaultPrevented) return;
  const href = link.getAttribute('href') || '';
  if (!href.startsWith(prefix)) return;
  event.preventDefault();
  let target;
  try { target = parseFileLink(decodeURIComponent(href.slice(prefix.length)), base); }
  catch { return; }
  if (target) open(target);
}

async function request(action: 'read' | 'download', threadId: string, target: FileTarget) {
  const response = await fetch('/api/files/' + action, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ threadId, path: target.path, base: target.base }),
  });
  if (!response.ok) {
    const reason = await response.json().catch(() => null);
    if (response.status === 401) throw new Error(t('files.expired'));
    if (reason?.error === 'Invalid file request') throw new Error(t('core.invalidFile'));
    if (reason?.error === 'Unable to resolve thread workspace') throw new Error(t('core.workspace'));
    if (reason?.error === 'File unavailable or outside the permitted workspace') throw new Error(t('core.fileBlocked'));
    throw new Error(reason?.error || t('files.access'));
  }
  return response;
}

export async function readFile(threadId: string, target: FileTarget): Promise<DocumentInfo> {
  return (await request('read', threadId, target)).json();
}
export async function downloadFile(threadId: string, path: string) {
  return (await request('download', threadId, { path })).blob();
}
export async function saveFile(threadId: string, path: string, name: string) {
  if (hasAndroidFiles) return exportAndroidFile('save', threadId, path, name);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await downloadFile(threadId, path));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
