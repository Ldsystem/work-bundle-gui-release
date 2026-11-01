import {test} from 'node:test';
import assert from 'node:assert/strict';
import {artifact} from './fixtures.ts';
import {buildTimelines} from '../server/orchestration.ts';
import type {Relationship} from '../shared/contracts.ts';

test('timeline task categories retain exact ownership without repeated whole-graph relationship scans',()=>{
 const specification=artifact('specification','spec-one');
 const plan=artifact('root-plan','plan-one',{source_spec_id:specification.id});
 const phase=artifact('phase','phase-one',{plan_id:plan.id});
 const tasks=Array.from({length:24},(_,order)=>artifact('task',`task-${order}`,{plan_id:plan.id,phase_id:phase.id,order}));
 const results=tasks.map(task=>artifact('executor-result',`result-${task.id}`,{plan_id:plan.id,task_id:task.id}));
 const artifacts=[specification,plan,phase,...tasks,...results];
 const edges:Relationship[]=[
  {source:plan.path,target:specification.path,field:'source_spec_id'},
  {source:phase.path,target:plan.path,field:'plan_id'},
  ...tasks.flatMap(task=>[{source:task.path,target:plan.path,field:'plan_id'},{source:task.path,target:phase.path,field:'phase_id'}]),
  ...results.map((result,index)=>({source:result.path,target:tasks[index].path,field:'task_id'})),
 ];
 let sourceReads=0;
 const observed=edges.map(({source,...edge})=>({...edge,get source(){sourceReads++;return source;}}));
 const timeline=buildTimelines(artifacts,observed);
 const rendered=timeline[0].phases[0].tasks;
 assert.deepEqual(rendered.map(task=>task.id),tasks.map(task=>task.id));
 for(const [index,task]of rendered.entries())assert.deepEqual(task.categories[0].items.map(item=>item.id),[results[index].id]);
 assert.ok(sourceReads<artifacts.length*edges.length,`Resolving task ownership revisited relationships ${sourceReads} times`);
});
