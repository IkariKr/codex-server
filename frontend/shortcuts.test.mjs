import test from 'node:test';
import assert from 'node:assert/strict';
import { shortcut, choices, parseCommand, referencedSkills } from './src/shortcuts.ts';

const skill = {name:'minimax-h3',enabled:true,path:'a/SKILL.md'};
const menu = text => choices(shortcut(text,text.length),[skill,{...skill,enabled:false}]);
test('slash commands and goal mention',()=>{
  assert.deepEqual(menu('/').slice(0,4).map(x=>x.key),['compact','goal','plan','skills']);
  assert.equal(menu('@目标')[0].key,'goal');
  assert.equal(parseCommand('/计划 测试').arg,'测试');
  assert.equal(parseCommand('/goal a\nb').arg,'a\nb');
  assert.equal(parseCommand('/compact/path'),null);
});
test('only enabled skills, both triggers and scoped search',()=>{
  for(const t of ['@mini','/mini','测试，@mini','/skill mini','/技能 mini']){
    assert.deepEqual(menu(t).map(x=>x.skill),[skill]);
  }
  assert.equal(referencedSkills('测试，$minimax-h3 测试',[skill])[0].path,skill.path);
  assert.deepEqual(referencedSkills('removed',[skill]),[]);
});
test('do not intercept emails and paths',()=>{
  for(const t of ['a@b','https://example','C:/src','/etc/foo']) assert.equal(shortcut(t,t.length),null);
});

test('command aliases work independently of display language', () => {
  const plan = {...skill, name:'plan:plan'};
  for (const text of ['@计划','@計畫','@plan']) {
    assert.equal(choices(shortcut(text,text.length), [plan])[0].skill, plan);
  }
  assert.equal(parseCommand('/壓縮').key, 'compact');
  assert.equal(parseCommand('/目標 test').key, 'goal');
  assert.equal(parseCommand('/計畫 test').key, 'plan');
});
