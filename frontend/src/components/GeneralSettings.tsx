import { useState, useEffect } from 'react'
import { tr } from './DefaultModel'
import { PreferenceMenu } from './PreferenceMenu'
import { usePreferences, updatePrefs } from '../preferences'
import { usePredictionSupport } from './usePrediction'
import type { CodexWSClient } from '../api/client'
import { configEdit, readShared, type SharedData } from '../sharedSettings'
import { levels } from '../modelSelection'
import type { ModelInfo } from '../types'
import { label } from './ModelPicker'

type Client = CodexWSClient | null
function SearchMode({ client }: { client: Client }) {
  const [state, set] = useState<SharedData['permissions']>()
  const [busy, lock] = useState(false)
  const [error, fail] = useState(false)
  const [revision, reload] = useState(0)
  useEffect(() => {
    if (!client) return
    let stale = false
    const refresh = () => {
      if (!document.hidden) reload((x) => x + 1)
    }
    document.addEventListener('visibilitychange', refresh)
    readShared(client.rpc.bind(client), 'permissions')
      .then((r) => {
        if (!stale) set(r.permissions)
      })
      .catch(() => {
        if (!stale) {
          set(undefined)
          fail(true)
        }
      })
    return () => {
      stale = true
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [client, revision])
  const choices = {
    disabled: tr('关闭', '關閉', 'Off'),
    cached: tr('缓存搜索', '快取搜尋', 'Cached'),
    live: tr('实时搜索', '即時搜尋', 'Live'),
  }
  const allowed = state?.requirements?.allowedWebSearchModes
  const options = Object.fromEntries(Object.entries(choices).filter(([k]) => !allowed || allowed.includes(k)))
  const value = state?.config.config.web_search
  async function write(next: string) {
    if (
      !client ||
      !state ||
      busy ||
      value === next ||
      !confirm(
        tr(
          '将修改 Codex 共享的网络搜索设置，新会话生效。',
          '將修改 Codex 共用的網路搜尋設定，新對話生效。',
          'Change shared Codex web search for new chats?',
        ),
      )
    )
      return
    lock(true)
    fail(false)
    try {
      await client.rpc('config/value/write', configEdit(state.config, 'web_search', next))
      const result = await readShared(client.rpc.bind(client), 'permissions')
      set(result.permissions)
      fail(result.permissions?.config.config.web_search !== next)
    } catch {
      fail(true)
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <h3>Codex</h3>
      <div className="pref-card">
        <PreferenceMenu
          title={tr('网络搜索', '網路搜尋', 'Web search')}
          value={value ?? (state ? tr('默认', '預設', 'Default') : '—')}
          options={options}
          disabled={!state?.readable || busy || !Object.keys(options).length}
          onChange={write}
        />
      </div>
      <p className="pref-note">
        {error
          ? tr('无法核对设置，请重新打开。', '無法核對設定，請重新開啟。', 'Could not verify. Reopen to check.')
          : tr(
              '与 Codex 共享，适用于新会话。',
              '與 Codex 共用，適用於新對話。',
              'Shared with Codex for new chats.',
            )}
      </p>
    </>
  )
}
export function GeneralSettings({ client, models, dot }: { client: Client; models: ModelInfo[]; dot: boolean }) {
  const p = usePreferences()
  const support = usePredictionSupport(client)
  const startup: Record<string, string> = {
    last: tr('上次会话', '上次對話', 'Last chat'),
    list: tr('会话列表', '對話清單', 'Chat list'),
  }
  if (dot) startup.dot = 'dot'
  const all = [...new Set(models.flatMap(levels))]
  const selected = all.filter((x) => !p.hiddenEfforts.includes(x))
  const locked = models.flatMap((m) => {
    const a = levels(m).filter((x) => selected.includes(x))
    return a.length === 1 ? a : []
  })
  const toggle = (key: 'enter' | 'steer' | 'predictions' | 'haptic' | 'showMode' | 'showBranch' | 'showReplySpeed', name: string, disabled = false) => (
    <button
      role="switch"
      className="pref-row"
      aria-checked={!disabled && p[key]}
      disabled={disabled}
      onClick={() => updatePrefs({ [key]: !p[key] })}
    >
      {name}
      <i />
    </button>
  )
  return (
    <>
      <div className="pref-card">
        <PreferenceMenu
          title={tr('起始页面', '起始頁面', 'Start page')}
          value={dot && p.startDot ? 'dot' : p.restore ? 'last' : 'list'}
          options={startup}
          onChange={(v) => updatePrefs({ restore: v === 'last', startDot: v === 'dot' })}
        />
        {toggle('enter', tr('按 Enter 发送', '按 Enter 傳送', 'Send with Enter'))}
        {toggle('steer', tr('运行时直接引导', '執行時直接引導', 'Steer while running'))}
        {'vibrate' in navigator && toggle('haptic', tr('触觉反馈', '觸覺回饋', 'Haptic feedback'))}
      </div>
      <p className="pref-note">
        {tr(
          '关闭直接引导后，新消息会排队等待当前任务完成。',
          '關閉直接引導後，新訊息會排隊等候目前工作完成。',
          'With steering off, messages wait for the running task to finish.',
        )}
      </p>
      <label>
        <h3>{tr('新建会话默认目录', '新對話預設目錄', 'Default folder for new chats')}</h3>
        <input
          className="pref-card w-full p-4"
          placeholder={tr('输入目录', '輸入目錄', 'Enter folder')}
          value={p.directory}
          onChange={(e) => updatePrefs({ directory: e.target.value })}
        />
      </label>
      <h3>{tr('输入框状态栏', '輸入框狀態列', 'Composer status bar')}</h3>
      <div className="pref-card">
        {toggle('showMode', tr('模式切换', '模式切換', 'Mode switch'))}
        {toggle('showBranch', tr('Git 分支', 'Git 分支', 'Git branch'))}
        {toggle('showReplySpeed', tr('首字耗时与正文速度', '首字耗時與正文速度', 'First token and text speed'))}
      </div>
      <h3>{tr('智能', '智慧', 'Intelligence')}</h3>
      <div className="pref-card">
        {!!all.length && (
          <PreferenceMenu
            title={tr('可用推理强度', '可用推理強度', 'Reasoning levels')}
            value={tr(
              '已选择 ' + selected.length + ' 项',
              '已選擇 ' + selected.length + ' 項',
              selected.length + ' selected',
            )}
            selected={selected}
            locked={locked}
            options={Object.fromEntries(all.map((v) => [v, label(v)]))}
            onChange={(key) =>
              updatePrefs({
                hiddenEfforts: !key
                  ? []
                  : selected.includes(key)
                    ? [...p.hiddenEfforts, key]
                    : p.hiddenEfforts.filter((x) => x !== key),
              })
            }
          />
        )}
        {toggle(
          'predictions',
          tr('消息预测 · 实验性', '訊息預測 · 實驗性', 'Message predictions · Beta'),
          support === 'unavailable' || support === 'checking',
        )}
      </div>
      <p className="pref-note">
        {support === 'unavailable'
          ? tr(
              '当前 Codex 版本不支持消息预测。',
              '目前 Codex 版本不支援訊息預測。',
              'Predictions are unavailable in this Codex version.',
            )
          : tr(
              '点击预测文字或按 Tab 填入草稿，可能消耗额外额度。',
              '點擊預測文字或按 Tab 填入草稿，可能消耗額外額度。',
              'Tap or press Tab to fill the draft. Predictions may use extra quota.',
            )}
      </p>
      <SearchMode client={client} />
    </>
  )
}
