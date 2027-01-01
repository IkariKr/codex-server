import { slideOut } from './slideOut';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Appearance } from './Appearance'
import { GeneralSettings } from './GeneralSettings'
import { UsageDetails } from './UsageDetails'
import { ArrowLeft, ChevronRight, Check, X } from 'lucide-react'
import { DotRole } from './DotEntry'
import { t } from '../i18n'
import { usePreferences, updatePrefs } from '../preferences'
import type { CodexWSClient } from '../api/client'
import type { ModelInfo } from '../types'
import type { Selection } from '../modelSelection'
import { ModelUsage, type UsageState } from './ModelUsage'
import { DefaultModel, tr } from './DefaultModel'
import { SharedSettings } from './SharedSettings'
import { SystemSettings } from './SystemSettings'
import { NotificationSettings } from './NotificationSettings'
import './settings.css'
export { readDefaults } from './DefaultModel'

const titles = {
  dot: 'dot',
  general: tr('常规', '一般', 'General'),
  appearance: tr('外观', '外觀', 'Appearance'),
  language: tr('语言', '語言', 'Language'),
  notifications: tr('通知', '通知', 'Notifications'),
  models: tr('模型', '模型', 'Models'),
  usage: t('picker.usage'),
  permissions: tr('权限', '權限', 'Permissions'),
  skills: tr('技能', '技能', 'Skills'),
  plugins: tr('插件', '外掛', 'Plugins'),
  mcp: tr('MCP 服务器', 'MCP 伺服器', 'MCP servers'),
  desktop: tr('桌面联动', '桌面連動', 'Desktop connection'),
  devices: tr('在线设备', '線上裝置', 'Devices'),
  files: tr('上传文件', '上傳檔案', 'Uploads'),
  diagnostics: tr('服务器诊断', '伺服器診斷', 'Diagnostics'),
  updates: tr('关于与更新', '關於與更新', 'About & updates'),
  account: tr('账号', '帳號', 'Account'),
}
type Section = keyof typeof titles
const groups: [string, Section[]][] = [
  [tr('偏好设置', '偏好設定', 'Preferences'), ['general', 'appearance', 'language', 'notifications']],
  [tr('个人智能体', '個人智慧體', 'Personal agent'), ['dot']],
  ['Codex', ['models', 'usage', 'permissions', 'skills', 'plugins', 'mcp']],
  [tr('系统', '系統', 'System'), ['desktop', 'devices', 'files', 'diagnostics', 'updates']],
]
const auto = tr('跟随系统', '跟隨系統', 'System')
const languages = { auto, 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English' }
function Device({ section }: { section: Section }) {
  const p = usePreferences()
  const toggle = (key: 'resident' | 'preload' | 'restore' | 'enter' | 'motion' | 'steer', text: string) => (
    <button
      className="pref-row"
      role="switch"
      aria-checked={p[key]}
      onClick={() => updatePrefs({ [key]: !p[key] })}
    >
      {text}
      <i />
    </button>
  )
  return (
    <>
      <p className="mb-4 text-sm text-slate-400">
        {tr('仅在此浏览器生效', '僅在此瀏覽器生效', 'Only on this browser')}
      </p>
      {section === 'dot' && (
        <div className="pref-card">
          {toggle('resident', tr('常驻连接', '常駐連線', 'Stay connected'))}
          {toggle('preload', tr('预载浏览器', '預載瀏覽器', 'Preload browser'))}
          <DotRole />
        </div>
      )}
      {section === 'language' &&
        Object.entries(languages).map(([language, name]) => (
          <button
            className="pref-row"
            key={language}
            onClick={() => {
              if (
                language !== p.language &&
                confirm(
                  tr(
                    '刷新页面切换语言？未发送的草稿会丢失。',
                    '重新整理以切換語言？未傳送的草稿會遺失。',
                    'Reload to change language? Unsent drafts will be lost.',
                  ),
                )
              ) {
                updatePrefs({ language })
                location.reload()
              }
            }}
          >
            {name}
            {p.language === language && <Check className="text-sky-400" />}
          </button>
        ))}
    </>
  )
}
type Props = {
  client: CodexWSClient | null
  models: ModelInfo[]
  usage: UsageState
  selection: Selection
  close: () => void
  cwd?: string
  threadId?: string
}
const DESKTOP_QUERY = '(min-width: 1024px)'
function subscribeDesktop(onStoreChange: () => void) {
  const media = window.matchMedia(DESKTOP_QUERY)
  media.addEventListener('change', onStoreChange)
  return () => media.removeEventListener('change', onStoreChange)
}
function getDesktopSnapshot() {
  return window.matchMedia(DESKTOP_QUERY).matches
}
function sectionTitle(section: Section) {
  return section === 'usage' ? tr('用量与限额', '用量與限額', 'Usage and limits') : titles[section]
}
export function SettingsSheet({ client, models, usage, selection, close, cwd, threadId }: Props) {
  const isDesktop = useSyncExternalStore(subscribeDesktop, getDesktopSnapshot)
  const [dotAvailable, setDotAvailable] = useState(false)
  const [section, show] = useState<Section | undefined>(() => (getDesktopSnapshot() ? 'general' : undefined))
  const [account, setAccount] = useState<{ email?: string; planType?: string; type?: string }>()
  const prefs = usePreferences()
  const dialog = useRef<HTMLDialogElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const start = useRef<number | null>(null)
  const rpc = useMemo(() => client?.rpc.bind(client), [client])
  const closeRef = useRef(close)
  closeRef.current = close
  const isDesktopRef = useRef(isDesktop)
  isDesktopRef.current = isDesktop
  const sectionRef = useRef(section)
  sectionRef.current = section
  const historyActiveRef = useRef(false)
  const openerRef = useRef<HTMLElement | null>(null)
  const dismiss = () => {
    if (historyActiveRef.current && history.state?.prefs) {
      history.go(history.state?.child ? -2 : -1)
    } else {
      slideOut(dialog.current, () => closeRef.current())
    }
  }
  const dismissRef = useRef(dismiss)
  dismissRef.current = dismiss
  useEffect(() => {
    const node = dialog.current!
    if (!openerRef.current && document.activeElement instanceof HTMLElement) {
      openerRef.current = document.activeElement
    }
    node.showModal()
    const controller = new AbortController()
    fetch('/api/dot/status', { signal: controller.signal, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((r) => setDotAvailable(!!r?.configured))
      .catch(() => {})

    if (!isDesktopRef.current) {
      if (!history.state?.prefs) history.pushState({ prefs: true }, '')
      if (history.state?.child) history.replaceState({ prefs: true }, '')
      historyActiveRef.current = true
    }
    const back = () => {
      if (!historyActiveRef.current) return
      const state = history.state
      if (!state?.prefs) {
        historyActiveRef.current = false
        return slideOut(dialog.current, () => closeRef.current())
      }
      if (isDesktopRef.current) {
        history.back()
        return
      }
      show(typeof state.child === 'string' && Object.hasOwn(titles, state.child) ? (state.child as Section) : undefined)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !node.querySelector(':popover-open')) {
        event.preventDefault()
        if (event.repeat) return
        if (isDesktopRef.current) {
          dismissRef.current()
        } else {
          history.back()
        }
      }
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('popstate', back)
    return () => {
      controller.abort()
      window.removeEventListener('keydown', escape)
      node.close()
      window.removeEventListener('popstate', back)
      const opener = openerRef.current
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    if (isDesktop) {
      show((current) => current ?? 'general')
      return
    }
    const current = sectionRef.current
    if (!historyActiveRef.current) {
      if (!history.state?.prefs) history.pushState({ prefs: true }, '')
      if (current) history.pushState({ prefs: true, child: current }, '')
      historyActiveRef.current = true
    } else if (history.state?.prefs) {
      if (current && !history.state?.child) {
        history.pushState({ prefs: true, child: current }, '')
      } else if (current && history.state?.child !== current) {
        history.replaceState({ prefs: true, child: current }, '')
      }
    }
  }, [isDesktop])
  useEffect(() => {
    if (!rpc) return
    const read = () =>
      rpc<{ account?: typeof account }>('account/read', { refreshToken: false })
        .then((r) => setAccount(r.account))
        .catch(() => setAccount(undefined))
    void read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [rpc])
  function open(key: Section) {
    if (isDesktop) {
      show(key)
      if (key === 'usage' || key === 'account') usage.refresh()
      return
    }
    if (history.state?.child) return
    history.pushState({ prefs: true, child: key }, '')
    show(key)
    if (key === 'usage' || key === 'account') usage.refresh()
  }
  function handleNavKeyDown(e: ReactKeyboardEvent<HTMLElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const target = e.target as HTMLElement
    if (!target.matches('button[data-nav-section]')) return
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-nav-section]'))
    const index = buttons.indexOf(target as HTMLButtonElement)
    if (index === -1 || !buttons.length) return
    e.preventDefault()
    const next =
      e.key === 'ArrowDown'
        ? (index + 1) % buttons.length
        : e.key === 'ArrowUp'
          ? (index - 1 + buttons.length) % buttons.length
          : e.key === 'Home'
            ? 0
            : buttons.length - 1
    buttons[next]?.focus()
  }
  const activeSection: Section | undefined = isDesktop ? (section ?? 'general') : section
  const visibleGroups = groups.filter(([, items]) => dotAvailable || items[0] !== 'dot')
  const identity =
    account?.email || account?.type || tr('账号信息不可用', '帳號資訊無法使用', 'Account unavailable')
  const plan = account?.planType ? 'ChatGPT ' + account.planType : 'Codex'
  const body = (current: Section | undefined) => {
    switch (current) {
      case undefined:
        return visibleGroups.map(([title, items]) => (
          <section key={title}>
            <h3 className="mb-1 mt-4 text-sm font-semibold text-slate-400">{title}</h3>
            {items.map((key) => (
              <button className="pref-row" key={key} onClick={() => open(key)}>
                {titles[key]}
                <span className="ml-auto text-sm text-slate-400">
                  {key === 'language' ? languages[prefs.language as keyof typeof languages] : ''}
                </span>
                <ChevronRight size={17} className="text-slate-400" />
              </button>
            ))}
          </section>
        ))
      case 'general':
        return <GeneralSettings client={client} models={models} dot={dotAvailable} />
      case 'appearance':
        return <Appearance />
      case 'dot':
      case 'language':
        return <Device section={current} />
      case 'notifications':
        return <NotificationSettings />
      case 'models':
        return client && <DefaultModel client={client} models={models} />
      case 'usage':
        return (
          <UsageDetails client={client} usage={usage} model={models.find((m) => m.model === selection.model)} />
        )
      case 'account':
        return (
          <>
            <div className="mb-6 break-all">
              {identity}
              <p className="capitalize text-slate-400">{plan}</p>
            </div>
            <ModelUsage usage={usage} model={models.find((m) => m.model === selection.model)} />
          </>
        )
      case 'devices':
      case 'files':
      case 'diagnostics':
      case 'updates':
        return <SystemSettings section={current} />
      default:
        return rpc ? (
          <SharedSettings section={current} rpc={rpc} cwd={cwd} threadId={threadId} />
        ) : (
          t('core.offline')
        )
    }
  }
  return (
    <dialog
      ref={dialog}
      className="pref-sheet" data-release-focus
      aria-label={t('core.settings')}
      onCancel={(e) => {
        e.preventDefault()
        if (dialog.current?.querySelector(':popover-open')) return
        if (isDesktopRef.current) {
          dismiss()
        } else {
          history.back()
        }
      }}
      onClose={() => {
        const node = dialog.current
        if (node?.isConnected && !node.dataset.exiting && !node.open) node.showModal()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) dismiss()
      }}
    >
      {isDesktop ? (
        <div className="pref-desktop">
          <aside className="pref-sidebar" onKeyDown={handleNavKeyDown}>
            <div className="pref-nav-title">{t('core.settings')}</div>
            <nav className="pref-nav-list" aria-label={t('core.settings')}>
              {visibleGroups.map(([title, items]) => (
                <section key={title} className="pref-nav-group">
                  <h3>{title}</h3>
                  {items.map((key) => (
                    <button
                      type="button"
                      key={key}
                      data-nav-section={key}
                      aria-current={activeSection === key ? 'page' : undefined}
                      className="pref-nav-item"
                      onClick={() => open(key)}
                    >
                      <span className="truncate">{titles[key]}</span>
                    </button>
                  ))}
                </section>
              ))}
            </nav>
            <div className="pref-nav-account">
              <button
                type="button"
                data-nav-section="account"
                aria-current={activeSection === 'account' ? 'page' : undefined}
                className="pref-account-btn"
                onClick={() => open('account')}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-sky-700 text-sm font-semibold uppercase text-white">
                  {account?.email?.[0] || 'C'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="pref-account-name block truncate">{identity}</span>
                  <span className="pref-account-plan block truncate capitalize">{plan}</span>
                </span>
              </button>
            </div>
          </aside>
          <div className="pref-main">
            <header className="pref-pane-header">
              <h2 className="truncate">{sectionTitle(activeSection!)}</h2>
              <button
                type="button"
                className="pref-close-btn"
                aria-label={t('core.close')}
                onClick={dismiss}
              >
                <X size={18} />
              </button>
            </header>
            <div
              key={activeSection}
              data-section={activeSection}
              className="pref-body min-h-0 flex-1 overflow-y-auto overscroll-contain"
            >
              {body(activeSection)}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <button
            aria-label={t('core.close')}
            className="flex h-8 shrink-0 touch-none items-center justify-center"
            onClick={(e) => {
              if (!e.detail || start.current !== null) dismiss()
            }}
            onPointerDown={(e) => {
              start.current = e.clientY
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerUp={(e) => {
              if (start.current !== null && e.clientY - start.current > 50) {
                start.current = null
                dismiss()
              }
            }}
          >
            <span className="h-1.5 w-11 rounded-full bg-slate-600" />
          </button>
          {section && (
            <header className="pref-header">
              <button aria-label={t('core.back')} onClick={() => history.back()}>
                <ArrowLeft size={22} />
              </button>
              <h2>{sectionTitle(section)}</h2>
            </header>
          )}
          <div
            key={section ?? 'home'}
            data-section={section}
            onTouchStart={(e) => {
              const touch = e.touches[0]
              swipe.current =
                section &&
                touch.clientX - e.currentTarget.getBoundingClientRect().left < 38 &&
                e.touches.length === 1 &&
                !(e.target as HTMLElement).closest('input,select,button')
                  ? { x: touch.clientX, y: touch.clientY }
                  : null
            }}
            onTouchEnd={(e) => {
              const pos = swipe.current
              swipe.current = null
              const touch = e.changedTouches[0]
              if (pos && touch.clientX - pos.x > 72 && Math.abs(touch.clientY - pos.y) < 45) history.back()
            }}
            className="pref-body min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6 pt-3"
          >
            {body(section)}
          </div>
          {!section && (
            <button
              className="flex w-full items-center gap-3 border-t border-slate-800 px-6 py-5 text-left"
              onClick={() => open('account')}
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-sky-700 text-lg font-semibold uppercase text-white">
                {account?.email?.[0] || 'C'}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{identity}</span>
                <span className="text-sm capitalize text-slate-400">{plan}</span>
              </span>
              <ChevronRight size={18} />
            </button>
          )}
        </div>
      )}
    </dialog>
  )
}
