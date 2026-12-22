import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {ArrowDown,ArrowUp,ChevronRight,EllipsisVertical,X} from 'lucide-react'
import {t} from '../i18n'
import {useDot} from './useDot'
import {linkedTasks,joinPages} from '../dotMessages'
import {DotAutomations} from './DotAutomations'
import './dot.css'

function Cloud(){
 return <svg aria-hidden="true" viewBox="0 0 40 40" width="100%" height="100%">
 <path fill="currentColor" d="M9 8C11 2 19 0 24 5C32 3 38 10 36 17C42 23 38 32 31 33C27 40 19 41 14 36C6 37 2 31 4 25C-2 19 1 11 9 8"/>
 <g fill="#121212"><ellipse cx="16" cy="20" rx="1.8" ry="2.9"/><ellipse cx="24" cy="20" rx="1.8" ry="2.9"/></g></svg>
}
type Profile={name:string,alias:string,photo:string,color:string}
const defaults:Profile={name:'',alias:'',photo:'',color:'#f0f2ff'}
function Face({profile:p}:{profile:Profile}){
 return p.photo?<img alt="" className="w-full aspect-square rounded-full object-cover" src={p.photo}/>:<Cloud/>
}
async function thumbnail(file:File){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12*1024*1024)throw Error()
 const image=await createImageBitmap(file)
 const size=Math.min(image.width,image.height)
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=192
 canvas.getContext('2d')!.drawImage(image,(image.width-size)/2,(image.height-size)/2,size,size,0,0,192,192)
 image.close()
 return canvas.toDataURL('image/webp',.9)
}
export function DotEntry(){
 const [profile,save]=useState<Profile>(()=>{
   try{return {...defaults,color:localStorage.getItem('dot.color')||defaults.color,...JSON.parse(localStorage.getItem('dot.profile')||'{}')}}catch{return defaults}
 })
 useEffect(()=>{try{localStorage.setItem('dot.profile',JSON.stringify(profile))}catch{/* session only */}},[profile])
 const [open,setOpen]=useState(false)
 const d=useDot()
 const [unread,mark]=useState(false)
 const last=useRef<string|null>(null)
 useEffect(()=>{
   const view=d.view
   if(open||!view)mark(false)
   if(!view){last.current=null;return}
   if(view.History){
     if(!open&&d.connected&&!d.searching)d.latest()
     return
   }
   const tail=view.Messages?.at(-1)
   const key=JSON.stringify([view.Name,tail])
   if(!open&&tail?.Role==='dot'&&last.current!==null&&last.current!==key)mark(true)
   last.current=key
 },[open,d.view,d.connected,d.searching])
 return <>
 <button className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-sm font-medium text-white hover:bg-white/5" onClick={()=>setOpen(true)}>
 <span className="size-6 shrink-0" style={{color:profile.color}}><Face profile={profile}/></span><span className="truncate">{profile.alias.trim()||profile.name||t('dot.title')}</span>{unread&&<span role="status" aria-label={t('dot.unread')} className="size-2 shrink-0 rounded-full bg-sky-400"/>}<ChevronRight className="ml-auto text-slate-500" size={16}/></button>
 {createPortal(<Workspace d={d} profile={profile} save={save} open={open} close={()=>setOpen(false)}/>,document.body)}
 </>
}

function Workspace({d,open,close,profile,save}:{d:ReturnType<typeof useDot>,open:boolean,close:()=>void,profile:Profile,save:(p:Profile)=>void}){

 const dialog=useRef<HTMLDialogElement>(null)
 const list=useRef<HTMLDivElement>(null)
 const field=useRef<HTMLTextAreaElement>(null)
 const [panel,show]=useState<'tasks'|'browser'|null>(null)
 const [sort,byStatus]=useState(false)
 const colors=['#f0f2ff','#9edaff','#f9b8cc','#a6edcc','#fbd188']
 const {color}=profile
 const [photoError,setPhotoError]=useState(false)
 const [menu,toggle]=useState(false)
 const [draft,edit]=useState('')
 const [away,setAway]=useState(false)
 const pinned=useRef(true)
 const height=useRef(0)
 const scroll=useRef(0)
 const view=d.view
 const name=profile.alias.trim()||view?.Name||profile.name||'dot'
 useEffect(()=>{
  if(view?.Name&&profile.name!==view.Name)save({...profile.name?defaults:profile,name:view.Name})
 },[view?.Name,profile,save])
 const messages=view?.Messages??[]
 const invalid=draft.trim().startsWith('/')||new TextEncoder().encode(draft).length>8000||/[\x00-\x09\x0b-\x1f\x7f]/.test(draft)
 useLayoutEffect(()=>{
  const el=dialog.current!
  if(!open){el.close();show(null);toggle(false);return}
  el.showModal()
  const viewport=window.visualViewport
  function resize(){
    el.style.height=(viewport?.height??window.innerHeight)+'px'
    el.style.top=(viewport?.offsetTop??0)+'px'
    if(list.current&&pinned.current)list.current.scrollTop=list.current.scrollHeight
  }
  resize()
  viewport?.addEventListener('resize',resize)
  viewport?.addEventListener('scroll',resize)
  return ()=>{viewport?.removeEventListener('resize',resize);viewport?.removeEventListener('scroll',resize)}
 },[open])
 useLayoutEffect(()=>{
  if(!open||!field.current)return
  field.current.style.height='auto'
  field.current.style.height=field.current.scrollHeight+'px'
 },[draft,open,view?.History])
 useLayoutEffect(()=>{
   const el=list.current
   if(!open||!el)return
   if(pinned.current)el.scrollTop=el.scrollHeight
   else if(view?.History)el.scrollTop=scroll.current+Math.max(0,el.scrollHeight-height.current)
   else el.scrollTop=scroll.current
   height.current=el.scrollHeight
   scroll.current=el.scrollTop
 },[view,d.pending,d.waiting,open,draft])
 function bottom(){
  pinned.current=true;setAway(false)
  if(view?.History)d.latest()
  if(list.current)list.current.scrollTop=list.current.scrollHeight
 }
 function submit(){
  if(!invalid&&d.send(draft.trim())){edit('');bottom()}
 }
 return <dialog ref={dialog} aria-label={t('dot.title')} className="dot-room" onCancel={e=>{e.preventDefault();if(menu)toggle(false);else if(panel)show(null);else close()}}>
 <header>
 <button data-testid="dot-close" aria-label={t('core.back')} onClick={close}><X size={21}/></button>
 <button data-testid="dot-avatar" className="dot-face" style={{color}} onClick={()=>show("tasks")} aria-expanded={!!panel}><Face profile={profile}/><span>{name}</span></button>
 <button aria-label={t('dot.more')} onClick={()=>toggle(!menu)}><EllipsisVertical size={20}/></button>
 </header>
 {menu&&<div className="dot-shade" onClick={()=>toggle(false)}><div className="dot-menu">
  <button onClick={()=>show('tasks')}>{t('dot.automations')}</button>
 <button onClick={()=>show('browser')}>{t('dot.browser')}</button>
 <button disabled={!view||!!d.pending} onClick={()=>{pinned.current=false;d.history()}}>{t('dot.history')}</button>
 <button disabled={!!draft} onClick={()=>{bottom();edit(t('dot.query'));field.current?.focus()}}>{t('dot.tasks')}</button>
 </div></div>}
 {panel&&<section className="dot-panel">
 <div><button className="dot-return" aria-label={t('core.back')} onClick={()=>show(null)}><X size={21}/></button>
 <div style={{width:70,color,margin:'auto'}}><Face profile={profile}/></div>
 <h2 className="break-all">{name}</h2>
 {panel==='tasks'?<>
 <details><summary>{t('dot.personal')}</summary>
 <input className="my-3 w-full rounded-xl bg-white/10 p-3" aria-label={t('dot.personal')} maxLength={32} value={profile.alias} placeholder={view?.Name} onChange={e=>save({...profile,alias:e.target.value})}/>
 <div className="flex justify-between text-sky-300"><label className="cursor-pointer">{t('dot.photo')}<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={async e=>{
 const file=e.target.files?.[0];if(!file)return
 e.target.value='';setPhotoError(false)
 try{save({...profile,photo:await thumbnail(file)})}catch{setPhotoError(true)}
 }}/></label><button onClick={()=>save({...defaults,name:profile.name})}>{t('dot.reset')}</button></div>
 {photoError&&<p>{t('core.failed')}</p>}
 <div className="flex justify-center gap-3 py-3">
 {colors.map((c,i)=><button key={c} aria-label={t('dot.avatar')+' '+(i+1)} aria-pressed={c===color&&!profile.photo} style={{color:c}} className="size-10 rounded-full p-1 aria-pressed:ring-2" onClick={()=>save({...profile,color:c,photo:''})}><Cloud/></button>)}</div></details>
 {view?.Name&&d.connected?<><DotAutomations key={view.Name+"-feed"} name={view.Name} activity/><DotAutomations key={view.Name} name={view.Name}/></>:<p>{d.error||t('dot.loading')}</p>}
 <div className="mt-8 flex items-center justify-between"><strong>{t('dot.activity')}</strong><button className="text-sm text-sky-300" onClick={()=>byStatus(!sort)}>{t(sort?'dot.state':'dot.recent')}</button></div>
 <p>{t('dot.scope')}</p>
 <Tasks items={linkedTasks(joinPages(d.archive,messages))} sort={sort}/>
 <button className="dot-retry" disabled={d.searching||!!d.pending||!d.connected} onClick={d.findTasks}>{t(d.searching?'dot.scanning':'dot.scan')}</button>
 <button className="dot-retry" onClick={()=>show('browser')}>{t('dot.browser')}</button>
 </>:<>
 <strong>{t('dot.browser')}</strong><p>{t('dot.guide')}</p>
 <a className="text-sky-300" href="https://chatgpt.com/dots" target="_blank" rel="noreferrer">{t('dot.official')} ↗</a>
 </>}
 </div></section>}
 {!view?<section className="dot-loading" role="status"><div style={{color}}><Cloud/></div>{d.error||t('dot.loading')}{d.error&&<button className="dot-retry" onClick={d.reconnect}>{t('dot.retry')}</button>}</section>:<>
 <div className="dot-scroll" data-testid="dot-list" ref={list} onScroll={e=>{
   if(!open)return
   const el=e.currentTarget
   scroll.current=el.scrollTop
   pinned.current=!view?.History&&el.scrollHeight-el.clientHeight-el.scrollTop<50
   setAway(!pinned.current)
   if(el.scrollTop<=3&&el.scrollHeight>el.clientHeight&&!pinned.current)d.history()
 }}>
 <div className="dot-column">
 {messages.map((m,i)=>{
  const prev=messages[i-1]
  const mins=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(-2))
  return <div key={i}>
  {(!prev||Math.abs(mins(m.Time)-mins(prev.Time))>=10)&&<time>{m.Time}</time>}
  <article className={m.Role}>{m.Text}</article>
  </div>
 })}
 {d.pending&&<div><article className="you">{d.pending.text}</article>
 {d.pending.failed&&<small>{t('dot.failed')}<button onClick={()=>{edit([d.pending?.text,draft].filter(Boolean).join('\n'));d.restore();field.current?.focus()}}>{t('dot.restore')}</button></small>}</div>}
 {d.waiting&&!view?.History&&<article className="dot-pulse" data-testid="dot-waiting" aria-label={t('dot.waiting')}><i/><i/><i/></article>}
 </div></div>
 <footer>
 {(view?.History||away)&&<button className="dot-down" data-testid="dot-latest" aria-label={t('dot.latest')} onClick={bottom}><ArrowDown size={19}/></button>}
 {!d.connected&&(d.error?<button className="dot-retry" onClick={d.reconnect}>{d.error} · {t('dot.retry')}</button>:
 <div className="dot-sync" role="status">{t('dot.sync')}</div>)}
 {invalid&&<small>{t('dot.invalid')}</small>}
 {view?.History?<button onClick={bottom} className="dot-retry">{t('dot.latest')}</button>:<form onSubmit={e=>{e.preventDefault();submit()}}>
 <textarea rows={1} ref={field} placeholder={t('dot.input').replace('dot',()=>name)} value={draft} onChange={e=>edit(e.target.value)}
 onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&window.matchMedia('(pointer:fine)').matches){e.preventDefault();submit()}}}/>
 <button disabled={!d.connected||d.searching||!!d.pending||!draft.trim()||invalid} aria-label={t('dot.send')}><ArrowUp size={21}/></button>
 </form>}
 </footer></>}
 </dialog>
}

function Tasks({items,sort}:{items:ReturnType<typeof linkedTasks>,sort:boolean}){
 const states=['Running','Failed','Interrupted','Monitoring','Scheduled','Paused','Idle','Done'] as const
 const rank=(status:string)=>states.findIndex(s=>s===status)
 if(!items.length)return <p>{t('dot.empty')}</p>
 if(sort)items.sort((a,b)=>rank(a.status)-rank(b.status))
 return items.map((task,i)=>{
  const key=states[rank(task.status)]
  return <details key={task.title+i} className="dot-task">
    <summary>{task.title}<span>{key?t(`dot.${key}`):task.status}</span></summary>
    <p>{task.time} {task.body}</p>
  </details>
 })
}
