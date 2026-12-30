export type Message = {Role:'you'|'dot',Time:string,Text:string,Read?:boolean}
export type View = {Name:string,Status:string,History:boolean,Messages:Message[]|null}
// The CLI draws a receipt as a continuation line on the latest outgoing message.
export function stripReceipt(items:Message[]){
 const index=items.reduce((last,m,i)=>m.Role==='you'?i:last,-1)
 if(index<0)return items
 const text=items[index].Text.replace(/\n[ \t]*(?:Sending(?:…|\.{3})|Delivered|Read(?: \d{2}:\d{2})?)[ \t]*$/,'')
 return items.map((m,i)=>i===index?{...m,Text:text,Read:/\n[ \t]*Read(?: \d{2}:\d{2})?[ \t]*$/.test(m.Text)}:m)
}
const same = (a:Message,b:Message) => a.Role===b.Role && a.Time===b.Time && a.Text===b.Text

// Live snapshots are rolling windows without message IDs. Anchor on the
// previous tail, allowing the last response to grow while it streams.
export function newReplies(before:Message[],after:Message[]){
 const tail=before.at(-1)
 let start=0
 if(tail){
   let best=-1
   for(let i=0;i<after.length;i++){
     const m=after[i]
     const streaming=tail.Role==='dot'&&m.Role==='dot'&&tail.Time===m.Time&&
       (m.Text.startsWith(tail.Text)||tail.Text.startsWith(m.Text))
     if(!same(tail,m)&&!streaming)continue
     const overlap=Math.min(i,before.length-1)
     if(!before.slice(-overlap-1,-1).every((row,j)=>same(row,after[i-overlap+j])))continue
     if(overlap>best){best=overlap;start=i+1}
   }
   if(!start){
     const anchor=after.findIndex(m=>same(tail,m))
     if(anchor>=0)start=anchor+1
   }
 }
 return after.slice(start).filter(m=>m.Role==='dot').length
}

// Terminal pages overlap. Match sequences, keeping repeated messages inside a page.
export function joinPages(left:Message[],right:Message[]){
  for(let n=Math.min(left.length,right.length);n>0;n--){
    if(left.slice(-n).every((m,i)=>same(m,right[i])))return [...left,...right.slice(n)]
  }
  return [...left,...right]
}

export function echoed(previous:Message[],next:Message[],text:string){
  const normalize=(s:string)=>s.replace(/\s/g,'')
  const matches=(m:Message)=>m.Role==='you'&&normalize(m.Text)===normalize(text)
  const index=next.reduce((last,m,i)=>matches(m)?i:last,-1)
  if(index<0)return -1
  const last=next[index]
  const count=(items:Message[])=>items.filter(m=>matches(m)&&m.Time===last.Time).length
  return count(next)>count(previous)?index:-1
}

export function linkedTasks(messages:Message[]){
 const rows:{title:string,status:string,body:string,time:string}[]=[]
 for(const m of [...messages].reverse()){
  if(m.Role!=='dot')continue
  const lines=m.Text.split('\n')
  for(const line of lines){
    const chip=/^\s*(›_|◷)\s+(.+?)\s{2,}(\S.*)$/.exec(line)
    if(!chip)continue
    rows.push({title:chip[2],status:chip[3],time:m.Time,body:lines.filter(l=>!/^\s*(›_|◷)\s/.test(l)).join('\n')})
  }
 }
 return rows
}

export type DotFile={id:string,name:string,mime:string}
export type ActivityRef={files?:DotFile[],messageId?:string,id:string,title:string,role:string,time:string,text:string}
export function matchActivity(messages:Message[],refs:ActivityRef[]){
 const key=(role:string,time:string,text:string)=>JSON.stringify([role,time,text.replace(/\s/g,'')])
 const counts=new Map<string,number>()
 for(const m of messages){
  const k=key(m.Role,m.Time,m.Text)
  counts.set(k,(counts.get(k)??0)+1)
 }
 const byKey=new Map<string,ActivityRef|undefined>()
 for(const ref of refs){
  // Match the CLI's ordered paperclip labels, including repeated names.
  const labels=ref.files?.map(file=>'📎 '+file.name).join('')??''
  const k=key(ref.role,ref.time,ref.text+labels)
  byKey.set(k,byKey.has(k)?undefined:ref)
 }
 return messages.map(m=>{
  const k=key(m.Role,m.Time,m.Text)
  return counts.get(k)===1?byKey.get(k):undefined
 })
}
