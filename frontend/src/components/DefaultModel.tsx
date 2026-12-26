import { PreferenceMenu } from './PreferenceMenu'
import { useEffect, useState } from 'react'
import type { CodexWSClient } from '../api/client'
import type { ModelInfo } from '../types'
import { selectModel, emptySelection, type Selection } from '../modelSelection'
import { Controls } from './ModelPicker'
import { locale } from '../i18n'

export const tr = (cn: string, tw: string, en: string) => (locale === 'en' ? en : locale === 'zh-TW' ? tw : cn)
type Config = { model?: string; model_reasoning_effort?: string; service_tier?: string }
async function config(client: CodexWSClient, cwd?: string) {
  const r = await client.rpc<{
    config: Config
    origins?: Record<string, { name: { type: string }; version: string }>
  }>('config/read', { cwd, includeLayers: false }, 5000)
  return {
    config: r.config,
    version: Object.values(r.origins ?? {}).find((o) => o.name?.type === 'user')?.version,
  }
}
function selection(c: Config, models: ModelInfo[]) {
  const m = c.model ? models.find((m) => m.model === c.model) : (models.find((m) => m.isDefault) ?? models[0])
  if (!m) return null
  return selectModel(m, {
    model: m.model,
    effort: c.model_reasoning_effort ?? m.defaultReasoningEffort ?? '',
    fast: ['fast', 'priority'].includes(c.service_tier ?? ''),
  })
}
export async function readDefaults(client: CodexWSClient, models: ModelInfo[], cwd?: string) {
  return selection((await config(client, cwd)).config, models)
}
export function DefaultModel({ client, models }: { client: CodexWSClient; models: ModelInfo[] }) {
  const [draft, set] = useState<Selection>(emptySelection)
  const [original, save] = useState<Awaited<ReturnType<typeof config>>>()
  const [busy, lock] = useState(false)
  const [note, msg] = useState('')
  const error = tr(
    '无法确认配置，请重新打开核对',
    '無法確認設定，請重新開啟核對',
    'Could not verify defaults. Reopen to check.',
  )
  useEffect(() => {
    let live = true
    config(client)
      .then((r) => {
        if (!live) return
        save(r)
        const value = selection(r.config, models)
        if (value) set(value)
      })
      .catch(() => msg(error))
    return () => {
      live = false
    }
  }, [client, models, error])
  const model = models.find((m) => m.model === draft.model)
  async function write() {
    if (
      !original ||
      !model ||
      !confirm(
        tr(
          '更新 Codex 共享默认值？新会话将使用此设置。',
          '更新 Codex 共用預設值？新對話將使用此設定。',
          'Update shared Codex defaults for new chats?',
        ),
      )
    )
      return
    lock(true)
    try {
      const edits = Object.entries({
        model: draft.model,
        model_reasoning_effort: draft.effort || null,
        service_tier: draft.fast ? 'priority' : 'default',
      }).map(([keyPath, value]) => ({ keyPath, value, mergeStrategy: 'replace' }))
      await client.rpc('config/batchWrite', { edits, expectedVersion: original.version })
      const r = await config(client)
      save(r)
      const next = selection(r.config, models)
      if (next) set(next)
      msg(JSON.stringify(next) === JSON.stringify(draft) ? tr('已保存', '已儲存', 'Saved') : error)
    } catch {
      msg(error)
    } finally {
      lock(false)
    }
  }
  return (
    <fieldset disabled={busy || !original} className="min-w-0">
      <p className="text-sm text-slate-400">
        {tr(
          '与 Codex 共享，适用于新会话。项目配置优先。',
          '與 Codex 共用，適用於新對話。專案設定優先。',
          'Shared with Codex for new chats. Project overrides take precedence.',
        )}
      </p>
      <div className="pref-card my-5">
        <PreferenceMenu
          title={tr('默认模型', '預設模型', 'Default model')}
          value={draft.model || '—'}
          options={Object.fromEntries(models.map((m) => [m.model, m.displayName || m.model]))}
          onChange={(next) => {
            msg('')
            set(selectModel(models.find((m) => m.model === next)!, draft))
          }}
        />
      </div>
      <p className="text-sm text-slate-400">{model?.description}</p>
      {model && (
        <Controls
          model={model}
          selection={draft}
          onChange={(value) => {
            msg('')
            set(value)
          }}
        />
      )}
      <button
        className="my-5 w-full rounded-full bg-sky-600 p-3 text-white disabled:opacity-50"
        disabled={!model}
        onClick={write}
      >
        {tr('保存默认设置', '儲存預設設定', 'Save defaults')}
      </button>
      <p role="status">{note}</p>
    </fieldset>
  )
}
