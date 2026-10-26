import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Snapshot} from '../shared/contracts.ts';
import {KpiStrip} from '../src/components/dashboard/KpiStrip.tsx';
import {RulePanel} from '../src/components/dashboard/RulePanel.tsx';
import {DefectPanel} from '../src/components/dashboard/DefectPanel.tsx';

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
 const partial=renderToStaticMarkup(createElement(RulePanel,{rules:[{id:'one',scope:'global',path:'one.md',status:null,appliesWhen:[],metadata:{enforcement:'must'},diagnostics:[]}],onRead:()=>{},incomplete:true}));
 assert.match(partial,/1 returned/);assert.match(partial,/Partial coverage/);assert.match(partial,/one\.md/);
});
