import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { stringify } from 'yaml';
import { McpServer } from '@modelcontextprotocol/server';
import { Client,InMemoryTransport } from '@modelcontextprotocol/client';
import { ObservationFacade } from '../server/facade.ts';
import { registerMcpTools,type RuntimeToolClient } from '../server/mcp-tools.ts';
import { specification } from './fixtures.ts';

async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'wb-mcp-workspaces-')),config=join(root,'config');
 const yaml=async(path:string,data:unknown)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,stringify(data))};
 const metadata=(id:string)=>({metadata_version:4,workspace:{id,slug:id,mode:'single-repository'},source_repositories:[]});
 const workspace=async(id:string,name:string)=>{const path=join(root,name);await yaml(join(path,'.work-bundle/project.yaml'),metadata(id));const spec=join(path,'.work-bundle/orchestration/spec/active/spec-one.spec.md');await mkdir(join(spec,'..'),{recursive:true});await writeFile(spec,'---\n'+stringify(specification('spec-one'))+'---\n'+name+' body');return path};
 const a=await workspace('wb-a','A'),b=await workspace('wb-b','B'),portable=await workspace('wb-portable','Portable');
 const registry=async(bindings:unknown)=>yaml(join(config,'registry/projects.yaml'),{device_bindings:bindings,projects:[{slug:'wb-portable',workspace_root:portable}]});
 await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main'),project_registry:'$work_bundle_config_root/registry/projects.yaml'});
 await registry({'wb-a':{workspace_root:a},'wb-b':{workspace_root:b}});
 const facade=new ObservationFacade({configRoot:config,deviceBoundOnly:true,ttlMs:60000});
 let starts=0,publishes=0;
 const runtime:RuntimeToolClient={discover:async()=>({ok:true,handle:{schema_version:1,pid:1,instance_id:'fixture',origin:'http://127.0.0.1:4311',installation_root:'/synthetic',config_root:'/synthetic-config'}}),ensure:async()=>{starts++;return {ok:false,reason:'RUNTIME_UNAVAILABLE'}}};
 const server=new McpServer({name:'wb-test',version:'1'});registerMcpTools(server,facade,runtime,{granted:true,publish:async(_input,destination)=>{publishes++;return {...destination,data:{...destination.data,delivery:{status:'applied',clientId:'fixture-page'}}}}});
 const client=new Client({name:'wb-test-client',version:'1'}),[transport,peer]=InMemoryTransport.createLinkedPair();await server.connect(peer);await client.connect(transport);
 const call=async(name:string,args:Record<string,unknown>={})=>client.callTool({name,arguments:args});
 const ok=async(name:string,args:Record<string,unknown>={})=>{const result=await call(name,args);assert.ok(!result.isError,JSON.stringify(result));return result.structuredContent as any};
 const denied=async(name:string,args:Record<string,unknown>,code:string)=>{const result=await call(name,args);assert.equal(result.isError,true);assert.equal((result.content as any)[0].text,code);if(name==='wb_gui_present')assert.deepEqual((result.structuredContent as any).data.delivery,{status:'not_delivered',reason:code});else assert.equal(result.structuredContent,undefined)};
 return {root,config,a,b,portable,facade,yaml,metadata,workspace,registry,call,ok,denied,effects:()=>({starts,publishes}),close:async()=>{await client.close();await server.close();await rm(root,{recursive:true,force:true})}};
}

test('one MCP client selects current device-bound workspaces, rejects foreign refs, and discovers additions',async()=>{
 const f=await fixture();try{
  const listed=await f.ok('wb_gui_list_workspaces');assert.deepEqual(listed.data.items.map((w:any)=>w.workspaceId),['wb-a','wb-b']);
  const [a,b]=await Promise.all(['wb-a','wb-b'].map(async workspaceId=>(await f.ok('wb_gui_list_records',{workspaceId,collection:'artifacts'})).data.items[0]));
  const browser=new ObservationFacade({configRoot:f.config});assert.equal((await browser.listRecords('wb-a','artifacts')).data.items[0].recordKey,a.recordKey,'MCP destinations retain the browser record identity');
  for(const row of [a,b]){assert.equal((await f.ok('wb_gui_get_record',{workspaceId:row.workspaceId,recordKey:row.recordKey})).data.record.recordKey,row.recordKey)}
  const contents=await Promise.all([a,b].map(row=>f.ok('wb_gui_get_content',{workspaceId:row.workspaceId,contentRef:row.contentRef})));assert.match(contents[0].data.text,/A body$/);assert.match(contents[1].data.text,/B body$/);
  await f.denied('wb_gui_get_record',{workspaceId:'wb-b',recordKey:a.recordKey},'RECORD_UNAVAILABLE');
  for(const name of ['wb_gui_get_content','wb_gui_git','wb_gui_deep_link','wb_gui_present'])await f.denied(name,{workspaceId:'wb-b',contentRef:a.contentRef,...(name==='wb_gui_git'?{operation:'history'}:{}),...(name==='wb_gui_present'?{view:'overview',pageHandle:'a'.repeat(32)}:{})},'CONTENT_UNAVAILABLE');
  await f.denied('wb_gui_get_record',{workspaceId:'wb-a',recordKey:'f'.repeat(64)},'RECORD_UNAVAILABLE');await f.denied('wb_gui_get_content',{workspaceId:'wb-a',contentRef:'f'.repeat(32)},'CONTENT_UNAVAILABLE');
  await f.denied('wb_gui_list_records',{workspaceId:'wb-portable',collection:'notes'},'WORKSPACE_UNAVAILABLE');
  await f.denied('wb_gui_ensure_runtime',{},'RUNTIME_START_GRANT_REQUIRED');assert.deepEqual(f.effects(),{starts:0,publishes:0});
  const c=await f.workspace('wb-c','C');await f.registry({'wb-a':{workspace_root:f.a},'wb-b':{workspace_root:f.b},'wb-c':{workspace_root:c}});
  assert.deepEqual((await f.ok('wb_gui_list_workspaces')).data.items.map((w:any)=>w.workspaceId),['wb-a','wb-b','wb-c']);
  assert.equal((await f.ok('wb_gui_list_records',{workspaceId:'wb-c',collection:'artifacts'})).data.items.length,1);
  await f.ok('wb_gui_present',{workspaceId:'wb-c',view:'overview',pageHandle:'a'.repeat(32)});assert.deepEqual(f.effects(),{starts:0,publishes:1});
 }finally{await f.close()}
});

test('current registry and v4 metadata revoke old snapshots; valid rebinding invalidates old-root refs',async()=>{
 const f=await fixture();try{
  const a=(await f.ok('wb_gui_list_records',{workspaceId:'wb-a',collection:'artifacts'})).data.items[0];
  const rejected=async()=>{await f.denied('wb_gui_list_records',{workspaceId:'wb-a',collection:'artifacts'},'WORKSPACE_UNAVAILABLE');await f.denied('wb_gui_get_record',{workspaceId:'wb-a',recordKey:a.recordKey},'WORKSPACE_UNAVAILABLE');await f.denied('wb_gui_get_content',{workspaceId:'wb-a',contentRef:a.contentRef},'WORKSPACE_UNAVAILABLE');await f.denied('wb_gui_present',{workspaceId:'wb-a',view:'overview',pageHandle:'a'.repeat(32)},'WORKSPACE_UNAVAILABLE')};
  for(const bindings of [ {}, {'wb-a':{workspace_root:'relative'}}, {'wb-a':{workspace_root:f.b}}, {'wb-a':{workspace_root:f.a},'duplicate':{workspace_root:f.a}}, [] ]){await f.registry(bindings);await rejected()}
  await f.registry({'wb-a':{workspace_root:f.a}});
  for(const metadata of [{...f.metadata('wb-a'),metadata_version:3},f.metadata('wb-other'),{...f.metadata('wb-a'),workspace:{id:'wb-a',mode:'unsupported'}},{...f.metadata('wb-a'),source_repositories:null}]){await f.yaml(join(f.a,'.work-bundle/project.yaml'),metadata);await rejected()}
  await f.yaml(join(f.a,'.work-bundle/project.yaml'),f.metadata('wb-a'));
  const replacement=await f.workspace('wb-a','Replacement');await f.registry({'wb-a':{workspace_root:replacement}});
  await f.denied('wb_gui_get_record',{workspaceId:'wb-a',recordKey:a.recordKey},'RECORD_UNAVAILABLE');await f.denied('wb_gui_get_content',{workspaceId:'wb-a',contentRef:a.contentRef},'CONTENT_UNAVAILABLE');
  const current=(await f.ok('wb_gui_list_records',{workspaceId:'wb-a',collection:'artifacts'})).data.items[0];assert.notEqual(current.recordKey,a.recordKey);assert.notEqual(current.contentRef,a.contentRef);assert.match((await f.ok('wb_gui_get_content',{workspaceId:'wb-a',contentRef:current.contentRef})).data.text,/Replacement body$/);
  await writeFile(join(f.config,'registry/projects.yaml'),'device_bindings: [');await rejected();assert.equal(f.effects().publishes,0);
 }finally{await f.close()}
});

test('fresh MCP snapshots retain their own stores and roots across a concurrent registry refresh',async()=>{
 const f=await fixture();try{
  const before=await f.facade.snapshot(),ref=before.workspaces.find(w=>w.id==='wb-a')!.artifacts[0].contentRef!;
  const replacement=await f.workspace('wb-a','Replacement');await f.registry({'wb-a':{workspace_root:replacement}});
  const [current,another]=await Promise.all([f.facade.snapshot(),f.facade.snapshot()]);
  assert.equal(f.facade.reader.workspaceRoot('wb-a',before),f.a);assert.equal(f.facade.reader.workspaceRoot('wb-a',current),replacement);
  assert.match((await f.facade.reader.storeFor(before).get(ref)).text,/A body$/);
  const next=current.workspaces[0].artifacts[0].contentRef!;assert.match((await f.facade.reader.storeFor(another).get(next)).text,/Replacement body$/);
 }finally{await f.close()}
});

test('selected workspace projections stay scoped and keep independent content stores',async()=>{
 const f=await fixture();try{
  const [a,b]=await Promise.all([f.facade.snapshot('wb-a'),f.facade.snapshot('wb-b')]);
  assert.deepEqual(a.workspaces.map(w=>w.id),['wb-a']);assert.deepEqual(b.workspaces.map(w=>w.id),['wb-b']);
  assert.equal(f.facade.reader.workspaceRoot('wb-b',a),undefined);assert.equal(f.facade.reader.workspaceRoot('wb-a',b),undefined);
  const ref=a.workspaces[0].artifacts[0].contentRef!;
  assert.match((await f.facade.reader.storeFor(a).get(ref)).text,/A body$/);
  assert.equal(f.facade.reader.storeFor(b).location(ref),undefined);
  assert.deepEqual((await f.facade.snapshot()).workspaces.map(w=>w.id),['wb-a','wb-b']);
 }finally{await f.close()}
});

test('MCP exact selection admits bindings beyond the browser cap while listing stays paginated',async()=>{
 const f=await fixture();try{
  const bindings=Object.fromEntries(Array.from({length:100},(_,i)=>['unavailable-'+i,{workspace_root:'relative'}]));bindings['wb-a']={workspace_root:f.a};await f.registry(bindings);
  const listed=await f.ok('wb_gui_list_workspaces',{limit:2});assert.equal(listed.data.items.length,2);assert.ok(listed.data.nextCursor);
  assert.equal((await f.ok('wb_gui_list_records',{workspaceId:'wb-a',collection:'artifacts'})).data.items.length,1);
 }finally{await f.close()}
});

test('credential-only pages reject an old cursor after a valid same-ID rebind with identical projections',async()=>{
 const f=await fixture();try{
  const replacement=await f.workspace('wb-a','Replacement');
  const index={schema_version:1,workspace_id:'wb-a',generated_at:'2026-10-11T00:00:00Z',entries:['one','two'].map(id=>({id,severity:'low',operation:'read-only',credential_kind:'password_file'}))};
  for(const root of [f.a,replacement]){await rm(join(root,'.work-bundle/orchestration/spec/active/spec-one.spec.md'));await f.yaml(join(root,'.work-bundle/credential-index.yaml'),index)}
  const before=await f.facade.snapshot(),page=await f.ok('wb_gui_list_records',{workspaceId:'wb-a',collection:'credentials',limit:1});assert.ok(page.data.nextCursor);
  await f.registry({'wb-a':{workspace_root:replacement},'wb-b':{workspace_root:f.b}});
  const after=await f.facade.snapshot();const publicData=({revision:_revision,capturedAt:_capturedAt,...data}:typeof before)=>data;assert.deepEqual(publicData(after),publicData(before),'the root change is absent from public projections');
  await f.denied('wb_gui_list_records',{workspaceId:'wb-a',collection:'credentials',limit:1,cursor:page.data.nextCursor},'CURSOR_UNAVAILABLE');
 }finally{await f.close()}
});

test('workspace enumeration rejects an old cursor when unavailable bindings change with identical projections',async()=>{
 const f=await fixture();try{
  await f.registry({'wb-a':{workspace_root:join(f.root,'missing-A')},'wb-b':{workspace_root:join(f.root,'missing-B')}});
  const before=await f.facade.snapshot(),page=await f.ok('wb_gui_list_workspaces',{limit:1});assert.ok(page.data.nextCursor);assert.equal(page.data.items[0].state,'unavailable');
  await f.registry({'wb-a':{workspace_root:join(f.root,'another-missing-A')},'wb-b':{workspace_root:join(f.root,'missing-B')}});
  const after=await f.facade.snapshot();const publicData=({revision:_revision,capturedAt:_capturedAt,...data}:typeof before)=>data;assert.deepEqual(publicData(after),publicData(before),'missing root changes are absent from public projections');
  await f.denied('wb_gui_list_workspaces',{limit:1,cursor:page.data.nextCursor},'CURSOR_UNAVAILABLE');
 }finally{await f.close()}
});
