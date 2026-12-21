import { t as tr } from '../i18n.ts';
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
  pin: () => Promise<void>;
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
  const title = (p.thread.name || p.thread.preview || tr('core.unnamed')).replace(/\s+/g,' ').trim();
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
      setError(e instanceof Error ? e.message : tr('core.failed'));
    } finally { setBusy(false); }
  }
  const row = 'flex w-full items-center gap-4 rounded-xl px-3 py-3.5 text-left text-base hover:bg-white/5 active:bg-white/10 disabled:opacity-40';
  const confirm = 'rounded-full px-5 py-2.5 font-medium disabled:opacity-40';
  const back = () => page === 'main' ? close() : go('main');
  const touch = useRef(0);
  return <>
    <button type="button" aria-label={tr('core.actions')} aria-haspopup="dialog"
      className="flex size-11 items-center justify-center rounded-full text-white hover:bg-white/10"
      onClick={() => { go('main'); setName(title); dialog.current?.showModal(); }}>
      <EllipsisVertical size={19} className="translate-x-1" />
    </button>
    {toast && <span role="status" className="fixed inset-x-0 top-16 z-50 mx-auto w-fit rounded-full bg-slate-700 px-4 py-2 text-sm">{toast}</span>}
    <dialog ref={dialog} aria-label={tr('core.actions')} onCancel={e=>{e.preventDefault();back();}}
      onClick={e=>{if(e.target===e.currentTarget)close();}}
      className="fixed inset-x-0 top-auto bottom-0 mx-auto mb-0 w-full max-w-lg overflow-hidden rounded-t-3xl border border-slate-800 bg-[#0d131f] text-slate-100 backdrop:bg-black/60 sm:mb-4 sm:rounded-3xl">
      <div className="max-h-[88dvh] overflow-y-auto overscroll-contain px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button aria-label={tr('core.close')} className="flex h-8 w-full touch-none items-center justify-center" onClick={close}
          onPointerDown={e=>{touch.current=e.clientY;e.currentTarget.setPointerCapture(e.pointerId);}}
          onPointerUp={e=>{if(e.clientY-touch.current>45)close();}}>
          <span className="h-1 w-10 rounded-full bg-slate-600"/>
        </button>
        <fieldset disabled={busy}>
          {page !== 'main' && <button className="flex items-center gap-1 p-2 text-sm text-slate-400" onClick={back}><ChevronLeft size={16}/>{tr('core.back')}</button>}
          {page === 'main' && <>
            <button className={row} disabled={!p.connected} onClick={()=>go('rename')}><Pencil size={19}/>{tr('core.rename')}</button>
            <button className={row+' text-rose-400'} disabled={!p.connected || p.running} onClick={()=>go('delete')}><Trash2 size={19}/>{tr('core.delete')}</button>
            <button className={row} disabled={!p.connected || p.archived} onClick={()=>void run(p.pin)}>{p.pinned?<PinOff size={19}/>:<Pin size={19}/>}{p.pinned?tr('core.unpin'):tr('core.pin')}</button>
            <button className={row} disabled={!p.connected} onClick={()=>void run(p.mark)}>{p.unread?<MailOpen size={19}/>:<Mail size={19}/>}{p.unread?tr('core.read'):tr('core.unread')}</button>
            <button className={row} disabled={!p.connected || p.running} onClick={()=>void run(p.archive)}>{p.archived?<ArchiveRestore size={19}/>:<Archive size={19}/>}{p.archived?tr('core.restore'):tr('core.archive')}</button>
            <hr className="my-2 border-slate-800"/>
            <button className={row} onClick={()=>go('copy')}><Copy size={19}/>{tr('core.copy')}<ChevronRight size={17} className="ml-auto"/></button>
            <button className={row} disabled={!p.connected} onClick={()=>go('fork')}><GitFork size={19}/>{tr('core.fork')}<ChevronRight size={17} className="ml-auto"/></button>
          </>}
          {page==='copy' && [[tr('core.copyTitle'),title],[tr('core.copyId'),p.thread.id],[tr('core.copyDir'),p.thread.cwd],[tr('core.copyChat'),'']].map(([label,value])=>
            <button key={label} className={row} onClick={()=>void run(async()=>{
              const text=value || p.turns.flatMap(t=>t.items.flatMap(i=>i.type==='userMessage' ? [tr('core.me')+messageParts(i).text] :
                i.type==='agentMessage' && i.phase!=='commentary' && i.text ? [tr('core.bot')+i.text] : [])).join('\n\n');
              if(!text)throw new Error(tr('core.emptyCopy'));
              await copyText(text);
            },tr('core.copied'))}>{label}</button>)}
          {page==='rename' && <form className="space-y-4 px-2" onSubmit={e=>{e.preventDefault();if(name.trim() && name.trim()!==title)void run(()=>p.rename(name.trim()));}}>
            <h2>{tr('core.renameChat')}</h2>
            <input aria-label={tr('core.chatName')} className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3" value={name} onChange={e=>setName(e.target.value)}/>
            <div className="flex justify-end gap-2"><button type="button" onClick={close} className={confirm}>{tr('core.cancel')}</button><button disabled={!name.trim()||name.trim()===title} className={confirm+' bg-sky-400 text-slate-950'}>{tr('core.save')}</button></div>
          </form>}
          {(page==='delete'||page==='fork') && <div className="space-y-4 px-2">
            <h2 className="break-words">{tr(page === 'delete' ? 'core.deleteQuestion' : 'core.forkQuestion', {title})}</h2>
            <p className="text-sm text-slate-400">{page==='delete'?tr('core.deleteHint'):tr('core.forkHint')}</p>
            <div className="flex justify-end gap-2"><button onClick={close} className={confirm}>{tr('core.cancel')}</button>
              {page==='delete'?<button disabled={!p.connected||p.running} className={confirm+' bg-rose-600'} onClick={()=>void run(p.remove)}>{tr('core.confirm')}</button>:
              <button disabled={!p.connected} className={confirm+' bg-sky-400 text-slate-950'} onClick={()=>void run(p.fork)}>{tr('core.createFork')}</button>}</div>
          </div>}
        </fieldset>
        {busy && <p role="status" className="p-2 text-xs">{tr('core.busy')}</p>}
        {error && <p role="alert" className="break-words p-2 text-sm text-rose-400">{error}</p>}
      </div>
    </dialog>
  </>;
}
