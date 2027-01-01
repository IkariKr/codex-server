import {usePreferences} from '../preferences'
import {DotBrowser} from './DotBrowser'
import {renderSafeMarkdown} from '../utils/markdown'
import {useCodePreview} from '../utils/codeBlock'
import {memo,useId,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {UserRound,ArrowDown,ArrowUp,ChevronRight,EllipsisVertical,Menu,Monitor,PanelRight,Upload,X} from 'lucide-react'
import {locale,t} from '../i18n'
import {DotDetail,type Topic} from './DotDetail'
import {newReplies,matchActivity,echoed,type ActivityRef,type Message} from '../dotMessages'
import {useDot} from './useDot'
import {DotAutomations,useDotList} from './DotAutomations'
import {BubbleFile,readDotResource,transferDotFiles,useDotUploads} from './DotFiles'
import './dot.css'

const DotMessageBody = memo(function DotMessageBody({text}:{text?:string}){
 const html=renderSafeMarkdown(text || '', 'dot')
 const ref=useCodePreview(html)
 return html ? <div ref={ref} className="prose-codex dot-markdown" dangerouslySetInnerHTML={{__html:html}}/> : null
})

type Mood='idle'|'thinking'|'happy'

const desktopCopy={
 'zh-CN':{togglePanel:'切换任务面板',closePanel:'收起任务面板',sidePanel:'任务与信息'},
 'zh-TW':{togglePanel:'切換任務面板',closePanel:'收合任務面板',sidePanel:'任務與資訊'},
 en:{togglePanel:'Toggle task panel',closePanel:'Collapse task panel',sidePanel:'Tasks & info'},
}[locale]

function useIsDesktop(){
 const [wide,setWide]=useState(()=>matchMedia('(min-width: 1024px)').matches)
 useEffect(()=>{
  const query=matchMedia('(min-width: 1024px)')
  const update=()=>setWide(query.matches)
  query.addEventListener('change',update)
  return ()=>query.removeEventListener('change',update)
 },[])
 return wide
}

function Cloud({mood}:{mood?:Mood}){
 const light=useId()
 const shape="M9 8C11 2 19 0 24 5C32 3 38 10 36 17C42 23 38 32 31 33C27 40 19 41 14 36C6 37 2 31 4 25C-2 19 1 11 9 8"
 return <svg aria-hidden="true" className="dot-cloud" data-mood={mood} viewBox="0 0 40 40" width="100%" height="100%">
 <defs><radialGradient id={light} cx="35%" cy="25%" r="78%">
   <stop stopColor="white" stopOpacity=".46"/><stop offset=".65" stopColor="white" stopOpacity="0"/>
   <stop offset="1" stopColor="#6171a5" stopOpacity=".22"/>
 </radialGradient></defs>
 <g className="cloud-body">
   <path fill="currentColor" d={shape}/><path fill={`url(#${light})`} d={shape}/>
   <g className="cloud-gaze" fill="#121212">
     {mood==='happy'?<path fill="none" stroke="#121212" strokeWidth="1.45" strokeLinecap="round" d="M13.5 20.5 Q16 15 18.5 20.5 M21.5 20.5 Q24 15 26.5 20.5"/>:
     <g className="cloud-eyes"><ellipse cx="16" cy="20" rx="1.8" ry="2.9"/><ellipse cx="24" cy="20" rx="1.8" ry="2.9"/></g>}
   </g>
 </g></svg>
}
export type DotProfile={name:string,alias:string,photo:string,color:string}
const defaults:DotProfile={name:'',alias:'',photo:'',color:'#f0f2ff'}
function avatarColor({color}:DotProfile){
 return color===defaults.color ? "var(--dot-default, #f0f2ff)" : color
}
function Face({profile:p,mood}:{profile:DotProfile,mood?:Mood}){
 return p.photo?<img alt="" className="w-full aspect-square rounded-full object-cover" src={p.photo}/>:<Cloud mood={mood}/>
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

export type DotSession={
 available:boolean
 open:boolean
 setOpen:(next:boolean|((prev:boolean)=>boolean))=>void
 profile:DotProfile
 saveProfile:(p:DotProfile)=>void
 unread:number
 d:ReturnType<typeof useDot>
}

export function useDotSession(enabled=true):DotSession{
 const [available,setAvailable]=useState(false)
 const [profile,saveProfile]=useProfile()
 const prefs=usePreferences()
 const [open,setOpen]=useState(false)
 const autoOpened=useRef(false)

 useEffect(()=>{
   if(!enabled){setAvailable(false);setOpen(false);return}
   const controller=new AbortController()
   let timer=0
   async function check(delay:number){
     try{
       const response=await fetch('/api/dot/status',{cache:'no-store',signal:controller.signal})
       if(response.status===401||response.status===403)return
       if(response.ok){
         const status=await response.json()
         if(!status.configured)return
         if(status.ready){setAvailable(true);return}
       }
     }catch{/* Retry transient connectivity failures. */}
     if(!controller.signal.aborted)timer=window.setTimeout(()=>check(Math.min(30000,delay*2)),delay)
   }
   void check(1000)
   return ()=>{controller.abort();clearTimeout(timer)}
 },[enabled])

 useLayoutEffect(()=>{
   if(!available||autoOpened.current)return
   autoOpened.current=true
   if(prefs.startDot && performance.now()<10000 && !navigator.userActivation?.hasBeenActive && !document.querySelector('dialog[open]')){
     setOpen(true)
   }
 },[available,prefs.startDot])

 const d=useDot(available&&(open||prefs.resident))
 const [unread,mark]=useState(0)
 const last=useRef<{name:string,messages:Message[]}|null>(null)

 useEffect(()=>{
   if(d.view?.Name&&profile.name!==d.view.Name)saveProfile({...profile.name?defaults:profile,name:d.view.Name})
 },[d.view?.Name,profile,saveProfile])

 useEffect(()=>{
   const view=d.view
   if(open||!view)mark(0)
   if(!view){last.current=null;return}
   if(view.History){
     if(!open&&d.connected&&!d.searching)d.latest()
     return
   }
   const messages=view.Messages??[]
   const previous=last.current
   if(!messages.length&&previous?.name===view.Name)return
   if(previous&&previous.name!==view.Name)mark(0)
   else if(!open&&previous){
     const added=newReplies(previous.messages,messages)
     if(added)mark(count=>count+added)
   }
   last.current={name:view.Name,messages}
 },[open,d.view,d.connected,d.searching])

 return {available,open,setOpen,profile,saveProfile,unread,d}
}

export type EntryProps={
 dot?:DotSession
 active?:boolean
 onOpenSidebar?:(resume:()=>void)=>void
 onEnter?:()=>void
}

function DotEntryButton({dot,active,onEnter}:{dot:DotSession,active:boolean,onEnter?:()=>void}){
 const {profile,unread,setOpen}=dot
 return <button type="button" aria-current={active?'page':undefined}
  className={'dot-entry flex w-full items-center gap-3 rounded-xl px-2 py-2 text-sm font-medium text-white hover:bg-white/5 lg:min-h-8 lg:gap-2 lg:rounded-lg lg:py-1 lg:text-[0.8125rem] lg:font-normal'+(active?' dot-entry-active':'')}
  onClick={()=>{onEnter?.();setOpen(true)}}>
  <span className="size-6 shrink-0 lg:size-4" style={{color:avatarColor(profile)}}><Face profile={profile}/></span>
  <span className="truncate">{profile.alias.trim()||profile.name||t('dot.title')}</span>
  <span className="ml-auto flex shrink-0 items-center gap-2">
    {unread>0&&<span role="status" aria-label={t('dot.unread')+' '+unread}
      className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--theme-accent)] px-1.5 text-xs font-semibold tabular-nums text-[var(--theme-on-accent)]">
      {unread>99?'99+':unread}
    </span>}
    <ChevronRight className="text-slate-500 lg:hidden" size={16}/>
  </span>
 </button>
}

function StandaloneDotEntry({onOpenSidebar,onEnter,active}:Omit<EntryProps,'dot'>){
 const dot=useDotSession(true)
 const desktop=useIsDesktop()
 if(!dot.available)return null
 const isActive=active??(dot.open&&desktop)
 return <>
  <DotEntryButton dot={dot} active={isActive} onEnter={onEnter}/>
  <DotWorkspace dot={dot} desktop={desktop} standalone={desktop} close={()=>{
    dot.setOpen(false)
    if(!desktop)onOpenSidebar?.(()=>dot.setOpen(true))
  }}/>
 </>
}

function ControlledDotEntry({dot,active,onEnter}:EntryProps&{dot:DotSession}){
 const desktop=useIsDesktop()
 if(!dot.available)return null
 return <DotEntryButton dot={dot} active={active??(dot.open&&desktop)} onEnter={onEnter}/>
}

export function DotEntry(props:EntryProps){
 if(props.dot)return <ControlledDotEntry {...props} dot={props.dot}/>
 return <StandaloneDotEntry onOpenSidebar={props.onOpenSidebar} onEnter={props.onEnter} active={props.active}/>
}

export type DotWorkspaceProps={
 dot:DotSession
 desktop:boolean
 standalone?:boolean
 close:()=>void
}

export function DotWorkspace({dot,desktop,standalone=false,close}:DotWorkspaceProps){
 const {d,open,profile,saveProfile:save}=dot
 const dialog=useRef<HTMLDialogElement>(null)
 const list=useRef<HTMLDivElement>(null)
 const field=useRef<HTMLTextAreaElement>(null)
 const menuAnchor=useRef<HTMLDivElement>(null)
 const moreBtn=useRef<HTMLButtonElement>(null)
 const [tab,setTab]=useState<'feed'|'automations'|'files'|'custom'>('feed')
 const [panel,show]=useState<'tasks'|'browser'|null>(null)
 const [sideOpen,setSideOpen]=useState(true)

 const prefs=usePreferences()
 const color=avatarColor(profile)

 const [menu,toggle]=useState(false)
 const [draft,edit]=useState('')
 const [away,setAway]=useState(false)
 const [draggingFiles,setDraggingFiles]=useState(false)
 const dragDepth=useRef(0)
 function clearDrag(){dragDepth.current=0;setDraggingFiles(false)}

 const pinned=useRef(true)
 const height=useRef(0)
 const scroll=useRef(0)
 const view=d.view
 const owner=d.connected?view?.Name||'':''
 const uploads=useDotUploads(view?.Name||'')
 const tasksVisible=desktop?sideOpen:panel==='tasks'
 const activityList=useDotList(owner,true,open,tasksVisible&&(tab==='feed'||tab==='files'))
 const schedules=useDotList(owner,false,open,tasksVisible&&tab==='automations')
 const name=profile.alias.trim()||view?.Name||profile.name||'dot'
 const messages=view?.Messages??[]
 const [selected,select]=useState('')
 const [sending,setSending]=useState(false)
 const [refs,setRefs]=useState<ActivityRef[]>([])
 const [sent,record]=useState<{topic:Topic,text:string,before:Message[]}>()
 const [confirmed,confirmUpload]=useState<{before:Message[],text:string}>()
 useEffect(()=>{
   if(!confirmed)return
   const timer=setTimeout(()=>confirmUpload(undefined),60000)
   return ()=>clearTimeout(timer)
 },[confirmed])
 const [expired,expire]=useState(false)
 const signature=JSON.stringify(messages.map(m=>[m.Time,m.Role,m.Text]))
 useEffect(()=>{
   select('');setRefs([]);record(undefined);confirmUpload(undefined);clearDrag()
 },[view?.Name])
 useEffect(()=>{
   if(!open||!view?.Name||!d.connected)return
   const controller=new AbortController()
   const timer=setTimeout(async()=>{
     try{
       const r=await readDotResource('/api/dot/activity/references?name='+encodeURIComponent(view.Name)+(view.History?'&history=1':''),controller.signal)
       if(!r.ok)return
       const data=await r.json()
       if(!controller.signal.aborted&&data.name===view.Name&&Array.isArray(data.references))setRefs(data.references)
     }catch{/* References never block the conversation. */}
   },250)
   return ()=>{clearTimeout(timer);controller.abort()}
 },[open,view?.Name,d.connected,view?.History,signature,sent,uploads.revision])
 useEffect(()=>{
   if(!sent)return
   const timer=setTimeout(()=>expire(true),60000)
   return ()=>clearTimeout(timer)
 },[sent])
 const uploadEcho=confirmed&&!view?.History?echoed(confirmed.before,messages,confirmed.text):-1
 const waitingForUploadReply=confirmed&&!view?.History&&(uploadEcho<0||!messages.slice(uploadEcho+1).some(m=>m.Role==='dot'))
 const links=matchActivity(messages,refs)
 const echo=sent&&!view?.History?echoed(sent.before,messages,sent.text):-1
 const awaiting=sent&&!expired&&!view?.History&&(echo<0||!messages.slice(echo+1).some(m=>m.Role==='dot'))
 const [happy,smile]=useState(false)
 const tail=messages.at(-1)
 const liveReply=open&&d.connected&&!view?.History&&tail?.Role==='dot'?JSON.stringify([view?.Name,tail.Time,tail.Text]):''
 useEffect(()=>{
   if(!liveReply){smile(false);return}
   smile(true)
   const timer=setTimeout(()=>smile(false),1550)
   return ()=>clearTimeout(timer)
 },[liveReply])
 const mood:Mood=(!d.connected||uploads.busy||d.pending||d.waiting||waitingForUploadReply||awaiting)?'thinking':happy?'happy':'idle'

 function openDetail(id:string){
   select(id)
   if(desktop)setSideOpen(true)
 }
 function onSent(text:string,topic:Topic){
   expire(false);record({topic,text,before:messages})
   select('')
   if(!desktop)show(null)
   toggle(false);bottom()
 }
 function reference(item:{id:string,title:string},right:boolean){
   return <button className={'dot-reference'+(right?' outgoing':'')+(desktop&&selected===item.id?' active':'')} onClick={()=>openDetail(item.id)}>↪ {item.title||t('dot.detail')}</button>
 }
 const invalid=draft.trim().startsWith('/')||new TextEncoder().encode(draft).length>8000||/[\x00-\x09\x0b-\x1f\x7f]/.test(draft)
 const canDrop=open&&!view?.History&&d.connected&&!uploads.busy

 useEffect(()=>{
   if(!open){
     show(null);toggle(false);clearDrag()
     pinned.current=true;setAway(false);scroll.current=0;height.current=0
   }
 },[open])

 useEffect(()=>{
   if(!desktop||!open||!menu)return
   const onPointerDown=(e:PointerEvent)=>{
     if(!menuAnchor.current?.contains(e.target as Node))toggle(false)
   }
   document.addEventListener('pointerdown',onPointerDown)
   return ()=>document.removeEventListener('pointerdown',onPointerDown)
 },[desktop,open,menu])

 useEffect(()=>{
   if(!desktop||!open)return
   const onKey=(e:KeyboardEvent)=>{
     if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||sending)return
     if(document.querySelector('dialog[open]'))return
     if(panel==='browser'){e.preventDefault();show(null)}
     else if(menu){e.preventDefault();toggle(false);moreBtn.current?.focus({preventScroll:true})}
     else if(selected){e.preventDefault();select('')}
   }
   window.addEventListener('keydown',onKey)
   return ()=>window.removeEventListener('keydown',onKey)
 },[desktop,open,panel,menu,selected,sending])

 useLayoutEffect(()=>{
  if(desktop)return
  const el=dialog.current
  if(!el)return
  if(!open){el.close();show(null);toggle(false);return}
  if(!el.open)el.showModal()
  const viewport=window.visualViewport
  function resize(){
    el!.style.height=(viewport?.height??window.innerHeight)+'px'
    el!.style.top=(viewport?.offsetTop??0)+'px'
    const feed=list.current
    if(feed?.clientHeight&&pinned.current&&feed.scrollTop>=scroll.current-2&&feed.scrollHeight-feed.clientHeight-feed.scrollTop>2){
      feed.scrollTop=feed.scrollHeight
      scroll.current=feed.scrollTop
    }
  }
  const resume=()=>{if(!document.hidden)resize()}
  document.addEventListener('visibilitychange',resume)
  window.addEventListener('pageshow',resume)
  resize()
  viewport?.addEventListener('resize',resize)
  viewport?.addEventListener('scroll',resize)
  return ()=>{document.removeEventListener('visibilitychange',resume);window.removeEventListener('pageshow',resume);viewport?.removeEventListener('resize',resize);viewport?.removeEventListener('scroll',resize)}
 },[open,desktop])

 useLayoutEffect(()=>{
  if(!open||!field.current)return
  field.current.style.height='auto'
  field.current.style.height=field.current.scrollHeight+'px'
 },[draft,open,view?.History,desktop,sideOpen])

 useLayoutEffect(()=>{
   const el=list.current
   if(!open||!el?.clientHeight)return
   if(pinned.current){
     if(el.scrollTop>=scroll.current-2&&el.scrollHeight-el.clientHeight-el.scrollTop>2)el.scrollTop=el.scrollHeight
   }else if(view?.History&&el.scrollHeight>height.current){
     el.scrollTop+=el.scrollHeight-height.current
   }
   height.current=el.scrollHeight
   scroll.current=el.scrollTop
 },[view,d.pending,d.waiting,open,draft,sent,confirmed,refs,uploads.files,desktop,sideOpen])

 function bottom(){
  pinned.current=true;setAway(false)
  if(view?.History)d.latest()
  if(list.current)list.current.scrollTop=list.current.scrollHeight
 }
 async function submit(){
  if(invalid||uploads.busy||!d.connected||d.pending||d.searching||view?.History)return
  field.current?.focus({preventScroll:true})
  if(uploads.files.length){
   bottom()
   if(await uploads.send(draft.trim())){
    const text=[draft.trim(),...uploads.files.map(file=>'📎 '+file.name)].filter(Boolean).join('\n')
    confirmUpload({before:messages,text})
    edit('');bottom()
   }
   return
  }
  if(!invalid&&d.send(draft.trim())){edit('');bottom()}
 }

 const dragHandlers={
  onDragEnter:(e:React.DragEvent)=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault()
   if(!canDrop)return
   dragDepth.current++
   setDraggingFiles(true)
  },
  onDragOver:(e:React.DragEvent)=>{
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault()
   e.dataTransfer.dropEffect=canDrop?'copy':'none'
  },
  onDragLeave:()=>{
   if(dragDepth.current&&--dragDepth.current===0)clearDrag()
  },
  onDrop:(e:React.DragEvent)=>{
   clearDrag()
   if(!e.dataTransfer.types.includes('Files'))return
   e.preventDefault()
   if(!canDrop)return
   const incoming=transferDotFiles(e.dataTransfer)
   if(incoming.length)uploads.add(incoming)
   field.current?.focus({preventScroll:true})
  },
 }

 const chatBody=!view?<section className="dot-loading" role="status"><div style={{color}}><Cloud mood="thinking"/></div>{d.error||t('dot.loading')}{d.error&&<button className="dot-retry" onClick={d.reconnect}>{t('dot.retry')}</button>}</section>:<>
  <div className="dot-scroll" data-testid="dot-list" ref={list} onScroll={e=>{
    if(!open)return
    const el=e.currentTarget
    if(!el.clientHeight)return
    scroll.current=el.scrollTop
    pinned.current=!view?.History&&el.scrollHeight-el.clientHeight-el.scrollTop<=2
    setAway(!pinned.current)
    if(!uploads.busy&&el.scrollTop<=3&&el.scrollHeight>el.clientHeight&&!pinned.current)d.history()
  }}>
  <div className="dot-column">
  {messages.map((m,i)=>{
   const prev=messages[i-1]
   const link=links[i]
   const files=link?.files
   const mins=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(-2))
   return <div key={i}>
   {(!prev||Math.abs(mins(m.Time)-mins(prev.Time))>=10)&&<time>{m.Time}</time>}
   {link?.id?reference(link,m.Role==='you'):sent&&echo===i?reference(sent.topic,true):null}
   <article className={m.Role}><DotMessageBody text={files?.length?link?.text:m.Text}/>
     {files?.map((file,index)=><BubbleFile key={JSON.stringify([view.Name,link?.messageId,file.id,index])} owner={view.Name} file={file}/>)}
   </article>
   {m.Read&&!view.History&&<small>{t('dot.read')}</small>}
   </div>
  })}
  {sent&&echo<0&&!view.History&&!expired&&<div>{reference(sent.topic,true)}<article className="you"><DotMessageBody text={sent.text}/></article></div>}
  {confirmed&&uploadEcho<0&&!view.History&&<article className="you"><DotMessageBody text={confirmed.text}/></article>}
  {d.pending&&<div><article className="you"><DotMessageBody text={d.pending.text}/></article>
  {d.pending.failed&&<small>{t('dot.failed')}<button onClick={()=>{edit([d.pending?.text,draft].filter(Boolean).join('\n'));d.restore();field.current?.focus()}}>{t('dot.restore')}</button></small>}</div>}
  {(d.waiting||waitingForUploadReply||awaiting)&&!view?.History&&<article className="dot-pulse" data-testid="dot-waiting" aria-label={t('dot.waiting')}><i/><i/><i/></article>}
  </div></div>
  <footer>
  {(view?.History||away)&&<button className="dot-down" data-testid="dot-latest" aria-label={t('dot.latest')} onClick={bottom}><ArrowDown size={desktop?17:19}/></button>}
  {!d.connected&&(d.error?<button className="dot-retry" onClick={d.reconnect}>{d.error} · {t('dot.retry')}</button>:
  <div className="dot-sync" role="status">{t('dot.sync')}</div>)}
  {!view?.History&&uploads.strip}
  {invalid&&<small>{t('dot.invalid')}</small>}
  {view?.History?<button onClick={bottom} className="dot-retry">{t('dot.latest')}</button>:<form onSubmit={e=>{e.preventDefault();submit()}}>
   {uploads.picker}
  <textarea readOnly={uploads.busy} onPaste={e=>{const incoming=transferDotFiles(e.clipboardData);if(incoming.length){e.preventDefault();uploads.add(incoming)}}} rows={1} ref={field} placeholder={t('dot.input').replace('dot',()=>name)} value={draft} onChange={e=>edit(e.target.value)}
  onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&window.matchMedia('(pointer:fine)').matches){e.preventDefault();submit()}}}/>
  <button type="submit" onMouseDown={e=>e.preventDefault()} disabled={uploads.busy||!d.connected||d.searching||!!d.pending||(!draft.trim()&&!uploads.files.length)||invalid} aria-label={t(uploads.busy?'dot.sending':'dot.send')}>
  {uploads.busy?<span className="size-4 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin"/>:<ArrowUp size={desktop?18:21}/>}</button>
  </form>}
  </footer>
 </>

 const browserEl=open&&((owner&&prefs.preload)||panel==='browser')&&<DotBrowser visible={panel==='browser'} name={name} owner={owner} close={()=>show(null)}><Face profile={profile} mood="thinking"/></DotBrowser>

 if(desktop){
  if(!open)return null
  const content=<section className={'dot-room dot-desktop'+(standalone?' dot-standalone':'')} aria-label={t('dot.title')} data-dot-desktop>
   <div className="dot-main" {...dragHandlers}>
    <header className="dot-header">
     <button type="button" data-testid="dot-avatar" className="dot-face" style={{color}} onClick={()=>setSideOpen(prev=>!prev)} aria-expanded={sideOpen}>
      <span className="dot-face-icon"><Face profile={profile} mood={mood}/></span>
      <span className="dot-face-name">{name}</span>
     </button>
     <div className="dot-header-actions">
      <button type="button" data-testid="dot-browser-btn" aria-label={t('dot.browser')} title={t('dot.browser')} disabled={!view?.Name} onClick={()=>{toggle(false);show('browser')}}><Monitor size={17}/></button>
      <button type="button" data-testid="dot-panel-toggle" aria-label={desktopCopy.togglePanel} title={desktopCopy.togglePanel} aria-expanded={sideOpen} aria-controls="dot-side-panel" onClick={()=>setSideOpen(prev=>!prev)}><PanelRight size={17}/></button>
      <div className="dot-menu-anchor" ref={menuAnchor}>
       <button ref={moreBtn} type="button" aria-label={t('dot.more')} title={t('dot.more')} aria-haspopup="menu" aria-expanded={menu} onClick={()=>toggle(prev=>!prev)}><EllipsisVertical size={17}/></button>
       {menu&&<div className="dot-menu" role="menu">
        <button type="button" role="menuitem" disabled={!view?.Name} onClick={()=>{toggle(false);show('browser')}}><Monitor size={14}/><span>{t('dot.browser')}</span></button>
        <button type="button" role="menuitem" onClick={()=>{toggle(false);select('');setTab('custom');setSideOpen(true)}}><UserRound size={14}/><span>{t('dot.custom')}</span></button>
       </div>}
      </div>
      <button type="button" data-testid="dot-close" aria-label={t('dot.live')} title={t('dot.live')} onClick={close}><X size={17}/></button>
     </div>
    </header>
    {draggingFiles&&canDrop&&<div className="dot-drop-overlay" role="status"><Upload size={18}/><span>{t('input.dropFiles')}</span></div>}
    {chatBody}
   </div>
   {sideOpen&&<aside id="dot-side-panel" className="dot-side" aria-label={desktopCopy.sidePanel}>
    {selected&&view?<DotDetail key={selected} embedded id={selected} name={view.Name} back={()=>select('')} onSent={onSent} onSendingChange={setSending}/>:
    <section className="dot-panel">
     <div className="dot-side-bar">
      <div className="dot-tabs" role="tablist" aria-label={name}>
       {(['feed','automations','files','custom'] as const).map(key=>
       <button key={key} type="button" role="tab" aria-selected={tab===key} onClick={()=>setTab(key)}>{t(`dot.${key}`)}</button>)}
      </div>
     </div>
     <div className="dot-panel-body" role="tabpanel" aria-label={t(`dot.${tab}`)}>
      {tab==='custom'?<Role profile={profile} save={save} expanded/>
      :view?.Name&&d.connected?<DotAutomations list={tab==='automations'?schedules:activityList} activity={tab!=='automations'} files={tab==='files'} onSelect={openDetail}/>:<p>{d.error||t('dot.loading')}</p>}
     </div>
    </section>}
   </aside>}
   {browserEl}
  </section>
  return standalone?createPortal(content,document.body):content
 }

 return createPortal(<dialog ref={dialog} aria-label={t('dot.title')} className="dot-room" onCancel={e=>{e.preventDefault();if(sending)return;if(selected)select('');else if(menu)toggle(false);else if(panel)show(null);else close()}}>
 <header>
 <button data-testid="dot-close" aria-label={t('core.openSidebar')} onClick={close}><Menu size={20}/></button>
 <button data-testid="dot-avatar" className="dot-face" style={{color}} onClick={()=>{setTab('feed');show('tasks')}} aria-expanded={!!panel}><Face profile={profile} mood={mood}/><span>{name}</span></button>
 <button aria-label={t('dot.more')} onClick={()=>toggle(!menu)}><EllipsisVertical size={20}/></button>
 </header>
 {menu&&<div className="dot-shade" onClick={()=>toggle(false)}><div className="dot-menu">
 <button disabled={!view?.Name} onClick={()=>show('browser')}>{t('dot.browser')}</button>
 </div></div>}
 {browserEl}
 {panel==='tasks'&&<section className="dot-panel" inert={!!selected}>
 <div><button className="dot-return" aria-label={t('core.back')} onClick={()=>show(null)}><X size={21}/></button>
 <div style={{width:70,color,margin:'auto'}}><Face profile={profile} mood={mood}/></div>
 <h2 className="break-all">{name}</h2>

 <div className="dot-tabs" role="tablist" aria-label={name}>
 {(['feed','automations','files','custom'] as const).map(key=>
 <button key={key} role="tab" aria-selected={tab===key} onClick={()=>setTab(key)}>{t(`dot.${key}`)}</button>)}
 </div>
 <div role="tabpanel" aria-label={t(`dot.${tab}`)}>
 {tab==='custom'?<Role profile={profile} save={save}/>
 :view?.Name&&d.connected?<DotAutomations list={tab==='automations'?schedules:activityList} activity={tab!=='automations'} files={tab==='files'} onSelect={select}/>:<p>{d.error||t('dot.loading')}</p>}
 </div>
 </div></section>}
 {selected&&view&&<DotDetail key={selected} id={selected} name={view.Name} back={()=>select('')} onSent={onSent} onSendingChange={setSending}/>}
 {chatBody}
 </dialog>,document.body)
}

function useProfile(){
 const [profile,setProfile]=useState<DotProfile>(()=>{
   try{return {...defaults,color:localStorage.getItem('dot.color')||defaults.color,...JSON.parse(localStorage.getItem('dot.profile')||'{}')}}catch{return defaults}
 })
 useEffect(()=>{try{localStorage.setItem('dot.profile',JSON.stringify(profile))}catch{/* session only */}},[profile])

 useEffect(()=>{
   const sync=(event:Event)=>setProfile((event as CustomEvent<DotProfile>).detail)
   window.addEventListener('dot-profile',sync)
   return ()=>window.removeEventListener('dot-profile',sync)
 },[])
 return [profile,(detail:DotProfile)=>{setProfile(detail);window.dispatchEvent(new CustomEvent('dot-profile',{detail}))}] as const
}
export function DotRole(){
 const [profile,save]=useProfile()
 return <Role profile={profile} save={save} expanded/>
}
function Role({profile,save,expanded}:{profile:DotProfile,save:(p:DotProfile)=>void,expanded?:boolean}){
 const colors=['#f0f2ff','#9edaff','#f9b8cc','#a6edcc','#fbd188']
 const [photoError,setPhotoError]=useState(false)
 const {color}=profile
 return <details className="dot-role" open={expanded}><summary><UserRound size={18}/>{t('dot.role')}<ChevronRight size={16}/></summary>
 <label className="block text-sm text-neutral-400">{t('dot.personal')}
  <input className="dot-role-input my-3 w-full rounded-xl bg-white/10 p-3" aria-label={t('dot.personal')} maxLength={32} value={profile.alias} placeholder={profile.name} onChange={e=>save({...profile,alias:e.target.value})}/></label>
 <div className="dot-role-actions flex justify-between text-sky-300"><label className="cursor-pointer">{t('dot.photo')}<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={async e=>{
 const file=e.target.files?.[0];if(!file)return
 e.target.value='';setPhotoError(false)
 try{save({...profile,photo:await thumbnail(file)})}catch{setPhotoError(true)}
 }}/></label><button type="button" onClick={()=>save({...defaults,name:profile.name})}>{t('dot.reset')}</button></div>
 {photoError&&<p>{t('core.failed')}</p>}
 <div className="flex flex-wrap justify-center gap-3 py-3">
 {colors.map((c,i)=><button key={c} type="button" aria-label={t('dot.avatar')+' '+(i+1)} aria-pressed={c===color&&!profile.photo} style={{color:c}} className="size-10 rounded-full p-1 aria-pressed:ring-2" onClick={()=>save({...profile,color:c,photo:''})}><Cloud/></button>)}</div></details>
}
