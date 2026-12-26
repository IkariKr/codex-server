import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appearanceDefaults, paletteFor, palettes, schemeFor, themeTokens } from './src/theme.ts'

test('dark and light store independent colors; corrupt colors fall back to defaults', () => {
  const altered = {
    ...appearanceDefaults,
    dark: { preset: 'custom', custom: { ...palettes.midnight, accent: '#ab3456' } },
  }
  assert.equal(schemeFor('auto', true), 'light')
  assert.equal(schemeFor('auto', false), 'dark')
  assert.equal(schemeFor('dark', true), 'dark')
  assert.equal(paletteFor('dark', altered.dark).accent, '#ab3456')
  assert.deepEqual(paletteFor('light', altered.light), palettes.paper)
  assert.deepEqual(paletteFor('dark', { preset: 'custom', custom: { bg: 'invalid' } }), palettes.codex)
})
test('contrast guards keep custom palettes legible', () => {
  assert.equal(themeTokens(palettes.codex, false).fg, palettes.codex.fg)
  assert.equal(themeTokens(palettes.codex, true).fg, '#ffffff')
  assert.equal(themeTokens({ ...palettes.oled, fg: '#020202' }, false).fg, '#ffffff')
  assert.equal(themeTokens({ ...palettes.snow, accent: '#fafafa' }, false).link, palettes.snow.fg)
})
