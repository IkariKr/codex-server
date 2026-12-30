import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Sparkles, ArrowLeft, ChevronRight, Clock3, EllipsisVertical,
  Pencil, Play, Plus, RefreshCw, RotateCcw, Search, Trash2, X, AlertTriangle, Info,
} from 'lucide-react'
import { t } from '../i18n'
import type { ModelInfo, ThreadSummary } from '../types'
import { folderLabel, renderSafeMarkdown } from '../utils/markdown'
import { canSaveTask, TaskEditor } from './TaskEditor'
import { taskTime, scheduleLabel, isRuleExpired, formatRunStatus, type Action, type Task } from './taskSchedule'
import './scheduledTasks.css'

type Props = {
  threads: ThreadSummary[]
  archivedThreads?: ThreadSummary[]
  activeThreadId: string | null
  models?: ModelInfo[]
  onOpenThread: (id: string) => void
}
type Part = 'name' | 'prompt' | 'settings' | 'full'
type Sheet = { task: Task; mode: 'menu' | 'run' | 'restart' | 'delete' }
const confirmAction = {
  run: ['tasks.run', 'tasks.runHint'],
  restart: ['tasks.restart', 'tasks.restartHint'],
  delete: ['core.delete', 'tasks.removeHint'],
} as const
const actionMessage: Record<Action, Parameters<typeof t>[0]> = {
  save: 'tasks.saved',
  pause: 'tasks.pausedNotice',
  resume: 'tasks.resumedNotice',
  restart: 'tasks.restartedNotice',
  run: 'tasks.started',
  delete: 'tasks.removed',
}

function createTask(thread?: ThreadSummary): Task {
  return {
    id: '', status: 'ACTIVE', kind: thread ? 'heartbeat' : 'cron', name: '', prompt: '',
    targetThreadId: thread?.id ?? '', cwds: thread?.cwd ? [thread.cwd] : [],
    notificationPolicy: '', rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0',
    executionEnvironment: 'local', model: '', reasoningEffort: '', updatedAt: 0, nextRunAt: null, lastRunAt: null, runs: [],
  }
}

function isDesktopOnlyRun(task: Task) {
  return task.kind === 'cron' && (task.executionEnvironment !== 'local' || task.cwds.length !== 1)
}

// Keep task prompts in memory only, scoped to this upstream connection.
function createTaskCache() {
  let snapshot: Task[] | undefined
  let expires = 0
  let pending: Promise<Task[]> | undefined
  let controller: AbortController | undefined
  function clear() {
    controller?.abort()
    snapshot = pending = undefined
    expires = 0
  }
  function read(force = false) {
    if (pending) return pending
    if (!force && snapshot && Date.now() < expires) return Promise.resolve(snapshot)
    const current = controller = new AbortController()
    pending = fetch('/api/tasks', { signal: current.signal, cache: 'no-store', redirect: 'error' })
      .then(async res => {
        const data = await res.json()
        current.signal.throwIfAborted()
        if (!res.ok || !Array.isArray(data.tasks)) throw new Error(data.error || t('tasks.unavailable'))
        const rows: Task[] = data.tasks.map((item: Task) => ({ ...item, cwds: item.cwds ?? [], runs: item.runs ?? [] }))
        snapshot = rows
        expires = Date.now() + 20000
        return rows
      }).finally(() => { if (current === controller) pending = undefined })
    return pending
  }
  return { read, clear, peek: () => snapshot }
}

export function ScheduledTasks({epoch,visible,...props}: Props & { epoch?: number | null; visible: boolean }) {
  const [open, setOpen] = useState(false)
  const [lastEpoch, setLastEpoch] = useState(epoch)
  useEffect(() => { if (epoch != null) setLastEpoch(epoch) }, [epoch])
  const cache = useMemo(createTaskCache, [epoch ?? lastEpoch])
  useEffect(() => () => cache.clear(), [cache])
  useEffect(() => {
    if (epoch == null || open) return
    const timer = setTimeout(() => { void cache.read().catch(() => {}) }, visible ? 0 : 350)
    return () => clearTimeout(timer)
  }, [cache, epoch, visible, open])
  return <>
    <button type="button" className="flex min-h-10 w-full items-center gap-3 rounded-xl px-2 text-sm font-medium text-slate-100 hover:bg-slate-800/50 lg:min-h-8 lg:gap-2 lg:rounded-lg lg:text-[0.8125rem] lg:font-normal"
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <Clock3 className="mx-0.5 lg:mx-0 lg:size-4" size={20} strokeWidth={1.8}/>{t('tasks.title')}
      <ChevronRight className="ml-auto text-slate-500 lg:hidden" size={16}/>
    </button>
    {open && createPortal(<Manager cache={cache} {...props} close={() => setOpen(false)}/>, document.body)}
  </>
}

function TaskStatusBadges({ task }: { task: Task }) {
  const paused = task.status === 'PAUSED'
  const expired = task.status === 'ACTIVE' && isRuleExpired(task.rrule)
  if (!paused && !expired) return null
  return <span className="task-badges">
    {paused && <span className="task-badge task-badge-muted">{t('tasks.paused')}</span>}
    {expired && <span className="task-badge task-badge-warn">{t('tasks.expired')}</span>}
  </span>
}

function Manager({ cache, threads, archivedThreads = [], activeThreadId, models = [], onOpenThread, close }: Props & { cache: ReturnType<typeof createTaskCache>; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [tasks, setTasks] = useState<Task[]>(() => cache.peek() ?? [])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [id, setId] = useState('')
  const [part, setPart] = useState<Part>('full')
  const [draft, setDraft] = useState<Task>()
  const full = Boolean(draft && part === 'full')
  const initial = useRef<Task | undefined>(undefined)
  const dirty = Boolean(draft && JSON.stringify(draft) !== JSON.stringify(initial.current))
  const [sheet, setSheet] = useState<Sheet>()
  const [query, setQuery] = useState('')
  const selected = tasks.find(task => task.id === id)
  const request = useRef<AbortController | null>(null)
  const [runThread, setRunThread] = useState('')
  const back = useRef<() => void>(() => {})

  const targets = useMemo(() => {
    const map = new Map<string, string>()
    for (const th of archivedThreads) map.set(th.id, th.name || th.preview || th.id)
    for (const th of threads) map.set(th.id, th.name || th.preview || th.id)
    return map
  }, [threads, archivedThreads])

  const target = (task: Task) => task.kind === 'cron'
    ? (task.cwds ?? []).map(folderLabel).join(', ') || t('tasks.newChat')
    : targets.get(task.targetThreadId) || task.targetThreadId

  const match = query.trim().toLocaleLowerCase()
  const rows = tasks.filter(task => !match || [task.name, task.prompt, target(task), scheduleLabel(task.rrule)]
    .some(field => field?.toLocaleLowerCase().includes(match)))

  const refresh = useCallback(async (force = false) => {
    request.current?.abort()
    const controller = request.current = new AbortController()
    setBusy(true)
    setError('')
    try {
      const rows = await cache.read(force)
      if (controller.signal.aborted) return
      setTasks(rows)
      setId(current => rows.some(task => task.id === current) ? current : '')
    } catch (err) {
      if (!controller.signal.aborted && (force || !cache.peek())) setError(err instanceof Error ? err.message : t('tasks.unavailable'))
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }, [cache])

  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const node = dialog.current
    if (!node || !viewport || !draft) return
    function resize() {
      node!.style.height = viewport!.height + 'px'
      node!.style.top = viewport!.offsetTop + 'px'
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
      node.style.removeProperty('height')
      node.style.removeProperty('top')
    }
  }, [!!draft])

  function jump(threadId: string) {
    dialog.current?.close()
    if (history.state?.scheduledTasks) history.back()
    close()
    onOpenThread(threadId)
  }

  function guardDraft(proceed: () => void) {
    if (busy) return
    if (draft) {
      if (dirty && !window.confirm(t('tasks.discard'))) return
      setDraft(undefined)
      setError('')
    }
    proceed()
  }

  function leave() {
    const picker = dialog.current?.querySelector<HTMLDialogElement>('.task-editor dialog[open]')
    if (picker) return picker.close()
    if (busy && draft) return
    if (sheet) setSheet(undefined)
    else if (draft) {
      if (dirty && !window.confirm(t('tasks.discard'))) return
      setDraft(undefined)
      setError('')
    } else if (selected) setId('')
    else if (history.state?.scheduledTasks) history.back()
    else close()
  }

  useLayoutEffect(() => {
    back.current = leave
  })
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    if (!history.state?.scheduledTasks) history.pushState({ ...history.state, scheduledTasks: true }, '')
    const pop = () => {
      if (!node.open) return
      if (node.querySelector('dialog[open], .task-detail, .task-editor')) {
        history.pushState({ ...history.state, scheduledTasks: true }, '')
        back.current()
      } else close()
    }
    window.addEventListener('popstate', pop)
    void refresh()
    return () => {
      window.removeEventListener('popstate', pop)
      request.current?.abort()
      node.close()
    }
  }, [refresh])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => { setMessage(''); setRunThread('') }, runThread ? 8000 : 4000)
    return () => clearTimeout(timer)
  }, [message, runThread])

  async function mutate(action: Action, task: Task) {
    if (busy) return
    setSheet(undefined)
    setError('')
    setMessage('')
    setRunThread('')
    cache.clear()
    setBusy(true)
    const controller = request.current = new AbortController()
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, task: { ...task, runs: [] } }),
      })
      const data = await res.json()
      if (controller.signal.aborted) return
      if (!res.ok || data.error) {
        setError(data.error || t('tasks.failed'))
        return
      }
      setRunThread(data.threadId || '')
      setMessage(t(actionMessage[action]))
      if (action === 'save') setDraft(undefined)
      if (action === 'delete') setId('')
      await refresh()
    } catch {
      if (!controller.signal.aborted) setError(t('tasks.failed'))
    } finally {
      if (request.current === controller) setBusy(false)
    }
  }

  function edit(task: Task, section: Part = 'full') {
    guardDraft(() => {
      setSheet(undefined)
      initial.current = task
      setPart(section)
      setDraft(task)
      setMessage('')
    })
  }

  function actions(task: Task, detail = false) {
    const active = task.status === 'ACTIVE'
    const desktopOnly = isDesktopOnlyRun(task)
    const locked = busy || full
    return <div className={'task-actions' + (detail ? ' task-top' : '')}>
      <button type="button" aria-label={t('tasks.run')} title={t(desktopOnly ? 'tasks.worktreeRun' : 'tasks.run')}
        disabled={locked || desktopOnly} onClick={() => guardDraft(() => setSheet({ task, mode: 'run' }))}>
        <Play size={16} fill={detail ? 'currentColor' : 'none'}/>{detail && t('tasks.run')}
      </button>
      <button type="button" aria-label={t('tasks.more')} disabled={locked}
        onClick={() => guardDraft(() => setSheet({ task, mode: 'menu' }))}><EllipsisVertical size={18}/></button>
      <button type="button" disabled={locked} role="switch" aria-checked={active} aria-label={t('tasks.enabled') + ' ' + task.name}
        onClick={() => guardDraft(() => void mutate(active ? 'pause' : 'resume', task))}><span/></button>
    </div>
  }

  const title = full ? t(draft?.id ? 'tasks.edit' : 'tasks.new') : t('tasks.title')
  return <dialog ref={dialog} className="tasks-dialog" aria-label={t('tasks.title')} onCancel={e => {
    if (e.target !== e.currentTarget) return
    e.preventDefault()
    leave()
  }}>
    <div className="tasks-wrap">
      <header>
        <button type="button" aria-label={t('core.back')} onClick={leave}><ArrowLeft size={21}/></button>
        <h1 className="truncate">{title}{!full && selected && <span className="task-secondary"> / {selected.name}</span>}</h1>
        {!draft && <button type="button" aria-label={t('dot.refreshTasks')} disabled={busy} onClick={() => void refresh(true)}>
          <RefreshCw className={busy ? 'animate-spin' : ''} size={18}/></button>}
        {!draft && !selected && <button type="button" aria-label={t('tasks.new')} disabled={busy}
          onClick={() => edit(createTask(threads.find(th => th.id === activeThreadId)))}><Plus size={22}/></button>}
        {full && draft && <button form="task-editor" type="submit" className="task-primary te-save"
          disabled={busy || !canSaveTask(draft)}>{t('core.save')}</button>}
      </header>
      {error && <div role="alert" className="task-notice task-notice-error">
        <span>{error}</span>
        <button type="button" onClick={() => setError('')} aria-label={t('core.close')}><X size={16}/></button>
      </div>}
      {message && <div role="status" className="task-notice task-notice-status">
        <span>{message}</span>
        <div className="task-notice-actions">
          {runThread && <button type="button" className="task-notice-link" onClick={() => jump(runThread)}>{t('tasks.open')}<ChevronRight size={16}/></button>}
          <button type="button" onClick={() => { setMessage(''); setRunThread('') }} aria-label={t('core.close')}><X size={16}/></button>
        </div>
      </div>}
      <div className="tasks-scroll" hidden={Boolean(draft && full) || Boolean(selected)}>
        <label className="task-search">
          <Search className="shrink-0" size={17}/>
          <input type="search" aria-label={t('tasks.search')} placeholder={t('tasks.search')}
            value={query} onChange={e => setQuery(e.target.value)}/>
          {query && <button type="button" className="task-search-clear" aria-label={t('tasks.clearSearch')}
            onClick={() => setQuery('')}><X size={16}/></button>}
        </label>
        <h2 className="task-secondary task-list-heading">{t('tasks.scheduled')} <span className="ml-1 opacity-70">{busy && !tasks.length ? '—' : rows.length}</span></h2>
        {!rows.length && !error && <p className="task-secondary text-center py-10">
          {t(busy ? 'tasks.loading' : match ? 'tasks.none' : 'tasks.empty')}</p>}
        <div className="task-list">
          {rows.map(task => {
            const paused = task.status === 'PAUSED'
            return <article key={task.id} className={'task-item' + (paused ? ' task-item-paused' : '')}>
              <button type="button" className="task-info" onClick={() => setId(task.id)}>
                <div className="task-info-head">
                  <strong className="truncate">{task.name}</strong>
                  <TaskStatusBadges task={task}/>
                </div>
                <span className="task-secondary truncate">{scheduleLabel(task.rrule)} · {target(task)}</span>
                <span className="task-times">
                  <span><span className="task-secondary">{t('tasks.next')}</span> {taskTime(task.nextRunAt)}</span>
                  <span><span className="task-secondary">{t('tasks.last')}</span> {taskTime(task.lastRunAt)}</span>
                </span>
              </button>
              {actions(task)}
            </article>
          })}
        </div>
      </div>
      {full && draft ? <div className="tasks-scroll"><TaskEditor key={draft.id || 'new'} task={draft} threads={threads} models={models} busy={busy}
        onChange={value => { setDraft(value) }} onSave={value => void mutate('save', value)}/></div>
        : selected && <TaskDetail key={selected.id} task={selected} where={target(selected)} models={models}
          edit={section => edit(selected, section)}
          part={draft && part} busy={busy} editor={draft && <TaskEditor key={part} section={part} task={draft}
            threads={threads} models={models} busy={busy} onChange={setDraft}
            onSave={value => { if (dirty) void mutate('save', value) }}>
            <div className="task-buttons">
              <button type="submit" className="task-primary" disabled={!dirty || !canSaveTask(draft)}>{t('core.save')}</button>
              <button type="button" onClick={() => { setDraft(undefined); setError('') }}>{t('core.cancel')}</button>
            </div>
          </TaskEditor>}
          open={jump} cancel={leave}>{actions(selected, true)}</TaskDetail>}
    </div>
    {sheet && <TaskSheet edit={() => edit(sheet.task)} sheet={sheet} change={setSheet} submit={action => void mutate(action, sheet.task)}/>}
  </dialog>
}

function TaskDetail({ task, where, models, edit, open, children, part, editor, busy, cancel }: {
  task: Task; where: string; models: ModelInfo[]; edit: (section: Part) => void; part?: Part
  editor: React.ReactNode; busy: boolean; cancel: () => void; open: (id: string) => void; children: React.ReactNode
}) {
  const [expand, setExpand] = useState(false)
  const [all, setAll] = useState(false)
  const [clipped, setClipped] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = body.current!
    const observer = new ResizeObserver(() => setClipped(el.scrollHeight > el.clientHeight + 1))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const expired = task.status === 'ACTIVE' && isRuleExpired(task.rrule)
  const desktopOnly = isDesktopOnlyRun(task)
  const modelLabel = task.model ? (models.find(m => m.model === task.model)?.displayName || task.model) : t('tasks.default')
  const envLabel = task.executionEnvironment === 'worktree'
    ? 'Git ' + t('tasks.worktree')
    : task.executionEnvironment === 'local'
      ? t('tasks.local')
      : task.executionEnvironment
  const executionSummary = task.kind === 'cron'
    ? [modelLabel, task.reasoningEffort, envLabel, where].filter(Boolean).join(' · ')
    : where

  return <div className="tasks-scroll task-detail">
    {part === 'name' ? editor : <div className="task-detail-head">
      <div className="task-detail-title-row">
        <h2 className="task-detail-title" title={task.name}>{task.name}</h2>
        <button type="button" disabled={busy} aria-label={t('tasks.name')} onClick={() => edit('name')}><Pencil size={16}/></button>
      </div>
      <div className="task-detail-bar">
        <TaskStatusBadges task={task}/>
        {children}
      </div>
      {desktopOnly && <p className="task-inline-note"><Info size={14}/><span>{t('tasks.worktreeRun')}</span></p>}
    </div>}
    <h3>{t('tasks.settings')}</h3>
    <button type="button" className="task-card task-fields" disabled={busy} aria-expanded={part === 'settings'}
      onClick={() => part === 'settings' ? cancel() : edit('settings')}>
      <span className="task-fields-grid">
        <span className="task-field">
          <span className="task-field-icon"><Clock3 size={17}/></span>
          <span className="task-field-body">
            <small>{t('tasks.schedule')}</small>
            <span className="task-field-val">{scheduleLabel(task.rrule)}</span>
          </span>
        </span>
        <span className="task-field">
          <span className="task-field-icon"><Sparkles size={17}/></span>
          <span className="task-field-body">
            <small>{t(task.kind === 'cron' ? 'tasks.model' : 'tasks.where')}</small>
            <span className="task-field-val">{executionSummary}</span>
          </span>
        </span>
      </span>
      <ChevronRight className={'task-field-chevron' + (part === 'settings' ? ' rotate-90' : '')} size={16}/>
    </button>
    <p className="task-secondary mt-2">{t('tasks.next')} {taskTime(task.nextRunAt)}</p>
    {expired && <p className="task-expired-banner" role="status"><AlertTriangle size={15}/><span>{t('tasks.expiredHint')}</span></p>}
    {part === 'settings' && editor}
    <h3>{t('tasks.prompt')}{part !== 'prompt' && <button type="button" disabled={busy} onClick={() => edit('prompt')}><Pencil size={14}/>{t('tasks.change')}</button>}</h3>
    {part === 'prompt' && editor}
    <div className="task-card" hidden={part === 'prompt'}>
      <div ref={body} className={'task-prompt prose-codex' + (expand ? '' : ' task-clipped')}
        dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(task.prompt, 'user') }}/>
      {(clipped || expand) && <button type="button" className="task-secondary" onClick={() => setExpand(!expand)}>
        {t(expand ? 'tasks.collapse' : 'tasks.expand')}</button>}
    </div>
    <h3>{t('tasks.runs')} {task.runs.length}
      {task.runs.length > 3 && <button type="button" onClick={() => setAll(!all)}>{t(all ? 'tasks.collapse' : 'tasks.allRuns')}</button>}
    </h3>
    {!task.runs.length ? <p className="task-secondary">{t('tasks.noRuns')}</p> :
      <div className="task-card">{task.runs.slice(0, all ? undefined : 3).map((run, i) => {
        const status = formatRunStatus(run.status)
        return <button type="button" key={i} className="task-row" disabled={!!part || !run.threadId} onClick={() => open(run.threadId)}>
          <span>{taskTime(run.createdAt)}</span>
          <span className={'ml-auto task-run-status task-run-' + status.tone}>{status.label}</span>
          {run.threadId && <ChevronRight size={15}/>}
        </button>
      })}</div>}
  </div>
}

function TaskSheet({ sheet, change, submit, edit }: {
  edit: () => void
  sheet: Sheet; change: (next?: Sheet) => void; submit: (action: Action) => void
}) {
  const { task, mode } = sheet
  const ref = useRef<HTMLDialogElement>(null)
  const desktopOnly = isDesktopOnlyRun(task)
  useLayoutEffect(() => {
    const node = ref.current!
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog className="task-sheet" ref={ref} aria-label={task.name}
    onCancel={e => { e.preventDefault(); change() }} onClick={e => { if (e.target === e.currentTarget) change() }}>
    <section>
      <button type="button" aria-label={t('core.close')} className="task-grip" onClick={() => change()}><span/></button>
      {mode === 'menu' ? <>
        <button type="button" onClick={edit}><Pencil size={19}/>{t('tasks.edit')}</button>
        <button type="button" disabled={desktopOnly} onClick={() => change({ task, mode: 'run' })}><Play size={19}/>{t('tasks.run')}</button>
        {desktopOnly && <p className="task-secondary">{t('tasks.worktreeRun')}</p>}
        <button type="button" onClick={() => change({ task, mode: 'restart' })}><RotateCcw size={19}/>{t('tasks.restart')}</button>
        <button type="button" className="task-danger" onClick={() => change({ task, mode: 'delete' })}><Trash2 size={19}/>{t('core.delete')}</button>
      </> : <>
        <h2>{task.name}</h2>
        <p className="task-secondary">{t(confirmAction[mode][1])}</p>
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={() => change()}>{t('core.cancel')}</button>
          <button type="button" className={mode === 'delete' ? 'task-danger' : 'task-primary'}
            onClick={() => submit(mode)}>{t(confirmAction[mode][0])}</button>
        </div>
      </>}
    </section>
  </dialog>
}
