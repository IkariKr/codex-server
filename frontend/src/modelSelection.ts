import type { ModelInfo } from './types.ts';

export type Selection = { model: string; effort: string; fast: boolean };
export const emptySelection: Selection = { model: '', effort: '', fast: false };

export function levels(m: ModelInfo) {
  return [...new Set(m.supportedReasoningEfforts?.map(x => x.reasoningEffort).filter(Boolean))];
}

export function filterEfforts(model:ModelInfo, hidden:string[]): ModelInfo {
  if (!Array.isArray(hidden)||!hidden.length) return model
  const visible=model.supportedReasoningEfforts?.filter(x=>!hidden.includes(x.reasoningEffort))
  if (!visible?.length) return model
  return {...model,supportedReasoningEfforts:visible}
}

export function fastTier(m?: ModelInfo) {
  const tiers = [...(m?.serviceTiers ?? []).map(t => t.id), ...(m?.additionalSpeedTiers ?? []), m?.defaultServiceTier];
  return tiers.some(id => id === 'priority' || id === 'fast') ? 'priority' : undefined;
}

export function selectModel(m: ModelInfo, prev: Selection): Selection {
  const options = levels(m);
  const same = prev.model === m.model;
  const preferred = same ? prev.effort : !prev.model ? m.defaultReasoningEffort : undefined;
  const middle = options.includes('medium') ? 'medium' : options[Math.floor((options.length - 1) / 2)];
  return {
    model: m.model,
    effort: preferred && options.includes(preferred) ? preferred : middle ?? m.defaultReasoningEffort ?? '',
    fast: same && prev.fast && !!fastTier(m),
  };
}

const storageKey = (threadId: string) => 'codex-server.selection.v1.' + threadId;

export function readSelection(threadId: string): Selection {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(threadId)) ?? 'null');
    if (typeof value?.model === 'string' && typeof value.effort === 'string') {
      return { model: value.model, effort: value.effort, fast: false };
    }
  } catch { /* Storage may be blocked or an entry malformed. */ }
  return emptySelection;
}

export function saveSelection(threadId: string, { model, effort }: Selection) {
  try {
    // Fast is intentionally session-only.
    localStorage.setItem(storageKey(threadId), JSON.stringify({ model, effort }));
  } catch { /* The in-memory choice still applies. */ }
}
