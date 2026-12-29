import core from './locales/core.ts';
import files from './locales/files.ts';
import input from './locales/input.ts';
import tasks from './locales/tasks.ts';
import work from './locales/work.ts';

export const messages = { ...core, ...files, ...tasks, ...input, ...work } satisfies Record<string, readonly [string,string,string]>;
const languages = ['zh-CN','zh-TW','en'] as const;
export type Locale = typeof languages[number];

export function resolveLocale(preferences: readonly string[]): Locale {
  for (const tag of preferences) {
    try {
      const lang = new Intl.Locale(tag.replaceAll('_', '-'));
      if (lang.language === 'zh') return lang.maximize().script === 'Hant' ? 'zh-TW' : 'zh-CN';
      if (lang.language === 'en') return 'en';
    } catch { /* Ignore malformed preference entries. */ }
  }
  return 'en';
}

function preferredLocale(): Locale | undefined {
  try {
    const value = JSON.parse(localStorage.getItem('codex-server.preferences.v1') || '{}').language
    return languages.find(lang => lang === value)
  } catch { return undefined }
}

export const locale = typeof window === 'undefined' ? 'zh-CN' :
  preferredLocale() ?? resolveLocale(navigator.languages?.length ? navigator.languages : [navigator.language]);

export function translate(language: Locale, key: keyof typeof messages, values: Record<string, unknown> = {}) {
  return messages[key][languages.indexOf(language)].replace(/\{(\w+)\}/g,
    (token, name) => Object.hasOwn(values, name) ? String(values[name]) : token);
}

export const t = translate.bind(null, locale);
