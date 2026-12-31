import {useEffect,useRef,useState,type ReactNode} from 'react'
import {ArrowLeft,Keyboard,X} from 'lucide-react'
import {t} from '../i18n'
import './dot-browser.css'

type Mode='sleeping'|'loading'|'observe'|'other'|'control'|'pending'|'failed'

function connect(video:HTMLVideoElement,owner:string,wake:boolean,update:(mode:Mode)=>void){
 const pc=new RTCPeerConnection()
 const abort=new AbortController()
 pc.addTransceiver('audio',{direction:'inactive'})
 pc.addTransceiver('video',{direction:'recvonly'})
 const dc=pc.createDataChannel('')
 let peer='',request='',controlled=false,other=false,initialized=false
 let timer=window.setTimeout(fail,wake?95000:45000)
 function event(action:string){
   if(dc.readyState==='open')dc.send(JSON.stringify({event:'control/'+action,request_id:action==='request'?request:undefined}))
 }
 function stop(){
   if(abort.signal.aborted)return
   abort.abort()
   clearTimeout(timer)
   if(controlled||request)event('release')
   dc.close()
   pc.close()
   video.srcObject=null
   window.removeEventListener('pagehide',fail)
 }
 function fail(){
   if(abort.signal.aborted)return
   stop()
   update('failed')
 }
 function ready(){
   if(!initialized||!peer||!video.videoWidth||dc.readyState!=='open'||abort.signal.aborted||request)return
   clearTimeout(timer)
   update(controlled?'control':other?'other':'observe')
 }
 window.addEventListener('pagehide',fail)
 pc.onconnectionstatechange=()=>{if(['failed','disconnected','closed'].includes(pc.connectionState))fail()}
 pc.ontrack=e=>{
   if(e.track.kind!=='video'||abort.signal.aborted)return
   video.onplaying=ready
   video.srcObject=e.streams[0]??new MediaStream([e.track])
   e.track.onended=fail
   void video.play().catch(fail)
 }
 dc.onclose=dc.onerror=fail
 dc.onmessage=e=>{
   if(typeof e.data!=='string'||abort.signal.aborted)return
   let msg
   try{msg=JSON.parse(e.data)}catch{return}
   switch(msg?.event){
     case 'signal/provide':peer=msg.id;break
     case 'system/init':
       peer=msg.session_id||peer
       initialized=true
       other=!!msg.control_host?.has_host
       break
     case 'control/host':
       other=msg.has_host===true&&msg.host_id!==peer
       if(!request&&controlled&&(other||msg.has_host===false))controlled=false
       break
     case 'control/locked':
       if(!request||controlled||msg.id!==peer||msg.request_id&&msg.request_id!==request)return
       controlled=true;other=false;request='';break
     case 'control/release':
       if(msg.id!==peer)return
       controlled=false;request='';break
     default:return
   }
   ready()
 }
 void (async()=>{
   const offer=await pc.createOffer()
   await pc.setLocalDescription(offer)
   const r=await fetch('/api/dot/browser',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({name:owner,wake,sdp:offer.sdp}),signal:abort.signal})
   if(abort.signal.aborted)return
   if(r.status===425&&!wake){
     stop()
     update('sleeping')
     return
   }
   if(!r.ok)throw Error()
   const {sdp}=await r.json()
   await pc.setRemoteDescription({type:'answer',sdp})
 })().catch(fail)
 function packet(kind:number,x:number,y=0){
   if(!controlled||request||dc.readyState!=='open')return
   const data=new DataView(new ArrayBuffer(kind<3?7:11))
   data.setUint8(0,kind)
   data.setUint16(1,data.byteLength-3,true)
   if(kind<3){data.setUint16(3,x,true);data.setUint16(5,y,true)}
   else data.setBigUint64(3,BigInt(x),true)
   dc.send(data.buffer)
 }
 function key(code:number){packet(3,code);packet(4,code)}
 return {stop,key,
   toggle(){
     if(request||other||!peer||!initialized||dc.readyState!=='open')return
     request=controlled?'release':Array.from(crypto.getRandomValues(new Uint8Array(16)),(b,i)=>
       ([4,6,8,10].includes(i)?'-':'')+(i===6?(b&15)|64:i===8?(b&63)|128:b).toString(16).padStart(2,'0')).join('')
     update('pending')
     timer=window.setTimeout(fail,10000)
     event(controlled?'release':'request')
   },
   type(text:string){
     for(const c of text){
       const code=c.codePointAt(0)!
       key(code===10?0xff0d:code<256?code:0x1000000+code)
     }
   },
   click(x:number,y:number){packet(1,x,y);key(1)},
   scroll(y:number){packet(2,0,Math.round(Math.max(-500,Math.min(500,y))))}
 }
}

export function DotBrowser({visible,owner,name,children,close}:{visible:boolean,owner?:string,name:string,children:ReactNode,close:()=>void}){
 const video=useRef<HTMLVideoElement>(null)
 const session=useRef<ReturnType<typeof connect>|null>(null)
 const [mode,setMode]=useState<Mode>('loading')
 const [attempt,retry]=useState(0)
 const view=useRef({zoom:1,x:0,y:0})
 function position(zoom:number,x:number,y:number){
   const v=video.current
   if(!v?.videoWidth||!v.videoHeight)return
   const w=v.clientWidth,h=v.clientHeight
   const fit=Math.min(w/v.videoWidth,h/v.videoHeight)
   const clamp=(value:number,overflow:number)=>{
     const limit=Math.max(0,overflow/2)
     return Math.min(limit,Math.max(-limit,value))
   }
   x=clamp(x,v.videoWidth*fit*zoom-w)
   y=clamp(y,v.videoHeight*fit*zoom-h)
   view.current={zoom,x,y}
   v.style.transform='translate3d('+x+'px,'+y+'px,0) scale('+zoom+')'
 }
 useEffect(()=>{
   const v=video.current!
   const resize=()=>{const {zoom,x,y}=view.current;position(zoom,x,y)}
   const observer=new ResizeObserver(resize)
   observer.observe(v)
   v.addEventListener('resize',resize)
   return ()=>{observer.disconnect();v.removeEventListener('resize',resize)}
 },[])
 const viewing=useRef(visible)
 useEffect(()=>{viewing.current=visible},[visible])
 const [foreground,setForeground]=useState(!document.hidden)
 useEffect(()=>{
   function visibility(){setForeground(!document.hidden)}
   document.addEventListener('visibilitychange',visibility)
   return ()=>document.removeEventListener('visibilitychange',visibility)
 },[])
 const [keyboard,show]=useState(false)
 const gesture=useRef({x:0,y:0,lastX:0,lastY:0,distance:0,moved:false})
 useEffect(()=>{
   setMode('loading')
   view.current={zoom:1,x:0,y:0}
   video.current!.style.transform=''
   if(!foreground)return
   if(!owner||!window.RTCPeerConnection){setMode('failed');return}
   try{
     const current=connect(video.current!,owner,viewing.current,setMode)
     session.current=current
     return ()=>{current.stop();session.current=null}
   }catch{setMode('failed')}
 },[owner,attempt,foreground])
 // Only a passive viewer may survive returning to chat.
 const previous=useRef(visible)
 useEffect(()=>{
   if(visible&&mode==='sleeping')retry(n=>n+1)
   if(previous.current&&!visible){
     position(1,0,0)
     show(false)
     if(mode==='control'||mode==='pending'){
       session.current?.stop()
       retry(n=>n+1)
     }
   }
   previous.current=visible
 },[visible,mode])
 const mine=mode==='control'
 useEffect(()=>{if(!mine)show(false)},[mine])
 useEffect(()=>{
   if(!visible)return
   const onKey=(e:KeyboardEvent)=>{
     if(e.key!=='Escape'||e.defaultPrevented||e.isComposing)return
     if(!window.matchMedia('(min-width: 1024px)').matches)return
     if(document.querySelector('dialog[open]'))return
     e.preventDefault()
     e.stopPropagation()
     close()
   }
   window.addEventListener('keydown',onKey,true)
   return ()=>window.removeEventListener('keydown',onKey,true)
 },[visible,close])
 const waiting=mode==='loading'||mode==='sleeping'||mode==='failed'
 const distance=(a:React.TouchList)=>Math.hypot(a[0].clientX-a[1].clientX,a[0].clientY-a[1].clientY)
 return <section className="db" inert={!visible} style={{visibility:visible?'visible':'hidden'}} role="dialog" aria-label={t('browser.title',{name})}
   onClick={e=>{if(visible&&e.target===e.currentTarget&&window.matchMedia('(min-width: 1024px)').matches)close()}}>
   <div className="db-window">
   {visible&&<div className="db-top">
     <button aria-label={t('core.back')} onClick={close}>{waiting?<ArrowLeft/>:<X/>}</button>
     <strong>{t('browser.title',{name})}</strong>
     {!waiting&&<small role="status">{mine?t('browser.mine'):mode==='pending'?t('browser.pending'):mode==='other'?t('browser.other'):t('browser.owner',{name})}</small>}
   </div>}
   <div className="db-screen"
    onTouchStart={e=>{
      const a=e.touches
      const x=(a[0].clientX+(a[1]??a[0]).clientX)/2
      const y=(a[0].clientY+(a[1]??a[0]).clientY)/2
      gesture.current={x,y,lastX:x,lastY:y,distance:a.length===2?distance(a):0,moved:a.length>1}
    }}
    onTouchCancel={()=>{gesture.current.moved=true}}
    onTouchMove={e=>{
      const g=gesture.current,a=e.touches
      const {zoom,x,y}=view.current
      if(a.length===2&&g.distance){
        const r=e.currentTarget.getBoundingClientRect()
        const mx=(a[0].clientX+a[1].clientX)/2,my=(a[0].clientY+a[1].clientY)/2
        const d=Math.max(1,distance(a))
        const next=Math.max(1,Math.min(6,zoom*d/g.distance))
        // Preserve the video point between the fingers while scaling and panning.
        const cx=r.left+r.width/2,cy=r.top+r.height/2
        position(next,mx-cx-(g.lastX-cx-x)*next/zoom,my-cy-(g.lastY-cy-y)*next/zoom)
        g.distance=d;g.lastX=mx;g.lastY=my
        return
      }
      if(a.length!==1||g.distance)return
      const px=a[0].clientX,py=a[0].clientY
      if(Math.hypot(px-g.x,py-g.y)>5)g.moved=true
      if(!g.moved)return
      if(zoom>1)position(zoom,x+px-g.lastX,y+py-g.lastY)
      else if(mine)session.current?.scroll(g.lastY-py)
      g.lastX=px;g.lastY=py
    }}>
    <video ref={video} playsInline muted autoPlay
      onPointerDown={e=>{if(e.pointerType==='mouse')gesture.current.moved=false}}
      onWheel={e=>{if(mine&&view.current.zoom===1)session.current?.scroll(e.deltaY)}}
      onClick={e=>{
        if(!mine||gesture.current.moved)return
        const v=e.currentTarget,r=v.getBoundingClientRect()
        const scale=Math.min(r.width/v.videoWidth,r.height/v.videoHeight)
        const x=(e.clientX-r.left-r.width/2)/scale+v.videoWidth/2
        const y=(e.clientY-r.top-r.height/2)/scale+v.videoHeight/2
        if(x>=0&&x<v.videoWidth&&y>=0&&y<v.videoHeight)session.current?.click(x,y)
      }}/>
   </div>
   {!visible?null:waiting?<div className="db-loading">
     <div>{children}</div>
     {mode!=='failed'?t('dot.loading'):<>{t('browser.failed')}<button onClick={()=>retry(attempt+1)}>{t('dot.retry')}</button></>}
   </div>:<div className="db-controls">
     {mine&&keyboard&&<div className="db-input">
       <input autoFocus autoComplete="off" maxLength={512} placeholder={t('browser.type')}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return
          if(e.key==='Enter'){
            if(e.currentTarget.value)session.current?.type(e.currentTarget.value)
            else session.current?.key(0xff0d)
            e.currentTarget.value=''
          }else if(e.key==='Backspace'&&!e.currentTarget.value)session.current?.key(0xff08)
        }}/>
       <button onClick={e=>{const input=e.currentTarget.previousElementSibling as HTMLInputElement
         if(input.value)session.current?.type(input.value)
         else session.current?.key(0xff0d)
         input.value='';input.focus()}}>&#8629;</button>
     </div>}
     <button disabled={mode==='pending'||mode==='other'} onClick={()=>session.current?.toggle()}>
       {mine?t('browser.release'):mode==='pending'?t('browser.pending'):t('browser.take')}
     </button>
     {mine&&<button aria-label={t('browser.keyboard')} onClick={()=>show(!keyboard)}><Keyboard/></button>}
   </div>}
   </div>
 </section>
}
