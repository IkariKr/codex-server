import test from 'node:test';
import assert from 'node:assert/strict';
import { asyncPrompts, formatAnswers } from './src/asyncPrompts.ts';

const item = { type: 'agentMessage', id: 'call_1', delivery: 'async',
  questions: [{ title: '季节？', options: ['春天', '秋天'] }, { title: '理由？' }] };
const turn = { id: 'r', status: 'inProgress', items: [item] };
const prompts = (changes = {}, dismissed = new Set()) =>
  asyncPrompts('t', [{ ...turn, ...changes }], dismissed);

test('async questions support choices and free text', () => {
  const [request] = prompts();
  const questions = request.params.questions;
  assert.deepEqual(questions[0].options, [{ label: '春天' }, { label: '秋天' }]);
  assert.equal(formatAnswers(questions, { answers: {
    0: { answers: ['秋天'] }, 1: { answers: ['凉爽'] },
  } }), '季节？\n秋天\n\n理由？\n凉爽');
  assert.equal(formatAnswers(questions, { answers: {} }), '');
  assert.equal(prompts({ status: 'completed' }).length, 1);
  assert.equal(prompts({}, new Set([request.key])).length, 0);
});

test('ignore ordinary lists, interrupted turns and questions followed by user input', () => {
  assert.equal(prompts({ items: [{ ...item, delivery: null }] }).length, 0);
  assert.equal(prompts({ status: 'interrupted' }).length, 0);
  assert.equal(prompts({ items: [item, { type: 'userMessage' }] }).length, 0);
});
