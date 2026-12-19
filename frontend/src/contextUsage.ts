export type ContextUsage = { used: number; limit: number; percent: number };

export function contextUsage(data?: { last?: { totalTokens?: number }; modelContextWindow?: number | null }): ContextUsage | null {
  const used = data?.last?.totalTokens;
  const limit = data?.modelContextWindow;
  if (used == null || !Number.isFinite(used) || used < 0 || !limit || !Number.isFinite(limit) || limit < 0) return null;
  return { used, limit, percent: Math.min(100, Math.round(100 * used / limit)) };
}

export function compactTokens(value: number) {
  return value < 1000 ? String(value) : Math.round(value / 1000) + 'k';
}
