import { useRef, useState, useId } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { locale } from '../i18n'

type Props = {
  title: string
  value: string
  options: Record<string, string>
  onChange: (key: string) => void
  selected?: string[]
  disabled?: boolean
  locked?: string[]
}
export function PreferenceMenu({ title, value, options, onChange, selected, disabled, locked }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  const [open, set] = useState(false)
  return (
    <>
      <button
        type="button"
        className="pref-row pref-choice"
        disabled={disabled}
        popoverTarget={id}
        aria-expanded={open}
        onClick={(e) => {
          const el = ref.current!
          const box = e.currentTarget.getBoundingClientRect()
          const desktop = window.matchMedia('(min-width: 1024px)').matches
          const count = Object.keys(options).length + (selected ? 1 : 0)
          const itemHeight = desktop ? 34 : 48
          const gap = desktop ? 4 : 0
          const below = innerHeight - box.bottom
          const down = below >= Math.min(360, count * itemHeight + 20) || below > box.top
          Object.assign(el.style, {
            right: Math.max(10, innerWidth - box.right) + 'px',
            top: down ? box.bottom + gap + 'px' : 'auto',
            bottom: down ? 'auto' : innerHeight - box.top + gap + 'px',
            maxHeight: Math.max(96, (down ? below : box.top) - 12 - gap) + 'px',
          })
        }}
      >
        <span>{title}</span>
        <span>
          {selected ? value : (options[value] ?? value)}
          <ChevronDown size={17} />
        </span>
      </button>
      <div
        id={id}
        ref={ref}
        className="pref-popup"
        popover="auto"
        aria-label={title}
        onToggle={(e) => set(e.currentTarget.matches(':popover-open'))}
      >
        {selected && (
          <button
            type="button"
            onClick={() => {
              onChange('')
              ref.current?.hidePopover()
            }}
          >
            {locale === 'en' ? 'Use defaults' : locale === 'zh-TW' ? '使用預設設定' : '使用默认设置'}
          </button>
        )}
        {Object.entries(options).map(([k, name]) => {
          const checked = selected ? selected.includes(k) : value === k
          return (
            <button
              type="button"
              key={k}
              aria-pressed={checked}
              disabled={locked?.includes(k)}
              onClick={() => {
                onChange(k)
                if (!selected) ref.current?.hidePopover()
              }}
            >
              {name}
              {checked && <Check size={20} />}
            </button>
          )
        })}
      </div>
    </>
  )
}
