import test from 'node:test';
import assert from 'node:assert/strict';
import { compactTokens, contextUsage } from './src/contextUsage.ts';

test('use latest window usage, not lifetime totals', () => {
  const usage = contextUsage({ last:{ totalTokens:152000 }, total:{ totalTokens:39000000 }, modelContextWindow:258400 });
  assert.equal(usage.percent,59);
  assert.equal(compactTokens(usage.used),'152k');
  assert.equal(compactTokens(usage.limit),'258k');
});

test('context meter distinguishes missing data from zero', () => {
  assert.equal(contextUsage(),null);
  assert.equal(contextUsage({last:{totalTokens:1},modelContextWindow:null}),null);
  assert.equal(contextUsage({last:{totalTokens:0},modelContextWindow:100}).percent,0);
});
