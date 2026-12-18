import DOMPurify from 'dompurify';
import { marked } from 'marked';

marked.setOptions({
  breaks: true,
  gfm: true,
});

export function renderSafeMarkdown(text: string): string {
  const html = marked.parse(text || '', { async: false });
  return DOMPurify.sanitize(typeof html === 'string' ? html : '', {
    FORBID_TAGS: ['img', 'video', 'audio', 'source', 'iframe', 'object', 'embed'],
  });
}

export function normalizeCwdKey(cwd: string): string {
  const trimmed = (cwd || '').trim().replace(/^\\\\\?\\/, '');
  // Normalize Windows drive letter casing so D:\ and d:\ merge cleanly in the UI.
  if (/^[a-zA-Z]:/.test(trimmed)) {
    return trimmed[0].toUpperCase() + trimmed.slice(1).replace(/[\\/]+$/, '');
  }
  return trimmed.replace(/\/+$/, '') || '/';
}

export function folderLabel(cwd: string): string {
  const clean = normalizeCwdKey(cwd);
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : clean;
}

export function formatRelativeTime(unixSeconds: number): string {
  if (!unixSeconds) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSeconds);
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}
