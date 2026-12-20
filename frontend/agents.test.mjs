import test from 'node:test';
import assert from 'node:assert/strict';
import { agentGroup, replyFor } from './src/agents.ts';
import { workItems } from './src/workSummary.ts';
import { mergeFinalItems } from './src/planMode.ts';

const start = {type:'subAgentActivity',id:'s',agentPath:'/root/Backend',agentThreadId:'backend',kind:'started',startedAtMs:10};
const id='01a28e0a-49b8-74f3-a957-77a014c244c4';
const end = {...start,id:'subagent-completed-'+id,kind:'completed',startedAtMs:20};
test('agent-only work is grouped, sorted and deduplicated without hiding final answer',()=>{
 const final={type:'agentMessage',id:'a',phase:'final_answer',text:'done'};
 const items=mergeFinalItems([start,final],[start,end]);
 assert.deepEqual(workItems({items,status:'completed'}),[start,end]);
 const group=agentGroup([end,start,start]);
 assert.deepEqual(group.rows.map(e=>e.state),['started','completed']);
 assert.equal(group.agents[0].name,'Backend');
 assert.equal(group.agents[0].state,'completed');
});
test('parallel agents, inline replies, failure and interruption',()=>{
 const wait={type:'collabAgentToolCall',id:'w',tool:'wait',status:'completed',receiverThreadIds:['a','b','c','d'],
 agentsStates:{a:{status:'completed',message:'ok'},b:{status:'errored'},c:{status:'interrupted'},d:{status:'running'}}};
 const {agents}=agentGroup([wait]);
 assert.deepEqual(agents.map(a=>a.state),['completed','failed','interrupted','running']);
 assert.equal(agents[0].message,'ok');
});
test('matching is scoped to the completed task, never the newest unrelated answer',()=>{
 const event=agentGroup([end]).rows[0];
 const turn=(id,text)=>({id,status:'completed',items:[{type:'agentMessage',phase:'final_answer',text}]});
 assert.equal(replyFor([turn(id,'first'),turn('next','second')],event),'first');
 assert.equal(replyFor([turn('other','wrong')],event),undefined);
 assert.equal(replyFor([],event),undefined);
});
