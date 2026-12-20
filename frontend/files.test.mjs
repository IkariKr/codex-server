import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFileLink } from './src/utils/files.ts';

test('Windows, file URLs, percent-encoding and line references', () => {
  assert.deepEqual(parseFileLink('D:\\中文 资料\\report.md:23:9'), {path: 'D:/中文 资料/report.md', line: 23});
  assert.deepEqual(parseFileLink('file:///D:/docs/a%20b.ts#L12-L16'), {path: 'D:/docs/a b.ts', line: 12});
  assert.deepEqual(parseFileLink('/D:/docs/a%2520b.md'), {path: 'D:/docs/a%20b.md'});
});

test('relative reports and in-document headings keep their base', () => {
  const base = 'D:\\docs\\report.md';
  assert.deepEqual(parseFileLink('../plan/报告.md#方案', base), {path:'../plan/报告.md',base,anchor:'方案'});
  assert.deepEqual(parseFileLink('#review-scope', base), {path:base,anchor:'review-scope'});
});

test('external URLs and malformed input are not local file targets', () => {
  for (const value of ['https://example.com/a.md', 'mailto:x@y.com', '//host/path', 'file://host/a.md', 'javascript:alert(1)', '%00', '%xx']) {
    assert.equal(parseFileLink(value), null);
  }
});
