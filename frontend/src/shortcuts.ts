import { t } from './i18n.ts';
export type Skill = { name: string; path: string; enabled: boolean; description: string;
  interface?: { displayName?: string; shortDescription?: string } };
export type Choice = { key: string; title: string; hint: string; skill?: Skill };

const planAliases = ['计划', '計畫'];
const commands = (): (Choice & { aliases: string[] })[] => [
  { key: 'compact', aliases: ['压缩', '壓縮'], title: t('input.compact'), hint: t('input.compactHint') },
  { key: 'goal', aliases: ['目标', '目標'], title: t('input.goal'), hint: t('input.goalHint') },
  { key: 'plan', aliases: planAliases, title: t('input.plan'), hint: t('input.planHint') },
  { key: 'skills', aliases: ['技能'], title: t('input.skills'), hint: t('input.skillsHint') },
];

export function shortcut(text: string, caret: number) {
  const filter = text.slice(0, caret).match(/^\s*\/(?:skills?|技能)\s+([^\s/@]*)$/i);
  if (filter) return { start: 0, end: caret, query: filter[1].toLowerCase(), command: false, mention: false };
  const match = text.slice(0, caret).match(/(?:^|[\s，。！？、（])([/@])([^\s/@]*)$/u);
  if (!match) return null;
  const start = caret - match[2].length - 1;
  return { start, end: caret, query: match[2].toLowerCase(), mention: match[1] === '@' && start === 0, command: match[1] === '/' && !text.slice(0,start).trim() };
}

export function choices(token: NonNullable<ReturnType<typeof shortcut>>, skills: Skill[]) {
  const q = token.query;
  const builtins = commands().filter(c => (token.command || (token.mention && c.key === 'goal')) &&
    (c.key.startsWith(q) || c.aliases.some(a => a.startsWith(q))));
  const matches = skills.filter(s => s.enabled && s.name && s.path).map(skill => {
    const title = skill.name === 'plan:plan' ? t('input.plan') : skill.interface?.displayName || skill.name;
    const hint = skill.interface?.shortDescription || skill.description || '';
    const name = skill.name.toLowerCase();
    const score = (!q && name === 'plan:plan') || (name === 'plan:plan' && planAliases.some(a => q && a.startsWith(q))) || name === q || title.toLowerCase() === q ? 0 : name.startsWith(q) ? 1 :
      (name + ' ' + title).toLowerCase().includes(q) ? 2 : hint.toLowerCase().includes(q) ? 3 : 4;
    return { key: skill.path, title, hint, skill, score };
  }).filter(s => s.score < 4).sort((a,b) => a.score - b.score);
  return [...builtins, ...matches];
}

export function parseCommand(text: string) {
  const m = text.match(/^\/(compact|压缩|壓縮|goal|目标|目標|plan|计划|計畫|skills?|技能)(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  const name = m[1].toLowerCase();
  return { key: commands().find(c => c.key === name || c.aliases.includes(name))?.key || 'skills', arg: m[2]?.trim() || '' };
}

export function referencedSkills(text: string, selected: Skill[]) {
  const tokens = new Set(text.split(/[\s，。！？、（）]+/u));
  return selected.filter(s => tokens.has('$' + s.name)).map(({ name, path }) => ({type: 'skill' as const, name, path}));
}
