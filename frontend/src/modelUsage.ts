type WindowLimit = {usedPercent:number;windowDurationMins?:number|null;resetsAt?:number|null}
export type ResetCredit = {
  id: string
  resetType: string
  status: string
  grantedAt: number
  expiresAt: number | null
  title?: string | null
  description?: string | null
}
export type Snapshot = {
  limitName?:string|null
  credits?:{balance:string|null;hasCredits:boolean;unlimited:boolean}|null
  limitId?:string|null
  normalModelSlug?:string|null
  primary?:WindowLimit|null
  secondary?:WindowLimit|null
}
export type RateLimits = {
  accountId?:string|null
  rateLimitResetCredits?:{availableCount:number;credits:ResetCredit[]|null}|null
  rateLimits?:Snapshot
  rateLimitsByLimitId?:Record<string,Snapshot>|null
}

export function selectPool(data:RateLimits, model?:string) {
  const pools=data.rateLimitsByLimitId??{}
  const exact=model && Object.hasOwn(pools,model) ? pools[model] : undefined
  const matching=model ? Object.values(pools).filter(s=>s?.normalModelSlug===model) : []
  return exact ?? (matching.length===1 ? matching[0] : undefined) ?? pools.codex ?? data.rateLimits
}

export function getWindow(pool:Snapshot|undefined,minutes:number,now:number) {
  const win=[pool?.primary,pool?.secondary].find(w=>w?.windowDurationMins===minutes)
  if(!win || !Number.isFinite(win.usedPercent)) return
  const left=Math.max(0,Math.min(100,100-win.usedPercent))
  const reset=typeof win.resetsAt==='number'&&Number.isFinite(win.resetsAt) ? win.resetsAt*1000 : undefined
  if(reset!==undefined && reset<=now)return
  return {left,remaining:reset===undefined?undefined:Math.ceil((reset-now)/60000)}
}
