import { locale, t } from '../i18n.ts'

export type Task = {
  id: string
  name: string
  prompt: string
  status: 'ACTIVE' | 'PAUSED'
  kind: 'heartbeat' | 'cron'
  rrule: string
  targetThreadId: string
  cwds: string[]
  notificationPolicy: string
  model: string
  reasoningEffort: string
  executionEnvironment: string
  updatedAt: number
  nextRunAt: number | null
  lastRunAt: number | null
  runs: { threadId: string; status: string; createdAt: number }[]
}

export type Action = 'save' | 'pause' | 'resume' | 'run' | 'restart' | 'delete'
export const frequencies = {
  MINUTELY: 'tasks.minutes', HOURLY: 'tasks.hourly', DAILY: 'tasks.daily', WEEKLY: 'tasks.weekly', CUSTOM: 'tasks.custom',
} as const
export type Frequency = keyof typeof frequencies
export type Rule = { frequency: Frequency; interval: string; time: string; days: string[]; until?: string }

const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
const weekdayOrder = ['MO','TU','WE','TH','FR','SA','SU'] as const
export const weekdays = weekdayOrder.map((code, day) => ({
  code, label: weekday.format(new Date(2024, 0, 1 + day)),
}))
export const workdaysCodes = ['MO','TU','WE','TH','FR'] as const

export function normalizeDays(days: string[]) {
  const set = new Set(days)
  return weekdayOrder.filter(code => set.has(code))
}

export function isWorkdays(days: string[]) {
  const normalized = normalizeDays(days)
  return normalized.length === workdaysCodes.length && normalized.every((d, i) => d === workdaysCodes[i])
}

export function localDeadline(utc: string) {
  const iso = utc.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')
  const date = new Date(iso)
  if (!Number.isFinite(+date) || date.toISOString().replace('.000','') !== iso) return ''
  return new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,19)
}

export function utcDeadline(local: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(local)) return ''
  const date = new Date(local)
  return Number.isFinite(+date) ? date.toISOString().replace(/[-:]/g,'').replace('.000','') : ''
}

export function isValidInterval(interval: string) {
  if (!/^[1-9]\d*$/.test(interval.trim())) return false
  const n = Number(interval)
  return Number.isSafeInteger(n) && n >= 1 && n <= 100000
}

export function isValidTime(time: string) {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time)
  if (!match) return false
  const [, h, m, s = '0'] = match
  return Number(h) <= 23 && Number(m) <= 59 && Number(s) <= 59
}

export function isRuleExpired(rrule: string, now = Date.now()) {
  const match = /(?:^|;)UNTIL=(\d{8}T\d{6}Z)(?:;|$)/i.exec(rrule.replace(/^RRULE:/i, ''))
  if (!match) return false
  const local = localDeadline(match[1].toUpperCase())
  if (!local) return false
  const ms = +new Date(local)
  return Number.isFinite(ms) && ms < now
}

// Only map a rule to presets when all of its semantics fit the controls.
// In particular, never silently turn a bounded heartbeat into a permanent task.
export function parseRule(rrule: string): Rule {
  const custom: Rule = { frequency: 'CUSTOM', interval: '1', time: '09:00', days: ['MO'] }
  const tokens = rrule.trim().replace(/^RRULE:/i, '').toUpperCase().split(';')
  const fields: Record<string,string> = {}
  for (const token of tokens) {
    const pair = /^([A-Z]+)=([0-9A-Z,]+)$/.exec(token)
    if (!pair || Object.hasOwn(fields, pair[1])) return custom
    fields[pair[1]] = pair[2]
  }
  if (fields.UNTIL) {
    if (!/^\d{8}T\d{6}Z$/.test(fields.UNTIL) || !localDeadline(fields.UNTIL)) return custom
    custom.until = fields.UNTIL
    delete fields.UNTIL
  }
  const { FREQ, INTERVAL = '1', BYDAY = '', BYHOUR, BYMINUTE, BYSECOND = '0' } = fields
  if (FREQ === 'MINUTELY' || FREQ === 'HOURLY') {
    if (Object.keys(fields).some(k => k !== 'FREQ' && k !== 'INTERVAL') || !isValidInterval(INTERVAL)) return custom
    return { ...custom, frequency: FREQ, interval: INTERVAL }
  }
  if (FREQ !== 'DAILY' && FREQ !== 'WEEKLY') return custom
  if (Object.keys(fields).some(k => !['FREQ','BYHOUR','BYMINUTE','BYDAY','BYSECOND','INTERVAL'].includes(k))
    || INTERVAL !== '1' || !/^\d{1,2}$/.test(BYSECOND) || +BYSECOND > 59 || !/^\d{1,2}$/.test(BYHOUR) || !/^\d{1,2}$/.test(BYMINUTE)
    || +BYHOUR > 23 || +BYMINUTE > 59) return custom
  const rawDays = BYDAY ? BYDAY.split(',') : []
  if (FREQ === 'DAILY' ? BYDAY : (!rawDays.length || rawDays.some(code => !weekdays.some(day => day.code === code)))) return custom
  const days = normalizeDays(rawDays)
  return { ...custom, frequency: FREQ, time: BYHOUR.padStart(2,'0') + ':' + BYMINUTE.padStart(2,'0') + (+BYSECOND ? ':' + BYSECOND.padStart(2,'0') : ''),
    days: FREQ === 'WEEKLY' ? days : custom.days }
}

export function formatRule(rule: Rule): string | null {
  const end = rule.until ? ';UNTIL=' + rule.until : ''
  let value = 'FREQ=' + rule.frequency
  if (rule.frequency === 'MINUTELY' || rule.frequency === 'HOURLY') {
    if (!isValidInterval(rule.interval)) return null
    return value + ';INTERVAL=' + Number(rule.interval) + end
  }
  if (rule.frequency === 'WEEKLY') {
    const days = normalizeDays(rule.days)
    if (!days.length) return null
    value += ';BYDAY=' + days.join(',')
  }
  if (!isValidTime(rule.time)) return null
  const [h,m,sec='0'] = rule.time.split(':')
  return value + ';BYHOUR=' + Number(h) + ';BYMINUTE=' + Number(m) + ';BYSECOND=' + Number(sec) + end
}

export function scheduleLabel(rrule: string) {
  const { frequency, interval, days, time, until } = parseRule(rrule)
  const end = until ? ' · ' + t('tasks.until') + ' ' + localDeadline(until).replace('T',' ') : ''
  switch (frequency) {
    case 'MINUTELY': return t('tasks.everyMinutes', { n: interval }) + end
    case 'HOURLY': return t('tasks.everyHours', { n: interval }) + end
    case 'DAILY': return t('tasks.daily') + ' ' + time + end
    case 'WEEKLY': return (isWorkdays(days) ? t('tasks.workdays') : weekdays.filter(d => days.includes(d.code)).map(d => d.label).join(' ')) + ' ' + time + end
    default: return t('tasks.custom') + end
  }
}

export type RunTone = 'neutral' | 'success' | 'danger' | 'accent'
const runStatuses: Record<string, readonly [Parameters<typeof t>[0], RunTone]> = {
  MANUAL: ['tasks.manual', 'neutral'],
  TRIGGERED: ['tasks.triggered', 'accent'],
  COMPLETED: ['tasks.statusCompleted', 'success'],
  SUCCEEDED: ['tasks.statusCompleted', 'success'],
  ACCEPTED: ['tasks.statusAccepted', 'success'],
  FAILED: ['tasks.statusFailed', 'danger'],
  ERROR: ['tasks.statusFailed', 'danger'],
  RUNNING: ['tasks.statusRunning', 'accent'],
  IN_PROGRESS: ['tasks.statusRunning', 'accent'],
  PENDING_REVIEW: ['tasks.statusPendingReview', 'accent'],
  ARCHIVED: ['tasks.statusArchived', 'neutral'],
  CANCELLED: ['tasks.statusCancelled', 'neutral'],
  CANCELED: ['tasks.statusCancelled', 'neutral'],
  SKIPPED: ['tasks.statusSkipped', 'neutral'],
}

export function formatRunStatus(status: string): { label: string; tone: RunTone } {
  const key = status?.toUpperCase()
  const entry = key ? runStatuses[key] : undefined
  return entry ? { label: t(entry[0]), tone: entry[1] } : { label: status, tone: 'neutral' }
}

const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000

export function taskTime(ms?: number | null) {
  if (!ms) return '—'
  const difference = day(new Date(ms)) - day(new Date())
  return Math.abs(difference) > 1 ? date.format(ms) : relative.format(difference, 'day') + ' ' + clock.format(ms)
}
