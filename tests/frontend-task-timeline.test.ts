import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {TimelinePlan,TimelineTask} from '../shared/contracts.ts';
import {initialSelection} from '../src/state.ts';
import TaskTimeline,{TaskTimelineView} from '../src/components/TaskTimeline.tsx';
import {fetchLiveExecution} from '../src/api.ts';
import {
 classifyTaskBucket,
 computeStageCounts,
 filterPlanTasks,
 TASK_STATUS_FILTERS,
 TASK_DRAWER_TABS,
 defaultDrawerTab,
} from '../src/components/taskTimelineModel.ts';

function richTask(id:string,patch:Partial<TimelineTask>={}):TimelineTask{
 return {
  id,
  path:`plan-1/phase-1/${id}.task.yaml`,
  planId:'plan-1',
  phaseId:'phase-1',
  title:`Task ${id}`,
  purpose:`Purpose for ${id}`,
  objective:`Objective for ${id}`,
  status:'planned',
  order:1,
  steps:[`Step one for ${id}`,`Step two for ${id}`],
  acceptance:[`Acceptance rule for ${id}`],
  completionCriteria:[`Completion criterion for ${id}`],
  validation:[{id:`VAL-${id}`,kind:'process',mechanism:'pnpm test',expected:'Exit 0',summary:`Run validation for ${id}`}],
  dependsOn:['task-prereq'],
  targetFiles:[`src/${id}.tsx`],
  sourceFiles:[`src/${id}-source.ts`],
  reviewStatus:'approved',
  reviewSummary:'All checks verified.',
  reviews:[{id:`rev-${id}`,path:`reviews/rev-${id}.yaml`,verdict:'accept',summary:'Looks clean.',findingsCount:0,lastUpdated:'2026-11-21T10:00:00Z'}],
  acceptanceStatus:'pending',
  acceptedResult:null,
  executionBinding:{
   taskId:id,
   executionId:'exec-1',
   repositoryId:'work-bundle-gui',
   ownershipState:'active',
   currentOwner:'gui-shell',
   checkoutPresence:'present',
   lifecycleStatus:'active',
  },
  bindingSummary:'gui-shell · work-bundle-gui (active)',
  timing:{
   state:'available',
   totalMs:120000,
   basis:'start to acceptance',
   intervals:[],
   timestamps:[{value:'2026-11-21T09:00:00Z',field:'date_created',meaning:'created',source:'task',precision:'second',timezone:'UTC'}],
   sources:['task'],
  },
  elapsedEstimate:{
   state:'available',
   totalMs:120000,
   endpoints:{startedAt:'2026-11-21T09:00:00Z',acceptedAt:'2026-11-21T09:02:00Z'},
   basis:'start to acceptance',
   sources:['task','accepted'],
  },
  categories:[
   {kind:'artifacts',items:[{id:'art-1',label:'Spec artifact',type:'specification',sourceScope:'workspace',path:'spec.yaml',availability:'available',contentRef:'ref-art-1'}]},
   {kind:'knowledge',items:[]},
   {kind:'project-files',items:[{id:'file-1',label:'src/file.ts',type:'project-file',sourceScope:'source',path:'src/file.ts',availability:'available',contentRef:'ref-file-1'}]},
  ],
  ...patch,
 };
}

function samplePlan():TimelinePlan{
 return {
  id:'plan-1',
  path:'plan-1/plan.yaml',
  specificationId:'spec-1',
  title:'Focused UI Refactor Plan',
  status:'verified',
  ordering:'canonical',
  phases:[
   {
    id:'phase-1',
    path:'plan-1/phase-1/phase.yaml',
    title:'Phase 1 · Shell & Readers',
    status:'in_progress',
    order:1,
    tasks:[
     richTask('task-accepted',{status:'completed',acceptanceStatus:'accepted',acceptedResult:{id:'acc-1',path:'accepted/acc-1.yaml',startedAt:'2026-11-21T08:00:00Z',acceptedAt:'2026-11-21T08:45:00Z',productSha256:'abc123',knowledgeAction:'none'}}),
     richTask('task-blocked',{status:'blocked',acceptanceStatus:'blocked',title:'Blocked migration task'}),
     richTask('task-active',{status:'in_progress',acceptanceStatus:'in-progress',title:'Active HTML timeline'}),
     richTask('task-done',{status:'completed',acceptanceStatus:'completed',title:'Completed reader task'}),
     richTask('task-planned',{status:'planned',acceptanceStatus:'pending',title:'Planned MCP hook'}),
    ],
   },
  ],
 };
}

test('classifyTaskBucket and computeStageCounts derive accurate per-phase and per-plan rollups',()=>{
 const plan=samplePlan();
 const tasks=plan.phases[0].tasks;
 assert.deepEqual(tasks.map(classifyTaskBucket),['accepted','blocked','in_progress','completed','planned']);
 assert.deepEqual(computeStageCounts(tasks),{total:5,planned:1,inProgress:1,completed:1,blocked:1,accepted:1});
 assert.deepEqual(TASK_STATUS_FILTERS.map(f=>f.id),['all','blocked','in_progress','completed','accepted','planned']);
 assert.deepEqual(TASK_DRAWER_TABS.map(t=>t.id),['overview','validation','reviews','live']);
 assert.equal(defaultDrawerTab({...initialSelection}),'overview');
 assert.equal(defaultDrawerTab({...initialSelection,category:'project-files'}),'validation');
 assert.equal(defaultDrawerTab({...initialSelection,itemRef:'ref-1'}),'validation');
});

test('filterPlanTasks filters accurately by status chip and text query',()=>{
 const plan=samplePlan();
 const blockedOnly=filterPlanTasks(plan,'blocked','');
 assert.deepEqual(blockedOnly.phases[0].tasks.map(t=>t.id),['task-blocked']);
 const searchMatch=filterPlanTasks(plan,'all','mcp hook');
 assert.deepEqual(searchMatch.phases[0].tasks.map(t=>t.id),['task-planned']);
 const fileMatch=filterPlanTasks(plan,'all','src/task-active.tsx');
 assert.deepEqual(fileMatch.phases[0].tasks.map(t=>t.id),['task-active']);
});

test('TaskTimeline renders native HTML/CSS lanes with zero SVG foreignObject, zero card timing boilerplate, progress rollups, and long content without truncation',()=>{
 const longObjective='Detailed human-first specification objective '.repeat(25).trim();
 const plan=samplePlan();
 plan.phases[0].tasks[2]=richTask('task-long',{
  status:'in_progress',
  acceptanceStatus:'in-progress',
  title:'Very long responsive task card title that exceeds legacy 768px width assumptions cleanly',
  purpose:longObjective,
  objective:longObjective,
  repositoryIds:['work-bundle-gui'],
 });
 const html=renderToStaticMarkup(createElement(TaskTimeline,{
  plans:[plan],
  repositoryMembers:['work-bundle-gui'],
  selection:{...initialSelection,workspaceId:'wb-1'},
  navigate:()=>{},
 }));
 assert.doesNotMatch(html,/<foreignObject/i,'zero SVG foreignObject elements');
 assert.doesNotMatch(html,/<svg[^>]*class="task-timeline"/i,'zero SVG timeline layout');
 assert.doesNotMatch(html,/Wall-clock estimate including waiting and review/,'quiet cards omit timing boilerplate');
 assert.doesNotMatch(html,/Metadata date ·/,'quiet cards omit raw metadata timestamp lines');
 assert.match(html,/Task timeline for Focused UI Refactor Plan/);
 assert.match(html,/Phase 1 · Shell &amp; Readers/);
 // Filter chips & progress rollup present
 for(const label of ['All','Blocked','In Progress','Completed','Accepted','Planned']){
  assert.ok(html.includes(label),`expected filter chip ${label}`);
 }
 assert.match(html,/2\/5 done|2 \/ 5/);
 // Full long title renders in HTML
 assert.ok(html.includes('Very long responsive task card title that exceeds legacy 768px width assumptions cleanly'));
 assert.match(html,/gui-shell · work-bundle-gui \(active\)/);
 assert.match(html,/data-testid="task-task-long"/);
 assert.match(html,/data-task-path="plan-1\/phase-1\/task-long\.task\.yaml"/);
});

test('TaskTimeline tabbed drawer renders Overview & Steps, Validation & Files, Reviews & Acceptance, and Live Workers cleanly',()=>{
 const plan=samplePlan();
 const task=plan.phases[0].tasks[0]; // task-accepted with full rich fields
 const sel={...initialSelection,workspaceId:'wb-1',taskId:task.id,taskPath:task.path,planPath:plan.path,phasePath:plan.phases[0].path};

 // Tab 1: Overview & Steps
 const overview=renderToStaticMarkup(createElement(TaskTimelineView,{
  plans:[plan],selection:sel,navigate:()=>{},statusFilter:'all',onStatusFilterChange:()=>{},searchQuery:'',onSearchQueryChange:()=>{},activeTab:'overview',onTabChange:()=>{},
 }));
 assert.match(overview,/role="tablist"/);
 assert.match(overview,/Overview &amp; Steps/);
 assert.match(overview,/Step one for task-accepted/);
 assert.match(overview,/Acceptance rule for task-accepted/);
 assert.match(overview,/Completion criterion for task-accepted/);
 assert.match(overview,/task-prereq/);
 assert.match(overview,/gui-shell/);
 assert.match(overview,/2\.0 min/);

 // Tab 2: Validation & Files
 const validation=renderToStaticMarkup(createElement(TaskTimelineView,{
  plans:[plan],selection:{...sel,category:'project-files'},navigate:()=>{},statusFilter:'all',onStatusFilterChange:()=>{},searchQuery:'',onSearchQueryChange:()=>{},activeTab:'validation',onTabChange:()=>{},
 }));
 assert.match(validation,/VAL-task-accepted/);
 assert.match(validation,/Run validation for task-accepted/);
 assert.match(validation,/src\/task-accepted\.tsx/);
 assert.match(validation,/src\/task-accepted-source\.ts/);
 assert.match(validation,/data-testid="category-project-files"/);
 assert.match(validation,/src\/file\.ts/);

 // Tab 3: Reviews & Acceptance
 const reviews=renderToStaticMarkup(createElement(TaskTimelineView,{
  plans:[plan],selection:sel,navigate:()=>{},statusFilter:'all',onStatusFilterChange:()=>{},searchQuery:'',onSearchQueryChange:()=>{},activeTab:'reviews',onTabChange:()=>{},
 }));
 assert.match(reviews,/All checks verified\./);
 assert.match(reviews,/Looks clean\./);
 assert.match(reviews,/rev-task-accepted/);
 assert.match(reviews,/acc-1/);
 assert.match(reviews,/abc123/);

 // Tab 4: Live Workers (default opt-in placeholder)
 const liveDefault=renderToStaticMarkup(createElement(TaskTimelineView,{
  plans:[plan],selection:sel,navigate:()=>{},statusFilter:'all',onStatusFilterChange:()=>{},searchQuery:'',onSearchQueryChange:()=>{},activeTab:'live',onTabChange:()=>{},
 }));
 assert.match(liveDefault,/Live Workers/);
 assert.match(liveDefault,/--grant-live-trace/);

 // Tab 4: Live Workers (custom renderLiveWorkers slot for Wave 3b)
 const liveCustom=renderToStaticMarkup(createElement(TaskTimelineView,{
  plans:[plan],selection:sel,navigate:()=>{},statusFilter:'all',onStatusFilterChange:()=>{},searchQuery:'',onSearchQueryChange:()=>{},activeTab:'live',onTabChange:()=>{},
  renderLiveWorkers:t=>createElement('div',{'data-testid':'custom-live-workers'},'Workers for '+t.id),
 }));
 assert.match(liveCustom,/data-testid="custom-live-workers"/);
 assert.match(liveCustom,/Workers for task-accepted/);
});

test('TaskTimeline mounts lazy LiveWorkersPanel by default when workspaceId is present while preserving custom renderLiveWorkers override',()=>{
 const plan=samplePlan();
 const task=plan.phases[0].tasks[0];
 const sel={...initialSelection,workspaceId:'wb-1',taskId:task.id,taskPath:task.path,planPath:plan.path,phasePath:plan.phases[0].path};

 // Default lazy LiveWorkersPanel inside TaskTimeline when live tab is active
 const defaultLiveHtml=renderToStaticMarkup(createElement(TaskTimeline,{
  plans:[plan],
  selection:sel,
  navigate:()=>{},
  initialTab:'live',
 }));
 assert.match(defaultLiveHtml,/class="live-workers-panel/);
 assert.match(defaultLiveHtml,/aria-label="Live workers"/);

 // Custom renderLiveWorkers override takes precedence
 const customLiveHtml=renderToStaticMarkup(createElement(TaskTimeline,{
  plans:[plan],
  selection:sel,
  navigate:()=>{},
  initialTab:'live',
  renderLiveWorkers:t=>createElement('div',{'data-testid':'override-live'},'Override '+t.id),
 }));
 assert.match(customLiveHtml,/data-testid="override-live"/);
 assert.match(customLiveHtml,/Override task-accepted/);
 assert.doesNotMatch(customLiveHtml,/class="live-workers-panel/);

 // When live tab is not active, LiveWorkersPanel is not mounted (strictly lazy)
 const overviewHtml=renderToStaticMarkup(createElement(TaskTimeline,{
  plans:[plan],
  selection:sel,
  navigate:()=>{},
 }));
 assert.doesNotMatch(overviewHtml,/class="live-workers-panel/);
});

test('fetchLiveExecution degrades cleanly on 404, 401, and network failure without crashing UI',async()=>{
 const originalFetch=globalThis.fetch;
 try{
  let requestedUrl='';
  globalThis.fetch=(async(input:RequestInfo|URL)=>{
   requestedUrl=String(input);
   return new Response(JSON.stringify({state:'grant-disabled',reason:'LIVE_TRACE_GRANT_REQUIRED',adapterId:null,workspaceId:'wb-1',taskId:'task-1',capturedAt:'2026-11-21T14:30:00Z',workers:[],redactedCount:0,truncated:false,diagnostics:[]}),{status:200,headers:{'Content-Type':'application/json'}});
  }) as typeof fetch;
  const ok=await fetchLiveExecution('wb-1',{taskId:'task-1',maxSteps:5});
  assert.equal(requestedUrl,'/api/execution-live/wb-1?taskId=task-1&maxSteps=5');
  assert.equal(ok.state,'grant-disabled');

  globalThis.fetch=(async()=>new Response(JSON.stringify({error:'WORKSPACE_UNAVAILABLE'}),{status:404,headers:{'Content-Type':'application/json'}})) as typeof fetch;
  const notFound=await fetchLiveExecution('wb-missing',{taskId:'task-1'});
  assert.equal(notFound.state,'not-found');
  assert.equal(notFound.reason,'WORKSPACE_UNAVAILABLE');

  globalThis.fetch=(async()=>new Response(JSON.stringify({error:'AUTH_REQUIRED'}),{status:401,headers:{'Content-Type':'application/json'}})) as typeof fetch;
  const unauth=await fetchLiveExecution('wb-1',{taskId:'task-1'});
  assert.equal(unauth.state,'adapter-unavailable');
  assert.equal(unauth.reason,'AUTH_REQUIRED');

  globalThis.fetch=(async()=>{throw new Error('ECONNREFUSED');}) as typeof fetch;
  const offline=await fetchLiveExecution('wb-1');
  assert.equal(offline.state,'adapter-unavailable');
  assert.equal(offline.reason,'LIVE_EXECUTION_UNAVAILABLE');
 }finally{
  globalThis.fetch=originalFetch;
 }
});

test('styles-timeline.css defines responsive HTML/CSS timeline lanes and drawer styles with zero foreignObject hacks',()=>{
 const css=readFileSync(join(process.cwd(),'src/styles-timeline.css'),'utf8');
 assert.match(css,/\.timeline-phase-lane/);
 assert.match(css,/\.timeline-task-list/);
 assert.match(css,/\.task-drawer-tabs/);
 assert.doesNotMatch(css,/foreignObject/i);
});

test('TaskTimeline renders runtime progress status badge, owner fallback, note chip, and live row tone',()=>{
 const plan:TimelinePlan={
  id:'plan-rt',
  path:'plan-rt/plan.yaml',
  specificationId:'spec-rt',
  title:'Runtime Progress Plan',
  status:'verified',
  ordering:'canonical',
  phases:[{
   id:'phase-1',
   path:'plan-rt/phase-1/phase.yaml',
   title:'Phase 1',
   status:'planned',
   order:1,
   tasks:[
    richTask('task-rt',{
     status:'planned',
     acceptanceStatus:'in-progress',
     executionBinding:null,
     bindingSummary:null,
     runtimeProgress:{basis:'runtime-progress',owner:'swarm-worker-1',note:'Syncing remote status'},
    }),
   ],
  }],
 };
 const html=renderToStaticMarkup(createElement(TaskTimeline,{
  plans:[plan],
  selection:{...initialSelection,workspaceId:'wb-1'},
  navigate:()=>{},
 }));
 assert.match(html,/timeline-task-row tone-cyan/);
 assert.match(html,/Declared status: .*planned/);
 assert.match(html,/in-progress/);
 assert.match(html,/swarm-worker-1/);
 assert.match(html,/Syncing remote status/);
 const filtered=filterPlanTasks(plan,'in_progress','swarm-worker-1');
 assert.equal(filtered.matchedTasks,1);
});
