import { useState } from 'react';
import { Quote, X } from 'lucide-react';
import { t } from '../i18n';

export function withQuotes(quotes: string[], body: string) {
  return [...quotes.map(text => text.replace(/^/gm, '> ')), body].filter(Boolean).join('\n\n');
}

function QuoteRow({ text, remove }: { text: string; remove: () => void }) {
  const [expanded, setExpanded] = useState(false);
  return <div className="flex min-w-0 items-start gap-1">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
      className="flex min-w-0 flex-1 items-start gap-1.5 py-1 text-left text-sm leading-6 font-medium"
      style={{ color: 'var(--theme-accent)' }}>
      <Quote className="mt-1 shrink-0 rotate-180" size={15} fill="currentColor" strokeWidth={0} />
      <span className={expanded ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'truncate'}>{text}</span>
    </button>
    <button type="button" aria-label={t('input.removeQuote')} onClick={remove}
      className="grid size-8 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-700/20"><X size={15}/></button>
  </div>;
}

export function QuotePreview({ quotes, onChange }: { quotes: string[]; onChange: (next: string[]) => void }) {
  if (!quotes.length) return null;
  return <div className="mx-2 max-h-[min(18dvh,8rem)] min-w-0 overflow-y-auto overscroll-contain">
    {quotes.map((text,i) => <QuoteRow key={i} text={text} remove={() => onChange(quotes.filter((_,j) => i !== j))} />)}
  </div>;
}
