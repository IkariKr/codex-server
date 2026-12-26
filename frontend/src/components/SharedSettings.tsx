import { PreferenceMenu } from './PreferenceMenu'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { locale } from '../i18n'
import {
  canInstall,
  configEdit,
  readShared,
  type Rpc,
  type SharedData,
  type SharedSection,
} from '../sharedSettings'

const t = (cn: string, tw: string, en: string) => (locale === 'zh-CN' ? cn : locale === 'zh-TW' ? tw : en)
const unknown = t('未知', '未知', 'Unknown')
const shared = t(
  '更改会影响使用同一配置的 Codex 客户端，已有会话可能需要重新打开。',
  '變更會影響使用相同設定的 Codex 用戶端，現有對話可能需要重新開啟。',
  'Changes affect clients sharing this Codex configuration. Existing conversations may need reopening.',
)
const button = 'shrink-0 py-2 text-sm text-sky-400 disabled:opacity-50'
const row = 'flex items-center justify-between gap-3 border-b border-slate-700/40 py-3'
const muted = 'text-sm text-slate-400'
const control = 'rounded-xl border border-slate-700 bg-slate-900 p-2 text-sm text-slate-100'
const states: Record<string, string> = {
  linked: t('共享同一个服务', '共用同一服務', 'Shared server'),
  separate: t('独立运行', '獨立執行', 'Separate server'),
  closed: t('未启动', '未啟動', 'Not running'),
  connected: t('已连接', '已連線', 'Connected'),
  failed: t('失败', '失敗', 'Failed'),
  disabled: t('已停用', '已停用', 'Disabled'),
  starting: t('正在启动', '正在啟動', 'Starting'),
  notStarted: t('未启动', '未啟動', 'Not started'),
  authenticationRequired: t('需要登录', '需要登入', 'Sign-in required'),
  cancelled: t('已取消', '已取消', 'Cancelled'),
}
const policy: Record<string, string> = {
  untrusted: t('不受信任时审批', '不受信任時核准', 'Untrusted'),
  'on-request': t('按需审批', '按需核准', 'On request'),
  never: t('从不请求审批', '從不請求核准', 'Never request approval'),
  'read-only': t('只读', '唯讀', 'Read only'),
  'workspace-write': t('工作区写入', '工作區寫入', 'Workspace write'),
  'danger-full-access': t('完全访问（无沙箱）', '完整存取（無沙箱）', 'Full access (no sandbox)'),
}

type Props = { section: SharedSection; rpc: Rpc; cwd?: string; threadId?: string }
export function SharedSettings(props: Props) {
  return <Panel key={props.section} {...props} />
}

function Panel({ section, rpc, cwd, threadId }: Props) {
  const [data, setData] = useState<SharedData>({})
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const client = useRef(rpc)
  client.current = rpc
  const gate = useRef(false)
  const generation = useRef(0)
  const load = useCallback(
    async (search = '', write?: { method: string; params: Record<string, unknown> }) => {
      if (gate.current) return
      gate.current = true
      const id = ++generation.current
      setBusy(true)
      setNote('')
      let saved = false
      try {
        if (write) {
          await client.current(write.method, write.params)
          saved = true
          if (/^(skills|plugin)\//.test(write.method)) window.dispatchEvent(new Event('codex-skills-changed'))
        }
        const result = await readShared(client.current, section, cwd, threadId, search)
        if (generation.current !== id) return
        setData(result)
        if (saved)
          setNote(
            t(
              '已提交，下方显示重新读取的状态。',
              '已送出，下方顯示重新讀取的狀態。',
              'Submitted. Current status shown below.',
            ),
          )
        if (search && !result.plugins?.some((m) => m.plugins.some((p) => p.name === search))) {
          setNote(t('本地市场未找到该插件', '本機市集未找到該外掛', 'No exact local match'))
        }
      } catch {
        if (generation.current === id) {
          setData({})
          setNote(
            write
              ? t(
                  '请刷新确认实际状态，配置可能受策略限制。',
                  '請重新整理確認實際狀態，設定可能受政策限制。',
                  'Refresh to verify changes. Policy restrictions may apply.',
                )
              : t(
                  '暂时无法读取，请刷新重试。',
                  '暫時無法讀取，請重新整理重試。',
                  'Unavailable. Refresh to retry.',
                ),
          )
        }
      } finally {
        if (generation.current === id) {
          gate.current = false
          setBusy(false)
        }
      }
    },
    [section, cwd, threadId],
  )
  useEffect(() => {
    const reload = () => {
      if (!document.hidden) void load()
    }
    reload()
    document.addEventListener('visibilitychange', reload)
    return () => {
      generation.current++
      gate.current = false
      document.removeEventListener('visibilitychange', reload)
    }
  }, [load])
  function change(label: string, method: string, params: Record<string, unknown>) {
    if (!busy && window.confirm(label + '\n\n' + shared)) void load('', { method, params })
  }
  const p = data.permissions
  const sandbox = p?.config.config.sandbox_mode
  const locked = !p?.readable || !!p.requirements?.defaultPermissions || !!p.config.config.default_permissions
  function select(label: string, key: 'approval_policy' | 'sandbox_mode', options: string[], allowed?: unknown[]) {
    if (!p) return null
    const value = p.config.config[key]
    const current = typeof value === 'string' ? value : ''
    const choices = options.filter((v) => !allowed || allowed.includes(v))
    return (
      <div className="pref-card mt-3">
        <PreferenceMenu
          title={label}
          disabled={busy || locked || !choices.length || (typeof value === 'object' && value !== null)}
          value={current || (value ? t('自定义', '自訂', 'Custom') : t('默认', '預設', 'Default'))}
          options={Object.fromEntries(choices.map((v) => [v, policy[v]]))}
          onChange={(next) => {
            if (next !== current)
              change(label + ' → ' + policy[next], 'config/value/write', configEdit(p.config, key, next))
          }}
        />
      </div>
    )
  }
  const skills = data.skills?.filter((s) => s.name.toLowerCase().includes(query.toLowerCase()))
  const refresh = t('刷新', '重新整理', 'Refresh')
  const empty = t('暂无项目', '暫無項目', 'No items')
  const reloadMcp = t('重新加载 MCP 配置', '重新載入 MCP 設定', 'Reload MCP configuration')
  return (
    <div className="break-words text-slate-100">
      <div className="flex items-start justify-between gap-3 pb-2">
        <p className={muted}>
          {section === 'desktop'
            ? t(
                '检测桌面端是否连接到同一个本机 App Server。',
                '偵測桌面端是否連線到相同的本機 App Server。',
                'Checks whether Desktop shares the same local App Server.',
              )
            : shared}
        </p>
        <button type="button" className={button} disabled={busy} aria-label={refresh} onClick={() => void load()}>
          <RefreshCw size={17} className={busy ? 'animate-spin' : ''} />
        </button>
      </div>
      {note && (
        <p role="status" className="py-2 text-sm text-amber-400">
          {note}
        </p>
      )}
      {data.desktop && (
        <>
          <div className={row}>
            App Server
            <span>{data.desktop.connected ? states.connected : t('未连接', '未連線', 'Disconnected')}</span>
          </div>
          <div className={row}>
            Codex Desktop<span>{states[data.desktop.state] || unknown}</span>
          </div>
        </>
      )}
      {p && (
        <>
          {select(
            t('审批策略', '核准原則', 'Approvals'),
            'approval_policy',
            ['untrusted', 'on-request', 'never'],
            p.requirements?.allowedApprovalPolicies,
          )}
          {select(
            t('沙箱模式', '沙箱模式', 'Sandbox'),
            'sandbox_mode',
            ['read-only', 'workspace-write', 'danger-full-access'],
            p.requirements?.allowedSandboxModes,
          )}
          {sandbox === 'workspace-write' && (
            <label className={row}>
              {t('允许工作区联网', '允許工作區連網', 'Workspace network access')}
              <input
                type="checkbox"
                className="size-5 accent-sky-500"
                disabled={busy || locked}
                checked={!!p.config.config.sandbox_workspace_write?.network_access}
                onChange={(e) =>
                  change(
                    e.target.checked
                      ? t('开启网络访问', '開啟網路存取', 'Allow network access')
                      : t('关闭网络访问', '關閉網路存取', 'Disable network access'),
                    'config/value/write',
                    configEdit(p.config, 'sandbox_workspace_write.network_access', e.target.checked),
                  )
                }
              />
            </label>
          )}
          {locked && (
            <p className={muted}>
              {t('当前权限配置仅供查看', '目前權限設定僅供檢視', 'Current permission settings are read only')}
            </p>
          )}
        </>
      )}
      {skills && (
        <>
          <input
            className={control + ' w-full'}
            placeholder={t('搜索技能', '搜尋技能', 'Search skills')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!skills.length && <p className={muted}>{empty}</p>}
          {skills.map((s) => (
            <div key={s.path} className={row}>
              <details className="min-w-0">
                <summary className="cursor-pointer">{s.name}</summary>
                <p className={muted}>{s.description}</p>
              </details>
              <input
                type="checkbox"
                aria-label={s.name}
                className="size-5 shrink-0 accent-sky-500"
                checked={s.enabled}
                disabled={busy || !s.path}
                onChange={() =>
                  change(
                    (s.enabled ? t('停用', '停用', 'Disable') : t('启用', '啟用', 'Enable')) + ' ' + s.name,
                    'skills/config/write',
                    { path: s.path, enabled: !s.enabled },
                  )
                }
              />
            </div>
          ))}
        </>
      )}
      {data.plugins && (
        <>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void load(query.trim())
            }}
          >
            <input
              className={control + ' min-w-0 grow'}
              placeholder={t('本地市场插件全名', '本機市集外掛全名', 'Exact local plugin name')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className={button} disabled={busy || !query.trim()}>
              {t('查找', '尋找', 'Find')}
            </button>
          </form>
          {!data.plugins.length && <p className={muted}>{empty}</p>}
          {data.plugins.map((m) => (
            <section key={m.path || m.name}>
              <h3 className={muted + ' mt-5'}>{m.name}</h3>
              {m.plugins.map((plugin) => {
                const action = plugin.installed ? t('卸载', '解除安裝', 'Uninstall') : t('安装', '安裝', 'Install')
                return (
                  <div className={row} key={plugin.id}>
                    <div className="min-w-0">
                      {plugin.name} {plugin.localVersion}
                      <p className={muted}>{plugin.interface?.shortDescription}</p>
                      {plugin.installed && !plugin.enabled && <span className={muted}>{states.disabled}</span>}
                    </div>
                    {(canInstall(plugin, m) || (plugin.installed && plugin.installPolicy === 'AVAILABLE')) && (
                      <button
                        className={button}
                        disabled={busy}
                        onClick={() =>
                          change(
                            action + ' ' + plugin.id,
                            plugin.installed ? 'plugin/uninstall' : 'plugin/install',
                            plugin.installed
                              ? { pluginId: plugin.id }
                              : { pluginName: plugin.name, marketplacePath: m.path },
                          )
                        }
                      >
                        {action}
                      </button>
                    )}
                  </div>
                )
              })}
            </section>
          ))}
        </>
      )}
      {data.mcp && (
        <>
          {data.mcp.map((m, i) => (
            <details key={m.name + i} className="border-b border-slate-700/40 py-3">
              <summary className="cursor-pointer">
                {m.name}{' '}
                <span className={muted}>
                  {states[m.runtimeStatus || ''] || unknown} · {Object.keys(m.tools).length}
                </span>
              </summary>
              <ul className={muted + ' mt-2'}>
                {Object.keys(m.tools)
                  .sort()
                  .map((name) => (
                    <li key={name}>{name}</li>
                  ))}
              </ul>
            </details>
          ))}
          {!data.mcp.length && <p className={muted}>{empty}</p>}
          <button
            className={button}
            disabled={busy}
            onClick={() => change(reloadMcp, 'config/mcpServer/reload', {})}
          >
            {reloadMcp}
          </button>
        </>
      )}
    </div>
  )
}
