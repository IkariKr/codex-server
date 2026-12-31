import {useEffect,useRef,useState} from 'react'
import {Download,FileText,LoaderCircle,Paperclip,X} from 'lucide-react'
import {t} from '../i18n'
import type {DotFile} from '../dotMessages'
import './dot-files.css'

// Retry once for transient read failures only. Never replay a send.
export async function readDotResource(url:string,signal:AbortSignal){
 const get=()=>fetch(url,{cache:'no-store',signal})
 try{
  const response=await get()
  if(![429,502,503,504].includes(response.status))return response
 }catch(error){if(signal.aborted)throw error}
 await new Promise(resolve=>setTimeout(resolve,1200))
 signal.throwIfAborted()
 return get()
}

const imageType=/^image\/(png|jpeg|webp|gif)$/i
const isImage=(f:DotFile)=>imageType.test(f.mime)||/\.(png|jpe?g|webp|gif)$/i.test(f.name)

function LocalFile({file}:{file:File}){
 const [src,set]=useState('')
 useEffect(()=>{
  if(!imageType.test(file.type))return
  const url=URL.createObjectURL(file)
  set(url)
  return ()=>URL.revokeObjectURL(url)
 },[file])
 return src?<img src={src} alt=""/>:<FileText size={20}/>
}

export function transferDotFiles(data:DataTransfer):File[]{
 if(data.files.length)return Array.from(data.files)
 return Array.from(data.items).flatMap(item=>{
  const file=item.kind==='file'&&item.getAsFile()
  return file?[file]:[]
 })
}

export function useDotUploads(owner:string){
 const [files,set]=useState<File[]>([])
 const [error,warn]=useState('')
 const [busy,setBusy]=useState(false)
 const [revision,bump]=useState(0)
 const lock=useRef<AbortController|null>(null)
 const input=useRef<HTMLInputElement>(null)
 useEffect(()=>{
  set([]);warn('');setBusy(false)
  return ()=>{lock.current?.abort();lock.current=null}
 },[owner])

 function add(incoming:FileList|File[]){
  if(lock.current||!incoming.length)return
  const next=[...files,...Array.from(incoming)]
  if(next.length>4||next.some(f=>!f.size)||next.reduce((n,f)=>n+f.size,0)>10*1024*1024){
    warn(t('dot.fileLimit'));return
  }
  set(next);warn('')
 }

 async function send(text:string){
  if(!owner||lock.current||!files.length)return false
  const request=new AbortController()
  lock.current=request
  setBusy(true);warn('')
  const body=new FormData()
  body.append('name',owner);body.append('text',text)
  for(const file of files)body.append('files',file)
  try{
   const response=await fetch('/api/dot/attachments',{method:'POST',body,signal:request.signal})
   if(request.signal.aborted)return false
   if(!response.ok){
    warn(t(response.status===413?'dot.fileLimit':response.status===415?'dot.fileType':response.status===403?'dot.tasksAuth':'dot.failed'))
    return false
   }
   const data=await response.json()
   if(!data.sent||data.name!==owner)throw Error()
   if(request.signal.aborted)return false
   set([]);bump(n=>n+1)
   return true
  }catch{
   if(!request.signal.aborted)warn(t('dot.failed'))
   return false
  }finally{
   if(lock.current===request){lock.current=null;setBusy(false)}
  }
 }

 const strip=<>
  {error&&<small role="alert">{error}</small>}
  {files.length>0&&<div className="dot-picks">
   {files.map((file,i)=><div key={i+file.name}>
    <LocalFile file={file}/><span>{file.name}</span>
    <button type="button" disabled={busy} aria-label={t('dot.removeFile')+' '+file.name} onClick={()=>{set(files.filter((_,j)=>j!==i));warn('')}}><X size={17}/></button>
   </div>)}
  </div>}
 </>
 const picker=<>
  <input type="file" multiple hidden ref={input} onChange={e=>{if(e.target.files)add(e.target.files);e.target.value=''}}/>
  <button type="button" className="dot-attach" disabled={busy} aria-label={t('dot.attach')} onClick={()=>input.current?.click()}><Paperclip size={21}/></button>
 </>
 return {picker,strip,files,busy,send,revision,add}
}

type Preview={url:string,kind:'image'|'pdf'|'text'|'other',text?:string}
export function BubbleFile({owner,file}:{owner:string,file:DotFile}){
 const button=useRef<HTMLButtonElement>(null)
 const dialog=useRef<HTMLDialogElement>(null)
 const [preview,set]=useState<Preview>()
 const [failed,fail]=useState(false)
 const [attempt,retry]=useState(0)
 const [load,start]=useState(false)
 const [zoom,enlarge]=useState(false)
 const image=isImage(file)
 useEffect(()=>{
  if(!image||load)return
  const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))start(true)})
  observer.observe(button.current!)
  return ()=>observer.disconnect()
 },[image,load])
 useEffect(()=>{
  if(!load)return
  const request=new AbortController()
  let url=''
  async function fetchFile(){
   const query=new URLSearchParams({name:owner,id:file.id})
   const response=await readDotResource('/api/dot/attachments?'+query,request.signal)
   if(!response.ok)throw Error()
   const blob=await response.blob()
   const pdf=/\.pdf$/i.test(file.name)&&(await blob.slice(0,5).text())==='%PDF-'
   const textFile=blob.size<=2*1024*1024&&(/\.(txt|md|log|json|csv|tsv|py|js|ts|yaml|yml|xml|css|html|go|rs)$/i.test(file.name)||file.mime?.startsWith('text/'))
   const text=textFile?await blob.text():undefined
   if(request.signal.aborted)return
   const kind=imageType.test(blob.type)?'image':pdf?'pdf':textFile?'text':'other'
   // Never turn a server-provided active document into a same-origin page.
   url=URL.createObjectURL(blob.slice(0,blob.size,kind==='image'?blob.type:pdf?'application/pdf':'application/octet-stream'))
   set({url,kind,text})
  }
  void fetchFile().catch(()=>{if(!request.signal.aborted)fail(true)})
  return ()=>{request.abort();if(url)URL.revokeObjectURL(url)}
 },[load,owner,file.id,file.mime,file.name,attempt])
 return <>
  <button type="button" ref={button} className={'dot-file'+(image?' photo':'')} aria-label={file.name}
    onClick={()=>{start(true);enlarge(false);dialog.current?.showModal()}}>
   {preview?.kind==='image'?<img src={preview.url} alt={file.name}/>:<>
    {load&&!failed&&!preview?<LoaderCircle size={18} className="motion-safe:animate-spin"/>:<FileText size={20}/>}
    <span>{file.name}</span></>}
  </button>
  <dialog className="dot-preview" ref={dialog} aria-label={file.name}
   onCancel={e=>e.stopPropagation()}
   onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
   <div className="dot-preview-bar">
    <button aria-label={t('core.back')} onClick={()=>dialog.current?.close()}><X/></button>
    <span>{file.name}</span>
    {preview&&<a href={preview.url} download={file.name} aria-label={t('dot.fileDownload')}><Download/></a>}
   </div>
   <div className="dot-preview-body">
    {failed?<p role="alert">{t('dot.fileError')}<button className="dot-retry" onClick={()=>{fail(false);retry(n=>n+1)}}>{t('dot.retryFile')}</button></p>:!preview?<p role="status">{t('dot.fileLoad')}</p>:
     preview.kind==='image'?<button className={zoom?'zoom':''} onClick={()=>enlarge(!zoom)}><img src={preview.url} alt={file.name}/></button>:
     preview.kind==='text'?<pre>{preview.text}</pre>:
     preview.kind==='pdf'?<iframe title={file.name} src={preview.url} sandbox=""/>:<p>{t('dot.fileExternal')}</p>}
   </div>
  </dialog>
 </>
}
