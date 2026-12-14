import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Artifact,Defect,Invocations,Rule,Workspace} from '../shared/contracts.ts';
import {statusTone} from '../src/components/dashboard/display.ts';
import {scenePalette} from '../src/components/KnowledgeScene.tsx';
import {estimateTaskCardHeight,layoutTimeline,TIMELINE} from '../src/timelineLayout.ts';
import type {CalendarDay} from '../src/dashboard.ts';
import {QUICK_OPERATIONS} from '../src/state.ts';

test('quick operations start with Overview and end with Visible Rules and Credentials',()=>{
 assert.deepEqual(QUICK_OPERATIONS,['overview','specifications','flows','knowledge','agenda','rules','credentials']);
 assert.deepEqual(QUICK_OPERATIONS.slice(-2),['rules','credentials']);
});
import type {TimelinePlan,TimelineTask} from '../shared/contracts.ts';
import {activityCalendar,activityContribution,calendarWeeks,countBy,enforcementOf,formatBytes,isLegacyEnforcement,memberProgress,memberProgressCounts,defectDistribution,fleetSummary,invocationSummary,keyed,latencyBand,latencyBySlowest,monthLabels,recordColumns,remoteCapabilitiesList,remoteMarkerSummary,repositoryState,ruleDistribution,sharedValue,weeklyActivity,workspacesByRecentActivity} from '../src/dashboard.ts';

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

test('fleet totals sum only known counts and keep unknown inputs unavailable rather than zero',()=>{
 const a=workspace('a',{specificationCounts:{active:3,archived:2,superseded:1,total:6},counts:{specifications:6,notes:4,rules:0,credentials:null}});
 const b=workspace('b',{specificationCounts:{active:1,archived:0,superseded:0,total:1},counts:{specifications:1,notes:null,rules:0,credentials:null}});
 const down=workspace('down',{available:false,counts:{specifications:null,notes:null,rules:null,credentials:null}});
 assert.deepEqual(fleetSummary([a,b,down]),{workspaces:{total:3,available:2},specifications:{active:4,archived:2,superseded:1,total:7,missing:1},notes:{value:4,missing:2}});
 assert.deepEqual(fleetSummary([down]),{workspaces:{total:1,available:0},specifications:null,notes:{value:null,missing:1}});
 assert.equal(fleetSummary([workspace('zero')]).notes.value,0,'a known zero stays zero');
});

test('rule distribution separates scope and enforcement, rolls legacy must/should into mandatory/advisory, and tracks legacy count',()=>{
 const rule=(scope:Rule['scope'],enforcement?:unknown):Rule=>({id:'r',scope,path:'r.md',status:null,appliesWhen:null,metadata:enforcement===undefined?{}:{enforcement},diagnostics:[]});
 const sample=[rule('toolkit','mandatory'),rule('toolkit','must'),rule('toolkit','advisory'),rule('global','MUST'),rule('workspace'),rule('workspace','should')];
 assert.deepEqual(sample.map(enforcementOf),['mandatory','mandatory','advisory','other','other','advisory']);
 assert.deepEqual(sample.map(isLegacyEnforcement),[false,true,false,false,false,true]);
 const d=ruleDistribution(sample);
 assert.equal(d.total,6);
 assert.deepEqual(d.enforcement,{mandatory:2,advisory:2,other:2,legacy:2,total:6});
 assert.deepEqual(d.scopes.map(s=>[s.scope,s.counts.mandatory,s.counts.advisory,s.counts.other,s.counts.legacy]),[['toolkit',2,1,0,1],['global',0,0,1,0],['workspace',0,1,1,1]]);
 assert.deepEqual(ruleDistribution([]).scopes.map(s=>s.counts.total),[0,0,0],'every scope is reported even when empty');
});

test('defect severities order numerically with undeclared last and split by index section',()=>{
 const defect=(severity:string|null,lifecycle?:string,status:string|null=null):Defect=>({id:'d',severity,lifecycle,status,deviation:null,action:null});
 const d=defectDistribution([defect('p10','active'),defect('p2','archived'),defect(null,'active'),defect('p2','active','open'),defect('p1',undefined,'open'),defect('P2','active')]);
 assert.deepEqual(d.severities.map(r=>[r.severity,r.active,r.archived,r.other,r.total]),[['p1',0,0,1,1],['p2',1,1,0,2],['P2',1,0,0,1],['p10',1,0,0,1],[null,1,0,0,1]]);
 assert.deepEqual(d.lifecycle,{active:4,archived:1,other:1});
 assert.deepEqual(d.statuses,[{status:null,count:4},{status:'open',count:2}]);
});

test('activity calendar merges workspaces per day, zero-fills only the observed range and pads partial weeks',()=>{
 // 2026-10-05 is a Monday; 2026-10-14 is a Wednesday.
 const c=activityCalendar([[{date:'2026-10-07',count:2},{date:'2026-10-09',count:1}],[{date:'2026-10-07',count:1},{date:'bad',count:5},{date:'2026-02-30',count:1}]],'2026-10-14');
 assert.equal(c.start,'2026-10-07');assert.equal(c.end,'2026-10-14');
 assert.equal(c.weeks.length,2);
 assert.deepEqual(c.weeks[0].map(d=>d&&d.count),[null,null,3,0,1,0,0],'days before the first observation are padding, not zero');
 assert.deepEqual(c.weeks[1].map(d=>d&&d.date),['2026-10-12','2026-10-13','2026-10-14',null,null,null,null]);
 assert.deepEqual([c.total,c.activeDays,c.max,c.busiest],[4,2,3,{date:'2026-10-07',count:3}]);
 assert.equal(c.rejected,2);
 assert.deepEqual(activityCalendar([[{date:'2026-10-20',count:1}]],'2026-10-14').end,'2026-10-20','a later recorded date extends the range');
 const none=activityCalendar([[]],'2026-10-14');assert.deepEqual([none.weeks,none.start,none.busiest],[[],null,null]);
});

test('activity calendar bounds old history and reports what fell outside the range',()=>{
 const c=activityCalendar([[{date:'2025-01-01',count:4},{date:'2026-10-14',count:1}]],'2026-10-14',2);
 assert.equal(c.weeks.length,2);assert.equal(c.start,'2026-10-05');
 assert.deepEqual(c.earlier,{days:1,count:4});assert.equal(c.total,1);
});

test('weekly activity buckets by ISO week ending with the capture week and ignores dates outside it',()=>{
 const w=weeklyActivity([{date:'2026-10-12',count:1},{date:'2026-10-18',count:2},{date:'2026-10-11',count:5},{date:'2026-09-28',count:7},{date:'2026-10-19',count:9}],'2026-10-14',2)!;
 assert.deepEqual(w,{counts:[5,3],total:8,max:5,from:'2026-10-05',to:'2026-10-18'});
 assert.equal(weeklyActivity([],'unknown'),null);
});

test('invocation summary reports the producer overall median and never infers failures beyond the listed page',()=>{
 const base:Invocations={state:'available',window:{from:null,to:null},range:null,activity:[],overall:{samples:4,medianMs:25},frequency:[{surface:'wb',command:'a',count:3},{surface:'orch',command:'b',count:5},{surface:'wb',command:'c',count:4}],latency:[{surface:'wb',command:'a',samples:1,medianMs:100},{surface:'orch',command:'b',samples:3,medianMs:20},{surface:'wb',command:'c',samples:0,medianMs:null}],failures:[],aggregation:''};
 const s=invocationSummary(base)!;
 assert.equal(s.samples,12);assert.equal(s.timedSamples,4);assert.equal(s.medianMs,25,'medians of commands are not recombined');
 assert.deepEqual(s.surfaces,[{surface:'wb',count:7},{surface:'orch',count:5}]);
 assert.deepEqual(s.failures,{listed:0,capped:false});
 const failure={surface:'wb',command:'a',time:'2026-10-24T00:00:00Z',code:null,message:null};
 assert.deepEqual(invocationSummary({...base,failures:Array(50).fill(failure)})!.failures,{listed:50,capped:true});
 assert.equal(invocationSummary({...base,overall:{samples:0,medianMs:null}})!.medianMs,null);
 assert.equal(invocationSummary({...base,state:'unavailable'}),null);
});

test('keys follow record identity and disambiguate repeats deterministically',()=>{
 assert.deepEqual(keyed(['x','y','x','x'],v=>v).map(k=>k.key),['x','y','x#1','x#2']);
});

test('window calendar zero-fills the whole bounded window and summarises weeks and workspace contribution',()=>{
 const a=workspace('a',{activity:[{date:'2026-10-07',count:2},{date:'2026-09-01',count:9}]}),b=workspace('b',{activity:[{date:'2026-10-13',count:3},{date:'bad',count:1}]}),idle=workspace('idle');
 const c=activityCalendar([a.activity,b.activity,idle.activity],'2026-10-14',3,'window');
 assert.equal(c.start,'2026-09-28');assert.equal(c.weeks.length,3);
 assert.deepEqual(c.weeks[0].map(d=>d&&d.count),[0,0,0,0,0,0,0],'days before the first observation are zero inside an explicit window');
 assert.deepEqual(c.earlier,{days:1,count:9});
 assert.deepEqual(calendarWeeks(c),{totals:[0,2,3],activeWeeks:2,busiest:{from:'2026-10-12',count:3}});
 assert.deepEqual(activityContribution([a,b,idle],c.start,c.end),[{id:'b',slug:'b',count:3},{id:'a',slug:'a',count:2}]);
 assert.deepEqual(activityContribution([a],null,null),[]);
 assert.equal(calendarWeeks(activityCalendar([[]],'2026-10-14',3,'window')).busiest,null);
});

test('latency orders slowest median first with unknown medians last and bands by documented thresholds',()=>{
 const rows=[{command:'a',medianMs:120},{command:'b',medianMs:null},{command:'c',medianMs:12000},{command:'d',medianMs:120},{command:'e',medianMs:1999}];
 assert.deepEqual(latencyBySlowest(rows).map(r=>r.command),['c','e','a','d','b']);
 assert.deepEqual([latencyBand(null),latencyBand(499),latencyBand(500),latencyBand(1999),latencyBand(2000),latencyBand(10000)],[null,'fast','moderate','moderate','slow','very-slow']);
});

test('declared-value counts put undeclared last and sprint members take one evidence state each',()=>{
 assert.deepEqual(countBy([{s:'open'},{s:null},{s:'done'},{s:'done'},{}],(x:{s?:string|null})=>x.s),[{value:'done',count:2},{value:'open',count:1},{value:null,count:2}]);
 const link=(state:string,acceptedResults:unknown[]=[],closures:unknown[]=[])=>({state,progress:{acceptedResults,closures}});
 assert.deepEqual([link('unavailable',[1],[1]),link('available',[1],[1]),link('available',[1]),link('available')].map(memberProgress),['unavailable','closed','accepted','pending']);
 assert.deepEqual(memberProgressCounts([link('available'),link('available',[],[1]),link('available')]),{closed:1,accepted:0,pending:2,unavailable:0});
 assert.deepEqual([statusTone('Verified'),statusTone('in_progress'),statusTone('blocked'),statusTone('superseded'),statusTone('mystery'),statusTone(null)],['green','cyan','red','purple','muted','muted']);
});

test('shared facts, record columns and repository state stay exact',()=>{
 assert.deepEqual(sharedValue([{s:null},{s:null}],x=>x.s),{value:null});
 assert.equal(sharedValue([{s:null},{s:'open'}],x=>x.s),null);
 assert.equal(sharedValue([],x=>x),null);
 assert.deepEqual(recordColumns([{id:'a',target:'t'},{id:'b',scope:'s'},{}]),['id','target','scope']);
 assert.deepEqual([{id:'x',available:false},{id:'x',available:true,dirty:true},{id:'x',available:true,dirty:false},{id:'x',available:true}].map(repositoryState),['unavailable','changes','clean','unknown']);
});

test('scene palette reads plain token colours and keeps the dark fallback for anything WebGL cannot parse',()=>{
 const tokens:Record<string,string>={'--scene-ground':' #EEF3F8 ','--scene-note':'rgb(14, 143, 154)','--scene-tag':'color-mix(in srgb,red 50%,blue)','--scene-edge':'rgba(0,0,0,.5)'};
 const palette=scenePalette(token=>tokens[token]??'');
 assert.equal(palette.ground,'#EEF3F8');
 assert.equal(palette.note,'rgb(14, 143, 154)');
 assert.equal(palette.tag,'#a9b2f0');
 assert.equal(palette.edge,'#57728a');
 assert.equal(palette.grid,'#263c52');
});

const week=(start:string):CalendarDay[]=>Array.from({length:7},(_,i)=>({date:new Date(Date.parse(start+'T00:00:00Z')+i*864e5).toISOString().slice(0,10),count:0}));
test('month labels need three columns of room; a crowded leading partial month yields to the next month',()=>{
 const weeks=[week('2026-04-27'),week('2026-05-04'),week('2026-05-11'),week('2026-05-18'),week('2026-05-25'),week('2026-06-01'),week('2026-06-08')];
 assert.deepEqual(monthLabels(weeks),[{column:1,month:'2026-05'},{column:5,month:'2026-06'}]);
 assert.deepEqual(monthLabels(weeks.slice(1)),[{column:0,month:'2026-05'},{column:4,month:'2026-06'}]);
 const dense=[week('2026-05-25'),week('2026-06-01'),week('2026-06-29'),week('2026-07-06'),week('2026-08-03')];
 assert.deepEqual(monthLabels(dense),[{column:1,month:'2026-06'},{column:4,month:'2026-08'}]);
 assert.deepEqual(monthLabels([[null,null],week('2026-05-04')]),[{column:1,month:'2026-05'}]);
});

const task=(id:string,patch:Partial<TimelineTask>={}):TimelineTask=>({id,path:id+'.task.yaml',planId:'P',phaseId:'H',title:'Task '+id,purpose:'Short purpose.',status:'done',order:0,timing:{state:'unavailable',totalMs:null,basis:'',intervals:[],timestamps:[],sources:[]},categories:[],...patch});
test('task cards are sized from their content and the first card follows the phase head without a gap',()=>{
 const short=estimateTaskCardHeight(task('a'));
 assert.ok(short<220,'a minimal card with keyboard/copy controls and repository labels stays compact: '+short);
 assert.ok(estimateTaskCardHeight(task('b',{purpose:'x'.repeat(600)}))>short+80,'long purposes grow the card');
 const plan:TimelinePlan={id:'P',path:'p.plan.yaml',specificationId:'S',title:'Plan',status:null,ordering:'canonical',phases:[{id:'H',path:'h.phase.yaml',title:'Phase',status:null,order:0,tasks:[task('a'),task('b')]},{id:'J',path:'j.phase.yaml',title:'Empty',status:null,order:1,tasks:[]}]};
 const layout=layoutTimeline(plan),[first,second]=layout.rows;
 assert.equal(layout.phases[0].y,TIMELINE.top);
 assert.equal(first.y,TIMELINE.top+TIMELINE.phaseHead);
 assert.equal(second.y,first.y+first.height+TIMELINE.rowGap);
 assert.ok(layout.phases[1].y>second.y+second.height,'phases never overlap cards');
 assert.equal(layout.height,layout.phases[1].end+TIMELINE.phaseGap);
 assert.deepEqual(layoutTimeline(plan),layout,'positions are stable for the same data');
});

test('remote formatting helpers handle bytes, capabilities, and default-first marker environments',()=>{
 assert.equal(formatBytes(null),'Unavailable');
 assert.equal(formatBytes(0),'0 B');
 assert.equal(formatBytes(1024),'1.0 KiB');
 assert.equal(formatBytes(1048576),'1.0 MiB');
 assert.deepEqual(remoteCapabilitiesList({hasTar:true,hasRsync:false,hasGit:true,hasPython3:null,hasPwsh:true,hasPowerShell:false}),['tar','git','pwsh']);
 const summary=remoteMarkerSummary({schemaVersion:1,mode:'preferred',defaultEnvironment:'win',environments:{linux:{osFamily:'linux'},win:{osFamily:'windows',arch:'amd64'}}});
 assert.equal(summary.modeLabel,'Remote preferred');
 assert.deepEqual(summary.environments.map(e=>[e.name,e.isDefault]),[['win',true],['linux',false]]);
});
