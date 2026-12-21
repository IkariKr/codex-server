import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLocale, messages, translate } from './src/i18n.ts';

test('browser locale priority, script overrides, regions and fallback', () => {
  for (const tag of ['zh','zh_CN','zh-SG','zh-Hans-HK']) assert.equal(resolveLocale([tag]), 'zh-CN');
  for (const tag of ['zh-TW','zh-HK','zh-MO','zh-Hant-CN']) assert.equal(resolveLocale([tag]), 'zh-TW');
  assert.equal(resolveLocale(['bad tag','fr-FR','zh-HK','en']), 'zh-TW');
  assert.equal(resolveLocale(['en-GB','zh-CN']), 'en');
  assert.equal(resolveLocale(['ja-JP']), 'en');
  assert.equal(resolveLocale([]), 'en');
});

test('all translations are complete and preserve placeholders', () => {
  const slots = text => (text.match(/\{\w+\}/g) || []).sort();
  for (const [key, entries] of Object.entries(messages)) {
    assert.equal(entries.length, 3, key);
    for (const entry of entries) {
      assert.ok(entry.trim(), key);
      assert.deepEqual(slots(entry), slots(entries[0]), key);
    }
  }
});

test('user titles are interpolated once and remain literal', () => {
  const title = '你好 {title} $&';
  assert.equal(translate('en','core.deleteQuestion',{title}), 'Delete “你好 {title} $&”?');
  assert.equal(translate('zh-TW','core.more'), '載入更多');
  assert.equal(translate('zh-CN','core.more'), '加载更多');
});
