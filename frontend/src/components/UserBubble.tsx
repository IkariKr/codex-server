import { useRef, useState } from 'react';
import { Check, Copy, Pencil } from 'lucide-react';
import type { ThreadItem, TurnRecord } from '../types';
import { messageParts } from '../messageEdit';

export interface Edit {
  threadId: string;
  turns: TurnRecord[];
  index: number;
  item: ThreadItem;
  value: string;
  busy?: boolean;
  rolledBack?: boolean;
  error?: string;
}

export interface EditControls {
  draft?: Edit;
  disabled: boolean;
  begin: (item: ThreadItem, turn: TurnRecord) => void;
  change: (edit?: Edit) => void;
  submit: () => void;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const field = document.createElement('textarea');
    const previous = document.activeElement;
    field.value = text;
    field.readOnly = true;
    field.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.append(field);
    try {
      field.select();
      field.setSelectionRange(0, text.length);
      if (!document.execCommand('copy')) throw new Error('copy');
    } finally {
      field.remove();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    }
  }
}

export function UserBubble({ item, turn, controls }: {
  item: ThreadItem; turn?: TurnRecord; controls?: EditControls;
}) {
  const [result, setResult] = useState('');
  const { text, labels } = messageParts(item);
  const first = turn?.items.find(i => i.type === 'userMessage') === item;
  const action = 'inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-slate-800 hover:text-white disabled:opacity-40';
  return (
    <div className="group/message flex flex-col items-end">
      <div className="max-w-[88%] rounded-2xl rounded-br-sm border border-sky-500/25 bg-sky-500/15 px-3.5 py-2.5 text-sm text-slate-100 sm:max-w-[78%]">
        <div className="whitespace-pre-wrap break-words">{text}</div>
        {labels.map((label, i) => <div key={i} className="break-all text-xs text-sky-300">{label}</div>)}
      </div>
      {(text || first) && <div className="flex items-center text-slate-400 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/message:opacity-100 focus-within:opacity-100">
        {result === 'error' && <span className="text-xs text-rose-300">复制失败，请长按选择</span>}
        {text && <button type="button" title="复制消息" aria-label="复制消息" className={action}
          onClick={async () => {
            try { await copyText(text); setResult('ok'); } catch { setResult('error'); }
            window.setTimeout(() => setResult(''), 1500);
          }}>{result === 'ok' ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}</button>}
        {first && controls && turn && <button type="button" title="编辑消息" aria-label="编辑消息"
          disabled={controls.disabled || !!controls.draft} className={action}
          onClick={() => controls.begin(item, turn)}><Pencil size={15} /></button>}
      </div>}
    </div>
  );
}

export function InlineEdit({ edit, controls }: { edit: Edit; controls: EditControls }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { text, labels } = messageParts(edit.item);
  const disabled = controls.disabled || edit.busy || !edit.value.trim() || (!edit.rolledBack && edit.value.trim() === text.trim());
  const later = edit.turns.length - edit.index - 1;
  const send = 'rounded-xl bg-sky-400 px-4 py-2 font-medium text-slate-950 disabled:opacity-40';
  return (
    <div className="ml-auto w-full rounded-2xl border border-sky-500/40 bg-[#102637] p-3 text-sm text-slate-100 sm:w-[85%]">
      <textarea autoFocus aria-label="编辑消息内容" rows={Math.min(10, Math.max(3, edit.value.split('\n').length))}
        className="w-full resize-y bg-transparent text-base outline-none" value={edit.value} disabled={edit.busy}
        onChange={e => controls.change({ ...edit, value: e.target.value })}
        onKeyDown={e => { if (e.key === 'Escape' && !edit.busy && !e.nativeEvent.isComposing) controls.change(); }} />
      {labels.map((label, i) => <div key={i} className="break-all text-xs text-sky-300">{label}</div>)}
      {edit.error && <p role="alert" className="my-2 text-rose-300">{edit.error}</p>}
      <div className="flex justify-end gap-2">
        <button className="px-3" disabled={edit.busy} onClick={() => controls.change()}>{edit.rolledBack ? '放弃草稿' : '取消'}</button>
        <button className={send} disabled={disabled} onClick={() => edit.rolledBack ? controls.submit() : dialog.current?.showModal()}>
          {edit.busy ? '处理中...' : edit.rolledBack ? '重试发送' : '发送'}
        </button>
      </div>
      <dialog ref={dialog} aria-label="确认编辑并重新发送" className="m-auto w-[90%] max-w-md rounded-2xl border border-slate-700 bg-[#111827] p-5 text-slate-100 backdrop:bg-black/70">
        <h3 className="text-base font-semibold">确认编辑并重新发送？</h3>
        <p className="my-3">将移除当前轮次{later ? '及后续 ' + later + ' 轮对话' : '的对话'}，并根据修改后的消息重新生成回复。</p>
        <p className="mb-5 text-amber-200">已执行的命令和文件修改将保留。</p>
        <div className="flex justify-end gap-2">
          <button className="px-3" onClick={() => dialog.current?.close()}>取消</button>
          <button className={send} disabled={disabled} onClick={() => { dialog.current?.close(); controls.submit(); }}>确认并发送</button>
        </div>
      </dialog>
    </div>
  );
}
