import type { Skill } from './shortcuts'
import type { UploadedAttachment } from './types'

const prefix = 'codex-server.composer.v1:'
type Draft = { text: string; files: UploadedAttachment[]; skills: Skill[] }

export function readDraft(id: string | null): Draft {
  const empty = {text:'', files:[], skills:[]}
  if (!id) return empty
  try {
    const value: Draft & {quotes?: string[]} = JSON.parse(sessionStorage.getItem(prefix + id) || 'null')
    if (typeof value?.text === 'string' &&
        (!value.quotes || (Array.isArray(value.quotes) && value.quotes.every(q => typeof q === 'string'))) &&
        Array.isArray(value.files) && value.files.every(f => typeof f?.id === 'string' &&
          typeof f.filename === 'string' && typeof f.path === 'string' && typeof f.isImage === 'boolean') &&
        Array.isArray(value.skills) && value.skills.every(s => typeof s?.name === 'string' && typeof s.path === 'string'))
      return { ...value, text: (value.quotes ?? []).map(q => '「' + q + '」').join('') + value.text.replace(/❝([^❝❞]*)❞/gu, '「$1」') }
  } catch { /* Storage may be unavailable or malformed. */ }
  return empty
}

export function saveDraft(id: string | null, draft?: Draft) {
  if (!id) return
  try {
    if (draft && (draft.text || draft.files.length))
      sessionStorage.setItem(prefix + id, JSON.stringify(draft))
    else sessionStorage.removeItem(prefix + id)
  } catch { /* Keep the in-memory composer usable when storage is blocked or full. */ }
}

export function clearDrafts() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(prefix)) sessionStorage.removeItem(key)
    }
  } catch { /* Storage blocked. */ }
}
