import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { t } from '../i18n'

type Automation = {
  id: string
  title: string
  status: string
  schedule: string
  enabled: boolean
  description?: string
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

export function DotAutomations({name,activity=false}: {name:string,activity?:boolean}) {
  const heading=t(activity?'dot.feed':'dot.automations')
  const [revision,refresh] = useState(0)
  const [items,setItems] = useState<Automation[]>()
  const [error,setError] = useState('')
  const loading = !items && !error

  useEffect(()=>{
    const request = new AbortController()
    async function load(){
      const res = await fetch(activity?'/api/dot/activity':'/api/dot/automations',{cache:'no-store',signal:request.signal})
      if (request.signal.aborted) return
      if (res.status === 401 || res.status === 403) return setError(t('dot.tasksAuth'))
      if (res.status === 409) return setError(t('dot.tasksMismatch'))
      if (!res.ok) throw Error()
      const data = await res.json()
      if (request.signal.aborted) return
      if (data?.name !== name) return setError(t('dot.tasksMismatch'))
      if (!Array.isArray(data.items) || !data.items.every((item:Automation)=>valid(item,activity))) throw Error()
      setItems(data.items)
    }
    void Promise.resolve().then(()=>request.signal.aborted ? undefined : load()).catch(()=>{if(!request.signal.aborted)setError(t('dot.tasksFailed'))})
    return ()=>request.abort()
  },[name,revision,activity])

  return <section className="mt-6" aria-label={heading} aria-busy={loading}>
    <div className="flex items-center justify-between">
      <strong>{heading}</strong>
      <button className="grid size-11 place-items-center text-sky-300 disabled:opacity-60"
        disabled={loading} aria-label={t('dot.refreshTasks')}
        onClick={()=>{setItems(undefined); setError(''); refresh(n=>n+1)}}>
        <RefreshCw size={17} className={loading?'motion-safe:animate-spin':''}/>
      </button>
    </div>
    {loading && <p role="status">{t('dot.tasksLoading')}</p>}
    {error && <p role="alert">{error}</p>}
    {items?.length===0 && <p>{t(activity?'dot.noActivity':'dot.tasksNone')}</p>}
    {activity?<Activity rows={items??[]}/>:items?.map(item=><div key={item.id} className="border-t border-white/10 py-4 [overflow-wrap:anywhere]">
      <div>{item.title}</div>
      <div className="mt-1 text-sm text-neutral-400">
        <span className={item.enabled?'text-sky-300':'text-neutral-400'}>{statusText(item.status)}</span>
        {item.schedule && ' · '+item.schedule}
      </div>
    </div>)}
  </section>
}

function statusText(status:string){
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

function Activity({rows}:{rows:Automation[]}){
  const formatter=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',weekday:'short'})
  const groups=new Map<string,Automation[]>()
  for(const row of rows){
    const time=row.time||''
    const date=new Date(/^\d+(\.\d+)?$/.test(time)?Number(time)*(Number(time)<1e12?1000:1):time)
    const day=Number.isNaN(date.getTime())?'':formatter.format(date)
    const group=groups.get(day)??[]
    group.push(row)
    groups.set(day,group)
  }
  return <>{Array.from(groups,([day,items])=><div key={day}>
    {day&&<h3 className="mt-5 mb-1 text-sm text-neutral-400">{day}</h3>}
    {items.map(row=><details key={row.id} className="group border-b border-white/10">
      <summary className="flex list-none items-center gap-3 py-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/10 text-xl">{row.emoji||'📋'}</span>
        <span className="min-w-0">
          <span className="block font-medium">{row.title}</span>
          <span className="mt-0.5 line-clamp-2 text-sm text-neutral-400 group-open:line-clamp-none">
            <span className={row.status==='needs_attention'?'text-orange-400':row.status==='in_progress'?'text-sky-300':''}>{statusText(row.status)}</span>
            {row.description&&' · '+row.description}
          </span>
        </span>
      </summary>
    </details>)}
  </div>)}</>
}
