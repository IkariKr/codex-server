import { useEffect, useState } from 'react'
import { locale } from '../i18n'

const l = (cn: string, tw: string, en: string) => (locale === 'en' ? en : locale === 'zh-TW' ? tw : cn)
const labels = {
  done: l('任务完成', '工作完成', 'Task completed'),
  failed: l('任务失败', '工作失敗', 'Task failed'),
  approval: l('等待审批或输入', '等待核准或輸入', 'Approval or input needed'),
  dot: l('dot 新消息', 'dot 新訊息', 'New dot message'),
}
type Prefs = Record<keyof typeof labels, boolean>
const defaults: Prefs = { done: true, failed: true, approval: true, dot: true }

async function preferences(op: 'read' | 'save' | 'remove', subscription: PushSubscription | null, prefs?: Prefs) {
  const response = await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, subscription, prefs: prefs && { ...prefs, locale } }),
  })
  if (!response.ok) throw Error('push')
  return (await response.json()) as { publicKey: string; prefs?: Prefs }
}

function Switch({
  title,
  checked,
  busy,
  change,
}: {
  title: string
  checked: boolean
  busy: boolean
  change: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={busy}
      onClick={change}
      className="flex min-h-12 w-full items-center justify-between gap-3 text-left text-slate-100 disabled:opacity-60"
    >
      {title}
      <span className={'w-10 rounded-full p-0.5 ' + (checked ? 'bg-sky-500' : 'bg-slate-600')}>
        <span
          className={'block size-5 rounded-full bg-white transition-transform ' + (checked ? 'translate-x-4' : '')}
        />
      </span>
    </button>
  )
}

export function NotificationSettings() {
  const supported =
    window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  const [key, setKey] = useState('')
  const [prefs, setPrefs] = useState<Prefs>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!supported) return
    let active = true
    async function read() {
      const reg = await navigator.serviceWorker.getRegistration('/')
      const sub = await reg?.pushManager.getSubscription()
      if (!active) return
      const data = await preferences('read', sub ?? null)
      if (active) {
        setKey(data.publicKey)
        setPrefs(Notification.permission === 'granted' ? data.prefs : undefined)
      }
    }
    read().catch(() => {
      if (active) setError(true)
    })
    return () => {
      active = false
    }
  }, [supported, retry])

  async function update(next?: Prefs) {
    setBusy(true)
    setError(false)
    try {
      if (next && Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted')
        throw Error()
      const reg = await navigator.serviceWorker.register('/push-worker.js')
      await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (next) {
        const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
        const previous = sub?.options.applicationServerKey
        if (sub && previous && new Uint8Array(previous).toString() !== bytes.toString()) {
          await sub.unsubscribe()
          sub = null
        }
        sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes })
        await preferences('save', sub, next)
      } else if (sub) {
        await preferences('remove', sub)
        await sub.unsubscribe()
      }
      setPrefs(next)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  const native = (window as Window & { CodexDevice?: {postMessage: (s:string) => void} }).CodexDevice
  if (native) return <button className="pref-row" onClick={() => native.postMessage('settings')}>
    {l('Android 通知、应用锁与更新 ›','Android 通知、應用鎖與更新 ›','Android notifications, app lock and updates ›')}
  </button>
  if (!supported)
    return (
      <p className="text-sm text-slate-400">
        {l(
          '请使用支持 Web Push 的浏览器并通过 HTTPS 访问。iPhone 需先添加到主屏幕。',
          '請使用支援 Web Push 的瀏覽器並透過 HTTPS 存取。iPhone 需先加入主畫面。',
          'Open over HTTPS in a browser supporting Web Push. On iPhone, add to Home Screen first.',
        )}
      </p>
    )
  return (
    <div>
      <Switch
        title={l('此设备接收通知', '此裝置接收通知', 'Notifications on this device')}
        checked={!!prefs}
        busy={busy || !key}
        change={() => update(prefs ? undefined : defaults)}
      />
      <p className="mb-4 text-sm leading-relaxed text-slate-400">
        {l(
          '网页关闭后也可接收通知。通过浏览器推送服务发送，不含项目名称和消息正文。',
          '網頁關閉後也可接收通知。透過瀏覽器推播服務傳送，不含專案名稱和訊息內文。',
          'Receive notifications even with this page closed. Browser push services deliver alerts without project names or message contents.',
        )}
      </p>
      {prefs &&
        (Object.keys(labels) as (keyof Prefs)[]).map((k) => (
          <Switch
            key={k}
            title={labels[k]}
            checked={prefs[k]}
            busy={busy}
            change={() => update({ ...prefs, [k]: !prefs[k] })}
          />
        ))}
      {Notification.permission === 'denied' ? (
        <p role="alert" className="text-amber-400">
          {l(
            '请在浏览器的站点设置中允许通知。',
            '請在瀏覽器的網站設定中允許通知。',
            'Allow notifications in your browser’s site settings.',
          )}
        </p>
      ) : (
        error && (
          <p role="alert" className="text-amber-400">
            {l('通知设置不可用', '通知設定無法使用', 'Notifications unavailable')}{' '}
            <button
              type="button"
              className="p-2 text-sky-400"
              onClick={() => {
                setError(false)
                setRetry((r) => r + 1)
              }}
            >
              {l('重试', '重試', 'Retry')}
            </button>
          </p>
        )
      )}
    </div>
  )
}
