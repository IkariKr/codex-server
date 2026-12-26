import { useEffect, useRef, useState } from 'react'
import type { CodexWSClient } from '../api/client'

type Support = 'checking' | 'unavailable' | 'unknown' | 'supported'
const unsupported = new WeakSet<CodexWSClient>()
const probes = new WeakMap<CodexWSClient, Promise<Support>>()
const request = 'thread/prediction/request'

function unavailable(err: unknown) {
  return (err as {code?: number})?.code === -32601
}

// No capability flag is advertised. Never send a real conversation in a settings probe.
function probe(client: CodexWSClient) {
  const existing = probes.get(client)
  if (existing) return existing
  const nil = '00000000-0000-0000-0000-000000000000'
  const pending = client.rpc(request, {threadId:nil, sourceTurnId:nil}, 5000)
    .then<Support>(() => 'supported')
    .catch((err): Support => unavailable(err) ? 'unavailable' : 'unknown')
    .then(state => {
      if (state === 'unavailable') unsupported.add(client)
      else unsupported.delete(client)
      probes.delete(client)
      return state
    })
  probes.set(client,pending)
  return pending
}

export function usePredictionSupport(client: CodexWSClient|null): Support {
  const [support, setSupport] = useState<Support>('checking')
  useEffect(() => {
    let active = true
    const check = () => {
      if (!client) return setSupport('unknown')
      setSupport('checking')
      void probe(client).then(state => { if (active) setSupport(state) })
    }
    check()
    const off = client?.onConnectionChange(open => {
      if (open) check()
      else setSupport('unknown')
    })
    return () => {active=false;off?.()}
  }, [client])
  return support
}

// Listen only to live completions. Hydrating a thread, editing a draft or switching
// devices must not initiate extra inference for historical turns.
export function usePrediction(client: CodexWSClient|null, threadId: string|null, enabled: boolean) {
  const [value, setValue] = useState<{threadId:string,text:string}>()
  const last = useRef<{threadId:string,id:string}|undefined>(undefined)
  useEffect(() => {
    setValue(undefined)
    if (!enabled || !client || !threadId) return
    let source: string|undefined
    let timer: number|undefined
    function clear() {
      source = undefined
      window.clearTimeout(timer)
      setValue(undefined)
    }
    const off = client.onEnvelope(({kind,method,params}) => {
      if (kind !== 'notification') return
      if (method === 'account/updated') return clear()
      if (params?.threadId !== threadId) return
      if (method === 'turn/started') return clear()
      if (method === 'turn/completed') {
        const turn = params.turn as {id?:string,status?:string}|undefined
        const id = turn?.id
        if (!id || (last.current?.threadId === threadId && last.current.id === id)) return
        clear()
        last.current = {threadId,id}
        if (turn.status !== 'completed' || document.hidden || unsupported.has(client)) return
        source = id
        timer = window.setTimeout(clear,30000)
        void client.rpc(request,{threadId,sourceTurnId:id},15000).catch(err => {
          if (unavailable(err)) unsupported.add(client)
          if (source === id) clear()
        })
      } else if (method === 'thread/prediction/updated' && source && params.sourceTurnId === source) {
        const result = params.result as {type?:string,text?:unknown}|undefined
        source = undefined
        if (result?.type === 'completed' && typeof result.text === 'string' && result.text.trim()) {
          setValue({threadId,text:result.text.trim()})
        }
      }
    })
    const disconnect = client.onConnectionChange(() => {unsupported.delete(client);clear()})
    return () => {source=undefined;window.clearTimeout(timer);off();disconnect()}
  }, [client,threadId,enabled])
  return {prediction:enabled && value?.threadId === threadId ? value.text : '', discard:()=>setValue(undefined)}
}
