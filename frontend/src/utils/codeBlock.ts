import { useLayoutEffect, useRef } from 'react'
import hljs from 'highlight.js/lib/common'
import powershell from 'highlight.js/lib/languages/powershell'
import type { Tokens } from 'marked'
import { t } from '../i18n'
import { copyText } from './clipboard'

hljs.registerLanguage('powershell', powershell)
const candidates = ['javascript','python','json','bash','sql','xml','css','go','java','yaml']
const icon = (path: string) => '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>'

export function codeBlock({text, lang}: Tokens.Code) {
  const tag = lang?.trim().split(/\s+/)[0]?.toLowerCase() || ''
  let language = /^[a-z0-9_+#.-]{1,32}$/.test(tag) ? tag : ''
  let html: string | undefined
  // Keep very large snippets readable and avoid running every grammar during streaming.
  if (text.length < 100000) {
    try {
      if (language && hljs.getLanguage(language)) {
        html = hljs.highlight(text, {language, ignoreIllegals:true}).value
      } else if (!tag && text.length < 12000) {
        const guess = hljs.highlightAuto(text, candidates)
        if (guess.language && guess.relevance >= 3) {
          language = guess.language
          html = guess.value
        }
      }
    } catch { /* Fall through to escaped plain text. */ }
  }
  html ??= text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const wrapped = window.matchMedia('(max-width: 767px), (pointer: coarse) and (max-width: 1023px)').matches
  const wrap = t('core.wrapCode')
  const copy = t('core.copyCode')
  return '<div class="md-snippet' + (wrapped ? ' md-wrapped' : '') + '"><div class="md-tools"><span>' + (language || t('core.code')) + '</span>' +
    '<button type="button" class="md-wrap" aria-pressed="' + wrapped + '" title="' + wrap + '" aria-label="' + wrap + '">' +
    icon('M3 5h18M3 12h14a4 4 0 0 1 0 8h-4m3-3-3 3 3 3M3 19h5') + '</button>' +
    '<button type="button" class="md-copy" aria-label="' + copy + '">' +
    icon('M9 9h12v12H9zM15 5V3H3v12h2') + '<span aria-live="polite">' + copy + '</span></button></div>' +
    '<pre><code>' + html + '</code></pre></div>\n'
}

export async function handleCodeAction(event: MouseEvent) {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest<HTMLButtonElement>('.prose-codex .md-snippet > .md-tools > button')
  const block = button?.closest('.md-snippet')
  const code = block?.querySelector(':scope > pre > code, :scope > .md-preview > pre > code')
  if (!button || !block || !code) return
  if (button.classList.contains('md-wrap')) {
    button.setAttribute('aria-pressed', String(block.classList.toggle('md-wrapped')))
    return
  }
  const label = button.querySelector('span')
  if (!label || !button.classList.contains('md-copy') || button.disabled) return
  button.disabled = true
  try {
    await copyText(code.textContent ?? '')
    label.textContent = t('core.copied')
  } catch {
    label.textContent = t('files.copyFailed')
  }
  setTimeout(() => {
    button.disabled = false
    label.textContent = t('core.copyCode')
  }, 1500)
}


// Only chat messages get a preview. File previews always show the full source.
export function useCodePreview(html: string) {
  const root = useRef<HTMLDivElement>(null)
  const expanded = useRef(new Set<number>())
  useLayoutEffect(() => {
    if (!html.includes('md-snippet')) return
    const cleanup: (() => void)[] = []
    root.current?.querySelectorAll<HTMLElement>('.md-snippet > pre').forEach((pre,index) => {
      const block = pre.parentElement!
      const preview = document.createElement('div')
      preview.className = 'md-preview'
      pre.before(preview)
      preview.append(pre)
      function updateFade() {
        preview.classList.toggle('md-at-end', preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 1)
      }
      preview.onscroll = updateFade
      function update() {
        const style = getComputedStyle(pre)
        const limit = Math.round(parseFloat(style.lineHeight) * 12 + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom))
        const tall = pre.offsetHeight > limit
        preview.style.maxHeight = tall && !expanded.current.has(index) ? limit + 'px' : ''
        const open = expanded.current.has(index)
        preview.classList.toggle('md-clipped', tall && !open)
        if (tall && !open) updateFade()
        if (tall) {
          preview.tabIndex = 0
          preview.setAttribute('role', 'button')
          preview.setAttribute('aria-expanded', String(open))
          preview.setAttribute('aria-label', t(open ? 'core.collapseCode' : 'core.expandCode'))
        } else {
          for (const attr of ['tabindex','role','aria-expanded','aria-label']) preview.removeAttribute(attr)
        }
      }
      preview.onkeydown = event => {
        if (event.target !== preview || !preview.hasAttribute('aria-expanded')) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if (!event.repeat) preview.click()
        }
      }
      preview.onclick = () => {
        if (!preview.hasAttribute('aria-expanded') || window.getSelection()?.isCollapsed === false) return
        if (expanded.current.has(index)) expanded.current.delete(index)
        else expanded.current.add(index)
        update()
        if (preview.classList.contains('md-clipped') && block.getBoundingClientRect().top < 0)
          block.scrollIntoView({block:'start'})
      }
      update()
      const observer = new ResizeObserver(update)
      observer.observe(pre)
      cleanup.push(() => {
        observer.disconnect()
        preview.replaceWith(pre)
      })
    })
    return () => {
      cleanup.forEach(dispose => dispose())
    }
  }, [html])
  return root
}
