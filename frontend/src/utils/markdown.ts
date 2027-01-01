import { t } from '../i18n.ts';
import DOMPurify from 'dompurify';
import { codeBlock, tableToMarkdown, wrapTableHtml } from './codeBlock';
import { Marked, Renderer } from 'marked';
import { parseFileLink } from './files';

function createParser() {
  return new Marked({
    breaks: true,
    gfm: true,
    tokenizer: {
      link(src) {
        // Allow spaces in generated file destinations without modifying code blocks.
        const match = /^\[([^\]\n]+)\]\(([^<>\n()]+)\)/.exec(src);
        if (!match || !/[ \\]/.test(match[2]) || /["']$/.test(match[2]) || !parseFileLink(match[2])) return false;
        return { type: 'link', raw: match[0], href: match[2], text: match[1],
          tokens: this.lexer.inlineTokens(match[1]) };
      },
    },
    renderer: {
      code: codeBlock,
      table(token) {
        return wrapTableHtml(Renderer.prototype.table.call(this, token), tableToMarkdown(token));
      },
      link(token) {
        if (!token.href.startsWith('#') && !parseFileLink(token.href)) return false;
        return '<a href="#local-file=' + encodeURIComponent(token.href.replace(/[\uD800-\uDFFF]/gu, '\uFFFD')) + '">' +
          this.parser.parseInline(token.tokens) + '</a>';
      },
    },
  });
}

const markdown = createParser();
// Code and HTML pasted into prompts must stay visible. Never fetch inline images.
function literal(raw: string) {
  return raw.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
const userMarkdown = createParser().use({
  extensions: [{
    name: 'inlineQuote', level: 'inline',
    start(src) { return src.indexOf('「'); },
    tokenizer(src) {
      if (!src.startsWith('「')) return;
      let depth = 0;
      for (let i = 0; i < src.length; i++) {
        if (src[i] === '「') depth++;
        if (src[i] === '」' && --depth === 0) return {type:'inlineQuote', raw:src.slice(0, i + 1)};
      }
    },
    renderer(token) {
      return '<button type="button" class="sent-quote">' + literal(token.raw) + '</button>';
    },
  }],
  renderer: {
    html: token => literal(token.raw),
    image: token => literal(token.raw),
  },
});

// DOT has no workspace file viewer or inline quote actions. Preserve pasted markup
// as text and only make external web links interactive.
const dotMarkdown = createParser().use({
  renderer: {
    html: token => literal(token.raw),
    image: token => literal(token.raw),
    link(token) {
      if (/^https?:\/\//i.test(token.href)) return false;
      return this.parser.parseInline(token.tokens);
    },
  },
});

export function renderSafeMarkdown(text: string, source: 'user' | 'assistant' | 'dot' = 'assistant'): string {
  const parser = source === 'user' ? userMarkdown : source === 'dot' ? dotMarkdown : markdown;
  const html = parser.parse(text || '', { async: false });
  return DOMPurify.sanitize(typeof html === 'string' ? html : '', {
    FORBID_ATTR: ['style'],
    FORBID_TAGS: ['style', 'link', 'img', 'video', 'audio', 'source', 'iframe', 'object', 'embed'],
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
  if (diff < 60) return t('files.s', { n: diff });
  if (diff < 3600) return t('files.m', { n: Math.floor(diff / 60) });
  if (diff < 86400) return t('files.h', { n: Math.floor(diff / 3600) });
  return t('files.d', { n: Math.floor(diff / 86400) });
}
