import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Artifact,Workspace} from '../shared/contracts.ts';
import {Overview} from '../src/components/workspace/Overview.tsx';
import {SpecificationExplorer} from '../src/components/workspace/SpecificationExplorer.tsx';
import {initialSelection,type Selection} from '../src/state.ts';

const artifact=(id:string,family:string,lifecycle='active',status='active'):Artifact=>({id,family,artifactType:family,title:id,schemaVersion:1,status,lifecycle,path:`${family}/${lifecycle}/${id}.md`,data:{},references:[]});
const workspace=(records:Artifact[]):Workspace=>{
 const specifications=records.filter(a=>['specification','outline-specification'].includes(a.family));
 return {id:'wb-test',slug:'Test',available:true,projection:'overview',metadata:{},repositories:[],specifications,artifacts:records,relationships:[],unresolved:[],timelines:[],notes:[],rules:[],counts:{specifications:specifications.length,notes:0,rules:0,credentials:null},specificationCounts:{total:specifications.length,active:0,archived:0,superseded:0},latestSpec:null,latestCommit:null,activity:[],credentials:{state:'unavailable',reason:'Not loaded',entries:[]},diagnostics:[]};
};
const overview=(w:Workspace)=>renderToStaticMarkup(createElement(Overview,{workspace:w,navigate:()=>{}}));
const catalog=(w:Workspace)=>renderToStaticMarkup(createElement(SpecificationExplorer,{workspace:w,selection:initialSelection,navigate:()=>{},onRead:()=>{}}));

test('overview and catalog summarize the same explicit root families and literal lifecycle locations',()=>{
 const w=workspace([
  artifact('spec-superseded','specification','active','superseded'),
  artifact('spec-archived','specification','archived','verified'),
  artifact('outline','outline-specification','active','verified'),
  artifact('plan-active','task-plan'),
  artifact('plan-completed','task-plan','active','completed'),
  artifact('plan-archived','task-plan','archived','completed'),
  artifact('unrelated-task','task'),
 ]);
 const summary=overview(w),list=catalog(w);
 assert.match(summary,/4 of 6 specifications and plans in the active folder/);
 assert.match(summary,/Specifications and plans by lifecycle location: active folder 4, archived folder 2/);
 assert.match(list,/Specifications and plans by lifecycle location: active 4, archived 2/);
 assert.match(list,/6 roots/);assert.match(list,/Specifications and plans by declared status/);
 assert.match(list,/Legacy specification/);assert.match(list,/Declared status: <\/span>superseded/);
 assert.doesNotMatch(list,/unrelated-task/);
});

test('plan-only workspace shows its summary and opens the exact task-plan route',()=>{
 const plan=artifact('plan-only','task-plan'),w=workspace([plan]);
 assert.match(overview(w),/1 of 1 specifications and plans in the active folder/);
 assert.match(catalog(w),/Specifications and plans by lifecycle location: active 1/);
 let patch:Partial<Selection>|undefined;
 const tree=SpecificationExplorer({workspace:w,selection:initialSelection,navigate:value=>{patch=value;},onRead:()=>{}});
 const walk=(node:any):any=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){for(const child of node){const found=walk(child);if(found)return found;}return;}if(node.type==='button'&&node.props.className==='specification-open')return node;return walk(node.props?.children);};
 walk(tree).props.onClick();
 assert.equal(patch?.artifactFamily,'task-plan');assert.equal(patch?.artifactPath,plan.path);
 assert.equal(patch?.specificationId,'');assert.deepEqual(patch?.breadcrumbs,[plan.path]);
});

test('overview distinguishes known empty roots from unavailable or dashboard-only coverage',()=>{
 const empty=workspace([]);assert.match(overview(empty),/0 of 0 specifications and plans in the active folder/);
 assert.match(catalog(empty),/No admitted orchestration roots available/);
 for(const w of [{...empty,specificationCounts:null},{...empty,projection:'summary' as const}]){
  const html=overview(w);assert.match(html,/Specification and plan folder counts are unavailable/);
  assert.doesNotMatch(html,/0 of 0 specifications and plans/);
 }
});
