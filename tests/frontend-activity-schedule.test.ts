import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Artifact, Workspace} from '../shared/contracts.ts';
import {buildActivityRoots} from '../server/orchestration.ts';
import {
 buildScheduleView,
 classifyScheduleState,
 inclusiveActivitySeries,
 parseIsoDay,
 shiftScheduleAnchor,
} from '../src/activitySchedule.ts';
import {ActivityPanel} from '../src/components/dashboard/ActivityPanel.tsx';
import {SchedulePanel} from '../src/components/dashboard/SchedulePanel.tsx';

function makeArtifact(id:string,family:Artifact['family'],title:string,created:string,updated=created,status='verified'):Artifact{
 return {
  id,
  family,
  artifactType:family,
  title,
  schemaVersion:2,
  status,
  lifecycle:'archived',
  path:`.work-bundle/orchestration/${family}/archived/${id}.yaml`,
  data:{id,date_created:created,last_updated:updated},
  references:[],
 };
}

function makeWorkspace(id:string,slug:string,records:Artifact[],available=true):Workspace{
 const specifications=records.filter(r=>['specification','outline-specification'].includes(r.family));
 return {
  id,
  slug,
  available,
  metadata:{},
  repositories:[],
  specifications,
  activityRoots:available?buildActivityRoots(records):undefined,
  artifacts:records,
  relationships:[],
  unresolved:[],
  timelines:[],
  notes:[],
  rules:[],
  counts:{specifications:available?specifications.length:null,notes:0,rules:0,credentials:null},
  specificationCounts:available?{active:0,archived:specifications.length,superseded:0,total:specifications.length}:null,
  latestSpec:specifications[0]??null,
  latestCommit:null,
  activity:[],
  credentials:{state:'unavailable',reason:'Not loaded',entries:[]},
  diagnostics:[],
 };
}

test('calendar date helpers reject impossible dates and clamp month-end shifts safely',()=>{
 assert.equal(parseIsoDay('2026-02-30'),null);
 assert.equal(parseIsoDay('not-a-date'),null);
 assert.notEqual(parseIsoDay('2026-11-16'),null);
 assert.equal(shiftScheduleAnchor('2026-01-31','month',1),'2026-02-28');
 assert.equal(shiftScheduleAnchor('2024-01-31','month',1),'2024-02-29');
 assert.equal(shiftScheduleAnchor('2026-11-16','week',-1),'2026-11-09');
});

test('schedule view packs specs and lightweight task-plans across week boundaries and computes workspace time and spec breakdowns',()=>{
 const wbCore=makeWorkspace('wb-core','work-bundle',[
  makeArtifact('spec-flow','specification','Semantic business flows','2026-11-06','2026-11-10'),
  makeArtifact('task-plan-polish','task-plan','Polish dashboard schedule','2026-11-07','2026-11-08','completed'),
  makeArtifact('task-child','task','Ignored child task','2026-11-07','2026-11-07'),
 ]);
 const wbData=makeWorkspace('wb-data','DataWarehouse',[
  makeArtifact('task-plan-etl','task-plan','Incremental warehouse sync','2026-11-08','2026-11-08','active'),
 ]);
 const wbIdle=makeWorkspace('wb-idle','digital-gallery',[]);
 const wbDown=makeWorkspace('wb-down','offline-lab',[],false);

 const monthView=buildScheduleView([wbCore,wbData,wbIdle,wbDown],'2026-11-16','month','2026-11-16');
 assert.equal(monthView.periodStart,'2026-11-01');
 assert.equal(monthView.periodEnd,'2026-11-30');
 assert.equal(monthView.totals.items,3,'includes specs and lightweight task-plans while excluding child tasks');
 assert.equal(monthView.totals.specs,1);
 assert.equal(monthView.totals.taskPlans,2);
 assert.equal(monthView.totals.activeDays,5,'Nov 6..10 union across workspaces');
 assert.equal(monthView.legend.length,4,'legend color table lists every registered workspace');

 // Verify unique deterministic workspace color indices across workspaces
 const colors=new Set(monthView.legend.map(l=>l.colorIndex));
 assert.equal(colors.size,4);

 // Verify cross-week bar continuation: 2026-11-06 (Fri) .. 2026-11-10 (Tue) crosses week 2026-11-02 and week 2026-11-09
 const week1=monthView.weeks.find(w=>w.weekKey==='2026-11-02')!;
 const week2=monthView.weeks.find(w=>w.weekKey==='2026-11-09')!;
 const flowSeg1=week1.segments.find(s=>s.item.id==='spec-flow')!;
 const flowSeg2=week2.segments.find(s=>s.item.id==='spec-flow')!;
 assert.equal(flowSeg1.startCol,4,'Friday column');
 assert.equal(flowSeg1.endCol,6,'Sunday column');
 assert.equal(flowSeg1.continuesBefore,false);
 assert.equal(flowSeg1.continuesAfter,true);
 assert.equal(flowSeg2.startCol,0,'Monday column');
 assert.equal(flowSeg2.endCol,1,'Tuesday column');
 assert.equal(flowSeg2.continuesBefore,true);
 assert.equal(flowSeg2.continuesAfter,false);

 // Overlapping task-plan on Nov 7..8 packs onto lane 1 below lane 0 spec-flow
 const planSeg=week1.segments.find(s=>s.item.id==='task-plan-polish')!;
 assert.equal(flowSeg1.lane,0);
 assert.equal(planSeg.lane,1);

 // Verify the 2 workspace visualizations
 assert.deepEqual(
  monthView.timeByWorkspace.map(r=>({id:r.workspaceId,activeDays:r.activeDays,itemDays:r.itemDays})),
  [
   {id:'wb-core',activeDays:5,itemDays:7},
   {id:'wb-data',activeDays:1,itemDays:1},
  ]
 );
 assert.deepEqual(
  monthView.specsByWorkspace.map(r=>({id:r.workspaceId,total:r.total,specs:r.specs,taskPlans:r.taskPlans})),
  [
   {id:'wb-core',total:2,specs:1,taskPlans:1},
   {id:'wb-data',total:1,specs:0,taskPlans:1},
  ]
 );

 // Week mode scopes strictly to the 7-day ISO week
 const weekView=buildScheduleView([wbCore,wbData],'2026-11-10','week','2026-11-16');
 assert.equal(weekView.periodStart,'2026-11-09');
 assert.equal(weekView.periodEnd,'2026-11-15');
 assert.equal(weekView.weeks.length,1);
 assert.equal(weekView.totals.items,1,'only spec-flow overlaps Nov 9..15');
 assert.equal(weekView.timeByWorkspace[0].activeDays,2,'Mon Nov 9 and Tue Nov 10');
});

test('SchedulePanel and ActivityPanel render workspace-colored bars, legend, and both period visualizations including lightweight task-plans',()=>{
 const wbCore=makeWorkspace('wb-core','work-bundle',[
  makeArtifact('spec-flow','specification','Semantic business flows','2026-11-06','2026-11-10'),
  makeArtifact('task-plan-polish','task-plan','Polish dashboard schedule','2026-11-15','2026-11-15','completed'),
 ]);
 const wbData=makeWorkspace('wb-data','DataWarehouse',[
  makeArtifact('task-plan-etl','task-plan','Incremental warehouse sync','2026-11-12','2026-11-14','active'),
 ]);
 assert.deepEqual(inclusiveActivitySeries(wbCore),[{date:'2026-11-06',count:1},{date:'2026-11-15',count:1}]);

 const pulseHtml=renderToStaticMarkup(createElement(ActivityPanel,{workspaces:[wbCore,wbData],endDay:'2026-11-16'}));
 assert.match(pulseHtml,/Specification &amp; plan pulse/);
 assert.match(pulseHtml,/1 specs · 2 plans/);

 const scheduleHtml=renderToStaticMarkup(createElement(SchedulePanel,{
  workspaces:[wbCore,wbData],
  endDay:'2026-11-16',
  anchorDate:'2026-11-16',
  onAnchorChange:()=>{},
  onOpenItem:()=>{},
 }));
 for(const expected of [
  'Workspace activity calendar',
  'Month',
  'Week',
  'Semantic business flows',
  'Polish dashboard schedule',
  'Incremental warehouse sync',
  '5d',
  '3d',
  'Workspace color table',
  'Workspace time-consumption',
  'Workspace specs &amp; plans',
  'work-bundle',
  'DataWarehouse',
 ]){
  assert.ok(scheduleHtml.includes(expected),`missing expected text: ${expected}`);
 }
});

test('superseded, archived, and stopped artifacts anchor cleanly, exclude superseded by default, and style non-pending states accurately',()=>{
 assert.equal(classifyScheduleState('superseded','archived'),'superseded');
 assert.equal(classifyScheduleState('superseded','active'),'superseded');
 assert.equal(classifyScheduleState('deprecated','active'),'superseded');
 assert.equal(classifyScheduleState('stopped','archived'),'stopped');
 assert.equal(classifyScheduleState('completed','archived'),'completed');
 assert.equal(classifyScheduleState('verified','archived'),'completed');
 assert.equal(classifyScheduleState('active','active'),'pending');
 assert.equal(classifyScheduleState('draft','active'),'pending');
 assert.equal(classifyScheduleState('verified','active'),'pending');

 const supersededTp=makeArtifact('task-plan-dev-default-smoke-repair-20261024-6ed9291f','task-plan','Integrated-default deployment smoke repair','2026-10-27','2026-11-23','superseded');
 const supersededSpec=makeArtifact('spec-20261102-001','specification','Superseded edge optimization','2026-11-02','2026-11-23','superseded');
 const archivedSpec=makeArtifact('spec-20261028-001','specification','Interactive page ownership','2026-10-28','2026-10-28','verified');
 const stoppedTp=makeArtifact('task-plan-stopped','task-plan','Stopped bridge change','2026-11-05','2026-11-05','stopped');
 const completedTp=makeArtifact('task-plan-done','task-plan','Completed warehouse delivery','2026-11-06','2026-11-08','completed');
 const activeTp={...makeArtifact('task-plan-active','task-plan','Active live investigation','2026-11-10','2026-11-12','active'),lifecycle:'active'};

 const planSpans=new Map<string,{start:string;end:string}>([
  ['spec-20261102-001',{start:'2026-11-02',end:'2026-11-23'}],
  ['spec-20261028-001',{start:'2026-10-28',end:'2026-10-28'}],
 ]);
 const roots=buildActivityRoots([supersededTp,supersededSpec,archivedSpec,stoppedTp,completedTp,activeTp],planSpans);
 const supTpRoot=roots.find(r=>r.id==='task-plan-dev-default-smoke-repair-20261024-6ed9291f')!;
 const supSpecRoot=roots.find(r=>r.id==='spec-20261102-001')!;
 assert.equal(supTpRoot.startDate,'2026-10-27');
 assert.equal(supTpRoot.endDate,'2026-10-27','superseded task-plan anchors to date_created rather than stretching to cleanup last_updated');
 assert.equal(supSpecRoot.startDate,'2026-11-02');
 assert.equal(supSpecRoot.endDate,'2026-11-02','superseded spec ignores cleanup last_updated and planSpans');

 const wb={
  ...makeWorkspace('wb-brew','brewing-efficiency-workspace',[]),
  activityRoots:roots,
 };
 const novDefault=buildScheduleView([wb],'2026-11-25','month','2026-11-25');
 assert.equal(novDefault.totals.superseded,1,'spec-20261102-001 falls in November while Oct 27 supTp falls outside Nov period');
 assert.equal(novDefault.totals.items,3,'excludes superseded items by default');
 assert.equal(novDefault.totals.taskPlans,3);
 assert.equal(novDefault.totals.specs,0,'archived non-superseded spec is in Oct; superseded Nov spec excluded by default');
 const wNov2=novDefault.weeks.find(w=>w.weekKey==='2026-11-02')!;
 assert.equal(wNov2.segments.find(s=>s.item.id==='task-plan-stopped')?.item.state,'stopped');
 assert.equal(wNov2.segments.find(s=>s.item.id==='task-plan-done')?.item.state,'completed');
 assert.ok(!wNov2.segments.some(s=>s.item.id==='spec-20261102-001'));

 const octDefault=buildScheduleView([wb],'2026-10-27','month','2026-11-25');
 assert.equal(octDefault.totals.superseded,1,'anchored Oct 27 superseded task-plan falls in October only');
 assert.equal(octDefault.totals.items,1,'archived verified spec-20261028-001 only');

 const novWithSup=buildScheduleView([wb],'2026-11-25','month','2026-11-25',null,{includeSuperseded:true});
 assert.equal(novWithSup.totals.items,4);
 const supSeg=novWithSup.weeks.find(w=>w.weekKey==='2026-11-02')!.segments.find(s=>s.item.id==='spec-20261102-001')!;
 assert.equal(supSeg.item.state,'superseded');
 assert.equal(supSeg.item.spanDays,1);

 const html=renderToStaticMarkup(createElement(SchedulePanel,{
  workspaces:[wb],
  endDay:'2026-11-25',
  anchorDate:'2026-11-25',
  onAnchorChange:()=>{},
  onOpenItem:()=>{},
 }));
 assert.match(html,/Show 1 superseded/);
 assert.match(html,/cal-bar ws-c0 is-completed is-archived is-task-plan/);
 assert.match(html,/cal-bar ws-c0 is-stopped is-archived is-task-plan/);
 assert.match(html,/cal-bar ws-c0 is-pending is-task-plan/);
 assert.doesNotMatch(html,/Superseded edge optimization/);
});
