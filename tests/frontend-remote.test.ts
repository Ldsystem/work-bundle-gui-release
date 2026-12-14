import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {
 RemoteExecutionMarker,
 RemoteStatusSummary,
 Snapshot,
 Workspace,
 WorkspaceRemoteViewData,
} from '../shared/contracts.ts';
import {encodeSelection,decodeSelection} from '../shared/navigation.ts';
import Dashboard from '../src/components/dashboard/Dashboard.tsx';
import {RemoteMachinesPanel} from '../src/components/dashboard/RemoteMachinesPanel.tsx';
import {Overview} from '../src/components/workspace/Overview.tsx';
import {RemoteView} from '../src/components/workspace/RemoteView.tsx';
import {RAIL_OPERATIONS,WorkspaceConsole} from '../src/components/workspace/WorkspaceConsole.tsx';
import {RepositoryView,type RepositoryControls} from '../src/components/repository/RepositoryView.tsx';
import {projectRepository} from '../src/repository/derive.ts';
import {complete,known,unknown,unloaded,type RepositoryInventory} from '../shared/repository.ts';
import {fetchRemoteStatus} from '../src/api.ts';
import {resolvePresentation} from '../src/presentation.ts';
import {initialSelection,readSelection,selectionHash} from '../src/state.ts';

const marker:RemoteExecutionMarker={
 schemaVersion:1,
 mode:'required',
 defaultEnvironment:'linux',
 environments:{
  linux:{osFamily:'linux',arch:'amd64',purpose:'Linux pytest',preferredSync:'auto',syncExcludes:['dist/**']},
  win:{osFamily:'windows',arch:'amd64',purpose:'Windows build',preferredSync:'tar'},
 },
};

const remoteSummary:RemoteStatusSummary={
 state:'available',
 scope:'global',
 workspaceId:null,
 statePresent:true,
 dataFreshness:'last_recorded_local_state',
 observedAt:'2026-12-02T10:00:00Z',
 summary:{
  machineCount:2,
  bindingCount:2,
  activeMirrorCount:2,
  executionMirrorCount:1,
  totalMirrorBytes:1048576,
  totalMirrorFiles:120,
  activeTempFileCount:1,
  totalTempBytes:1024,
  runningJobCount:1,
  totalJobCount:2,
  totalJobLogBytes:4096,
  activeTunnelCount:1,
  activeConnectionCount:1,
  pendingCleanupCount:1,
 },
 machines:[
  {
   machineId:'linux-dev',
   sshAlias:'dev-linux',
   osFamily:'linux',
   arch:'amd64',
   defaultShell:'bash',
   description:'Linux build server',
   probed:true,
   probedAt:'2026-12-02T09:00:00Z',
   capabilities:{hasTar:true,hasRsync:true,hasGit:true,hasPython3:true,hasPwsh:false,hasPowerShell:false},
   activeJobCount:1,
   activeTunnelCount:1,
   activeConnectionCount:1,
   pendingCleanupCount:1,
  },
  {
   machineId:'win-dev',
   sshAlias:'dev-win',
   osFamily:'windows',
   arch:'amd64',
   defaultShell:'pwsh',
   description:'Windows host',
   probed:false,
   probedAt:null,
   capabilities:{hasTar:null,hasRsync:null,hasGit:null,hasPython3:null,hasPwsh:null,hasPowerShell:null},
   activeJobCount:0,
   activeTunnelCount:0,
   activeConnectionCount:0,
   pendingCleanupCount:0,
  },
 ],
};

const workspaceRemoteData:WorkspaceRemoteViewData={
 ...remoteSummary,
 scope:'workspace',
 workspaceId:'wb-alpha',
 bindings:[
  {
   workspaceId:'wb-alpha',
   repositoryId:'app-repo',
   environment:'linux',
   machineId:'linux-dev',
   mirrorSlug:'app-repo/linux',
   preferredSync:'rsync',
   updatedAt:'2026-12-02T09:10:00Z',
  },
 ],
 repositories:[
  {
   workspaceId:'wb-alpha',
   repositoryId:'app-repo',
   environments:[{environment:'linux',machineId:'linux-dev',mirrorSlug:'app-repo/linux',preferredSync:'rsync'}],
   mirrorSlug:'app-repo/linux',
   fileCount:120,
   totalBytes:1048576,
   tempBytes:1024,
   logBytes:4096,
   lastSyncedAt:'2026-12-02T09:15:00Z',
   candidateDigest:'abcdef0123456789',
   activeExecutionMirrors:1,
   runningJobs:1,
   activeTunnels:1,
   pendingCleanupCount:1,
  },
 ],
 mirrors:[
  {
   mirrorId:'mirror-exec-1',
   workspaceId:'wb-alpha',
   repositoryId:'app-repo',
   environment:'linux',
   executionId:'exec-42',
   machineId:'linux-dev',
   mirrorSlug:'app-repo/linux/exec/exec-42',
   isExecutionMirror:true,
   transportUsed:'rsync',
   candidateDigest:'abcdef0123456789',
   fileCount:120,
   totalBytes:1048576,
   state:'active',
   lastSyncedAt:'2026-12-02T09:15:00Z',
   updatedAt:'2026-12-02T09:15:00Z',
  },
 ],
 tempFiles:[
  {
   tempId:'tmp-1',
   workspaceId:'wb-alpha',
   repositoryId:'app-repo',
   environment:'linux',
   executionId:'exec-42',
   machineId:'linux-dev',
   kind:'staged-script',
   stateRelPath:'staged/verify.sh',
   basename:'verify.sh',
   sizeBytes:1024,
   state:'staged',
   createdAt:'2026-12-02T09:20:00Z',
   updatedAt:'2026-12-02T09:20:00Z',
  },
 ],
 jobs:[
  {
   jobId:'job-1',
   workspaceId:'wb-alpha',
   repositoryId:'app-repo',
   environment:'linux',
   executionId:'exec-42',
   machineId:'linux-dev',
   osFamily:'linux',
   state:'running',
   pid:4242,
   exitCode:null,
   logBytes:4096,
   createdAt:'2026-12-02T09:22:00Z',
   updatedAt:'2026-12-02T09:23:00Z',
   checkedAt:'2026-12-02T09:23:00Z',
   stoppedAt:null,
  },
 ],
 tunnels:[
  {
   tunnelId:'tun-1',
   workspaceId:'wb-alpha',
   repositoryId:'app-repo',
   environment:'linux',
   executionId:null,
   machineId:'linux-dev',
   bindAddress:'127.0.0.1',
   localPort:15432,
   remoteHost:'127.0.0.1',
   remotePort:5432,
   localPid:5151,
   state:'active',
   openedAt:'2026-12-02T09:24:00Z',
   updatedAt:'2026-12-02T09:24:00Z',
   closedAt:null,
  },
 ],
 connections:[
  {
   connId:'cm-0123456789abcdef',
   workspaceId:'wb-alpha',
   repositoryId:'app-repo',
   environment:'linux',
   executionId:null,
   machineId:'linux-dev',
   sshAlias:'dev-linux',
   state:'active',
   createdAt:'2026-12-02T09:05:00Z',
   lastUsedAt:'2026-12-02T09:25:00Z',
   updatedAt:'2026-12-02T09:25:00Z',
  },
 ],
 pendingCleanups:[
  {
   tombstoneId:'tomb-1',
   resourceKind:'temp_file',
   resourceId:'tmp-old',
   workspaceId:'wb-alpha',
   repositoryId:'app-repo',
   environment:'linux',
   executionId:null,
   machineId:'linux-dev',
   stateRelPath:'staged/old.sh',
   attempts:2,
   state:'pending',
   createdAt:'2026-12-02T09:26:00Z',
   lastAttemptAt:'2026-12-02T09:27:00Z',
  },
 ],
};

function makeWorkspace(patch:Partial<Workspace>={}):Workspace{
 return {
  id:'wb-alpha',
  slug:'Alpha',
  available:true,
  projection:'overview',
  metadata:{source_repositories:[{id:'app-repo'}]},
  repositories:[
   {id:'app-repo',available:true,branch:'main',head:'a'.repeat(40),dirty:false,remoteExecution:marker},
  ],
  specifications:[],
  artifacts:[],
  relationships:[],
  unresolved:[],
  timelines:[],
  notes:[],
  rules:[],
  counts:{specifications:0,notes:0,rules:0,credentials:0},
  specificationCounts:{active:0,archived:0,superseded:0,total:0},
  latestSpec:null,
  latestCommit:null,
  activity:[],
  credentials:{state:'unavailable',reason:'No index',entries:[]},
  diagnostics:[],
  ...patch,
 };
}

test('Dashboard RemoteMachinesPanel renders global machines and cross-workspace counts strictly read-only',()=>{
 const html=renderToStaticMarkup(createElement(RemoteMachinesPanel,{remoteStatus:remoteSummary}));
 assert.match(html,/Remote machines/);
 assert.match(html,/Last-recorded local state/);
 assert.match(html,/linux-dev/);
 assert.match(html,/dev-linux/);
 assert.match(html,/linux\/amd64/);
 assert.match(html,/rsync/);
 assert.match(html,/win-dev/);
 assert.match(html,/Not probed/);
 assert.match(html,/Running jobs/);
 assert.match(html,/Active tunnels/);
 assert.match(html,/ControlMaster/);
 assert.match(html,/Pending cleanups/);
 assert.doesNotMatch(html,/No SSH connections or probes are executed/,'redundant defensive footer disclaimer trimmed');
 assert.doesNotMatch(html,/<button\b/i,'RemoteMachinesPanel must contain zero action buttons');

 // Empty & unavailable states degrade cleanly
 const absent=renderToStaticMarkup(createElement(RemoteMachinesPanel,{remoteStatus:{...remoteSummary,statePresent:false,machines:[]}}));
 assert.match(absent,/No registered remote machines recorded locally/);
 const unavail=renderToStaticMarkup(createElement(RemoteMachinesPanel,{remoteStatus:{...remoteSummary,state:'unavailable',reason:'Restricted'}}));
 assert.match(unavail,/Unavailable/);
 assert.match(unavail,/Restricted/);

 // Dashboard mounts RemoteMachinesPanel
 const snapshot:Snapshot={
  revision:'rev-1',
  capturedAt:'2026-12-02T10:00:00Z',
  workspaces:[makeWorkspace()],
  rules:[],
  defects:[],
  invocations:{state:'unavailable',reason:'Off',window:{from:null,to:null},range:null,activity:[],overall:{samples:0,medianMs:null},frequency:[],latency:[],failures:[],aggregation:''},
  remoteStatus:remoteSummary,
  contracts:{catalog:'v1',families:[]},
  diagnostics:[],
 };
 const dashHtml=renderToStaticMarkup(createElement(Dashboard,{snapshot,navigate:()=>{},onRead:()=>{}}));
 assert.match(dashHtml,/id="remote-machines-title"/);
 assert.match(dashHtml,/linux-dev/);
});

test('Overview and RepositoryView display typed Repository.remoteExecution badges and link to view="remote"',()=>{
 const ws=makeWorkspace();
 const overviewHtml=renderToStaticMarkup(createElement(Overview,{workspace:ws,navigate:()=>{},refresh:'r1'}));
 assert.match(overviewHtml,/Remote required/);
 assert.match(overviewHtml,/linux · linux\/amd64 · default/);
 assert.match(overviewHtml,/win · windows\/amd64/);
 assert.match(overviewHtml,/Remote execution &amp; resources/);

 const zero={state:'known',value:0} as const;
 const counts={branches:zero,checkouts:zero,ownedCheckouts:zero,changed:zero,integrated:zero,accepted:zero,attributed:zero,unattributed:zero,unknownAttribution:zero,retiredOrMissing:zero};
 const inv:RepositoryInventory={
  schemaVersion:1,
  repositoryId:'app-repo',
  observedAt:'2026-12-02T10:00:00Z',
  defaultBranch:known('refs/heads/main'),
  remoteHost:known('git.invalid'),
  remoteExecution:marker,
  member:unknown(),
  counts,
  coverage:complete,
  detail:'owners',
  mandatoryBranches:{items:[],coverage:complete},
  items:[],
  nextCursor:null,
  producerCoverage:{runtime_records:complete,bindings:complete,owner_chains:unloaded,accepted_results:unloaded},
 };
 const draft=projectRepository(inv,{itemKey:'',commit:'',path:''});
 assert.deepEqual(draft.remoteExecution,marker);
 let openedRemote=false;
 const controls:RepositoryControls={
  workspaceId:'wb-alpha',
  selectItem:()=>{},
  selectCommit:()=>{},
  selectPath:()=>{},
  openRemote:()=>{openedRemote=true;},
  inventoryFirst:()=>{},
  logFirst:()=>{},
  busy:{},
  errors:{},
  selectedPath:'',
  blobOffset:0,
 };
 const repoHtml=renderToStaticMarkup(createElement(RepositoryView,{draft,controls}));
 assert.match(repoHtml,/Remote required/);
 assert.match(repoHtml,/linux · linux\/amd64 · default/);
 assert.match(repoHtml,/Remote resources/);
 controls.openRemote?.();
 assert.equal(openedRemote,true);
});

test('9th workspace view (RemoteView) renders per-repo resources, jobs, tunnels, temp files, and ControlMaster strictly read-only',()=>{
 assert.equal(RAIL_OPERATIONS.length,9);
 assert.equal(RAIL_OPERATIONS.at(-1)?.id,'remote');
 const ws=makeWorkspace({projection:'remote',remoteStatus:workspaceRemoteData});
 const railHtml=renderToStaticMarkup(createElement(WorkspaceConsole,{
  workspaces:[ws],
  workspace:ws,
  selection:{...initialSelection,view:'workspace',workspaceId:'wb-alpha',operation:'remote'},
  collapsed:false,
  navigate:()=>{},
 }));
 assert.match(railHtml,/data-operation="remote"/);
 assert.match(railHtml,/Remote/);

 const html=renderToStaticMarkup(createElement(RemoteView,{workspace:ws,refresh:'rev-1',initialData:workspaceRemoteData}));
 // Freshness & concise non-defensive labeling
 assert.match(html,/Remote execution/);
 assert.match(html,/Last-recorded local state/);
 assert.match(html,/Workspace remote-execution ledger/);
 assert.doesNotMatch(html,/No live SSH calls are executed/);
 assert.doesNotMatch(html,/strictly withheld from GUI projections/);
 // Repository bindings & resource consumption (candidateDigest tucked in native <details>)
 assert.match(html,/app-repo/);
 assert.match(html,/Remote required/);
 assert.match(html,/app-repo\/linux/);
 assert.match(html,/120 files/);
 assert.match(html,/1\.0 MiB/);
 assert.match(html,/1\.0 KiB/);
 assert.match(html,/4\.0 KiB/);
 assert.match(html,/<details class="remote-disclosure"><summary>Digest<\/summary><code[^>]*>abcdef012345<\/code><\/details>/);
 assert.match(html,/1 execution mirror/);
 assert.match(html,/app-repo\/linux\/exec\/exec-42/);
 // Detached jobs
 assert.match(html,/job-1/);
 assert.match(html,/PID 4242/);
 assert.match(html,/running/);
 // SSH tunnels
 assert.match(html,/tun-1/);
 assert.match(html,/127\.0\.0\.1:15432 -&gt; 127\.0\.0\.1:5432/);
 assert.match(html,/5151/);
 // Tracked temp files, humanized pending cleanups, and 3-column ControlMaster table with native <details>
 assert.match(html,/<th scope="col">File<\/th>/);
 assert.doesNotMatch(html,/File \(state-relative\)/);
 assert.match(html,/verify\.sh/);
 assert.match(html,/<details class="remote-disclosure"><summary>Relative path<\/summary><code[^>]*>staged\/verify\.sh<\/code><\/details>/);
 assert.match(html,/staged-script/);
 assert.match(html,/Temporary file/);
 assert.doesNotMatch(html,/>temp_file</);
 assert.match(html,/tomb-1|tmp-old/);
 assert.match(html,/<details class="remote-disclosure is-inline"><summary>Relative path<\/summary><code[^>]*>staged\/old\.sh<\/code><\/details>/);
 assert.match(html,/<colgroup><col class="c-machine"\/><col class="c-state"\/><col class="c-used"\/><\/colgroup>/);
 assert.doesNotMatch(html,/<th scope="col">Connection ID<\/th>/);
 assert.match(html,/<details class="remote-disclosure"><summary>Connection ID<\/summary><code[^>]*>cm-0123456789abcdef<\/code><\/details>/);
 assert.match(html,/dev-linux/);
 // Reserved status/refresh slots exist for zero-CLS transitions
 assert.match(html,/class="remote-refresh-slot/);
 assert.match(html,/class="status-slot"/);
 // Zero SSH action buttons (only copy button for workspace ID is permitted)
 const buttons=html.match(/<button\b[^>]*>/gi)??[];
 for(const btn of buttons){
  assert.match(btn,/copy/i,`unexpected non-copy button in read-only RemoteView: ${btn}`);
 }
});

test('remote view state routing, resolvePresentation target-exclusivity, and fetchRemoteStatus transport',async()=>{
 assert.equal(readSelection('#/workspace?workspace=wb-alpha&op=remote').operation,'remote');
 assert.equal(selectionHash({...initialSelection,view:'workspace',workspaceId:'wb-alpha',operation:'remote'}),'#/workspace?workspace=wb-alpha&op=remote');
 const encoded=encodeSelection({workspaceId:'wb-alpha',workspaceView:'remote'});
 assert.deepEqual(decodeSelection(encoded),{workspaceId:'wb-alpha',workspaceView:'remote'});
 assert.equal(readSelection(encoded).operation,'remote');

 const snapshot={revision:'r1',capturedAt:'2026-12-02T10:00:00Z',workspaces:[makeWorkspace()],rules:[],defects:[],invocations:{state:'unavailable'},contracts:{catalog:'v1',families:[]},diagnostics:[]} as unknown as Snapshot;
 const readers={record:async()=>{throw new Error('unexpected');},content:async()=>{throw new Error('unexpected');}};
 const resolved=await resolvePresentation({workspaceId:'wb-alpha',workspaceView:'remote'},snapshot,readers,new AbortController().signal);
 assert.equal(resolved.selection.operation,'remote');
 assert.equal(resolved.viewer,null);
 await assert.rejects(()=>resolvePresentation({workspaceId:'wb-alpha',workspaceView:'remote',recordKey:'a'.repeat(64)} as any,snapshot,readers,new AbortController().signal));
 await assert.rejects(()=>resolvePresentation({workspaceId:'wb-alpha',workspaceView:'remote',repositoryId:'app-repo'} as any,snapshot,readers,new AbortController().signal));

 // fetchRemoteStatus targets /api/remote/:workspaceId
 const origFetch=globalThis.fetch;
 let fetchedUrl='';
 globalThis.fetch=async(input:any)=>{
  fetchedUrl=String(input);
  return new Response(JSON.stringify({state:'available',provenance:{workspaceId:'wb-alpha',source:'core-remote-status'},data:workspaceRemoteData}),{status:200,headers:{'Content-Type':'application/json'}});
 };
 try{
  const out=await fetchRemoteStatus('wb-alpha',new AbortController().signal);
  assert.equal(fetchedUrl,'/api/remote/wb-alpha');
  assert.equal(out.state,'available');
  assert.equal(out.data.workspaceId,'wb-alpha');
 }finally{
  globalThis.fetch=origFetch;
 }
});
