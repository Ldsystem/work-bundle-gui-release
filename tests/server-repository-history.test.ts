import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, mkdir, writeFile, readFile, rm, symlink, unlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { RepositoryService, repositoryItemKey, type RepositoryContext, type RepositoryServiceOptions } from '../server/repository.ts';
import type { RepositoryQuery } from '../shared/repository.ts';
import { stringify } from 'yaml';
import { createApp } from '../server/index.ts';
import { McpServer } from '@modelcontextprotocol/server';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { registerMcpTools } from '../server/mcp-tools.ts';
import { resolveTestToolkitRoot } from './fixtures.ts';
import { ContentStore } from '../server/safe-read.ts';
import { readRevision } from '../server/git.ts';

const git = (root:string,...args:string[]) => execFileSync('git',['-C',root,...args],{encoding:'utf8',env:{PATH:process.env.PATH,HOME:tmpdir(),GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();
async function fixture(options:RepositoryServiceOptions={},format:'sha1'|'sha256'='sha1') {
 const root=await realpath(await mkdtemp(join(tmpdir(),'wb-history-'))), member=join(root,'member');await mkdir(member);
 git(member,'init','-q','-b','main','--object-format='+format);git(member,'config','user.name','Synthetic');git(member,'config','user.email','synthetic@example.invalid');
 const context={workspaceId:'wb-history',workspaceRoot:root,toolkit:'unused',configRoot:'unused',catalog:{},members:[{id:'member',root:member,defaultBranch:'main',expectedCommonDir:git(member,'rev-parse','--path-format=absolute','--git-common-dir')}]} as RepositoryContext;
 const service=new RepositoryService(options);
 const read=(query:Record<string,unknown>)=>service.read({workspaceId:context.workspaceId,repositoryId:'member',...query} as RepositoryQuery,context);
 const commit=async(path:string,text:string|Buffer,subject='Synthetic')=>{await mkdir(join(member,path,'..'),{recursive:true});await writeFile(join(member,path),text);git(member,'add','--',path);git(member,'commit','-qm',subject);return git(member,'rev-parse','HEAD');};
 return {root,member,context,service,read,commit,clean:()=>rm(root,{recursive:true,force:true})};
}
test('untracked Java source is readable and committed Java revisions remain exact',async()=>{
 const f=await fixture();try{
  await f.commit('README.md','Synthetic repository');
  const path='src/ReportPreviewFilter.java',original='public class ReportPreviewFilter { String value; }\n';
  await mkdir(join(f.member,'src'));await writeFile(join(f.member,path),original);
  assert.ok(git(f.member,'status','--porcelain=v1','--',path).startsWith('??'));
  const store=new ContentStore(),ref=store.register(f.member,path,'project-file',path,'member');
  assert.ok(ref,'a regular untracked Java file can be registered');
  assert.equal((await store.get(ref)).text,original);
  git(f.member,'add','--',path);git(f.member,'commit','-qm','Java source');const commit=git(f.member,'rev-parse','HEAD');
  const changed='public class ReportPreviewFilter { String updated; }\n';await writeFile(join(f.member,path),changed);
  assert.equal((await store.get(ref)).text,changed);
  const revision=await readRevision(store.project(ref),commit);assert.equal(revision.state,'available');assert.equal(revision.text,original);
  const blob:any=await f.read({operation:'blob',commit,path});assert.equal(blob.state,'available');assert.equal(blob.data.text,original);
  await mkdir(join(f.member,'credentials'));await writeFile(join(f.member,'credentials/Private.java'),'SYNTHETIC_PROTECTED_CANARY');
  await symlink(join(f.member,path),join(f.member,'Linked.java'));await link(join(f.member,'credentials/Private.java'),join(f.member,'Alias.java'));
  for(const excluded of ['credentials/Private.java','Linked.java','Alias.java'])assert.equal(store.register(f.member,excluded,'project-file',excluded,'member'),undefined,excluded);
 }finally{await f.clean()}
});
test('bare Git stores are not checkouts and do not prevent inventory or selected history',async()=>{
 const f=await fixture({producer:async()=>undefined});try{
  const base=await f.commit('safe.txt','Base text','Base'),store=join(f.root,'store.git');
  git(f.root,'clone','--bare','--quiet',f.member,store);await rm(f.member,{recursive:true,force:true});
  git(store,'worktree','add','--quiet',f.member,'main');
  f.context.members[0].expectedCommonDir=store;
  const topic=join(f.root,'topic'),detached=join(f.root,'detached');
  git(f.member,'worktree','add','--quiet','-b','topic',topic);
  await writeFile(join(topic,'safe.txt'),'Topic text');git(topic,'add','safe.txt');
  git(topic,'-c','user.name=Synthetic','-c','user.email=synthetic@example.invalid','commit','-qm','Topic');
  const tip=git(topic,'rev-parse','HEAD');
  git(f.member,'branch','branch-only',tip);git(f.member,'worktree','add','--quiet','--detach',detached,tip);
  const inventory:any=await f.read({operation:'inventory'});
  assert.equal(inventory.state,'available');assert.equal(inventory.data.coverage.state,'complete');
  assert.deepEqual(inventory.data.counts.checkouts,{state:'known',value:3});
  assert.ok(inventory.data.items.flatMap((item:any)=>item.checkouts.items).every((checkout:any)=>checkout.path!==store));
  for(const ref of ['refs/heads/main','refs/heads/topic','refs/heads/branch-only',null]){
   const row=inventory.data.items.find((item:any)=>item.branch.value===ref)!;assert.ok(row);
   assert.equal(row.checkouts.coverage.state,'complete');
   if(ref==='refs/heads/branch-only')assert.equal(row.rowKind,'branch-only');
   else {assert.equal(row.checkouts.items.length,1);assert.equal(row.checkouts.items[0].presence.value,'present');assert.equal(row.status.state,'known')}
   const history:any=await f.read({operation:'log',itemKey:row.itemKey});
   assert.equal(history.state,'available',String(ref));assert.equal(history.data.coverage.state,'complete');
   assert.ok(history.data.commits.some((commit:any)=>commit.id===base));
   if(ref!=='refs/heads/main')assert.equal(history.data.commits[0].id,tip);
  }
  const content:any=await f.read({operation:'blob',commit:tip,path:'safe.txt'});
  assert.equal(content.state,'available');assert.equal(content.data.text,'Topic text');
 }finally{await f.clean()}
});
test('safe deleted historical text is exact and protected/hostile reads never run helpers',async()=>{
 const calls:string[][]=[];const f=await fixture({producer:async()=>{throw new Error('attribution must remain deferred')},git:{spawn:(command,args,options)=>{calls.push([...args]);return spawn(command,[...args],options)}}});
 try {
  const first=await f.commit('safe.txt','old 🌱\n');await unlink(join(f.member,'safe.txt'));git(f.member,'add','-u');git(f.member,'commit','-qm','Delete');const deletion=git(f.member,'rev-parse','HEAD');
  const marker=join(f.root,'HELPER_MARKER'),helper=join(f.root,'helper.sh');await writeFile(helper,'#!/bin/sh\nprintf invoked >> '+marker+'\n');
  git(f.member,'config','core.fsmonitor','sh '+helper);git(f.member,'config','diff.external','sh '+helper);git(f.member,'config','diff.hostile.textconv','sh '+helper);git(f.member,'config','filter.hostile.smudge','sh '+helper);git(f.member,'config','credential.helper','!sh '+helper);await writeFile(join(f.member,'.gitattributes'),'*.txt diff=hostile filter=hostile\n');
  const before=await readFile(join(f.member,'.git/index'));
  const blob:any=await f.read({operation:'blob',commit:first,path:'safe.txt',maxChars:5});assert.equal(blob.state,'available');assert.equal(blob.data.text,'old \ud83c');assert.equal(blob.data.nextOffset,5);
  assert.equal((await f.read({operation:'blob',commit:deletion,path:'safe.txt'})).state,'unavailable');
  const detail:any=await f.read({operation:'commit',commit:deletion});assert.deepEqual(detail.data.changes.items,[{path:'safe.txt',status:'D'}]);
  const start=calls.length;assert.equal((await f.read({operation:'blob',commit:first,path:'credentials/private.txt'})).state,'unavailable');assert.equal(calls.length,start,'deny protected selector before any Git child');
  await assert.rejects(()=>readFile(marker),{code:'ENOENT'});assert.deepEqual(await readFile(join(f.member,'.git/index')),before);assert.ok(calls.every(args=>!args.includes('status')),'history does not load status');
 } finally {await f.clean()}
});
test('a hardlinked current counterpart blocks historical blob bodies while safe deletion remains eligible',async()=>{
 let bodyReads=0;const f=await fixture({git:{spawn:(command,args,options)=>{if(args.includes('cat-file')&&args.includes('blob'))bodyReads++;return spawn(command,[...args],options)}}});
 try{
  const commit=await f.commit('safe.txt','Historical safe text');await unlink(join(f.member,'safe.txt'));await mkdir(join(f.member,'credentials'));await writeFile(join(f.member,'credentials/synthetic.txt'),'SYNTHETIC_PROTECTED_FIXTURE');await link(join(f.member,'credentials/synthetic.txt'),join(f.member,'safe.txt'));
  const denied=await f.read({operation:'blob',commit,path:'safe.txt'});assert.equal(denied.state,'unavailable');assert.equal(denied.reason,'CONTENT_EXCLUDED');assert.equal(bodyReads,0,'current hardlink refusal precedes Git blob body access');
  await unlink(join(f.member,'safe.txt'));const deleted=await f.read({operation:'blob',commit,path:'safe.txt'});assert.equal(deleted.state,'available');assert.ok((deleted.data as any).text==='Historical safe text');assert.equal(bodyReads,1);
 }finally{await f.clean()}
});
test('topological pages retain captured roots beyond 100 commits and reject substituted or unreachable cursors',async()=>{
 const f=await fixture();try{
  const first=await f.commit('safe.txt','base');const tree=git(f.member,'rev-parse','HEAD^{tree}'),ids=[first];
  for(let i=1;i<125;i++)ids.push(git(f.member,'commit-tree',tree,'-p',ids[i-1],'-m','Linear '+i));
  const side=git(f.member,'commit-tree',tree,'-p',ids[20],'-m','Side'),merge=git(f.member,'commit-tree',tree,'-p',ids[124],'-p',side,'-m','Merge');git(f.member,'update-ref','refs/heads/main',merge);
  const itemKey=repositoryItemKey(f.context,'member','refs/heads/main'),initial:any=await f.read({operation:'log',itemKey});assert.equal(initial.data.commits.length,50);assert.deepEqual(initial.data.commits[0].parents,[ids[124],side]);assert.ok(initial.data.nextCursor);
  const newer=git(f.member,'commit-tree',tree,'-p',merge,'-m','After capture');git(f.member,'update-ref','refs/heads/main',newer);
  const all=[...initial.data.commits];let cursor=initial.data.nextCursor;
  assert.equal((await f.read({operation:'log',itemKey,limit:49,cursor})).reason,'CURSOR_UNAVAILABLE');
  assert.equal((await f.read({operation:'tree',commit:merge,cursor})).reason,'CURSOR_UNAVAILABLE');
  assert.equal((await f.read({operation:'log',itemKey:'a'.repeat(64),cursor})).reason,'CURSOR_UNAVAILABLE');
  while(cursor){const page:any=await f.read({operation:'log',itemKey,cursor});assert.equal(page.state,'available');assert.deepEqual(page.data.tips,[merge]);assert.ok(page.data.commits.length<=50);all.push(...page.data.commits);cursor=page.data.nextCursor}
  assert.equal(all.length,127);assert.equal(new Set(all.map(c=>c.id)).size,127);assert.ok(!all.some(c=>c.id===newer));
  const position=new Map<string,number>(all.map((c,index)=>[c.id,index]));for(const commit of all)for(const parent of commit.parents)assert.ok(position.get(parent)!>position.get(commit.id)!,'parents follow children');
  const orphan=git(f.member,'commit-tree',tree,'-m','Independent');git(f.member,'update-ref','refs/heads/main',orphan);
  assert.equal((await f.read({operation:'log',itemKey,cursor:initial.data.nextCursor})).state,'unavailable');
  assert.equal((await f.read({operation:'blob',commit:merge,path:'safe.txt'})).state,'unavailable');
 }finally{await f.clean()}
});
test('root and merge changes use first parent, trees expand direct children, and detached ancestry is fresh',async()=>{
 const f=await fixture();try{
  const first=await f.commit('dir/one.ts','one'),tree=git(f.member,'rev-parse','HEAD^{tree}');
  const root:any=await f.read({operation:'commit',commit:first});assert.deepEqual(root.data.parents,[]);assert.deepEqual(root.data.changes.items,[{path:'dir/one.ts',status:'A'}]);
  git(f.member,'checkout','-q','-b','side');const side=await f.commit('side.txt','side');git(f.member,'checkout','-q','main');const main=await f.commit('main.txt','main');git(f.member,'merge','--no-ff','-qm','Merge','side');const merge=git(f.member,'rev-parse','HEAD');
  const detail:any=await f.read({operation:'commit',commit:merge});assert.deepEqual(detail.data.parents,[main,side]);assert.deepEqual(detail.data.changes.items,[{path:'side.txt',status:'A'}]);
  const listing:any=await f.read({operation:'tree',commit:merge});assert.deepEqual(listing.data.entries.items,[{path:'dir',kind:'tree'},{path:'main.txt',kind:'regular-file'},{path:'side.txt',kind:'regular-file'}]);
  const directory:any=await f.read({operation:'tree',commit:merge,directory:'dir'});assert.deepEqual(directory.data.entries.items,[{path:'dir/one.ts',kind:'regular-file'}]);
  const orphan=git(f.member,'commit-tree',tree,'-m','Detached base'),tip=git(f.member,'commit-tree',tree,'-p',orphan,'-m','Detached tip');git(f.member,'checkout','-q','--detach',tip);
  assert.equal((await f.read({operation:'blob',commit:orphan,path:'dir/one.ts'})).state,'available');
  const gitDir=git(f.member,'rev-parse','--absolute-git-dir'),checkoutKey=repositoryItemKey(f.context,'member',[f.member,gitDir]),itemKey=repositoryItemKey(f.context,'member',[checkoutKey]);
  const detached:any=await f.read({operation:'log',itemKey,limit:1});assert.equal(detached.data.commits[0].id,tip);assert.ok(detached.data.tips.includes(tip));
  git(f.member,'checkout','-q','main');assert.equal((await f.read({operation:'blob',commit:orphan,path:'dir/one.ts'})).state,'unavailable');
  assert.equal((await f.read({operation:'log',itemKey,limit:1,cursor:detached.data.nextCursor})).state,'unavailable');
 }finally{await f.clean()}
});
test('historical modes, UTF-8, size, current links and managed note sensitivity are freshly guarded',async()=>{
 const f=await fixture();try{
  const note='.work-bundle/knowledge/notes/topic.md';
  await f.commit('safe.txt','allowed');await f.commit('dir/file.ts','old');
  await f.commit('docs/notes/readme.md','Ordinary Markdown needs no note metadata');
  await f.commit('invalid.txt',Buffer.from([0xc3,0x28]));await f.commit('binary.txt',Buffer.from([65,0,66]));await f.commit('big.txt',Buffer.alloc(2*1024*1024+1,65));
  await f.commit(note,'---\nsensitivity: confidential\n---\nSYNTHETIC_NOTE_BODY');const confidential=git(f.member,'rev-parse','HEAD');
  await f.commit(note,'---\nsensitivity: normal\n---\nAllowed');const publicNote=git(f.member,'rev-parse','HEAD');
  await mkdir(join(f.member,'credentials'));await writeFile(join(f.member,'credentials','hidden.txt'),'CANARY');await writeFile(join(f.member,'private.key'),'CANARY');await symlink('safe.txt',join(f.member,'link.txt'));git(f.member,'add','.');git(f.member,'update-index','--add','--cacheinfo','160000,'+publicNote+',submodule.txt');git(f.member,'commit','-qm','Modes');const modes=git(f.member,'rev-parse','HEAD');
  for(const path of ['invalid.txt','binary.txt','big.txt','link.txt','submodule.txt','link.txt/child.txt'])assert.equal((await f.read({operation:'blob',commit:modes,path})).state,'unavailable',path);
  const listing:any=await f.read({operation:'tree',commit:modes});assert.ok(!JSON.stringify(listing).includes('credentials'));assert.ok(!JSON.stringify(listing).includes('private.key'));assert.ok(listing.data.entries.items.some((e:any)=>e.path==='link.txt'&&e.kind==='unavailable'));
  assert.equal((await f.read({operation:'blob',commit:modes,path:'docs/notes/readme.md'})).state,'available');
  assert.equal((await f.read({operation:'blob',commit:confidential,path:note})).state,'unavailable');assert.equal((await f.read({operation:'blob',commit:publicNote,path:note})).state,'available');
  await writeFile(join(f.member,note),'---\nsensitivity: confidential\n---\nCURRENT_SECRET');assert.equal((await f.read({operation:'blob',commit:publicNote,path:note})).state,'unavailable');
  await writeFile(join(f.member,note),'---\nsensitivity: [malformed]\n---\n');assert.equal((await f.read({operation:'blob',commit:publicNote,path:note})).state,'unavailable');
  await rm(join(f.member,'dir'),{recursive:true});await symlink(f.root,join(f.member,'dir'));assert.equal((await f.read({operation:'blob',commit:modes,path:'dir/file.ts'})).state,'unavailable');
  f.context.members[0].expectedCommonDir=join(f.root,'substitution');assert.equal((await f.read({operation:'blob',commit:modes,path:'safe.txt'})).reason,'REPOSITORY_IDENTITY_MISMATCH');
 }finally{await f.clean()}
});
test('HTTP and MCP open the same exact historical content and re-admit replaced bindings and workspace grants',async()=>{
 const f=await fixture();const config=join(f.root,'config');
 const producerDetails:string[]=[],gitReads:string[][]=[];
 const yaml=async(path:string,data:unknown)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,stringify(data))};
 let app:ReturnType<typeof createApp>|undefined,client:Client|undefined,server:McpServer|undefined;
 try{
  const toolkit=await resolveTestToolkitRoot();
  const commit=await f.commit('deleted.txt','historical');await unlink(join(f.member,'deleted.txt'));git(f.member,'add','-u');git(f.member,'commit','-qm','Delete');
  await yaml(join(f.root,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'wb-history',slug:'History',mode:'multi-repository'},source_repositories:[{id:'member',default_branch:'main',workspace_binding:{type:'member',name:'member'}}]});
  await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:toolkit,project_registry:'$work_bundle_config_root/registry/projects.yaml'});
  const registry=(common:string)=>({projects:[],device_bindings:{'wb-history':{workspace_root:f.root,repositories:{member:{project_root:f.member,git_common_dir:common}}}}});
  await yaml(join(config,'registry/projects.yaml'),registry(f.context.members[0].expectedCommonDir!));
  app=createApp({configRoot:config,statePath:join(f.root,'synthetic.sqlite'),presentationStateRoot:join(f.root,'synthetic-runtime'),allowedWorkspaceIds:['wb-history'],ttlMs:0,repository:{producer:async(_context,detail)=>{producerDetails.push(detail);return undefined},git:{spawn:(command,args,options)=>{gitReads.push([...args]);return spawn(command,[...args],options)}}}});
  await new Promise<void>(done=>app!.server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+(app.server.address() as {port:number}).port;
  app.auth.create('synthetic','synthetic-password');const headers={Cookie:'wb_session='+app.auth.login('synthetic','synthetic-password')};
  server=new McpServer({name:'history-test',version:'1'});registerMcpTools(server,app.facade,{discover:async()=>({ok:false,reason:'RUNTIME_UNAVAILABLE'}),ensure:async()=>({ok:false,reason:'RUNTIME_UNAVAILABLE'})});
  client=new Client({name:'history-test',version:'1'});const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(b);await client.connect(a);
  const query={operation:'blob',workspaceId:'wb-history',repositoryId:'member',commit,path:'deleted.txt',maxChars:4};
  const request=async(q:Record<string,unknown>)=>fetch(origin+'/api/repository?'+new URLSearchParams(Object.entries(q).map(([k,v])=>[k,String(v)])),{headers});
  const withoutObservationTime=({observedAt,...value}:any)=>{assert.ok(Number.isFinite(Date.parse(observedAt)),'each read retains its own observation time');return value};
  const paired=async(q:Record<string,unknown>,payload:(data:any)=>unknown=data=>data)=>{
   const response=await request(q),http=await response.json(),mcp=await client!.callTool({name:'wb_gui_repository',arguments:q}),observation=mcp.structuredContent as any;
   assert.equal(response.status,200);assert.equal(mcp.isError,undefined);assert.equal(http.state,'available');assert.equal(observation.state,'available');
   assert.equal(observation.provenance.workspaceId,'wb-history');assert.equal(observation.provenance.source,'live-local-repository');
   assert.deepEqual(withoutObservationTime(observation.provenance),withoutObservationTime(http.provenance));assert.deepEqual(payload(observation.data),payload(http.data));return observation.data;
  };
  const scope={workspaceId:'wb-history',repositoryId:'member'},tip=git(f.member,'rev-parse','HEAD');
  const summary=await paired({operation:'summary',workspaceId:scope.workspaceId},data=>({...data,items:data.items.map(withoutObservationTime)}));
  assert.deepEqual(summary.items.map((item:any)=>item.repositoryId),['member']);assert.deepEqual(summary.items[0].member.value.tip,{state:'known',value:tip});assert.deepEqual(producerDetails,[],'workspace summary never requests toolkit attribution');
  const inventory=await paired({operation:'inventory',...scope},withoutObservationTime);
  assert.equal(inventory.repositoryId,'member');assert.equal(inventory.detail,'summary');assert.deepEqual(producerDetails,['summary','summary'],'default inventory leaves owner detail deferred');
  assert.ok(gitReads.every(args=>!args.some(arg=>['log','diff-tree','ls-tree','cat-file'].includes(arg))),'summary and inventory do not open commit history, trees or blob bodies');
  const item=inventory.items.find((item:any)=>item.branch.state==='known'&&item.branch.value==='refs/heads/main');assert.ok(item,'inventory issues the selected branch key');
  const log=await paired({operation:'log',...scope,itemKey:item.itemKey});
  assert.deepEqual(log.tips,[tip]);assert.deepEqual(log.commits.map((entry:any)=>entry.id),[tip,commit]);assert.equal(log.nextCursor,null);assert.ok(gitReads.some(args=>args.includes('log')),'explicit log selection opens history');assert.deepEqual(producerDetails,['summary','summary']);
  const http=await (await request(query)).json(),mcp=await client.callTool({name:'wb_gui_repository',arguments:query});assert.equal(http.state,'available');assert.equal(http.data.text,'hist');assert.deepEqual((mcp.structuredContent as any).data,http.data);
  const offset={...query,offset:4};assert.equal((await (await request(offset)).json()).data.text,'oric');
  for(const operation of ['commit','tree']){const q={operation,workspaceId:'wb-history',repositoryId:'member',commit};assert.equal((await (await request(q)).json()).state,'available');assert.equal((await client.callTool({name:'wb_gui_repository',arguments:q})).isError,undefined)}
  const excluded={...query,path:'credentials/hidden.txt'};assert.equal((await (await request(excluded)).json()).state,'unavailable');assert.equal(((await client.callTool({name:'wb_gui_repository',arguments:excluded})).structuredContent as any)?.state,'unavailable');
  assert.equal((await request({...query,workspaceId:'wb-other'})).status,404);assert.equal((await client.callTool({name:'wb_gui_repository',arguments:{...query,workspaceId:'wb-other'}})).isError,true);
  await yaml(join(config,'registry/projects.yaml'),registry(join(f.root,'substitution')));
  assert.equal((await (await request(offset)).json()).state,'unavailable');assert.equal(((await client.callTool({name:'wb_gui_repository',arguments:offset})).structuredContent as any)?.state,'unavailable');
 }finally{await client?.close();await server?.close();await app?.close();await f.clean()}
});
test('historical children are killed on abort, timeout and byte limits with closed outward errors',async()=>{
 for(const mode of ['abort','timeout','output'] as const){
  const controller=new AbortController();let killed=false,started=false;
  const f=await fixture({git:{timeoutMs:250,spawn:(command,args,options)=>{
   if(args.includes('cat-file')&&args.includes('blob')){
    started=true;const child=spawn(process.execPath,['-e',mode==='output'?'process.stdout.write(Buffer.alloc(2*1024*1024+1,65));setInterval(()=>{},1000)':'process.stderr.write("SYNTHETIC_STDERR_CANARY");setInterval(()=>{},1000)'],options);const kill=child.kill.bind(child);child.kill=((...args:Parameters<typeof child.kill>)=>{killed=true;return kill(...args)}) as typeof child.kill;
    if(mode==='abort')setTimeout(()=>controller.abort(),10);return child;
   }
   return spawn(command,[...args],options);
  }}});
  try{const commit=await f.commit('safe.txt','safe');const response=await f.service.read({operation:'blob',workspaceId:'wb-history',repositoryId:'member',commit,path:'safe.txt'},f.context,controller.signal);assert.ok(started);assert.ok(killed);assert.equal(response.reason,mode==='abort'?'REPOSITORY_READ_CANCELLED':'REPOSITORY_READ_LIMIT');assert.ok(!JSON.stringify(response).includes('SYNTHETIC_STDERR_CANARY'));}
  finally{await f.clean()}
 }
});
test('confidential historical managed notes stop the Git child at their metadata boundary',async()=>{
 const header='---\nsensitivity: confidential\n---\n';let marker='';
 const f=await fixture({git:{spawn:(command,args,options)=>{
  if(args.includes('cat-file')&&args.includes('blob'))return spawn(process.execPath,['-e','const fs=require("node:fs");process.stdout.write('+JSON.stringify(header)+');setTimeout(()=>{fs.writeFileSync('+JSON.stringify(marker)+',"body-read");process.stdout.end("CONFIDENTIAL_BODY");},150)'],options);
  return spawn(command,[...args],options);
 }}});
 try{marker=join(f.root,'BODY_MARKER');const path='.work-bundle/knowledge/notes/topic.md',commit=await f.commit(path,header+'CONFIDENTIAL_BODY');await unlink(join(f.member,path));git(f.member,'add','-u');git(f.member,'commit','-qm','Delete note');assert.equal((await f.read({operation:'blob',commit,path})).state,'unavailable');await assert.rejects(()=>readFile(marker),{code:'ENOENT'});}
 finally{await f.clean()}
});
test('changed-file and direct-tree metadata pages cover every safe entry with immutable query bounds',async()=>{
 const f=await fixture();try{
  const base=await f.commit('base.txt','base'),names=Array.from({length:130},(_,i)=>'files/file-'+String(i).padStart(3,'0')+'.txt');
  await mkdir(join(f.member,'files'));await Promise.all(names.map(name=>writeFile(join(f.member,name),name)));git(f.member,'add','.');git(f.member,'commit','-qm','Many files');const commit=git(f.member,'rev-parse','HEAD');
  const changed:string[]=[],children:string[]=[];let cursor:string|undefined;
  do{const page:any=await f.read({operation:'commit',commit,limit:100,...(cursor?{cursor}:{})});assert.ok(page.data.changes.items.length<=100);changed.push(...page.data.changes.items.map((e:any)=>e.path));cursor=page.data.nextCursor??undefined;if(cursor)assert.equal((await f.read({operation:'commit',commit:base,limit:100,cursor})).reason,'CURSOR_UNAVAILABLE');}while(cursor);
  do{const page:any=await f.read({operation:'tree',commit,directory:'files',limit:100,...(cursor?{cursor}:{})});assert.ok(page.data.entries.items.length<=100);children.push(...page.data.entries.items.map((e:any)=>e.path));cursor=page.data.nextCursor??undefined;if(cursor)assert.equal((await f.read({operation:'tree',commit,limit:100,cursor})).reason,'CURSOR_UNAVAILABLE');}while(cursor);
  assert.deepEqual(changed,names);assert.deepEqual(children,names);
 }finally{await f.clean()}
});
test('empty and SHA-256 repositories retain explicit history state and exact UTF-8 BOM text',async()=>{
 const empty=await fixture();try{const itemKey=repositoryItemKey(empty.context,'member','refs/heads/main'),history:any=await empty.read({operation:'log',itemKey});assert.equal(history.state,'available');assert.deepEqual(history.data.commits,[]);assert.equal(history.data.coverage.state,'complete');}finally{await empty.clean()}
 const f=await fixture({},'sha256');try{const value='\ufeffUTF-8 🌱',commit=await f.commit('bom.txt',value);assert.equal(commit.length,64);const blob:any=await f.read({operation:'blob',commit,path:'bom.txt'});assert.equal(blob.data.text,value);assert.equal((await f.read({operation:'commit',commit})).state,'available');assert.equal((await f.read({operation:'blob',commit:commit.slice(0,40),path:'bom.txt'})).state,'unavailable');}finally{await f.clean()}
});
test('replace refs and hostile promisor transport cannot rewrite content or run a missing-object helper',async()=>{
 const f=await fixture();try{
  const original=await f.commit('safe.txt','original'),replacement=await f.commit('safe.txt','replacement');git(f.member,'replace',original,replacement);
  assert.equal(((await f.read({operation:'blob',commit:original,path:'safe.txt'})).data as any).text,'original');
  git(f.member,'replace','-d',original);
  const missing=await f.commit('missing.txt','missing content'),blob=git(f.member,'rev-parse',missing+':missing.txt'),marker=join(f.root,'NETWORK_MARKER'),helper=join(f.root,'helper.sh');await writeFile(helper,'#!/bin/sh\nprintf invoked >> '+marker+'\n');
  git(f.member,'config','remote.origin.url','ext::sh '+helper);git(f.member,'config','remote.origin.promisor','true');git(f.member,'config','remote.origin.partialclonefilter','blob:none');git(f.member,'config','extensions.partialClone','origin');git(f.member,'config','protocol.ext.allow','always');
  await rm(join(f.member,'.git/objects',blob.slice(0,2),blob.slice(2)));
  const response=await f.read({operation:'blob',commit:missing,path:'missing.txt'});assert.equal(response.state,'unavailable');await assert.rejects(()=>readFile(marker),{code:'ENOENT'});assert.ok(!JSON.stringify(response).includes('ext::'));
 }finally{await f.clean()}
});
test('a failed fresh detached HEAD read never falls back to the worktree administrative tip',async()=>{
 let failHead=false;
 const f=await fixture({git:{spawn:(command,args,options)=>failHead&&args.includes('HEAD^{commit}')?spawn(process.execPath,['-e','process.exit(1)'],options):spawn(command,[...args],options)}});
 try{await f.commit('safe.txt','safe');const tree=git(f.member,'rev-parse','HEAD^{tree}'),base=git(f.member,'commit-tree',tree,'-m','Detached base'),tip=git(f.member,'commit-tree',tree,'-p',base,'-m','Detached tip');git(f.member,'checkout','-q','--detach',tip);failHead=true;assert.equal((await f.read({operation:'blob',commit:base,path:'safe.txt'})).state,'unavailable');}
 finally{await f.clean()}
});
