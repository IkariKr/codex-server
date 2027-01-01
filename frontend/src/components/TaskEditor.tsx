import { slideOut } from './slideOut';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Clock3, Check, ChevronDown, MessageSquare, Bell, Search, AlertTriangle } from 'lucide-react'
import { t } from '../i18n'
import { levels } from '../modelSelection'
import type { ThreadSummary, ModelInfo } from '../types'
import {
  localDeadline, utcDeadline, parseRule, formatRule, frequencies, weekdays,
  workdaysCodes, normalizeDays, isWorkdays, isValidInterval, isValidTime,
  type Frequency, type Task, type Rule,
} from './taskSchedule'

const DESKTOP_QUERY = '(min-width: 1024px)'
function subscribeDesktop(onStoreChange: () => void) {
  const media = window.matchMedia(DESKTOP_QUERY)
  media.addEventListener('change', onStoreChange)
  return () => media.removeEventListener('change', onStoreChange)
}
function getDesktopSnapshot() {
  return window.matchMedia(DESKTOP_QUERY).matches
}

function positionModelPicker(panel: HTMLDialogElement, anchor: HTMLElement) {
  const margin = 8
  const gap = 6
  const vw = window.innerWidth
  const vh = window.innerHeight
  const anchorRect = anchor.getBoundingClientRect()
  const desiredWidth = Math.max(196, Math.min(280, Math.round(anchorRect.width)))
  const width = Math.min(desiredWidth, vw - margin * 2)
  panel.style.setProperty('--sheet-width', `${width}px`)

  const panelRect = panel.getBoundingClientRect()
  const panelW = panelRect.width || width
  const panelH = panelRect.height || 180

  let left = anchorRect.right - panelW
  if (left + panelW > vw - margin) left = vw - panelW - margin
  if (left < margin) left = margin

  const spaceBelow = vh - anchorRect.bottom - gap - margin
  const spaceAbove = anchorRect.top - gap - margin
  const cap = Math.min(320, vh - margin * 2)
  let top: number
  let maxHeight: number
  if (panelH <= spaceBelow || spaceBelow >= spaceAbove) {
    top = anchorRect.bottom + gap
    maxHeight = Math.max(120, Math.min(cap, vh - top - margin))
  } else {
    maxHeight = Math.max(120, Math.min(cap, spaceAbove))
    top = Math.max(margin, anchorRect.top - gap - Math.min(panelH, maxHeight))
  }
  const renderedH = Math.min(panelH, maxHeight)
  if (top + renderedH > vh - margin) top = Math.max(margin, vh - margin - renderedH)

  panel.style.setProperty('--sheet-top', `${Math.round(top)}px`)
  panel.style.setProperty('--sheet-left', `${Math.round(left)}px`)
  panel.style.setProperty('--sheet-max-h', `${Math.round(maxHeight)}px`)
}

type Props = {
  section?: 'full' | 'name' | 'settings' | 'prompt'
  children?: React.ReactNode
  task: Task
  threads: ThreadSummary[]
  models: ModelInfo[]
  busy: boolean
  onChange: (task: Task) => void
  onSave: (task: Task) => void
}

export function canSaveTask(task: Task) {
  return !!(task.name.trim() && task.prompt.trim() && task.rrule.trim() &&
    (task.kind === 'cron' ? task.cwds.some(path => path.trim()) : task.targetThreadId))
}

function ThreadPicker({threads, value, choose}: {
  threads: ThreadSummary[]
  value: string
  choose: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const title = (th: ThreadSummary) => th.name || th.preview || th.id
  const selected = threads.find(th => th.id === value)
  const matches = threads.filter(th => (title(th) + ' ' + th.cwd).toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="te-target">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span><small>{t('tasks.where')}</small>{selected ? title(selected) : value || t('tasks.thread')}</span>
      <ChevronDown size={18} className={open ? 'rotate-180' : ''}/>
    </button>
    {open && <div className="te-picker-panel">
      <label className="te-search"><Search size={16}/>
        <input type="search" aria-label={t('tasks.search')} placeholder={t('tasks.search')}
          value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}/>
      </label>
      <div className="te-results">
        {!matches.length && <p>{t('tasks.none')}</p>}
        {matches.map(th => <button type="button" key={th.id} aria-pressed={value === th.id}
          onClick={() => { choose(th.id); setOpen(false); setQuery('') }}>
          <span>{title(th)}<small>{th.cwd}</small></span>
          {value === th.id && <Check size={18}/>}
        </button>)}
      </div>
    </div>}
  </div>
}

export function TaskEditor({ task, threads, models, busy, onChange, onSave, section = 'full', children }: Props) {
  const [rule, setRule] = useState<Rule>(() => parseRule(task.rrule))
  const initialLocal = rule.until ? localDeadline(rule.until) : ''
  const [hasDeadline, setHasDeadline] = useState(() => Boolean(initialLocal))
  const [endDate, setEndDate] = useState(() => initialLocal ? initialLocal.slice(0, 10) : '')
  const [endTime, setEndTime] = useState(() => initialLocal ? initialLocal.slice(11) : '23:59:59')
  const lastValidRule = useRef(task.rrule)
  if (task.rrule.trim()) lastValidRule.current = task.rrule

  const isDesktop = useSyncExternalStore(subscribeDesktop, getDesktopSnapshot)
  const picker = useRef<HTMLDialogElement>(null)
  const modelBtn = useRef<HTMLButtonElement>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const inline = section === 'settings'
  const cron = task.kind === 'cron'
  const model = models.find(m => m.model === task.model)
  const options = model ? levels(model) : []
  const update = (patch: Partial<Task>) => onChange({ ...task, ...patch })

  useLayoutEffect(() => {
    const panel = picker.current
    const anchor = modelBtn.current
    if (!panel || !pickerOpen) return
    if (!isDesktop || !anchor) {
      panel.style.removeProperty('--sheet-top')
      panel.style.removeProperty('--sheet-left')
      panel.style.removeProperty('--sheet-width')
      panel.style.removeProperty('--sheet-max-h')
      return
    }
    const updatePos = () => {
      if (panel.open && anchor.isConnected) positionModelPicker(panel, anchor)
    }
    updatePos()
    const observer = new ResizeObserver(updatePos)
    observer.observe(anchor)
    observer.observe(panel)
    window.addEventListener('resize', updatePos)
    window.addEventListener('scroll', updatePos, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updatePos)
      window.removeEventListener('scroll', updatePos, true)
    }
  }, [pickerOpen, isDesktop, models.length])

  useEffect(() => {
    if (!pickerOpen || !isDesktop) return
    const panel = picker.current
    if (!panel?.open) return
    const active = panel.querySelector<HTMLButtonElement>('section > button[aria-pressed="true"]:not(:disabled)')
      ?? panel.querySelector<HTMLButtonElement>('section > button:not(.task-grip):not(:disabled)')
    active?.focus({ preventScroll: true })
  }, [pickerOpen, isDesktop])

  function openModelPicker() {
    const panel = picker.current
    if (!panel || panel.open) return
    setPickerOpen(true)
    panel.showModal()
  }

  function closeModelPicker() {
    const panel = picker.current
    if (panel?.open) slideOut(panel, () => panel.close())
  }

  function handlePickerKeyDown(e: ReactKeyboardEvent<HTMLDialogElement>) {
    if (!isDesktop || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('section > button:not(.task-grip):not(:disabled)'),
    )
    if (!items.length) return
    e.preventDefault()
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      e.key === 'ArrowDown'
        ? (index + 1) % items.length
        : e.key === 'ArrowUp'
          ? (index <= 0 ? items.length - 1 : index - 1)
          : e.key === 'Home'
            ? 0
            : items.length - 1
    items[next]?.focus({ preventScroll: true })
  }

  function syncRule(nextRule: Rule, deadlineEnabled: boolean, datePart: string, timePart: string) {
    let until: string | undefined
    if (deadlineEnabled) {
      const normalizedTime = timePart.length === 5 ? timePart + ':00' : timePart
      const utc = datePart && normalizedTime ? utcDeadline(datePart + 'T' + normalizedTime) : ''
      if (!utc) {
        setRule({ ...nextRule, until: undefined })
        update({ rrule: '' })
        return
      }
      until = utc
    }
    const resolved: Rule = { ...nextRule, until }
    setRule(resolved)
    const formatted = formatRule(resolved)
    update({ rrule: formatted ?? '' })
  }

  function changeDeadlineMode(enabled: boolean) {
    setHasDeadline(enabled)
    if (!enabled) {
      syncRule(rule, false, '', '')
      return
    }
    let nextDate = endDate
    let nextTime = endTime || '23:59:59'
    if (!nextDate) {
      const tomorrow = new Date()
      tomorrow.setDate(tomorrow.getDate() + 1)
      nextDate = localDeadline(tomorrow.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z').slice(0, 10)
    }
    setEndDate(nextDate)
    setEndTime(nextTime)
    syncRule(rule, true, nextDate, nextTime)
  }

  function changeEndParts(nextDate: string, nextTime: string) {
    setEndDate(nextDate)
    setEndTime(nextTime)
    syncRule(rule, true, nextDate, nextTime)
  }

  function switchChat(fresh: boolean) {
    update({
      kind: fresh ? 'cron' : 'heartbeat',
      executionEnvironment: task.executionEnvironment || 'local',
      cwds: task.cwds.length ? task.cwds : [threads.find(th => th.id === task.targetThreadId)?.cwd ?? ''],
    })
  }

  function selectModel(nextModelName: string) {
    if (task.model === nextModelName) return
    const nextModel = models.find(m => m.model === nextModelName)
    const nextEfforts = nextModel ? levels(nextModel) : []
    const keepEffort = task.reasoningEffort && nextEfforts.includes(task.reasoningEffort)
    update({ model: nextModelName, reasoningEffort: keepEffort ? task.reasoningEffort : '' })
  }

  function changeRule(patch: Partial<Rule>) {
    if (patch.frequency === 'CUSTOM') {
      setRule({ ...rule, frequency: 'CUSTOM' })
      if (!task.rrule.trim() && lastValidRule.current) update({ rrule: lastValidRule.current })
      return
    }
    let base = rule
    let deadlineOn = hasDeadline
    let datePart = endDate
    let timePart = endTime
    if (rule.frequency === 'CUSTOM') {
      base = parseRule(task.rrule || lastValidRule.current)
      const parsedLocal = base.until ? localDeadline(base.until) : ''
      deadlineOn = Boolean(parsedLocal)
      datePart = parsedLocal ? parsedLocal.slice(0, 10) : ''
      timePart = parsedLocal ? parsedLocal.slice(11) : '23:59:59'
      setHasDeadline(deadlineOn)
      setEndDate(datePart)
      setEndTime(timePart)
    }
    const next: Rule = {
      ...base,
      ...patch,
      days: patch.days ? normalizeDays(patch.days) : base.days,
    }
    syncRule(next, deadlineOn, datePart, timePart)
  }

  const workdaysSelected = rule.frequency === 'WEEKLY' && isWorkdays(rule.days)
  const scheduleInvalid = rule.frequency !== 'CUSTOM' && (
    ((rule.frequency === 'MINUTELY' || rule.frequency === 'HOURLY') && !isValidInterval(rule.interval)) ||
    ((rule.frequency === 'DAILY' || rule.frequency === 'WEEKLY') && !isValidTime(rule.time)) ||
    (hasDeadline && (!endDate || !endTime || !rule.until))
  )
  const expired = Boolean(hasDeadline && rule.until && +new Date(localDeadline(rule.until)) < Date.now())

  return <form id="task-editor" className={'task-editor te-' + section} onSubmit={event => {
    event.preventDefault()
    if (busy || !canSaveTask(task)) return
    if (section === 'name' || section === 'prompt') {
      onSave(section === 'name' ? { ...task, name: task.name.trim() } : task)
      return
    }
    onSave({
      ...task,
      name: task.name.trim(),
      rrule: task.rrule.trim(),
      targetThreadId: cron ? '' : task.targetThreadId,
      cwds: cron ? task.cwds.map(d => d.trim()).filter(Boolean) : [],
      model: cron ? task.model : '',
      reasoningEffort: cron ? task.reasoningEffort : '',
      executionEnvironment: cron ? task.executionEnvironment : '',
    })
  }}>
    <fieldset disabled={busy}>
      {section === 'name' && <input autoFocus required aria-label={t('tasks.name')} onFocus={e => e.target.select()}
        value={task.name} onChange={e => update({ name: e.target.value })}/>}
      {section === 'prompt' && <textarea autoFocus required rows={9} aria-label={t('tasks.prompt')}
        value={task.prompt} onChange={e => update({ prompt: e.target.value })}/>}
      {section === 'full' && <div className="te-content">
        <label>{t('tasks.name')}<input required value={task.name} onChange={e => update({ name: e.target.value })}/></label>
        <label>{t('tasks.prompt')}<textarea required rows={4} value={task.prompt} onChange={e => update({ prompt: e.target.value })}/></label>
      </div>}
      {(section === 'full' || section === 'settings') && <>
      <section>
        <h2><Clock3 size={17}/>{t('tasks.schedule')}</h2>
        <div className="te-group te-timing">
          <label className="task-row"><span className="te-label">{t('tasks.repeat')}</span>
            <select value={workdaysSelected ? 'WORKDAYS' : rule.frequency}
              onChange={e => changeRule(e.target.value === 'WORKDAYS'
                ? { frequency: 'WEEKLY', days: [...workdaysCodes] }
                : e.target.value === 'WEEKLY' && workdaysSelected
                  ? { frequency: 'WEEKLY', days: ['MO'] }
                  : { frequency: e.target.value as Frequency })}>
              <option value="WORKDAYS">{t('tasks.workdays')}</option>
              {Object.entries(frequencies).map(([k, label]) => <option key={k} value={k}>{t(label)}</option>)}
            </select>
          </label>
          {rule.frequency === 'CUSTOM' ? <label>{t('tasks.rule')}
            <textarea rows={3} required spellCheck={false} value={task.rrule}
              onChange={e => { update({ rrule: e.target.value }) }}/>
          </label> : rule.frequency === 'HOURLY' || rule.frequency === 'MINUTELY'
            ? <label className="task-row"><span className="te-label">{t('tasks.interval')}</span>
              <input required type="number" inputMode="numeric" min={1} max={100000} step={1}
                value={rule.interval} onChange={e => changeRule({ interval: e.target.value })}/>
            </label>
            : <label className="task-row"><span className="te-label">{t('tasks.time')}</span>
              <input type="time" step={rule.time.length > 5 ? 1 : 60} list={rule.time.length <= 5 ? 'task-times' : undefined}
                required value={rule.time} onChange={e => changeRule({ time: e.target.value })}/>
            </label>}
          <datalist id="task-times">{Array.from({ length: 48 }, (_, i) =>
            <option key={i} value={String(Math.floor(i / 2)).padStart(2, '0') + (i % 2 ? ':30' : ':00')}/>)}</datalist>
          {rule.frequency === 'WEEKLY' && <div className="task-week">{weekdays.map(({ code, label }) => {
            const selected = rule.days.includes(code)
            return <button type="button" key={code} aria-pressed={selected} disabled={selected && rule.days.length === 1}
              onClick={() => changeRule({ days: selected ? rule.days.filter(d => d !== code) : [...rule.days, code] })}>{label}</button>
          })}</div>}
          {rule.frequency !== 'CUSTOM' && <div className="te-end">
            <label className="task-row"><span className="te-label">{t('tasks.until')}</span>
              <select value={hasDeadline ? 'date' : 'never'} onChange={e => changeDeadlineMode(e.target.value === 'date')}>
                <option value="never">{t('tasks.never')}</option>
                <option value="date">{t('tasks.endDate')}</option>
              </select>
            </label>
            {hasDeadline && <>
              <div className="te-deadline">
                <label>{t('tasks.endDate')}<input required type="date" value={endDate}
                  onChange={e => changeEndParts(e.target.value, endTime)}/></label>
                <label>{t('tasks.endTime')}<input required type="time" step="1" value={endTime}
                  onChange={e => changeEndParts(endDate, e.target.value)}/></label>
              </div>
              <p className="task-secondary">{t('tasks.endZone')} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
              {expired && <p className="te-warn" role="status"><AlertTriangle size={14}/><strong>{t('tasks.expired')}</strong></p>}
            </>}
            {scheduleInvalid && <p className="te-warn" role="alert"><AlertTriangle size={14}/>{t('tasks.invalidSchedule')}</p>}
            <details><summary>{t('tasks.advancedRule')}</summary><code>{task.rrule || '—'}</code></details>
          </div>}
        </div>
        <p className="task-secondary te-hint">{t('tasks.ruleHint')}</p>
      </section>
      <section>
        <h2><MessageSquare size={17}/>{t('tasks.execution')}</h2>
        <div className="te-group">
          {inline ? <label className="task-row"><span className="te-label">{t('tasks.execution')}</span>
            <select value={task.kind} onChange={e => switchChat(e.target.value === 'cron')}>
              <option value="heartbeat">{t('tasks.same')}</option>
              <option value="cron">{t('tasks.fresh')}</option>
            </select>
          </label> : <label className="task-row"><span className="te-label">{t('tasks.newChat')}</span>
            <input type="checkbox" role="switch" checked={cron} onChange={e => switchChat(e.target.checked)}/>
          </label>}
          {!cron ? <ThreadPicker threads={threads} value={task.targetThreadId}
            choose={targetThreadId => update({ targetThreadId })}/> : <>
            <label>{t('tasks.directory')}
              <textarea required rows={2} placeholder={t('tasks.directoryHint')} value={task.cwds.join('\n')}
                onChange={e => update({ cwds: e.target.value.split('\n') })}/>
            </label>
            <label className="task-row"><span className="te-label">{t('tasks.environment')}</span>
              <select value={task.executionEnvironment} onChange={e => update({ executionEnvironment: e.target.value })}>
                <option value="local">{t('tasks.local')}</option><option value="worktree">Git {t('tasks.worktree')}</option>
                {!['local', 'worktree'].includes(task.executionEnvironment) &&
                  <option value={task.executionEnvironment}>{task.executionEnvironment || t('tasks.default')}</option>}
              </select>
            </label>
            {inline ? <>
              <div className="task-row"><span className="te-label">{t('tasks.model')}</span>
                <button ref={modelBtn} type="button" className="te-model" aria-haspopup="dialog" aria-expanded={pickerOpen}
                  onClick={openModelPicker}>
                  <span className="truncate">{model?.displayName || task.model || t('tasks.default')}</span><ChevronDown size={16}/>
                </button>
              </div>
              <dialog className="task-sheet task-model-picker" data-mode="picker" ref={picker} aria-label={t('tasks.model')}
                onCancel={e => { e.preventDefault(); closeModelPicker() }}
                onClose={() => {
                  setPickerOpen(false)
                  const btn = modelBtn.current
                  if (btn?.isConnected && !btn.disabled) btn.focus({ preventScroll: true })
                }}
                onKeyDown={handlePickerKeyDown}
                onClick={e => { if (e.target === e.currentTarget) closeModelPicker() }}>
                <section>
                  <button type="button" className="task-grip" aria-label={t('core.close')} onClick={closeModelPicker}><span/></button>
                  <p className="task-secondary">{t('tasks.model')}</p>
                  {[{ model: '', displayName: t('tasks.default') }, ...models].map(m =>
                    <button type="button" key={m.model} aria-pressed={task.model === m.model} onClick={() => {
                      selectModel(m.model)
                      closeModelPicker()
                    }}>
                      <span className="truncate">{m.displayName || m.model}</span>
                      {task.model === m.model && <Check size={16}/>}
                    </button>)}
                </section>
              </dialog>
            </> : <label className="task-row"><span className="te-label">{t('tasks.model')}</span>
              <select value={task.model} onChange={e => selectModel(e.target.value)}>
                <option value="">{t('tasks.default')}</option>
                {task.model && !model && <option value={task.model}>{task.model}</option>}
                {models.map(m => <option key={m.id} value={m.model}>{m.displayName || m.model}</option>)}
              </select>
            </label>}
            <label className="task-row"><span className="te-label">{t('tasks.effort')}</span>
              <select value={task.reasoningEffort} onChange={e => update({ reasoningEffort: e.target.value })}>
                <option value="">{t('tasks.default')}</option>
                {task.reasoningEffort && !options.includes(task.reasoningEffort) &&
                  <option value={task.reasoningEffort}>{task.reasoningEffort}</option>}
                {options.map(e => <option key={e} value={e}>{e}</option>)}
              </select>
            </label>
          </>}
        </div>
      </section>
      <section>
        <h2><Bell size={17}/>{t('tasks.alertSettings')}</h2>
        <div className="te-group">
          <label className="task-row"><span className="te-label">{t('tasks.notify')}</span>
            <select value={task.notificationPolicy} onChange={e => update({ notificationPolicy: e.target.value })}>
              <option value="">{t('tasks.important')}</option>
              <option value="failed_runs_only">{t('tasks.failures')}</option>
              {task.notificationPolicy && task.notificationPolicy !== 'failed_runs_only' &&
                <option value={task.notificationPolicy}>{task.notificationPolicy}</option>}
            </select>
          </label>
        </div>
      </section>
      </>}
      {children}
    </fieldset>
  </form>
}
