import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { stringify } from 'yaml';
import { DatabaseSync } from 'node:sqlite';
import { McpServer } from '@modelcontextprotocol/server';
import { Client,InMemoryTransport } from '@modelcontextprotocol/client';
import { ObservationFacade } from '../server/facade.ts';
import { registerMcpTools,type PresentationToolOptions,type RuntimeToolClient } from '../server/mcp-tools.ts';
import { specification } from './fixtures.ts';
const runtime:RuntimeToolClient={discover:async()=>({ok:true,handle:{schema_version:1,pid:1,instance_id:"fixture-instance",origin:"http://127.0.0.1:4311",installation_root:"/synthetic",config_root:"/synthetic-config"}}),ensure:async()=>({ok:false,reason:"RUNTIME_UNAVAILABLE"})};
async function connect(facade:ObservationFacade,presentation?:PresentationToolOptions){const server=new McpServer({name:'wb-test',version:'1'}, {capabilities:{tools:{}}});registerMcpTools(server,facade,runtime,presentation);const client=new Client({name:'wb-test-client',version:'1'});const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(b);await client.connect(a);return {client,close:async()=>{await client.close();await server.close()}}}
const names=['wb_gui_list_workspaces','wb_gui_list_records','wb_gui_get_sprint_policy','wb_gui_list_sprint_entries','wb_gui_flow','wb_gui_get_record','wb_gui_repository','wb_gui_get_invocations','wb_gui_get_content','wb_gui_git','wb_gui_deep_link'];
test('SDK task-plan discovery uses the existing closed family filter without adding a tool or grant', async () => {
 const calls: unknown[][] = [];
 const facade = {listRecords: async (...args: unknown[]) => { calls.push(args); return {state: 'empty', provenance: {}, data: {items: [], nextCursor: null}}; }} as unknown as ObservationFacade;
 const c = await connect(facade);
 try {
  assert.equal((await c.client.listTools()).tools.length, 18);
  const args = {workspaceId: 'wb-a', collection: 'artifacts', family: 'task-plan'};
  assert.ok(!(await c.client.callTool({name: 'wb_gui_list_records', arguments: args})).isError);
  assert.deepEqual(calls, [['wb-a', 'artifacts', {family: 'task-plan'}]]);
  for (const invalid of [{...args, family: 'lightweight-plan'}, {...args, collection: 'specifications'}]) {
   assert.equal((await c.client.callTool({name: 'wb_gui_list_records', arguments: invalid})).isError, true);
  }
  assert.equal(calls.length, 1, 'invalid family/collection combinations are refused before the facade');
 } finally { await c.close(); }
});
test('SDK discovery preserves closed read tools and advertises truthful presentation effects; unsafe args never reach facade',async()=>{
 let calls=0;const spy=new Proxy({}, {get:()=>async()=>{calls++;return {state:'empty',provenance:{},data:{items:[],nextCursor:null}}}}) as ObservationFacade;const c=await connect(spy);try{
 const listed=await c.client.listTools();assert.deepEqual(listed.tools.map(t=>t.name),[...names,'wb_gui_ensure_runtime','wb_gui_present','wb_gui_prepare_attachment','wb_gui_get_attachment','wb_gui_list_pages','wb_gui_page_capabilities','wb_gui_detach_page']);for(const t of listed.tools){const effect=['wb_gui_present','wb_gui_ensure_runtime','wb_gui_prepare_attachment','wb_gui_detach_page'].includes(t.name);assert.equal(t.inputSchema.type,'object');if(t.name==='wb_gui_repository'){const branches=(t.inputSchema as any).oneOf??(t.inputSchema as any).anyOf;assert.ok(branches,JSON.stringify(t.inputSchema));assert.equal(branches.length,6);for(const branch of branches)assert.equal(branch.additionalProperties,false)}else assert.equal(t.inputSchema.additionalProperties,false);assert.deepEqual(t.annotations,{readOnlyHint:!effect,destructiveHint:false,idempotentHint:!effect,openWorldHint:false})}
 for(const [name,args] of [['wb_gui_list_records',{collection:'notes'}],['wb_gui_get_record',{recordKey:'a'.repeat(64)}],['wb_gui_get_invocations',{section:'frequency'}],['wb_gui_get_content',{contentRef:'a'.repeat(32)}],['wb_gui_git',{contentRef:'a'.repeat(32),operation:'history'}],['wb_gui_deep_link',{recordKey:'a'.repeat(64)}],['wb_gui_present',{view:'overview'}]]){const r=await c.client.callTool({name:name as string,arguments:args as Record<string,unknown>});assert.equal(r.isError,true,name as string)}assert.equal(calls,0,'every scoped tool requires an explicit workspaceId before the handler');
 for(const [name,args] of [['wb_gui_list_workspaces',{limit:101}],['wb_gui_list_records',{workspaceId:'wb-a',collection:'notes',family:'task'}],['wb_gui_list_records',{workspaceId:'wb-a',collection:'credentials'}],['wb_gui_list_records',{workspaceId:'wb-a',collection:'notes',path:'credentials/credentials.yaml'}],['wb_gui_get_content',{workspaceId:'wb-a',contentRef:'a'.repeat(32),offset:-1}],['wb_gui_get_content',{workspaceId:'wb-a',contentRef:'a'.repeat(32),maxChars:65537}],['wb_gui_git',{workspaceId:'wb-a',contentRef:'a'.repeat(32),operation:'history',commit:'a'.repeat(40)}],['wb_gui_git',{workspaceId:'wb-a',contentRef:'a'.repeat(32),operation:'revision',commit:'HEAD'}],['wb_gui_deep_link',{workspaceId:'wb-a',recordKey:'a'.repeat(64),contentRef:'a'.repeat(32)}],['wb_gui_get_invocations',{workspaceId:'wb-a',section:'latency',workspace_root:'/tmp'}]]){const r=await c.client.callTool({name:name as string,arguments:args as Record<string,unknown>});assert.equal(r.isError,true,name as string)}assert.equal(calls,0);
 for(const range of [{from:'2026-10-01T00:00:00Z'},{to:'2026-10-01T00:00:00Z'},{from:'2026-10-02T00:00:00Z',to:'2026-10-01T00:00:00Z'},{from:'2026-02-30T00:00:00Z',to:'2026-03-01T00:00:00Z'},{from:'2026-10-01T00:00:00+00:00',to:'2026-10-02T00:00:00Z'},{from:'2026-10-01',to:'2026-10-02'},{from:'2026-10-01T00:00:00.0001Z',to:'2026-10-02T00:00:00Z'},{from:1,to:2}]){const r=await c.client.callTool({name:'wb_gui_get_invocations',arguments:{workspaceId:'wb-a',section:'latency',...range}});assert.equal(r.isError,true,JSON.stringify(range))}assert.equal(calls,0,'invalid ranges are refused before the facade');
 await c.client.callTool({name:'wb_gui_get_invocations',arguments:{workspaceId:'wb-a',section:'latency',from:'2026-10-01T00:00:00Z',to:'2026-10-01T00:00:00.000Z'}});assert.equal(calls,1,'an equal from/to range is valid');calls=0;
 for(const args of [{workspaceId:'wb-a',limit:501},{workspaceId:'wb-a',activityKey:' '},{workspaceId:'wb-a',stageId:'stage-one'},{workspaceId:'wb-a',activityKey:'x',recordKey:'a'.repeat(64)},{workspaceId:'wb-a',targetFile:'/tmp/in.json'},{workspaceId:'wb-a',command:'clear-sprint-history'}]){const r=await c.client.callTool({name:'wb_gui_list_sprint_entries',arguments:args});assert.equal(r.isError,true)}assert.equal(calls,0);
 for(const family of ['agenda','sprint']){await c.client.callTool({name:'wb_gui_list_records',arguments:{workspaceId:'wb-a',collection:'artifacts',family}})}assert.equal(calls,2);await c.client.callTool({name:'wb_gui_get_sprint_policy',arguments:{workspaceId:'wb-a'}});assert.equal(calls,3);await c.client.callTool({name:'wb_gui_list_sprint_entries',arguments:{workspaceId:'wb-a',activityKey:'build',limit:500}});assert.equal(calls,4);await c.client.callTool({name:'wb_gui_list_records',arguments:{workspaceId:'wb-a',collection:'rules',limit:1}});assert.equal(calls,5);await c.client.callTool({name:'wb_gui_list_records',arguments:{workspaceId:'wb-a',collection:'skills',limit:1}});assert.equal(calls,6);await assert.rejects(()=>c.client.callTool({name:'wb_gui_write',arguments:{}}));
 }finally{await c.close()}
});
test('SDK calls retain selected-workspace rows, exact content admission and safe failures',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-mcp-tools-'));const config=join(root,'config'),a=join(root,"A'quoted"),b=join(root,'B');const write=async(path:string,text:string)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,text)};const yaml=async(path:string,data:unknown)=>write(path,stringify(data));try{
 for(const [id,path] of [['wb-a',a],['wb-b',b]]){await yaml(join(path,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id,slug:id,mode:'single-repository'},source_repositories:[]});await write(join(path,'.work-bundle/orchestration/spec/active/spec-one.spec.md'),'---\n'+stringify(specification('spec-one'))+'---\n# Synthetic spec')}
 await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main'),project_registry:'$work_bundle_config_root/registry/projects.yaml'});await yaml(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-a':{workspace_root:a},'wb-b':{workspace_root:b}}});await mkdir(join(config,'usage'));const db=new DatabaseSync(join(config,'usage/invocations.sqlite3'));db.exec('PRAGMA user_version=2; CREATE TABLE invocation(workspace_root TEXT,started_at_utc TEXT,surface TEXT,command TEXT,duration_ms,state TEXT,failure_diagnostic_json TEXT)');const insert=db.prepare('INSERT INTO invocation VALUES(?,?,?,?,?,?,?)');insert.run(a,'2026-10-01T00:00:00Z','cli','read',10,'completed',null);insert.run(a,'2026-10-02T00:00:00Z','cli','read',30,'failed',JSON.stringify({version:1,code:'A',message:'literal\nA'}));insert.run(b,'2026-10-09T00:00:00Z','cli','read',900,'failed',JSON.stringify({version:1,code:'B',message:'B only'}));db.close();
 const c=await connect(new ObservationFacade({configRoot:config,allowedWorkspaceIds:['wb-a','wb-b']}));try{const call=async(name:string,args:Record<string,unknown>)=>{const r=await c.client.callTool({name,arguments:args});assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent as any};const la=await call('wb_gui_get_invocations',{workspaceId:'wb-a',section:'latency'}),lb=await call('wb_gui_get_invocations',{workspaceId:'wb-b',section:'latency'});assert.deepEqual(la.data.items,[{surface:'cli',command:'read',samples:2,medianMs:20}]);assert.deepEqual(lb.data.items,[{surface:'cli',command:'read',samples:1,medianMs:900}]);assert.equal(la.provenance.scope,'selected-workspace-retained-rows');assert.equal(la.provenance.retainedCount,2);assert.deepEqual(la.provenance.window,{from:'2026-10-01T00:00:00Z',to:'2026-10-02T00:00:00Z'});assert.equal((await call('wb_gui_get_invocations',{workspaceId:'wb-a',section:'failures'})).data.items[0].code,'A');assert.ok(!JSON.stringify(la).includes(a));
 assert.equal(la.provenance.range,null);assert.deepEqual(la.provenance.overall,{samples:2,medianMs:20});const ranged=await call('wb_gui_get_invocations',{workspaceId:'wb-a',section:'latency',from:'2026-10-02T00:00:00Z',to:'2026-10-09T00:00:00Z'});assert.deepEqual(ranged.data.items,[{surface:'cli',command:'read',samples:1,medianMs:30}]);assert.deepEqual(ranged.provenance.range,{from:'2026-10-02T00:00:00Z',to:'2026-10-09T00:00:00Z'});assert.equal(ranged.provenance.retainedCount,1);assert.match(ranged.provenance.aggregation,/2026-10-02T00:00:00Z/);
 const rows=await call('wb_gui_list_records',{workspaceId:'wb-a',collection:'artifacts',family:'specification',limit:1}),record=rows.data.items[0];const detail=await call('wb_gui_get_record',{workspaceId:'wb-a',recordKey:record.recordKey});assert.equal(detail.data.record.recordKey,record.recordKey);const content=await call('wb_gui_get_content',{workspaceId:'wb-a',contentRef:record.contentRef,maxChars:7});assert.equal(content.data.text.length,7);assert.equal(content.data.nextOffset,7);const link=await call('wb_gui_deep_link',{workspaceId:'wb-a',recordKey:record.recordKey});assert.equal(link.data.selection.recordKey,record.recordKey);const deniedCollection=await c.client.callTool({name:'wb_gui_list_records',arguments:{workspaceId:'wb-a',collection:'credentials'}});assert.equal(deniedCollection.isError,true);assert.match((deniedCollection.content as any)[0].text,/INVALID_ARGUMENTS/);const denied=await c.client.callTool({name:'wb_gui_get_record',arguments:{workspaceId:'wb-b',recordKey:record.recordKey}});assert.equal(denied.isError,true);assert.equal((denied.content as any)[0].text,'RECORD_UNAVAILABLE');
 }finally{await c.close()}
 const onlyA=await connect(new ObservationFacade({configRoot:config,allowedWorkspaceIds:['wb-a']}));try{const r=await onlyA.client.callTool({name:'wb_gui_get_invocations',arguments:{workspaceId:'wb-b',section:'failures'}});assert.equal(r.isError,true);assert.equal((r.content as any)[0].text,'WORKSPACE_UNAVAILABLE')}finally{await onlyA.close()}
 }finally{await rm(root,{recursive:true,force:true})}
});

test('presentation requires its effect grant before destination and refuses unknown or multiple targets before handlers',async()=>{
 let resolutions=0,publishes=0;const selection={workspaceId:'wb-a',workspaceView:'overview' as const};const facade={presentDestination:async()=>{resolutions++;return {state:'available',provenance:{workspaceId:'wb-a',source:'authenticated-local-gui'},data:{url:'http://127.0.0.1:4311/#selection',selection}}}} as unknown as ObservationFacade;
 const denied=await connect(facade);try{const result=await denied.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}});assert.equal(result.isError,true);assert.equal((result.content as any)[0].text,'PRESENTATION_GRANT_REQUIRED');assert.equal(resolutions,0);assert.deepEqual((result.structuredContent as any).data.delivery,{status:'not_delivered',reason:'PRESENTATION_GRANT_REQUIRED'})}finally{await denied.close()}
 const allowed=await connect(facade,{granted:true,publish:async(_input,destination)=>{publishes++;return {...destination,data:{...destination.data,delivery:{status:'applied',clientId:'server-page'}}}}});try{
 for(const args of [{workspaceId:'wb-a',view:'overview',url:'http://other/'},{workspaceId:'wb-a',view:'overview',recordKey:'a'.repeat(64),contentRef:'b'.repeat(32)},{workspaceId:'wb-a',view:'overview',clientId:'../page'},{workspaceId:'wb-a',view:'credentials'}]){const result=await allowed.client.callTool({name:'wb_gui_present',arguments:args});assert.equal(result.isError,true)}assert.equal(resolutions,0);assert.equal(publishes,0);
 const result=await allowed.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)}});assert.deepEqual((result.structuredContent as any).data.delivery,{status:'applied',clientId:'server-page'});assert.equal(resolutions,1);assert.equal(publishes,1);
 const skillsResult=await allowed.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'skills',pageHandle:'a'.repeat(32)}});assert.ok(!skillsResult.isError);assert.equal(resolutions,2);assert.equal(publishes,2);
 }finally{await allowed.close()}
});

test('repository MCP rejects incompatible selectors before dispatch and carries cancellation', async () => {
 let calls = 0;
 const facade = {getRepository: async (query: unknown, signal?: AbortSignal) => { calls++; assert.ok(signal instanceof AbortSignal); return {state: 'available', provenance: {}, data: query}; }} as unknown as ObservationFacade;
 const c = await connect(facade);
 try {
  for (const args of [
   {operation: 'summary'}, {operation: 'summary', workspaceId: 'wb-a', detail: 'owners'},
   {operation: 'inventory', workspaceId: 'wb-a', repositoryId: 'member', limit: 101},
   {operation: 'inventory', workspaceId: 'wb-a', repositoryId: 'member', offset: 0},
   {operation: 'inventory', workspaceId: 'wb-a', repositoryId: 'member', itemKey: 'a'.repeat(64), cursor: 'issued-cursor'},
   {operation: 'log', workspaceId: 'wb-a', repositoryId: 'member', itemKey: 'a'.repeat(64), path: 'x.ts'},
   {operation: 'blob', workspaceId: 'wb-a', repositoryId: 'member', commit: 'a'.repeat(40), path: 'x.ts', cursor: 'x'},
  ]) assert.equal((await c.client.callTool({name: 'wb_gui_repository', arguments: args})).isError, true);
  assert.equal(calls, 0);
  const result = await c.client.callTool({name: 'wb_gui_repository', arguments: {operation: 'inventory', workspaceId: 'wb-a', repositoryId: 'member', detail: 'owners'}});
  assert.ok(!result.isError); assert.equal(calls, 1); assert.equal((result.structuredContent as any).data.detail, 'owners');
 } finally { await c.close(); }
 const root = await mkdtemp(join(tmpdir(), 'wb-repository-grant-'));
 try {
  const denied = await connect(new ObservationFacade({configRoot: root, allowedWorkspaceIds: ['wb-a']}));
  try { const result = await denied.client.callTool({name: 'wb_gui_repository', arguments: {operation: 'summary', workspaceId: 'wb-b'}}); assert.equal(result.isError, true); assert.equal((result.content as any)[0].text, 'WORKSPACE_UNAVAILABLE'); }
  finally { await denied.close(); }
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('repository presentation forwards exact closed selectors and cancellation through existing present tool',async()=>{
 const calls:any[]=[];const facade={presentDestination:async(workspaceId:string,view:string,target:any,origin:string,signal:AbortSignal)=>{calls.push({workspaceId,view,target,origin,signal});return {state:'available',provenance:{},data:{url:origin+'/#admitted',selection:{workspaceId,workspaceView:view,...target}}};}} as unknown as ObservationFacade;
 const c=await connect(facade,{granted:true});try{
  const target={repositoryId:'member',itemKey:'a'.repeat(64),commit:'b'.repeat(40),path:'src/'};
  const result=await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',pageHandle:'a'.repeat(32),view:'repository',...target}});assert.ok(!result.isError);assert.deepEqual(JSON.parse(JSON.stringify(calls[0].target)),target);assert.ok(calls[0].signal instanceof AbortSignal);
  for(const args of [{workspaceId:'wb-a',view:'overview',...target},{workspaceId:'wb-a',pageHandle:'a'.repeat(32),view:'repository',...target,recordKey:'c'.repeat(64)},{workspaceId:'wb-a',pageHandle:'a'.repeat(32),view:'repository',repositoryId:'member',path:'src/'}])assert.equal((await c.client.callTool({name:'wb_gui_present',arguments:args})).isError,true);assert.equal(calls.length,1);
 }finally{await c.close()}
});

test('semantic MCP reads are scoped and closed; presentation forwards exact model or spec occurrence',async()=>{
 const reads:any[]=[],destinations:any[]=[];
 const facade={getFlow:async(query:any,signal:AbortSignal)=>{reads.push(query);assert.ok(signal instanceof AbortSignal);return {state:'available',provenance:{},data:{}}},presentDestination:async(workspaceId:string,view:string,target:any,origin:string,signal:AbortSignal)=>{destinations.push(target);assert.ok(signal instanceof AbortSignal);return {state:'available',provenance:{},data:{url:origin,selection:{workspaceId,workspaceView:view,...target}}}}} as unknown as ObservationFacade;
 const c=await connect(facade,{granted:true});try{
  const args={workspaceId:'wb-a',sourceKind:'semantic-model',sourceId:'model-ordering',view:'model',operation:'children',nodeId:'entity-intake',limit:40};
  assert.ok(!(await c.client.callTool({name:'wb_gui_flow',arguments:args})).isError);assert.deepEqual(reads,[args]);
  for(const invalid of [{...args,workspaceId:undefined},{...args,path:'private.ts'},{...args,operation:'roots'},{...args,sourceKind:'specification'},{...args,limit:257},{...args,maxNodes:1},{...args,maxRelations:257},{...args,maxBytes:262145},{...args,depth:1}])assert.equal((await c.client.callTool({name:'wb_gui_flow',arguments:invalid})).isError,true);
  assert.equal(reads.length,1);
  for(const target of [{view:'flows',modelId:'model-ordering',nodeId:'entity-intake'},{view:'specifications',recordKey:'a'.repeat(64),flowView:'implementation',nodeId:'action-contract'}]){
   assert.ok(!(await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',pageHandle:'b'.repeat(32),...target}})).isError);
   const {view,...selectors}=target;assert.deepEqual(JSON.parse(JSON.stringify(destinations.at(-1))),selectors);
  }
  assert.equal((await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'flows',nodeId:'missing-model'}})).isError,true);assert.equal(destinations.length,2);
  // view='remote' is deep-linkable via wb_gui_present and enforces target-exclusivity before facade dispatch
  assert.ok(!(await c.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',pageHandle:'b'.repeat(32),view:'remote'}})).isError);
  assert.equal(destinations.length,3);
  for(const badRemote of [
   {workspaceId:'wb-a',pageHandle:'b'.repeat(32),view:'remote',recordKey:'a'.repeat(64)},
   {workspaceId:'wb-a',pageHandle:'b'.repeat(32),view:'remote',contentRef:'a'.repeat(32)},
   {workspaceId:'wb-a',pageHandle:'b'.repeat(32),view:'remote',repositoryId:'member'},
   {workspaceId:'wb-a',pageHandle:'b'.repeat(32),view:'remote',modelId:'model-ordering'},
  ]) assert.equal((await c.client.callTool({name:'wb_gui_present',arguments:badRemote})).isError,true,JSON.stringify(badRemote));
  assert.equal(destinations.length,3);
 }finally{await c.close()}
});

test('semantic MCP exposes bounded lookups and returns typed native refusals as unavailable observations',async()=>{
 const reads:any[]=[];const facade={getFlow:async(q:any)=>{reads.push(q);return {state:'unavailable',reason:'semantic.work-limit',provenance:{workspaceId:q.workspaceId},data:{projection:{diagnostic:{code:'semantic.work-limit',message:'Work limit reached',retryable:false}}}}}} as unknown as ObservationFacade;
 const c=await connect(facade);try{
  const base={workspaceId:'wb-a',sourceKind:'specification',sourceId:'spec-one',nodeId:'node-one'};
  for(const request of [{...base,operation:'node-view'},{...base,view:'business',operation:'task-links',linkMode:'descendant',limit:1,maxNodes:2,maxRelations:1,maxBytes:1024},{...base,view:'implementation',operation:'resolve-link',linkId:'opaque-later-link',linkMode:'direct'}]){
   const result=await c.client.callTool({name:'wb_gui_flow',arguments:request});assert.ok(!result.isError);assert.equal((result.structuredContent as any).state,'unavailable');assert.equal((result.structuredContent as any).data.projection.diagnostic.code,'semantic.work-limit');
  }
  for(const request of [{...base,view:'business',operation:'node-view'},{...base,operation:'task-links'},{...base,view:'business',operation:'resolve-link'},{...base,view:'business',operation:'detail',cursor:'cursor'}])assert.equal((await c.client.callTool({name:'wb_gui_flow',arguments:request})).isError,true);
  assert.equal(reads.length,3);
 }finally{await c.close()}
});

test('wb_gui_present channelMode:"auto" requires --grant-local-auto-present, enforces closed section anchors, and preserves admitted /p/:channelId URL on CHANNEL_NOT_OPEN',async()=>{
 const destinations:any[]=[];
 const channelId='1234567890abcdef1234567890abcdef';
 const facade={
  presentDestination:async(workspaceId:string,view:string,target:any,origin:string)=>{
   destinations.push({workspaceId,view,target});
   const selection={workspaceId,workspaceView:view,...(target.section?{section:target.section}:{})};
   return {state:'available',provenance:{workspaceId,source:'authenticated-local-gui'},data:{url:origin+'/#wb='+encodeURIComponent(JSON.stringify(selection)),selection}};
  },
 } as unknown as ObservationFacade;

 // 1. Without --grant-local-auto-present, channelMode:'auto' is refused before destination admission
 const presentOnly=await connect(facade,{granted:true,autoPresentGranted:false});
 try{
  const denied=await presentOnly.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'specifications',channelMode:'auto',section:'requirements'}});
  assert.equal(denied.isError,true);
  assert.equal((denied.content as any)[0].text,'AUTO_PRESENT_GRANT_REQUIRED');
  assert.deepEqual((denied.structuredContent as any).data.delivery,{status:'not_delivered',reason:'AUTO_PRESENT_GRANT_REQUIRED'});
  assert.equal(destinations.length,0);
  // Omitted channelMode or channelMode:'pageHandle' still requires pageHandle
  for(const args of [{workspaceId:'wb-a',view:'overview'},{workspaceId:'wb-a',view:'overview',channelMode:'pageHandle'}]){
   const missingHandle=await presentOnly.client.callTool({name:'wb_gui_present',arguments:args});
   assert.equal(missingHandle.isError,true);
   assert.equal((missingHandle.content as any)[0].text,'PAGE_HANDLE_REQUIRED');
  }
  assert.equal(destinations.length,0);
 }finally{await presentOnly.close();}

 // 2. With --grant-local-auto-present, closed schema rejects bad sections or contradictory auto+pageHandle;
 //    CHANNEL_NOT_OPEN returns structured non-error observation preserving /p/:channelId#wb=... data.url
 const autoAllowed=await connect(facade,{
  granted:true,
  autoPresentGranted:true,
  publish:async(_input,destination)=>{
   const channelUrl=destination.data.url.replace('/#wb=',`/p/${channelId}#wb=`);
   return {...destination,data:{...destination.data,url:channelUrl,delivery:{status:'not_delivered',reason:'CHANNEL_NOT_OPEN'}}};
  },
 });
 try{
  for(const invalid of [
   {workspaceId:'wb-a',view:'specifications',channelMode:'auto',pageHandle:'a'.repeat(32)},
   {workspaceId:'wb-a',view:'specifications',channelMode:'auto',section:'secret-tab'},
   {workspaceId:'wb-a',view:'specifications',channelMode:'auto',section:'raw'},
   {workspaceId:'wb-a',view:'specifications',channelMode:'implicit' as any},
  ]){
   assert.equal((await autoAllowed.client.callTool({name:'wb_gui_present',arguments:invalid})).isError,true);
  }
  assert.equal(destinations.length,0);

  for(const section of ['overview','requirements','questions','flows','timeline','phase','task'] as const){
   const res=await autoAllowed.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'specifications',channelMode:'auto',section}});
   assert.ok(!res.isError,`expected structured CHANNEL_NOT_OPEN observation for section ${section}`);
   const sc=res.structuredContent as any;
   assert.deepEqual(sc.data.delivery,{status:'not_delivered',reason:'CHANNEL_NOT_OPEN'});
   assert.match(sc.hint??'',/\/p\/:channelId/);
   assert.match(sc.data.url,new RegExp(`^http://127\\.0\\.0\\.1:4311/p/${channelId}#wb=`));
   assert.equal(sc.data.selection.section,section);
  }
  assert.equal(destinations.length,7);

  // Default channelMode:'auto' when --grant-local-auto-present is granted and pageHandle is omitted (DEC-5)
  const defaultedRes=await autoAllowed.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'specifications',section:'flows'}});
  assert.ok(!defaultedRes.isError,JSON.stringify(defaultedRes));
  assert.deepEqual((defaultedRes.structuredContent as any).data.delivery,{status:'not_delivered',reason:'CHANNEL_NOT_OPEN'});
  assert.match((defaultedRes.structuredContent as any).hint??'',/No browser tab is attached/);

  // Explicit channelMode:'pageHandle' without pageHandle still refuses with PAGE_HANDLE_REQUIRED
  const explicitManualMissing=await autoAllowed.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'specifications',channelMode:'pageHandle'}});
  assert.equal(explicitManualMissing.isError,true);
  assert.equal((explicitManualMissing.content as any)[0].text,'PAGE_HANDLE_REQUIRED');
 }finally{await autoAllowed.close();}

 // 3. Even if publish throws Error('CHANNEL_NOT_OPEN'), admitted data.url is preserved rather than dropped
 const throwingNotOpen=await connect(facade,{
  granted:true,
  autoPresentGranted:true,
  publish:async()=>{throw new Error('CHANNEL_NOT_OPEN');},
 });
 try{
  const res=await throwingNotOpen.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'specifications',channelMode:'auto',section:'timeline'}});
  assert.ok(!res.isError);
  const sc=res.structuredContent as any;
  assert.deepEqual(sc.data.delivery,{status:'not_delivered',reason:'CHANNEL_NOT_OPEN'});
  assert.match(sc.data.url,/^http:\/\/127\.0\.0\.1:4311\/#wb=/);
  assert.equal(sc.data.selection.section,'timeline');
 }finally{await throwingNotOpen.close();}

 // 4. CHANNEL_REVOKED is reported cleanly without retrying
 let publishCalls=0;
 const revokedClient=await connect(facade,{
  granted:true,
  autoPresentGranted:true,
  publish:async(_input,destination)=>{
   publishCalls++;
   return {...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'CHANNEL_REVOKED'}}};
  },
 });
 try{
  const res=await revokedClient.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'specifications',channelMode:'auto'}});
  assert.ok(!res.isError);
  assert.deepEqual((res.structuredContent as any).data.delivery,{status:'not_delivered',reason:'CHANNEL_REVOKED'});
  assert.match((res.structuredContent as any).hint??'',/permanently revoked/i);
  assert.equal(publishCalls,1);
 }finally{await revokedClient.close();}

 // 5. Hints populated for CHANNEL_UNAVAILABLE, PUBLISHER_UNAVAILABLE, AUTH_REQUIRED
 for(const [reason,pattern] of [
  ['CHANNEL_UNAVAILABLE',/unavailable or expired/i],
  ['PUBLISHER_UNAVAILABLE',/wb_gui_ensure_runtime/],
  ['AUTH_REQUIRED',/wb_session/],
 ] as const){
  const hinted=await connect(facade,{
   granted:true,
   autoPresentGranted:true,
   publish:async(_input,destination)=>({...destination,data:{...destination.data,delivery:{status:reason==='AUTH_REQUIRED'?'rejected':'not_delivered',reason}}}),
  });
  try{
   const res=await hinted.client.callTool({name:'wb_gui_present',arguments:{workspaceId:'wb-a',view:'repository'}});
   assert.ok(!res.isError);
   assert.match((res.structuredContent as any).hint??'',pattern,reason);
  }finally{await hinted.close();}
 }
});

test('wb_gui_list_pages, wb_gui_page_capabilities, and wb_gui_detach_page expose and control mode:"channel" auto-channels', async () => {
 const channelId='c'.repeat(32);
 const channelHandle='d'.repeat(32);
 const seenOps:unknown[]=[];
 const facade={} as unknown as ObservationFacade;
 const client=await connect(facade,{
  granted:true,
  autoPresentGranted:true,
  interact:async(input)=>{
   seenOps.push(input);
   if(input.operation==='pages'){
    return {status:'available',pages:[{pageHandle:channelHandle,mode:'channel',channelId,documentRef:'e'.repeat(32),workspaceId:'wb-a',ready:true,connectedAt:12345,expiresAt:99999,operations:['present']}]};
   }
   if(input.operation==='capabilities'){
    return {status:'available',pageHandle:channelHandle,mode:'channel',channelId,workspaceId:'wb-a',ready:true,connectedAt:12345,operations:[{name:'present',tool:'wb_gui_present'}]};
   }
   if(input.operation==='detach'){
    return {status:'detached',mode:'channel',channelId};
   }
   return {};
  },
 });
 try{
  const list=await client.client.callTool({name:'wb_gui_list_pages',arguments:{}});
  assert.ok(!list.isError);
  assert.equal((list.structuredContent as any).pages[0].mode,'channel');
  assert.equal((list.structuredContent as any).pages[0].channelId,channelId);
  assert.equal((list.structuredContent as any).pages[0].workspaceId,'wb-a');
  const caps=await client.client.callTool({name:'wb_gui_page_capabilities',arguments:{pageHandle:channelHandle}});
  assert.ok(!caps.isError);
  assert.equal((caps.structuredContent as any).mode,'channel');
  const detached=await client.client.callTool({name:'wb_gui_detach_page',arguments:{pageHandle:channelHandle}});
  assert.ok(!detached.isError);
  assert.equal((detached.structuredContent as any).mode,'channel');
  assert.equal(seenOps.length,3);
 }finally{await client.close();}
});

test('successful MCP tool calls serialize full structuredContent into content[0].text for text-only hosts', async () => {
 const agendaKey = 'b'.repeat(64);
 const facade = {
  listWorkspaces: async () => ({
   state: 'available',
   provenance: {},
   data: {items: [{workspaceId: 'wb-a', slug: 'alpha', state: 'available', counts: {specifications: 1, notes: 2, rules: 3, skills: 0}}], nextCursor: null},
  }),
  listRecords: async () => ({
   state: 'available',
   provenance: {workspaceId: 'wb-a'},
   data: {items: [{recordKey: agendaKey, id: 'agenda-20261121-da569193531d', family: 'agenda', title: 'Login friction'}], nextCursor: null},
  }),
  deepLink: async () => ({
   state: 'available',
   provenance: {workspaceId: 'wb-a'},
   data: {url: 'http://127.0.0.1:4311/#wb=deep', selection: {workspaceId: 'wb-a', recordKey: agendaKey}},
  }),
  presentDestination: async () => ({
   state: 'available',
   provenance: {workspaceId: 'wb-a'},
   data: {url: 'http://127.0.0.1:4311/#wb=present', selection: {workspaceId: 'wb-a', workspaceView: 'agenda', recordKey: agendaKey}},
  }),
 } as unknown as ObservationFacade;

 const client = await connect(facade, {
  granted: true,
  autoPresentGranted: true,
  publish: async (_input, destination) => ({
   ...destination,
   data: {...destination.data, delivery: {status: 'applied', clientId: 'chan-1'}},
  }),
 });
 try {
  const calls = [
   await client.client.callTool({name: 'wb_gui_list_records', arguments: {workspaceId: 'wb-a', collection: 'artifacts', family: 'agenda'}}),
   await client.client.callTool({name: 'wb_gui_deep_link', arguments: {workspaceId: 'wb-a', recordKey: agendaKey}}),
   await client.client.callTool({name: 'wb_gui_present', arguments: {workspaceId: 'wb-a', view: 'agenda', recordKey: agendaKey, channelMode: 'auto'}}),
  ];
  for (const res of calls) {
   assert.ok(!res.isError);
   const text = (res.content as Array<{type: string; text: string}>)[0]?.text;
   assert.equal(text, JSON.stringify(res.structuredContent));
   assert.deepEqual(JSON.parse(text), res.structuredContent);
  }
  assert.equal(JSON.parse((calls[0].content as any)[0].text).data.items[0].recordKey, agendaKey);
  assert.equal(JSON.parse((calls[1].content as any)[0].text).data.url, 'http://127.0.0.1:4311/#wb=deep');
  assert.equal(JSON.parse((calls[2].content as any)[0].text).data.delivery.status, 'applied');
 } finally {
  await client.close();
 }
});

test('wb_gui_present enforces grant checks, descriptive INVALID_ARGUMENTS, and Web-Console-first structuredContent hints', async () => {
 const selection = { workspaceId: 'wb-a', workspaceView: 'specifications' as const, section: 'flows' as const };
 const facade = {
  presentDestination: async () => ({
   state: 'available',
   provenance: { workspaceId: 'wb-a', source: 'authenticated-local-gui' },
   data: { url: 'http://127.0.0.1:4311/#wb=synthetic', selection },
  }),
 } as unknown as ObservationFacade;

 const stoppedRuntime: RuntimeToolClient = {
  discover: async () => ({ ok: false, reason: 'RUNTIME_UNAVAILABLE' }),
  ensure: async () => ({ ok: false, reason: 'RUNTIME_UNAVAILABLE' }),
 };

 // 1. Denied without --grant-local-present -> returns exact code and non-secret hint
 const denied = await connect(facade, { granted: false });
 try {
  const res = await denied.client.callTool({
   name: 'wb_gui_present',
   arguments: { workspaceId: 'wb-a', view: 'specifications', channelMode: 'auto' },
  });
  assert.equal(res.isError, true);
  assert.equal((res.content as any)[0].text, 'PRESENTATION_GRANT_REQUIRED');
  assert.match((res.structuredContent as any).hint, /--grant-local-present/);
 } finally {
  await denied.close();
 }

 // 2. Stopped runtime + granted: true -> RUNTIME_UNAVAILABLE with wb_gui_ensure_runtime hint + descriptive INVALID_ARGUMENTS
 const server = new McpServer({ name: 'wb-stopped', version: '1' }, { capabilities: { tools: {} } });
 registerMcpTools(server, facade, stoppedRuntime, { granted: true, autoPresentGranted: true });
 const client = new Client({ name: 'wb-stopped-client', version: '1' });
 const [a, b] = InMemoryTransport.createLinkedPair();
 await server.connect(b);
 await client.connect(a);
 try {
  const badMode = await client.callTool({
   name: 'wb_gui_present',
   arguments: { workspaceId: 'wb-a', view: 'specifications', channelMode: 'pane' as any },
  });
  assert.equal(badMode.isError, true);
  assert.match((badMode.content as any)[0].text, /INVALID_ARGUMENTS/);

  const badConflict = await client.callTool({
   name: 'wb_gui_present',
   arguments: { workspaceId: 'wb-a', view: 'specifications', channelMode: 'auto', pageHandle: 'a'.repeat(32) },
  });
  assert.equal(badConflict.isError, true);
  assert.match((badConflict.content as any)[0].text, /INVALID_ARGUMENTS.*pageHandle cannot be supplied when channelMode is "auto"/);

  const runtimeErr = await client.callTool({
   name: 'wb_gui_present',
   arguments: { workspaceId: 'wb-a', view: 'specifications', channelMode: 'auto' },
  });
  assert.equal(runtimeErr.isError, true);
  assert.equal((runtimeErr.content as any)[0].text, 'RUNTIME_UNAVAILABLE');
  assert.match((runtimeErr.structuredContent as any).hint, /wb_gui_ensure_runtime/);
 } finally {
  await client.close();
  await server.close();
 }

 // 3. Hints for AUTO_PRESENT_GRANT_REQUIRED and PAGE_HANDLE_REQUIRED
 const grantedOnly = await connect(facade, { granted: true, autoPresentGranted: false });
 try {
  const autoDenied = await grantedOnly.client.callTool({
   name: 'wb_gui_present',
   arguments: { workspaceId: 'wb-a', view: 'overview', channelMode: 'auto' },
  });
  assert.equal((autoDenied.content as any)[0].text, 'AUTO_PRESENT_GRANT_REQUIRED');
  assert.match((autoDenied.structuredContent as any).hint, /--grant-local-auto-present/);

  const missingHandle = await grantedOnly.client.callTool({
   name: 'wb_gui_present',
   arguments: { workspaceId: 'wb-a', view: 'overview' },
  });
  assert.equal((missingHandle.content as any)[0].text, 'PAGE_HANDLE_REQUIRED');
  assert.match((missingHandle.structuredContent as any).hint, /channelMode: "auto"/);
 } finally {
  await grantedOnly.close();
 }
});

test('wb_gui_present decouples 15s admission deadline from 5s publish deadline', async () => {
 let capturedPublishDeadline = 0;
 let timeNow = 1_700_000_000_000;
 const realNow = Date.now;
 Date.now = () => timeNow;
 try {
  const facade = {
   presentDestination: async () => {
    // Simulate a slow 12s admission (>5s old budget, <15s admission budget)
    timeNow += 12_000;
    return {
     state: 'available',
     provenance: { workspaceId: 'wb-a', source: 'authenticated-local-gui' },
     data: {
      url: 'http://127.0.0.1:4311/#wb=ok',
      selection: { workspaceId: 'wb-a', workspaceView: 'overview' as const },
     },
    };
   },
  } as unknown as ObservationFacade;
  const c = await connect(facade, {
   granted: true,
   publish: async (_input, destination, deadline) => {
    capturedPublishDeadline = deadline;
    return { ...destination, data: { ...destination.data, delivery: { status: 'applied', clientId: 'p1' } } };
   },
  });
  try {
   const res = await c.client.callTool({
    name: 'wb_gui_present',
    arguments: { workspaceId: 'wb-a', view: 'overview', pageHandle: 'a'.repeat(32) },
   });
   assert.ok(!res.isError, JSON.stringify(res));
   assert.equal(capturedPublishDeadline, timeNow + 5000);
  } finally {
   await c.close();
  }
 } finally {
  Date.now = realNow;
 }
});
