import { useSyncExternalStore } from 'react'

import { appearanceDefaults, fonts, paletteFor, schemeFor, themeTokens } from './theme'
import './theme.css'

const defaults = {
  ...appearanceDefaults,
  language: 'auto',
  startDot: false,
  haptic: false,
  predictions: false,
  showMode: true,
  showBranch: true,
  showReplySpeed: true,
  hiddenEfforts: [] as string[],
  enter: true,
  restore: true,
  resident: true,
  preload: true,
  steer: false,
  directory: '',
}
type Preferences = typeof defaults
const key = 'codex-server.preferences.v1'
function load() {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') } as Preferences
  } catch {
    return defaults
  }
}
let current = load()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export const preferences = () => current
export const usePreferences = () => useSyncExternalStore(subscribe, preferences)
export function updatePrefs(change: Partial<Preferences>) {
  current = { ...current, ...change }
  try {
    localStorage.setItem(key, JSON.stringify(current))
  } catch {
    /* session only */
  }
  apply()
  listeners.forEach((fn) => fn())
}
const light = window.matchMedia('(prefers-color-scheme: light)')
function apply() {
  const root = document.documentElement
  const mode = schemeFor(current.theme, light.matches)
  const palette = paletteFor(mode, current[mode])
  const { 'is-light': isLight, ...tokens } = themeTokens(palette, current.contrast)
  for (const [key, value] of Object.entries(tokens)) root.style.setProperty('--theme-' + key, value)
  root.classList.toggle('light', isLight)
  root.classList.toggle('contrast-enhanced', current.contrast)
  root.classList.toggle('still', !current.motion)
  root.dataset.palette = current[mode]?.preset || 'codex'
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute(
    'content', root.dataset.palette === 'oled' ? '#000000' : '#0b0f17',
  )
  root.style.colorScheme = isLight ? 'light' : 'dark'
  root.style.setProperty('--theme-font', fonts[current.family] || fonts.system)
  root.style.fontSize = current.font + 'px'
  root.style.setProperty('--code-size', current.code + 'px')
}
light.addEventListener('change', apply)
apply()
