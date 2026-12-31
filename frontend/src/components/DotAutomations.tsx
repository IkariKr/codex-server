import { useCallback, useEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import { t, locale } from '../i18n'

type Automation = {
  id: string
  title: string
  status: string
  schedule: string
  enabled: boolean
  description?: string
  files?: string[]
  emoji?: string
  time?: string
}

function valid(item: Automation, activity:boolean) {
  if(activity) return item && typeof item.id==='string' && typeof item.title==='string' &&
    typeof item.status==='string' && [item.description,item.emoji,item.time].every(x=>x==null||typeof x==='string')
  return item && typeof item.id === 'string' && typeof item.title === 'string' &&
    typeof item.enabled === 'boolean' && typeof item.schedule === 'string' &&
    ['Paused','Monitoring','Scheduled'].includes(item.status)
}

type Snapshot = {name:string,items?:Automation[],error?:string,busy:boolean}

// Keep each request alive across tab changes, but never across dot sessions.
export function useDotList(name:string, activity:boolean, open:boolean, visible:boolean) {
  const [state,setState]=useState<Snapshot>()
  const current=useRef<AbortController | null>(null)
  const expires=useRef(0)

  useEffect(()=>{
    setState(undefined)
    expires.current=0
    return ()=>{current.current?.abort();current.current=null}
  },[name,activity])

  const refresh=useCallback(async()=>{
    if(!name || current.current || Date.now()<expires.current) return
    const request=new AbortController()
    current.current=request
    setState(prev=>({name,busy:true,items:prev?.name===name?prev.items:undefined}))
    try {
      const res=await fetch(activity?'/api/dot/activity':'/api/dot/automations',{cache:'no-store',signal:request.signal})
      if(request.signal.aborted)return
      if(res.status===401 || res.status===403 || res.status===409){
        expires.current=Infinity
        setState({name,busy:false,error:t(res.status===409?'dot.tasksMismatch':'dot.tasksAuth')})
        return
      }
      if(!res.ok)throw Error()
      const data=await res.json()
      if(request.signal.aborted)return
      if(data?.name!==name){
        expires.current=Infinity
        setState({name,busy:false,error:t('dot.tasksMismatch')})
        return
      }
      if(!Array.isArray(data.items)||!data.items.every((item:Automation)=>valid(item,activity)))throw Error()
      expires.current=Date.now()+60000
      setState({name,busy:false,items:data.items})
    }catch{
      if(request.signal.aborted)return
      expires.current=Date.now()+5000
      setState(prev=>({...prev,name,busy:false,error:t(activity?'dot.detailError':'dot.tasksFailed')}))
    }finally{
      if(current.current===request)current.current=null
    }
  },[name,activity])

  useEffect(()=>{
    if(open)void refresh()
  },[open,visible,refresh])

  return {snapshot:state?.name===name?state:undefined}
}

export function DotAutomations({list,activity=false,files=false,onSelect}: {list:ReturnType<typeof useDotList>,activity?:boolean,files?:boolean,onSelect?:(id:string)=>void}) {
  const heading=t(files?'dot.files':activity?'dot.feed':'dot.automations')
  const {items,error,busy}=list.snapshot??{busy:true}
  const loading=!items && !error

  const attachments=files?items?.flatMap(row=>(row.files??[]).map(file=>({row,file}))):[]
  return <section className="dot-list mt-4" aria-label={heading} aria-busy={busy}>
    {loading && (activity?<DotSkeleton/>:<p role="status">{t('dot.tasksLoading')}</p>)}
    {error && <p role="alert">{error}</p>}
    {!files && items?.length===0 && <p>{t(activity?'dot.noActivity':'dot.tasksNone')}</p>}
     {files && attachments?.length===0 && <p>{t('dot.emptyFiles')}</p>}
    {files?attachments?.map(({row,file},i)=><button key={i} onClick={()=>onSelect?.(row.id)} className="dot-list-row flex w-full items-center gap-3 border-b border-white/10 py-4 text-left">
      <FileText className="shrink-0" size={20}/><span className="min-w-0 break-all">{file}<small className="block truncate text-neutral-400">{row.title}</small></span>
    </button>):activity?<Activity onSelect={onSelect} rows={items??[]}/>:items?.map(item=><div key={item.id} className="dot-automation-row border-b border-white/10 last:border-0 py-4 [overflow-wrap:anywhere]">
      <div>{item.title}</div>
      <div className="mt-1 text-sm text-neutral-400">
        <span className={item.enabled?'dot-status-active text-sky-300':'text-neutral-400'}>{statusText(item.status)}</span>
        {item.schedule && item.schedule!==item.status && ' · '+item.schedule}
      </div>
    </div>)}
  </section>
}

export function statusText(status:string){
  switch(status){
    case 'complete': case 'completed': return t('dot.Done')
    case 'needs_attention': return t('dot.attention')
    case 'in_progress': case 'running': return t('dot.Running')
    case 'failed': return t('dot.Failed')
    case 'cancelled': case 'interrupted': return t('dot.Interrupted')
    case 'Paused': case 'paused': return t('dot.Paused')
    case 'Scheduled': case 'scheduled': return t('dot.Scheduled')
    case 'Monitoring': case 'monitoring': return t('dot.Monitoring')
    default: return status
  }
}

function Activity({rows,onSelect}:{rows:Automation[],onSelect?:(id:string)=>void}){
  const formatter=new Intl.DateTimeFormat(locale,{month:'short',day:'numeric',weekday:'short'})
  const today=new Date()
  const dayIndex=(date:Date)=>Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000
  const relative=new Intl.RelativeTimeFormat(locale,{numeric:'auto'})
  const weekday=new Intl.DateTimeFormat(locale,{weekday:'long'})
  const groups=new Map<string,Automation[]>()
  for(const row of rows){
    const time=row.time||''
    const date=new Date(/^\d+(\.\d+)?$/.test(time)?Number(time)*(Number(time)<1e12?1000:1):time)
    const age=dayIndex(today)-dayIndex(date)
    const day=Number.isNaN(age)?'':age===0?relative.format(0,'day'):age>0&&age<7?weekday.format(date):formatter.format(date)
    const group=groups.get(day)??[]
    group.push(row)
    groups.set(day,group)
  }
  return <>{Array.from(groups,([day,items])=><div key={day}>
    {day&&<h3 className="dot-activity-day mt-5 flex h-9 items-center text-sm font-semibold text-neutral-400">{day}</h3>}
    {items.map(row=><button key={row.id} data-topic-id={row.id} onClick={()=>onSelect?.(row.id)}
      className="dot-list-row dot-activity-row flex w-full items-center gap-3 border-b border-white/10 py-3 text-left last:border-0 [overflow-wrap:anywhere] active:bg-white/5">
        <span aria-hidden className="dot-activity-icon grid size-10 shrink-0 place-items-center rounded-xl bg-white/10 text-xl">{row.emoji||'📋'}</span>
        <span className="min-w-0">
          <span className="block font-semibold">{row.title}</span>
          <span className="mt-0.5 line-clamp-2 text-sm text-neutral-400">
            <span className={row.status==='needs_attention'?'dot-status-attention text-orange-400':row.status==='in_progress'?'dot-status-active text-sky-300':''}>{statusText(row.status)}</span>
            {row.description&&' · '+row.description}
          </span>
        </span>
      </button>)}
  </div>)}</>
}

export function DotSkeleton(){
  return <div role="status" aria-label={t('dot.detailLoading')} className="dot-skeleton space-y-6 py-4 motion-safe:animate-pulse">
    {[0,1,2].map(i=><div key={i} className="flex flex-row-reverse items-center gap-4" aria-hidden>
      <div className="flex-1 space-y-2">
        <div className="dot-skeleton-bar h-3 w-2/3 rounded bg-white/15"/>
        <div className="dot-skeleton-bar h-3 rounded bg-white/10"/>
        <div className="dot-skeleton-bar h-3 w-4/5 rounded bg-white/10"/>
      </div>
      <div className="dot-skeleton-icon size-10 rounded-xl bg-white/10"/>
    </div>)}
  </div>
}
