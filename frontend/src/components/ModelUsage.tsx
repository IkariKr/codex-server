import {useCallback,useEffect,useRef,useState} from 'react'
import type {CodexWSClient} from '../api/client'
import type {ModelInfo} from '../types'
import {getWindow,selectPool,type RateLimits} from '../modelUsage'
import {t} from '../i18n'
import './model-usage.css'

export function useModelUsage(client:CodexWSClient|null,connected:boolean){
  const read=useRef<()=>void>(()=>{})
  const refresh=useCallback(()=>read.current(),[])
  const [data,setData]=useState<RateLimits>()
  useEffect(()=>{
    setData(undefined)
    if(!client||!connected)return
    let generation=0, expires=0, pending=false
    function reset(){
      generation++
      expires=0
      pending=false
      setData(undefined)
      read.current()
    }
    read.current=()=>{
      if(pending||Date.now()<expires)return
      const key=generation
      pending=true
      client.rpc<RateLimits>('account/rateLimits/read',{},12000).then(next=>{
        if(key!==generation)return
        expires=Date.now()+60000
        setData(next??{})
      }).catch(()=>{
        if(key===generation)setData({})
      }).finally(()=>{if(key===generation)pending=false})
    }
    const unsubscribe=client.onEnvelope(env=>{
      if(env.kind!=='notification')return
      if(env.method==='account/updated'){reset();return}
      if(env.method!=='account/rateLimits/updated')return
      const update=(env.params as RateLimits|undefined)?.rateLimits
      if(!update)return
      const id=update.limitId||'codex'
      generation++
      pending=false
      expires=Date.now()+60000
      setData(prev=>({
        rateLimits:id==='codex'||prev?.rateLimits?.limitId===id ? update : prev?.rateLimits,
        rateLimitsByLimitId:{...prev?.rateLimitsByLimitId,[id]:update}
      }))
    })
    read.current()
    return ()=>{generation++;unsubscribe();read.current=()=>{}}
  },[client,connected])
  return {data:connected?data:{},refresh}
}

export type UsageState=ReturnType<typeof useModelUsage>

function duration(minutes:number){
  const days=Math.floor(minutes/1440)
  const hours=Math.floor(minutes%1440/60)
  const h=hours+t('picker.hour')
  const m=(minutes%60)+t('picker.minute')
  return days ? days+t('picker.day')+' '+h : hours ? h+' '+m : m
}

export function ModelUsage({usage,model}:{usage:UsageState,model:ModelInfo|undefined}){
  const [now,tick]=useState(Date.now)
  useEffect(()=>{
    const id=setInterval(()=>tick(Date.now()),60000)
    return ()=>clearInterval(id)
  },[])
  const pool=selectPool(usage.data??{},model?.model)
  const windows=[300,10080].filter(minutes=>
    !usage.data || [pool?.primary,pool?.secondary].some(w=>w?.windowDurationMins===minutes))
  return <section className="model-usage"  aria-label={t('picker.usage')} aria-busy={!usage.data}>
    <h3>{t('picker.usage')}</h3>
    {!windows.length && <div className="model-limit">{t('picker.unavailable')}</div>}
    {windows.map(minutes=>{
      const quota=getWindow(pool,minutes,now)
      const color=quota && (quota.left>50?'#4ade80':quota.left>=20?'#facc15':'#f87171')
      return <div key={minutes} className="model-limit">
        <div>{t(minutes===300?'picker.fiveHours':'picker.week')}
          {quota?.remaining!==undefined && <div className="model-reset">{t('picker.reset',{time:duration(quota.remaining)})}</div>}
        </div>
        {!usage.data?<span className="model-limit-loading"/>:quota?<>
          <span>{t('picker.left',{percent:quota.left})}</span>
          <svg aria-hidden width="20" height="20" viewBox="0 0 20 20" fill="none" strokeWidth="3">
            <circle cx="10" cy="10" r="8" stroke="#334155"/>
            <circle cx="10" cy="10" r="8" pathLength="100" transform="rotate(-90 10 10)" stroke={color} strokeDasharray={quota.left+' 100'}/>
          </svg>
        </>:<span>{t('picker.unavailable')}</span>}
      </div>
    })}
  </section>
}
