import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { CodexWSClient } from '../api/client'
import type { ModelInfo } from '../types'
import { locale, t } from '../i18n'
import { duration, type UsageState } from './ModelUsage'
import { getWindow, selectPool, type ResetCredit, type Snapshot } from '../modelUsage'

const l = (cn: string, tw: string, en: string) => (locale === 'en' ? en : locale === 'zh-TW' ? tw : cn)
const heading = 'mb-2 flex items-center justify-between px-3 text-sm font-semibold text-slate-400'
const hint = 'text-sm text-slate-400'
const date = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
const unavailable = t('picker.unavailable')
const failed = l(
  '结果未确认，请核对刷新后的额度。',
  '結果未確認，請檢查重新整理後的額度。',
  'Result unknown. Check the refreshed limits.',
)
const results: Record<string, string> = {
  reset: l('已重置限额', '已重設限額', 'Limits reset'),
  alreadyRedeemed: l('这张卡已使用', '這張卡已使用', 'Already redeemed'),
  nothingToReset: l('当前没有可重置的限额', '目前沒有可重設的限額', 'Nothing to reset'),
  noCredit: l('没有可用的重置卡', '沒有可用的重設卡', 'No reset credits available'),
}
function expiry(c: ResetCredit) {
  if (c.expiresAt === null) return l('长期有效', '無期限', 'No expiry')
  return Number.isFinite(c.expiresAt) ? l('到期时间 ', '到期時間 ', 'Expires ') + date(c.expiresAt) : unavailable
}
function eligible(c: ResetCredit, now: number) {
  return (
    c.id &&
    c.status === 'available' &&
    c.resetType === 'codexRateLimits' &&
    (c.expiresAt === null || c.expiresAt * 1000 > now)
  )
}
function Limits({ pool, now }: { pool: Snapshot; now: number }) {
  const windows = [pool.primary, pool.secondary].flatMap((w) =>
    w?.windowDurationMins && w.windowDurationMins > 0 ? [w] : [],
  )
  windows.sort((a, b) => a.windowDurationMins! - b.windowDurationMins!)
  return (
    <div className="pref-card divide-y divide-slate-600/30">
      {!windows.length && <p className="p-4">{unavailable}</p>}
      {windows.map((w) => {
        const mins = w.windowDurationMins!
        const title = mins === 300 ? t('picker.fiveHours') : mins === 10080 ? t('picker.week') : duration(mins)
        const quota = getWindow(pool, mins, now)
        return (
          <div key={mins} className="space-y-3 px-4 py-5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span>{title}</span>
              <span className="text-slate-300">
                {quota ? t('picker.left', { percent: +quota.left.toFixed(2) }) : unavailable}
              </span>
            </div>
            {quota && (
              <>
                <div
                  className="h-1.5 overflow-hidden rounded-full bg-slate-500/30"
                  role="progressbar"
                  aria-label={title}
                  aria-valuenow={quota.left}
                >
                  <div className="h-full rounded-full bg-sky-400" style={{ width: quota.left + '%' }} />
                </div>
                {quota.remaining !== undefined && w.resetsAt && (
                  <p className={hint}>
                    {t('picker.reset', { time: duration(quota.remaining) })} · {date(w.resetsAt)}
                  </p>
                )}
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

type Props = { client: CodexWSClient | null; usage: UsageState; model?: ModelInfo }
// Keep the same key if the response got lost and the user reopens the panel.
const attempts = new Map<string, string>()
export function UsageDetails({ client, usage, model }: Props) {
  const { data, refresh } = usage
  const [now, tick] = useState(Date.now)
  const [busy, lock] = useState(false)
  const [notice, setNotice] = useState('')
  const pending = useRef(false)
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 60000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => setNotice(''), [client])
  const pools = new Map(Object.entries(data?.rateLimitsByLimitId ?? {}))
  const main = data?.rateLimits
  const id = main?.limitId || 'codex'
  if (main && !pools.has(id)) pools.set(id, main)
  const current = selectPool(data ?? {}, model?.model)
  const ordered = [...pools].sort((a, b) => Number(b[1] === current) - Number(a[1] === current))
  const balance = main?.credits ?? pools.get('codex')?.credits
  const summary = data?.rateLimitResetCredits
  const credits = (summary?.credits ?? [])
    .filter((c) => eligible(c, now))
    .sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity))
  const title = l('使用限额重置', '使用限額重設', 'Limit resets')
  async function redeem(card: ResetCredit) {
    if (!client || pending.current || !eligible(card, Date.now())) return
    const text = l(
      '使用这张卡重置当前账号符合条件的 Codex 限额？操作无法撤销。',
      '使用這張卡重設目前帳號符合條件的 Codex 限額？操作無法復原。',
      'Redeem this credit to reset eligible Codex limits on this account? This cannot be undone.',
    )
    if (!window.confirm([card.title || title, expiry(card), text].join('\n'))) return
    if (!eligible(card, Date.now())) {
      refresh(true)
      return
    }
    pending.current = true
    lock(true)
    setNotice('')
    try {
      const key =
        attempts.get(card.id) ??
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
      attempts.set(card.id, key)
      const r = await client.rpc<{ outcome: string }>(
        'account/rateLimitResetCredit/consume',
        { creditId: card.id, idempotencyKey: key },
        20000,
      )
      if (Object.hasOwn(results, r.outcome)) {
        attempts.delete(card.id)
        setNotice(results[r.outcome])
      } else setNotice(failed)
    } catch {
      setNotice(failed)
    } finally {
      refresh(true)
      pending.current = false
      lock(false)
    }
  }
  return (
    <div className="space-y-7 break-words">
      <section>
        <h3 className={heading}>
          {l('套餐限额', '方案限額', 'Plan limits')}
          <button
            className="p-2"
            aria-label={l('刷新用量', '重新整理用量', 'Refresh usage')}
            disabled={busy || !data}
            onClick={() => refresh(true)}
          >
            <RefreshCw size={16} className={data ? '' : 'animate-spin'} />
          </button>
        </h3>
        {!data ? (
          <div aria-busy className="h-32 animate-pulse rounded-3xl bg-slate-600/25" />
        ) : ordered.length ? (
          ordered.map(([key, pool]) => (
            <div key={key} className="mb-4">
              {(ordered.length > 1 || key !== 'codex') && (
                <h4 className="mb-2 px-3">{pool.limitName || pool.normalModelSlug || key}</h4>
              )}
              <Limits pool={pool} now={now} />
            </div>
          ))
        ) : (
          <p className="px-3">{unavailable}</p>
        )}
      </section>
      {notice && (
        <p className="px-3 text-sm text-sky-400" role="status">
          {notice}
        </p>
      )}
      {summary && (
        <section>
          <h3 className={heading}>{title}</h3>
          <div className="pref-card divide-y divide-slate-600/30">
            <div className="pref-row">
              <span>{l('可用重置卡', '可用重設卡', 'Available credits')}</span>
              <span>{summary.availableCount}</span>
            </div>
            {summary.availableCount > 0 &&
              credits.map((card) => (
                <div className="pref-row" key={card.id}>
                  <div className="min-w-0 py-2">
                    <p>{card.title || title}</p>
                    <p className={hint}>{expiry(card)}</p>
                    {card.description && <p className={hint}>{card.description}</p>}
                  </div>
                  <button
                    className="shrink-0 rounded-full bg-sky-500/15 px-4 py-2 font-medium text-sky-400 disabled:opacity-50"
                    disabled={!client || busy}
                    onClick={() => redeem(card)}
                  >
                    {l('使用', '使用', 'Redeem')}
                  </button>
                </div>
              ))}
          </div>
          {summary.availableCount > credits.length && (
            <p className={hint + ' mt-2 px-3'}>
              {l('部分重置卡没有可用明细。', '部分重設卡沒有可用明細。', 'Some credit details are unavailable.')}
            </p>
          )}
        </section>
      )}
      {balance && (
        <section>
          <h3 className={heading}>{l('额度', '額度', 'Credits')}</h3>
          <div className="pref-card">
            <div className="pref-row">
              <span>{l('剩余额度', '剩餘額度', 'Balance')}</span>
              <span className="text-slate-300">
                {balance.unlimited ? l('不限', '無上限', 'Unlimited') : balance.balance || unavailable}
              </span>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
