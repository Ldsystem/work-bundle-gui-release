import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Rule,Snapshot,Workspace} from '../shared/contracts.ts';
import {KpiStrip} from '../src/components/dashboard/KpiStrip.tsx';
import {RulePanel} from '../src/components/dashboard/RulePanel.tsx';
import {DefectPanel} from '../src/components/dashboard/DefectPanel.tsx';
import {Overview} from '../src/components/workspace/Overview.tsx';

const snapshot=(diagnostics:Snapshot['diagnostics']=[]):Snapshot=>({revision:'fixture',capturedAt:'2026-10-25T00:00:00Z',workspaces:[],rules:[],defects:[],invocations:{state:'unavailable',window:{from:null,to:null},range:null,activity:[],overall:{samples:0,medianMs:null},frequency:[],latency:[],failures:[],aggregation:''},contracts:{catalog:'fixture',families:[]},diagnostics});
test('index failures show unavailable KPI values instead of claiming zero indexed records',()=>{
 const html=renderToStaticMarkup(createElement(KpiStrip,{snapshot:snapshot([{code:'RULE_INDEX_UNAVAILABLE',message:'Unreadable',source:'toolkit'},{code:'DEFECT_INDEX_UNAVAILABLE',message:'Unreadable'}])}));
 for(const label of ['Indexed rules','Indexed defects']){
  const tile=html.split('<div class="kpi tone-').find(part=>part.includes(label))!;
  assert.match(tile,/Unavailable/);assert.doesNotMatch(tile,/class="kpi-value mono">0</);
 }
});
test('catalogs distinguish unavailable indexes, partial returned records and known empty indexes',()=>{
 const rules=renderToStaticMarkup(createElement(RulePanel,{rules:[],onRead:()=>{},incomplete:true}));
 const defects=renderToStaticMarkup(createElement(DefectPanel,{defects:[],incomplete:true}));
 for(const html of [rules,defects]){assert.match(html,/Index unavailable/);assert.doesNotMatch(html,/No (rules|defects) (are indexed|are listed)/);}
 const complete=renderToStaticMarkup(createElement(DefectPanel,{defects:[],incomplete:false}));
 assert.match(complete,/0 defects/);assert.match(complete,/No defects are listed/);
 const partial=renderToStaticMarkup(createElement(RulePanel,{rules:[{id:'one',scope:'global',path:'one.md',status:null,appliesWhen:[],metadata:{enforcement:'mandatory'},diagnostics:[]}],onRead:()=>{},incomplete:true}));
 assert.match(partial,/1 returned/);assert.match(partial,/Partial coverage/);assert.match(partial,/one\.md/);
 assert.doesNotMatch(partial,/<pre\b/i);
 assert.ok(partial.indexOf('Partial coverage')>partial.indexOf('data-testid="rules-list"'),'partial-coverage notice stays below rules-list');
});
test('KpiStrip and Overview render mandatory/advisory counts cleanly and roll up legacy rules with a legacy indicator',()=>{
 const rule=(id:string,enforcement:string):Rule=>({id,scope:'global',path:id+'.md',status:null,appliesWhen:[],metadata:{enforcement,load:'conditional'},diagnostics:[]});
 const canonicalRules=[rule('r1','mandatory'),rule('r2','advisory')];
 const cleanKpi=renderToStaticMarkup(createElement(KpiStrip,{snapshot:{...snapshot(),rules:canonicalRules}}));
 assert.match(cleanKpi,/1 mandatory · 1 advisory · 0 other/);
 assert.match(cleanKpi,/Rule enforcement: Mandatory 1, Advisory 1, Other or undeclared 0/);
 assert.doesNotMatch(cleanKpi,/legacy/i);

 const mixedRules=[rule('r1','mandatory'),rule('r2','must'),rule('r3','should')];
 const mixedKpi=renderToStaticMarkup(createElement(KpiStrip,{snapshot:{...snapshot(),rules:mixedRules}}));
 assert.match(mixedKpi,/2 mandatory · 1 advisory · 0 other · 2 legacy/);
 assert.match(mixedKpi,/Rule enforcement: Mandatory 2, Advisory 1, Other or undeclared 0/);

 const workspace={id:'wb-1',slug:'Alpha',available:true,projection:'overview',metadata:{},repositories:[],specifications:[],artifacts:[],relationships:[],unresolved:[],timelines:[],notes:[],rules:mixedRules,counts:{specifications:0,notes:0,rules:3,credentials:0},specificationCounts:{active:0,archived:0,superseded:0,total:0},latestSpec:null,latestCommit:null,activity:[],credentials:{state:'unavailable',reason:'No index',entries:[]},diagnostics:[]} as Workspace;
 const overviewHtml=renderToStaticMarkup(createElement(Overview,{workspace,navigate:()=>{}}));
 assert.match(overviewHtml,/2 mandatory · 1 advisory · 0 other · 2 legacy/);
 assert.match(overviewHtml,/Rule enforcement: Mandatory 2, Advisory 1, Other or undeclared 0/);
});
