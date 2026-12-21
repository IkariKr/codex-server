import { useRef, useState } from 'react';
import { Archive, ArchiveRestore, ChevronLeft, ChevronRight, Copy, EllipsisVertical, GitFork, Mail, MailOpen, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { copyText } from '../utils/clipboard';
import { messageParts } from '../messageEdit';
import type { ThreadSummary, TurnRecord } from '../types';

type Page = 'main' | 'rename' | 'delete' | 'copy' | 'fork';
interface Props {
  thread: ThreadSummary;
  turns: TurnRecord[];
  archived: boolean;
  pinned: boolean;
  unread: boolean;
  connected: boolean;
  running: boolean;
  pin: () => void;
  rename: (name:string) => Promise<void>;
  remove: () => Promise<void>;
  mark: () => Promise<void>;
  archive: () => Promise<void>;
  fork: () => Promise<void>;
}

export function ThreadMenu(p: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<Page>('main');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast,setToast] = useState('');
  const title = (p.thread.name || p.thread.preview || '未命名会话').replace(/\s+/g,' ').trim();
  const go = (next: Page) => { setError(''); setPage(next); };
  const close = () => { if (!busy) dialog.current?.close(); };
  async function run(action: () => Promise<void>, success = '') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      dialog.current?.close();
      if (success) {
        setToast(success);
        window.setTimeout(() => setToast(''),1800);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试');
    } finally { setBusy(false); }
  }
  const row = 'flex w-full items-center gap-4 rounded-xl px-3 py-3.5 text-left text-base hover:bg-white/5 active:bg-white/10 disabled:opacity-40';
  const confirm = 'rounded-full px-5 py-2.5 font-medium disabled:opacity-40';
  const back = () => page === 'main' ? close() : go('main');
  const touch = useRef(0);
  return <>
    <button type="button" aria-label="会话操作" aria-haspopup="dialog"
      className="flex size-11 items-center justify-center rounded-full text-white hover:bg-white/10"
      onClick={() => { go('main'); setName(title); dialog.current?.showModal(); }}>
      <EllipsisVertical size={19} className="translate-x-1" />
    </button>
    {toast && <span role="status" className="fixed inset-x-0 top-16 z-50 mx-auto w-fit rounded-full bg-slate-700 px-4 py-2 text-sm">{toast}</span>}
    <dialog ref={dialog} aria-label="会话操作" onCancel={e=>{e.preventDefault();back();}}
      onClick={e=>{if(e.target===e.currentTarget)close();}}
      className="fixed inset-x-0 top-auto bottom-0 mx-auto mb-0 w-full max-w-lg overflow-hidden rounded-t-3xl border border-slate-800 bg-[#0d131f] text-slate-100 backdrop:bg-black/60 sm:mb-4 sm:rounded-3xl">
      <div className="max-h-[88dvh] overflow-y-auto overscroll-contain px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button aria-label="关闭菜单" className="flex h-8 w-full touch-none items-center justify-center" onClick={close}
          onPointerDown={e=>{touch.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId);}}
          onPointerUp={e=>{if(e.clientY-touch.current>45)close();}}>
          <span className="h-1 w-10 rounded-full bg-slate-600"/>
        </button>
        <fieldset disabled={busy}>
          {page !== 'main' && <button className="flex items-center gap-1 p-2 text-sm text-slate-400" onClick={back}><ChevronLeft size={16}/>返回</button>}
          {page === 'main' && <>
            <button className={row} disabled={!p.connected} onClick={()=>go('rename')}><Pencil size={19}/>重命名</button>
            <button className={row+' text-rose-400'} disabled={!p.connected || p.running} onClick={()=>go('delete')}><Trash2 size={19}/>删除</button>
            <button className={row} onClick={()=>{p.pin();close();}}>{p.pinned?<PinOff size={19}/>:<Pin size={19}/>}{p.pinned?'取消置顶':'置顶'}</button>
            <button className={row} disabled={!p.connected} onClick={()=>void run(p.mark)}>{p.unread?<MailOpen size={19}/>:<Mail size={19}/>}{p.unread?'标为已读':'标为未读'}</button>
            <button className={row} disabled={!p.connected || p.running} onClick={()=>void run(p.archive)}>{p.archived?<ArchiveRestore size={19}/>:<Archive size={19}/>}{p.archived?'取消归档':'归档'}</button>
            <hr className="my-2 border-slate-800"/>
            <button className={row} onClick={()=>go('copy')}><Copy size={19}/>复制<ChevronRight size={17} className="ml-auto"/></button>
            <button className={row} disabled={!p.connected} onClick={()=>go('fork')}><GitFork size={19}/>分叉<ChevronRight size={17} className="ml-auto"/></button>
          </>}
          {page==='copy' && [['复制标题',title],['复制会话 ID',p.thread.id],['复制工作目录',p.thread.cwd],['复制对话内容','']].map(([label,value])=>
            <button key={label} className={row} onClick={()=>void run(async()=>{
              const text=value || p.turns.flatMap(t=>t.items.flatMap(i=>i.type==='userMessage' ? ['我：'+messageParts(i).text] :
                i.type==='agentMessage' && i.phase!=='commentary' && i.text ? ['Codex：'+i.text] : [])).join('\n\n');
              if(!text)throw new Error('暂无可复制的内容');
              await copyText(text);
            },'已复制')}>{label}</button>)}
          {page==='rename' && <form className="space-y-4 px-2" onSubmit={e=>{e.preventDefault();if(name.trim() && name.trim()!==title)void run(()=>p.rename(name.trim()));}}>
            <h2>重命名会话</h2>
            <input aria-label="会话名称" className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3" value={name} onChange={e=>setName(e.target.value)}/>
            <div className="flex justify-end gap-2"><button type="button" onClick={close} className={confirm}>取消</button><button disabled={!name.trim()||name.trim()===title} className={confirm+' bg-sky-400 text-slate-950'}>保存</button></div>
          </form>}
          {(page==='delete'||page==='fork') && <div className="space-y-4 px-2">
            <h2 className="break-words">{page==='delete'?'删除':'分叉'}「{title}」？</h2>
            <p className="text-sm text-slate-400">{page==='delete'?'将删除此会话及其历史消息，无法撤销。':'基于当前对话创建并打开新会话，保留原会话。'}</p>
            <div className="flex justify-end gap-2"><button onClick={close} className={confirm}>取消</button>
              {page==='delete'?<button disabled={!p.connected||p.running} className={confirm+' bg-rose-600'} onClick={()=>void run(p.remove)}>确认删除</button>:
              <button disabled={!p.connected} className={confirm+' bg-sky-400 text-slate-950'} onClick={()=>void run(p.fork)}>创建分叉</button>}</div>
          </div>}
        </fieldset>
        {busy && <p role="status" className="p-2 text-xs">处理中…</p>}
        {error && <p role="alert" className="break-words p-2 text-sm text-rose-400">{error}</p>}
      </div>
    </dialog>
  </>;
}
