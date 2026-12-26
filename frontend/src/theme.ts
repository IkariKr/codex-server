export type Palette = { bg: string; fg: string; accent: string }
export const palettes = {
  codex: { bg: '#0b0f17', fg: '#e2e8f0', accent: '#38bdf8' },
  oled: { bg: '#000000', fg: '#ffffff', accent: '#a8c7fa' },
  graphite: { bg: '#19191b', fg: '#eeeeef', accent: '#a5bcfc' },
  midnight: { bg: '#09152c', fg: '#dee9ff', accent: '#69a6ff' },
  paper: { bg: '#f8fafc', fg: '#182437', accent: '#0369a1' },
  snow: { bg: '#ffffff', fg: '#161618', accent: '#2563eb' },
} satisfies Record<string, Palette>
export const fonts = {
  system: 'system-ui, sans-serif',
  sans: 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: 'Georgia, "Songti SC", SimSun, serif',
  mono: 'ui-monospace, Menlo, Consolas, monospace',
}
export type Scheme = 'light' | 'dark'
export type Preset = keyof typeof palettes
export type Profile = { preset: Preset | 'custom'; custom: Palette }
export const presets: Record<Scheme, Preset[]> = {
  dark: ['codex', 'oled', 'graphite', 'midnight'],
  light: ['paper', 'snow'],
}
export const appearanceDefaults = {
  theme: 'dark',
  font: 16,
  code: 14,
  motion: true,
  contrast: false,
  family: 'system' as keyof typeof fonts,
  dark: { preset: 'codex', custom: palettes.codex } as Profile,
  light: { preset: 'paper', custom: palettes.paper } as Profile,
}

export function paletteFor(mode: Scheme, profile: Profile): Palette {
  const fallback = palettes[presets[mode][0]]
  if (profile?.preset !== 'custom')
    return presets[mode].includes(profile?.preset) ? palettes[profile.preset] : fallback
  const custom = profile.custom
  return custom && [custom.bg, custom.fg, custom.accent].every((c) => /^#[0-9a-f]{6}$/i.test(c))
    ? custom
    : fallback
}
function luminance(hex: string) {
  const value = parseInt(hex.slice(1), 16)
  const linear = (shift: number) => {
    const n = ((value >> shift) & 255) / 255
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(16) + 0.7152 * linear(8) + 0.0722 * linear(0)
}
function ink(bg: string) {
  return luminance(bg) > 0.179 ? '#000000' : '#ffffff'
}
function ratio(a: string, b: string) {
  const x = luminance(a) + 0.05,
    y = luminance(b) + 0.05
  return Math.max(x / y, y / x)
}
// Keep the edit controls readable even while the user drags through similar colors.
export function themeTokens({ bg, fg, accent }: Palette, high: boolean) {
  const foreground = high || ratio(bg, fg) < 4.5 ? ink(bg) : fg
  return {
    bg,
    fg: foreground,
    accent,
    'on-accent': ink(accent),
    link: ratio(bg, accent) < (high ? 7 : 4.5) ? foreground : accent,
    'is-light': ink(bg) === '#000000',
  }
}
export function schemeFor(theme: string, systemLight: boolean): Scheme {
  return theme === 'light' || (theme === 'auto' && systemLight) ? 'light' : 'dark'
}
