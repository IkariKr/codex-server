export type Message = {Role:'you'|'dot',Time:string,Text:string}
export type View = {Name:string,Status:string,History:boolean,Messages:Message[]|null}
// The CLI draws a receipt as a continuation line on the latest outgoing message.
export function stripReceipt(items:Message[]){
 const index=items.reduce((last,m,i)=>m.Role==='you'?i:last,-1)
 if(index<0)return items
 const text=items[index].Text.replace(/\n[ \t]*(?:Sending(?:…|\.{3})|Delivered|Read(?: \d{2}:\d{2})?)[ \t]*$/,'')
 return items.map((m,i)=>i===index?{...m,Text:text}:m)
}
const same = (a:Message,b:Message) => a.Role===b.Role && a.Time===b.Time && a.Text===b.Text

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
