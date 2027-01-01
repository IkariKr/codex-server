import { slideOut } from './slideOut';
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, Check, Circle, CircleAlert, LoaderCircle, RefreshCw } from 'lucide-react'
import { locale, t } from '../i18n'
import { DotSkeleton, statusText } from './DotAutomations'
import './dot-detail.css'

export type Topic = {id:string; title:string; description?:string; emoji?:string; status:string; time?:string}
type Detail = {name:string; topic:Topic; items:Topic[]}
type Props = {onSendingChange?:(value:boolean)=>void; id:string; name:string; back:()=>void; onSent:(text:string,topic:Topic)=>void; embedded?:boolean}

function valid(row:Topic){
  return row && typeof row.id==='string' && typeof row.title==='string' && typeof row.status==='string'
    && [row.description,row.emoji,row.time].every(v=>v==null||typeof v==='string')
}

function timestamp(value=''){
  const date=new Date(/^\d+(\.\d+)?$/.test(value)?Number(value)*(Number(value)<1e12?1000:1):value)
  return Number.isNaN(date.getTime())?'':date.toLocaleString(locale,{month:'short',day:'numeric',weekday:'short',hour:'numeric',minute:'2-digit'})
}

function Timeline({items}:{items:Topic[]}){
  const [expanded,expand]=useState(false)
  if(!items.length)return <p className="text-neutral-400">{t('dot.noProgress')}</p>
  const fold=!expanded&&items.length>4
  return <ol className="dot-track">
    {items.map((step,i)=>{
      if(fold&&i===1)return <li key="more"><button onClick={()=>expand(true)} className="py-3 text-neutral-400">{t('dot.moreSteps')}</button></li>
      if(fold&&i>1&&i<items.length-3)return null
      const warning=['needs_attention','failed'].includes(step.status)
      const running=['in_progress','running'].includes(step.status)
      const complete=['complete','completed','done','succeeded'].includes(step.status)
      return <li key={step.id||i}>
        <span className={complete?"dot-step-marker":"dot-step-marker dot-step-incomplete"} aria-label={statusText(step.status)}>
          {warning?<CircleAlert size={16} className="text-orange-400"/>:running?<LoaderCircle size={16} className="motion-safe:animate-spin"/>:complete?<Check size={14} strokeWidth={3}/>:<Circle size={14}/>}
        </span>
        <h4 className="font-medium">{step.title||statusText(step.status)}</h4>
        {warning&&<span className="dot-detail-warn text-sm text-orange-400">{statusText(step.status)}</span>}
        {step.description&&<p className="dot-detail-desc mt-1 whitespace-pre-wrap text-sm text-neutral-300">{step.description}</p>}
        {step.time&&<time>{timestamp(step.time)}</time>}
      </li>
    })}
  </ol>
}

export function DotDetail({id,name,back,onSent,onSendingChange,embedded=false}:Props){
  const [detail,setDetail]=useState<Detail>()
  const [error,setError]=useState('')
  const [revision,refresh]=useState(0)
  const [compact,collapse]=useState(false)
  const [draft,edit]=useState('')
  const [sending,setSending]=useState(false)
  const [failure,setFailure]=useState('')
  const posting=useRef(false)
  const field=useRef<HTMLTextAreaElement>(null)
  const text=draft.trim()
  const invalid=text.startsWith('/')||new TextEncoder().encode(text).length>8000||/[\x00-\x09\x0b-\x1f\x7f]/.test(text)
  const topic=detail?.topic
  const loading=!detail&&!error

  useEffect(()=>{
    const request=new AbortController()
    async function load(){
      const response=await fetch('/api/dot/activity/detail?id='+encodeURIComponent(id)+'&name='+encodeURIComponent(name),{cache:'no-store',signal:request.signal})
      if(request.signal.aborted)return
      if([401,403].includes(response.status))return setError(t('dot.tasksAuth'))
      if(!response.ok)throw Error()
      const result:Detail=await response.json()
      if(request.signal.aborted)return
      if(!valid(result.topic)||!Array.isArray(result.items)||!result.items.every(valid))throw Error()
      if(result.name!==name||result.topic.id!==id)return setError(t('dot.tasksMismatch'))
      setDetail(result)
    }
    void Promise.resolve().then(()=>request.signal.aborted?undefined:load()).catch(()=>{
      if(!request.signal.aborted)setError(t('dot.detailError'))
    })
    return ()=>request.abort()
  },[id,name,revision])

  useLayoutEffect(()=>{
    const input=field.current
    if(input){input.style.height='auto';input.style.height=input.scrollHeight+'px'}
  },[draft,detail])

  async function submit(){
    if(!text||invalid||!topic||posting.current)return
    posting.current=true
    setSending(true)
    onSendingChange?.(true)
    setFailure('')
    try {
      const response=await fetch('/api/dot/activity/reply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,name,text})})
      if(!response.ok){
        setFailure(t([401,403].includes(response.status)?'dot.tasksAuth':'dot.failed'))
        return
      }
      const result=await response.json()
      if(result.sent!==true||result.id!==id||result.name!==name)throw Error()
      edit('')
      onSent(text,topic)
    }catch{setFailure(t('dot.failed'))}
    finally{posting.current=false;setSending(false);onSendingChange?.(false)}
  }

  return <section className={'dot-detail'+(embedded?' dot-detail-embedded':'')} aria-label={t('dot.detail')}>
    <nav>
      <button aria-label={t('core.back')} onClick={e=>slideOut(e.currentTarget.closest<HTMLElement>('.dot-detail'),back)} disabled={sending}><ArrowLeft size={embedded?17:21}/></button>
      <span className="truncate text-center font-semibold">{topic?.emoji||'📋'} {(compact||embedded)&&topic?.title}</span>
      <button aria-label={t('dot.detailRefresh')} disabled={loading||sending} onClick={()=>{setDetail(undefined);setError('');refresh(x=>x+1)}}><RefreshCw size={embedded?16:18}/></button>
    </nav>
    <div className="dot-detail-scroll" onScroll={e=>collapse(e.currentTarget.scrollTop>56)}>
      {loading&&<DotSkeleton/>}
      {error&&<p role="alert">{error}</p>}
      {detail&&<div>
        <h2 className="dot-detail-title text-center text-xl font-semibold">{detail.topic.title}</h2>
        {detail.topic.description&&<p className="dot-detail-desc my-5 whitespace-pre-wrap text-neutral-300">{detail.topic.description}</p>}
        <h3 className="dot-detail-section mb-6 border-t border-white/10 pt-6 font-semibold">{t('dot.progress')}</h3>
        <Timeline items={detail.items}/>
      </div>}
    </div>
    {topic&&<footer>
      {failure&&<p role="alert" className="dot-detail-warn mb-2 text-sm text-orange-300">{failure}</p>}
      {invalid&&<small>{t('dot.invalid')}</small>}
      <form onSubmit={e=>{e.preventDefault();void submit()}}>
        <textarea rows={1} ref={field} placeholder={t('dot.replyTo',{name})} value={draft} readOnly={sending}
          onChange={e=>edit(e.target.value)} onKeyDown={e=>{
            if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&matchMedia('(pointer:fine)').matches){e.preventDefault();void submit()}
          }}/>
        <button disabled={sending||invalid||!text} aria-label={t(sending?'dot.sending':'dot.send')}>{sending?<LoaderCircle size={embedded?17:20} className="motion-safe:animate-spin"/>:<ArrowUp size={embedded?17:21}/>}</button>
      </form>
    </footer>}
  </section>
}
