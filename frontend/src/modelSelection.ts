import type { ModelInfo } from './types.ts';

export type Selection = { model: string; effort: string; fast: boolean };
export const emptySelection: Selection = { model: '', effort: '', fast: false };

export function levels(m: ModelInfo) {
  return [...new Set(m.supportedReasoningEfforts?.map(x => x.reasoningEffort).filter(Boolean))];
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
