import { defineConfig } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const baseURL = 'http://127.0.0.1:19752'
export default defineConfig({
  testDir: './e2e',
  outputDir: join(tmpdir(), 'codex-dot-e2e', String(process.pid)),
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 19752 --strictPort',
    url: baseURL,
  },
  use: {
    baseURL,
    channel: process.env.PW_CHANNEL || 'msedge',
    locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  },
})
