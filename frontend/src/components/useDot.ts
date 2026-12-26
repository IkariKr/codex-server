import {useEffect,useRef,useState} from 'react'
import {t} from '../i18n'
import {echoed,joinPages,stripReceipt,type Message,type View} from '../dotMessages'

type Pending={text:string,before:Message[],failed:boolean}
export function useDot(enabled=true){
 const socket=useRef<WebSocket|null>(null)
 const [attempt,retry]=useState(0)
 const [view,setView]=useState<View>()
 const [error,setError]=useState('')
 const [connected,setConnected]=useState(false)
 const [waiting,setWaiting]=useState(false)
 const [searching,search]=useState(false)
 const [archive,cache]=useState<Message[]>([])
 const scan=useRef<{remaining:number,base:Message[],pages:Message[],returnLive:boolean}|undefined>(undefined)
 function stopScan(){scan.current=undefined;search(false)}
 const [pending,setPending]=useState<Pending>()
 const outgoing=useRef<Pending|undefined>(undefined)
 const previous=useRef<View|undefined>(undefined)
 const loading=useRef(false)
 const pageTimer=useRef(0)
 const ackTimer=useRef(0)
 const failures=useRef(0)
 function update(p?:Pending){outgoing.current=p;setPending(p)}
 function uncertain(){
   const p=outgoing.current
   if(p)update({...p,failed:true})
   setWaiting(false)
 }
 function action(op:string,text?:string){
   const ws=socket.current
   if(ws?.readyState!==WebSocket.OPEN)return false
   ws.send(JSON.stringify({op,text}))
   return true
 }
 function history(){
   if(!connected||loading.current||outgoing.current||scan.current)return
   loading.current=true
   pageTimer.current=window.setTimeout(()=>{loading.current=false},5000)
   action(previous.current?.History?'older':'history')
 }
 function findTasks(){
   if(!connected||loading.current||outgoing.current||scan.current||!previous.current)return
   const current=previous.current
   scan.current={remaining:5,base:current.Messages??[],pages:[],returnLive:!current.History}
   search(true)
   action(current.History?'older':'history')
 }
 useEffect(()=>{
   if(!searching)return
   const id=setTimeout(()=>socket.current?.close(),30000)
   return ()=>clearTimeout(id)
 },[searching])
 function send(text:string){
   if(!connected||!text||outgoing.current||loading.current||scan.current||previous.current?.History)return false
   if(!action('send',text))return false
   update({text,before:previous.current?.Messages??[],failed:false})
   setWaiting(true)
   ackTimer.current=window.setTimeout(uncertain,30000)
   return true
 }
 useEffect(()=>{
   if(!enabled){setConnected(false);return}
   let disposed=false, timer=0, deadline=0
   const abort=new AbortController()
   let ws:WebSocket|undefined
   setError('');setConnected(false)
   function fail(reason:string,automatic=true){
     if(disposed||timer)return
     clearTimeout(deadline)
     stopScan();setConnected(false);setError(reason);uncertain()
     if(automatic)timer=window.setTimeout(()=>retry(x=>x+1),Math.min(30_000,1500*2**Math.min(failures.current++,5)))
   }
   async function connect(){
    const r=await fetch('/api/dot/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:abort.signal})
    if(disposed)return
    if(!r.ok){
      if(r.status===401||r.status===403){previous.current=undefined;setView(undefined);cache([]);update();fail(t('dot.error'),false);return}
      fail(t(r.status===409?'dot.busy':'dot.error'));return
    }
    const {ticket}=await r.json()
    if(disposed)return
    const url=new URL('/ws/dot',location.href)
    url.protocol=location.protocol==='https:'?'wss:':'ws:'
    const c=new WebSocket(url)
    socket.current=ws=c
    c.onopen=()=>c.send(JSON.stringify(ticket))
    c.onclose=()=>fail(t('dot.error'))
    c.onmessage=e=>{
      if(disposed||timer)return
      clearTimeout(deadline)
      const next:View=JSON.parse(e.data)
      const old=previous.current
      if(old&&old.Name!==next.Name){stopScan();cache([]);update();setWaiting(false)}
      const messages=stripReceipt(next.Messages??[])
      next.Messages=messages
      const job=scan.current
      if(job){
        if(next.History){
          if(job.remaining<0)return
          const expanded=joinPages(messages,job.pages)
          const done=job.pages.length>0&&expanded.length===job.pages.length
          job.pages=expanded
          if(!done&&job.remaining-->0){action('older');return}
          const all=joinPages(job.pages,job.base)
          cache(all)
          if(job.returnLive){job.remaining=-1;action('live');return}
          next.Messages=all
        }else if(job.remaining>=0)return
        stopScan()
      }
      if(next.History){
        if(old?.History)next.Messages=joinPages(messages,old.Messages??[]).slice(0,1200)
        else if(loading.current)action('older')
      }else{
        const p=outgoing.current
        if(p){
          const index=echoed(p.before,messages,p.text)
          if(index>=0){
            clearTimeout(ackTimer.current);update()
            setWaiting(!messages.slice(index+1).some(m=>m.Role==='dot'))
          }
        }else if(messages.at(-1)?.Role==='dot')setWaiting(false)
      }
      if(old?.History||!next.History){loading.current=false;clearTimeout(pageTimer.current)}
      previous.current=next;setView(next);setConnected(true);setError('');failures.current=0
    }
   }
   deadline=window.setTimeout(()=>{
     abort.abort();ws?.close();fail(t('dot.error'))
   },50_000)
   const resume=()=>{
     if(timer && document.visibilityState==='visible')retry(x=>x+1)
   }
   window.addEventListener('online',resume)
   document.addEventListener('visibilitychange',resume)
   connect().catch(()=>fail(t('dot.error')))
   return ()=>{
     window.removeEventListener('online',resume)
     document.removeEventListener('visibilitychange',resume)
     disposed=true;clearTimeout(deadline);abort.abort();ws?.close();clearTimeout(timer);clearTimeout(pageTimer.current);clearTimeout(ackTimer.current);loading.current=false}
 },[attempt,enabled])
 return {view,error,connected,waiting,pending,history,send,searching,findTasks,archive,restore:()=>update(),latest:()=>action('live'),reconnect:()=>{failures.current=0;retry(x=>x+1)}}
}
