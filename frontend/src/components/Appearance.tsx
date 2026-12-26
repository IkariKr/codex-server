import { Monitor, Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { locale } from '../i18n'
import { updatePrefs, usePreferences } from '../preferences'
import {
  appearanceDefaults,
  paletteFor,
  presets,
  schemeFor,
  themeTokens,
  type Palette,
  type Profile,
} from '../theme'
import { PreferenceMenu } from './PreferenceMenu'

const t = (cn: string, tw: string, en: string) => (locale === 'en' ? en : locale === 'zh-TW' ? tw : cn)
const modes = [
  ['auto', t('跟随系统', '跟隨系統', 'System'), Monitor],
  ['light', t('浅色', '淺色', 'Light'), Sun],
  ['dark', t('深色', '深色', 'Dark'), Moon],
] as const
const labels = {
  codex: t('Codex 默认', 'Codex 預設', 'Codex'),
  oled: t('纯黑 OLED', '純黑 OLED', 'OLED black'),
  graphite: t('石墨灰', '石墨灰', 'Graphite'),
  midnight: t('深空蓝', '深空藍', 'Midnight'),
  paper: t('默认浅色', '預設淺色', 'Light'),
  snow: t('纯白', '純白', 'Snow'),
  custom: t('自定义', '自訂', 'Custom'),
}
const families = {
  system: t('系统默认', '系統預設', 'System'),
  sans: t('无衬线', '無襯線', 'Sans serif'),
  serif: t('衬线', '襯線', 'Serif'),
  mono: t('等宽', '等寬', 'Monospace'),
}
const colors: [keyof Palette, string][] = [
  ['bg', t('背景', '背景', 'Background')],
  ['fg', t('前景', '前景', 'Foreground')],
  ['accent', t('强调色', '強調色', 'Accent')],
]
const sizes = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [String(i + 12), i + 12 + 'px']))
const media = window.matchMedia('(prefers-color-scheme: light)')
function watch(fn: () => void) {
  media.addEventListener('change', fn)
  return () => media.removeEventListener('change', fn)
}
export function Appearance() {
  const p = usePreferences()
  const systemLight = useSyncExternalStore(watch, () => media.matches)
  const mode = schemeFor(p.theme, systemLight)
  const profile = p[mode]
  const palette = paletteFor(mode, profile)
  function update(profile: Profile) {
    updatePrefs({ [mode]: profile })
  }
  const choices = { ...Object.fromEntries(presets[mode].map((key) => [key, labels[key]])), custom: labels.custom }
  return (
    <div className="appearance">
      <div className="pref-card">
        <div className="pref-row">
          {t('主题', '主題', 'Theme')}
          <div className="appearance-segments">
            {modes.map(([theme, label, Icon]) => (
              <button
                type="button"
                key={theme}
                aria-label={label}
                title={label}
                aria-pressed={p.theme === theme}
                onClick={() => updatePrefs({ theme })}
              >
                <Icon size={18} />
              </button>
            ))}
          </div>
        </div>
        <div className="pref-row">
          {t('对比度', '對比度', 'Contrast')}
          <div className="appearance-segments">
            {[false, true].map((contrast) => (
              <button
                type="button"
                key={String(contrast)}
                aria-pressed={contrast === p.contrast}
                onClick={() => updatePrefs({ contrast })}
              >
                {contrast ? t('增强', '增強', 'High') : t('默认', '預設', 'Default')}
              </button>
            ))}
          </div>
        </div>
        <PreferenceMenu
          title={t('字体', '字型', 'Font')}
          options={families}
          value={p.family}
          onChange={(family) => updatePrefs({ family: family as keyof typeof families })}
        />
        <PreferenceMenu
          title={t('界面字号', '介面字級', 'Interface size')}
          options={sizes}
          value={String(p.font)}
          onChange={(font) => updatePrefs({ font: Number(font) })}
        />
        <PreferenceMenu
          title={t('代码字号', '程式碼字級', 'Code size')}
          options={sizes}
          value={String(p.code)}
          onChange={(code) => updatePrefs({ code: Number(code) })}
        />
        <button
          type="button"
          className="pref-row"
          role="switch"
          aria-checked={p.motion}
          onClick={() => updatePrefs({ motion: !p.motion })}
        >
          {t('动画效果', '動畫效果', 'Animations')}
          <i />
        </button>
      </div>
      <h3 className="mt-6 mb-2 px-3 font-semibold">
        {mode === 'dark' ? t('深色主题', '深色主題', 'Dark theme') : t('浅色主题', '淺色主題', 'Light theme')}
      </h3>
      <div className="pref-card">
        <PreferenceMenu
          title={t('预设', '預設', 'Preset')}
          options={choices}
          value={profile.preset}
          onChange={(preset) => update({ ...profile, preset: preset as Profile['preset'] })}
        />
        {colors.map(([key, name]) => (
          <label className="pref-row" key={key}>
            {name}
            <span className="appearance-swatch">
              <span style={{ backgroundColor: palette[key] }} />
              {palette[key].toUpperCase()}
              <input
                type="color"
                aria-label={name}
                value={palette[key]}
                onChange={(event) => {
                  update({ preset: 'custom', custom: { ...palette, [key]: event.target.value } })
                }}
              />
            </span>
          </label>
        ))}
      </div>
      {themeTokens(palette, p.contrast).fg !== palette.fg && (
        <p className="mt-2 px-3 text-sm text-slate-400">
          {t(
            '为保证可读性，当前文字已自动切换为黑色或白色。',
            '為確保可讀性，目前文字已自動切換為黑色或白色。',
            'Text is adjusted to black or white for readability.',
          )}
        </p>
      )}
      <button
        type="button"
        className="mt-5 w-full p-3 text-sky-400"
        onClick={() => {
          if (
            confirm(
              t(
                '恢复默认外观？这会重置深色和浅色主题。',
                '恢復預設外觀？這會重設深色和淺色主題。',
                'Restore default appearance for both themes?',
              ),
            )
          )
            updatePrefs(appearanceDefaults)
        }}
      >
        {t('恢复默认外观', '恢復預設外觀', 'Restore default appearance')}
      </button>
    </div>
  )
}
