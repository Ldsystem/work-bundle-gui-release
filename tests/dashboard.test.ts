import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Artifact,Workspace} from '../shared/contracts.ts';
import {workspacesByRecentActivity} from '../src/dashboard.ts';

const workspace=(id:string,patch:Partial<Workspace>={}):Workspace=>({id,slug:id,available:true,metadata:{},repositories:[],specifications:[],artifacts:[],relationships:[],unresolved:[],timelines:[],notes:[],rules:[],counts:{specifications:0,notes:0,rules:0,credentials:null},specificationCounts:null,latestSpec:null,latestCommit:null,activity:[],credentials:{state:'unavailable',reason:'No index',entries:[]},diagnostics:[],...patch});
const artifact=(data:Record<string,unknown>):Artifact=>({id:'record',family:'agenda',artifactType:'agenda',title:'Record',schemaVersion:1,status:'open',lifecycle:'active',path:'record.agenda.yaml',data,references:[]});
test('recent source and canonical activity outrank a legacy project regardless of registry order or record volume',()=>{
 const legacy=workspace('legacy',{artifacts:Array.from({length:100},()=>artifact({last_updated:'2025-12-01'}))});
 const commit=workspace('commit',{latestCommit:{id:'a',repositoryId:'source',subject:'Recent work',date:'2026-10-24T01:00:00Z'}});
 const agenda=workspace('agenda',{artifacts:[artifact({date_created:'2026-10-23',last_updated:'2026-10-24T10:30:00+08:00'})]});
 const note=workspace('note',{notes:[{id:'note',title:'Recent note',path:'note.md',status:'current',tags:[],relations:[],metadata:{updated_at:'2026-10-24T03:00:00.123456Z'}}]});
 const input=[legacy,commit,agenda,note];
 assert.deepEqual(workspacesByRecentActivity(input).map(w=>w.id),['note','agenda','commit','legacy']);
 assert.deepEqual(input.map(w=>w.id),['legacy','commit','agenda','note'],'ranking must not change the shared registry/sidebar order');
});

test('planned or malformed dates do not create activity; unknown dates sort last and equal instants retain order',()=>{
 const planned=workspace('planned',{artifacts:[artifact({start_date:'2099-01-01',end_date:'2099-12-31',last_updated:'2026-02-30'})]});
 const first=workspace('first',{artifacts:[artifact({accepted_at:'2026-10-24T00:00:00Z'})]});
 const second=workspace('second',{artifacts:[artifact({last_updated:'2026-10-24T08:00:00+08:00'})]});
 const unknown=workspace('unknown',{latestSpec:artifact({last_updated:'not a date'})});
 const calendar=workspace('calendar',{latestSpec:artifact({date_created:'2026-10-23'})});
 assert.deepEqual(workspacesByRecentActivity([planned,first,unknown,second,calendar]).map(w=>w.id),['first','second','calendar','planned','unknown']);
 assert.deepEqual(workspacesByRecentActivity([]),[]);
});
