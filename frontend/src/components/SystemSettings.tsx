import { useEffect, useState } from 'react'
import { locale } from '../i18n'
import { Download, RefreshCw, Trash2 } from 'lucide-react'

type Section = 'devices' | 'files' | 'diagnostics' | 'updates'
type Device = { id: string; current: boolean; platform: string; since: string }
type Upload = { id: string; name: string; size: number; updated: string }
type Diagnostic = {
  version: string
  platform: string
  time: string
  connected: boolean
  connections: number
  auth: boolean
  pending: number
  maxUploadMiB: number
}
type Snapshot = { devices: Device[]; auth: boolean } | Upload[] | Diagnostic

const t = (cn: string, tw: string, en: string) => (locale === 'zh-CN' ? cn : locale === 'zh-TW' ? tw : en)
const action =
  'inline-flex items-center gap-2 rounded-xl bg-slate-800 px-3 py-2.5 text-sm text-sky-400 disabled:opacity-50'
const row = 'flex items-center justify-between gap-3 border-b border-slate-700/50 py-3'
const hint = 'text-sm text-slate-400'
const repo = 'https://github.com/IkariKr/codex-server'
const error = t('操作失败，请重试', '操作失敗，請重試', 'Request failed. Try again.')
const refresh = t('刷新', '重新整理', 'Refresh')
const stamp = (value: string) => new Date(value).toLocaleString(locale)

export function SystemSettings({ section }: { section: Section }) {
  return <Page key={section} section={section} />
}

function Page({ section }: { section: Section }) {
  const [data, setData] = useState<Snapshot>()
  const [revision, reload] = useState(0)
  const [busy, setBusy] = useState(true)
  const [message, setMessage] = useState('')
  const [latency, setLatency] = useState(0)
  const [query, setQuery] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const started = performance.now()
    setBusy(true)
    setMessage('')
    fetch('/api/system/' + (section === 'updates' ? 'diagnostics' : section), {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const result = await response.json()
        if (controller.signal.aborted) return
        setData(result)
        setLatency(Math.round(performance.now() - started))
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage(error)
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false)
      })
    return () => controller.abort()
  }, [section, revision])

  async function change(path: string, question: string) {
    if (busy || !window.confirm(question)) return
    setBusy(true)
    setMessage('')
    try {
      const r = await fetch('/api/system/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (r.status === 409 && section === 'files') {
        setMessage(
          t(
            '文件刚上传或队列仍在使用，暂时无法删除。',
            '檔案剛上傳或佇列仍在使用，暫時無法刪除。',
            'Recent or queued files cannot be deleted yet.',
          ),
        )
        return
      }
      if (!r.ok) throw Error()
      reload((n) => n + 1)
    } catch {
      setMessage(error)
    } finally {
      setBusy(false)
    }
  }

  async function check(version: string) {
    setBusy(true)
    setMessage('')
    try {
      const res = await fetch('https://api.github.com/repos/IkariKr/codex-server/releases/latest', {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(10000),
      })
      if (!res.ok) throw Error()
      const { tag_name: tag } = await res.json()
      if (typeof tag !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(tag)) throw Error()
      const newer =
        tag.replace(/^v/, '').localeCompare(version.replace(/^v/, '').split('-')[0], 'en', { numeric: true }) > 0
      setMessage(
        (newer
          ? t('发现新版本', '發現新版本', 'Update available')
          : t('最新稳定版', '最新穩定版', 'Latest stable release')) +
          ' ' +
          tag,
      )
    } catch {
      setMessage(
        t('无法检查更新，请访问发布页。', '無法檢查更新，請造訪發佈頁。', 'Check failed. Visit Releases.'),
      )
    } finally {
      setBusy(false)
    }
  }
  const remove = t('删除', '刪除', 'Delete')
  const info = data && !Array.isArray(data) && 'version' in data ? data : undefined
  return (
    <div className="space-y-4 text-slate-100">
      {section !== 'updates' || !data ? (
        <button className={action} disabled={busy} onClick={() => reload((n) => n + 1)}>
          <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
          {refresh}
        </button>
      ) : null}
      {message && (
        <p role="status" className={hint}>
          {message}
        </p>
      )}
      {data && 'devices' in data && (
        <>
          <p className={hint}>
            {t('在线连接', '線上連線', 'Online connections')} · {data.devices.length}
          </p>
          {!data.auth && (
            <p className={hint}>
              {t(
                '未启用内置登录，连接只读。',
                '未啟用內建登入，連線唯讀。',
                'Built-in login is off. Connections are read-only.',
              )}
            </p>
          )}
          {data.devices.map((d, i) => (
            <div key={i} className={row}>
              <div>
                {d.platform}
                {d.current && ' · ' + t('当前登录', '目前登入', 'Current login')}
                <p className={hint}>{stamp(d.since)}</p>
              </div>
              {data.auth && !d.current && (
                <button
                  className={action}
                  disabled={busy}
                  onClick={() =>
                    change(
                      'revoke/' + d.id,
                      t(
                        '注销此登录的所有标签页？',
                        '登出此登入的所有分頁？',
                        'Sign out all tabs using this login?',
                      ),
                    )
                  }
                >
                  {t('注销', '登出', 'Sign out')}
                </button>
              )}
            </div>
          ))}
        </>
      )}
      {Array.isArray(data) && (
        <>
          <p className={hint}>
            {t('本服务的上传文件', '此服務的上傳檔案', 'Server uploads')} · {data.length} ·{' '}
            {(data.reduce((n, f) => n + f.size, 0) / 1048576).toFixed(1)} MiB
          </p>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('搜索文件', '搜尋檔案', 'Search files')}
            className="w-full rounded-xl bg-slate-800 p-3"
          />
          {data
            .filter((f) => f.name.toLowerCase().includes(query.toLowerCase()))
            .map((f) => (
              <div key={f.id} className={row}>
                <a
                  className="min-w-0 break-all text-sky-400"
                  download={f.name}
                  href={'/api/uploads/' + encodeURIComponent(f.id) + '/' + encodeURIComponent(f.name)}
                >
                  {f.name}
                  <p className={hint}>
                    {stamp(f.updated)} · {Math.ceil(f.size / 1024)} KiB
                  </p>
                </a>
                <button
                  aria-label={remove + ' ' + f.name}
                  disabled={busy}
                  className="p-3 text-red-400"
                  onClick={() =>
                    change(
                      'delete/' + f.id,
                      f.name +
                        '\n' +
                        t(
                          '永久删除此文件？历史消息或进行中的任务可能无法再访问它。',
                          '永久刪除此檔案？歷史訊息或執行中的任務可能無法再存取它。',
                          'Permanently delete this file? History and running tasks may lose access.',
                        ),
                    )
                  }
                >
                  <Trash2 size={18} />
                </button>
              </div>
            ))}
        </>
      )}
      {info && section === 'diagnostics' && (
        <>
          {[
            ['Codex Server', info.version],
            [t('平台', '平台', 'Platform'), info.platform],
            [
              'App Server',
              info.connected ? t('已连接', '已連線', 'Connected') : t('未连接', '未連線', 'Disconnected'),
            ],
            [t('请求耗时', '請求耗時', 'Response time'), latency + ' ms'],
            [t('在线连接', '線上連線', 'Connections'), info.connections],
            [t('待审批', '待核准', 'Pending approvals'), info.pending],
            [t('上传限制', '上傳限制', 'Upload limit'), info.maxUploadMiB + ' MiB'],
          ].map(([label, value]) => (
            <div key={label} className={row}>
              <span>{label}</span>
              <span className="min-w-0 break-all text-right text-slate-400">{value}</span>
            </div>
          ))}
          <a
            className={action}
            download="codex-server-diagnostics.json"
            href={
              'data:application/json;charset=utf-8,' +
              encodeURIComponent(JSON.stringify({ ...info, latency }, null, 2))
            }
          >
            <Download size={16} />
            {t('导出脱敏诊断', '匯出脫敏診斷', 'Export sanitized diagnostics')}
          </a>
        </>
      )}
      {info && section === 'updates' && (
        <>
          <p className="break-all">Codex Server {info.version}</p>
          <button disabled={busy} className={action} onClick={() => check(info.version)}>
            {t('检查更新', '檢查更新', 'Check for updates')}
          </button>
          <a className="block text-sky-400" href={repo + '/releases'} target="_blank" rel="noreferrer">
            GitHub Releases ↗
          </a>
          <a className="block text-sky-400" href={repo} target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
          <a className="block text-sky-400" href={repo + '/issues'} target="_blank" rel="noreferrer">
            {t('反馈问题', '回報問題', 'Report issue')} ↗
          </a>
          <a className="block text-sky-400" href={repo + '/blob/main/LICENSE'} target="_blank" rel="noreferrer">
            {t('开源许可', '開源授權', 'License')} ↗
          </a>
          <a className="block text-sky-400" href={repo} target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
          <a className="block text-sky-400" href={repo + '/issues'} target="_blank" rel="noreferrer">
            {t('反馈问题', '回報問題', 'Report an issue')} ↗
          </a>
          <a className="block text-sky-400" href={repo + '/blob/main/LICENSE'} target="_blank" rel="noreferrer">
            Apache License 2.0 ↗
          </a>
        </>
      )}
    </div>
  )
}
