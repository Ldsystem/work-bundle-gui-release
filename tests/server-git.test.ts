import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm, symlink, unlink, chmod, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readHistory, readRevision, readDiff } from '../server/git.ts';
import { ContentStore } from '../server/safe-read.ts';
const exec=promisify(execFile);
test('exact member-labelled history/revisions/diff stay read-only and never follow a protected rename or historical symlink',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-git-'));
 const git=async(...args:string[])=>(await exec('git',['--no-optional-locks','-C',root,...args],{env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_AUTHOR_DATE:'2026-10-01T01:00:00Z',GIT_COMMITTER_DATE:'2026-10-01T01:00:00Z'}})).stdout.trim();
 try{await git('init','-q');await git('config','user.name','Synthetic Fixture');await git('config','user.email','synthetic@example.invalid');await writeFile(join(root,'source.ts'),'export const n=1;\n');await git('add','source.ts');await git('commit','-qm','one');const one=await git('rev-parse','HEAD');await writeFile(join(root,'source.ts'),'export const n=2;\n');await git('add','source.ts');await git('commit','-qm','two');const two=await git('rev-parse','HEAD');
  await mkdir(join(root,'credentials'));await writeFile(join(root,'credentials/private.md'),'SYNTHETIC_HISTORY_CANARY');await symlink('credentials/private.md',join(root,'formerly-link.ts'));await git('add','credentials/private.md','formerly-link.ts');await git('commit','-qm','synthetic protected fixture');const secret=await git('rev-parse','HEAD');
  await git('mv','credentials/private.md','renamed.ts');await unlink(join(root,'formerly-link.ts'));await writeFile(join(root,'formerly-link.ts'),'public current file');await git('add','formerly-link.ts','renamed.ts');await git('commit','-qm','rename');
  const beforeIndex=await readFile(join(root,'.git/index')),beforeSource=await readFile(join(root,'source.ts'));const file={root,path:'source.ts',repositoryId:'member-one'};
  const history=await readHistory(file);assert.equal(history.state,'available');assert.equal(history.repositoryId,'member-one');assert.deepEqual(history.commits.map(c=>c.id),[two,one]);
  assert.deepEqual(await readRevision(file,one),{state:'available',repositoryId:'member-one',path:'source.ts',commit:one,text:'export const n=1;\n'});
  const diff=await readDiff(file,one,two);assert.equal(diff.original,'export const n=1;\n');assert.equal(diff.modified,'export const n=2;\n');assert.equal(diff.from,one);assert.equal(diff.to,two);
  assert.equal((await readRevision(file,'HEAD')).state,'unavailable');assert.equal((await readRevision({...file,path:'formerly-link.ts'},secret)).state,'unavailable');
  const renamed={...file,path:'renamed.ts'};assert.equal((await readRevision(renamed,secret)).state,'unavailable');assert.ok(!(await readHistory(renamed)).commits.some(c=>c.id===secret),'history does not follow rename to credentials');
  assert.equal((await readDiff(renamed,secret,two)).state,'unavailable');assert.deepEqual(await readFile(join(root,'.git/index')),beforeIndex);assert.deepEqual(await readFile(join(root,'source.ts')),beforeSource);
  const store=new ContentStore();const ref=store.register(root,'source.ts','project-file','Source','member-one')!;assert.deepEqual(store.project(ref),file);assert.equal((await store.get(ref)).historyAvailable,true);assert.throws(()=>store.project('unregistered'));
 }finally{await rm(root,{recursive:true,force:true})}
});
test('excluded historical paths fail before any Git process/content read',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-git-spy-'));const oldPath=process.env.PATH;try{
  const marker=join(root,'invoked');const executable=join(root,'git');await writeFile(executable,'#!/bin/sh\nprintf invoked >> "'+marker+'"\n');await chmod(executable,0o755);process.env.PATH=root;
  for(const path of ['credentials/credentials.yaml','.work-bundle/runtime/canary.ts','../outside.ts','.git/config.json']){
   const file={root,path,repositoryId:'synthetic-member'};assert.equal((await readHistory(file)).state,'unavailable');assert.equal((await readRevision(file,'a'.repeat(40))).state,'unavailable');assert.equal((await readDiff(file,'a'.repeat(40),'b'.repeat(40))).state,'unavailable');
   const store=new ContentStore();assert.equal(store.register(root,path,'project-file','Synthetic','synthetic-member'),undefined);
  }
  await assert.rejects(()=>stat(marker),{code:'ENOENT'},'no Git invocation before protected-path denial');
 }finally{process.env.PATH=oldPath;await rm(root,{recursive:true,force:true})}
});

import { SnapshotReader } from '../server/registry.ts';
import { stringify } from 'yaml';
test('Git environment redirection cannot change exact member identity and real managed worktrees stay readable',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-git-env-'));const source=join(root,'source'),other=join(root,'other'),worktree=join(root,'worktree'),config=join(root,'config');
 const keys=['GIT_DIR','GIT_WORK_TREE','GIT_COMMON_DIR','GIT_INDEX_FILE','GIT_CONFIG_COUNT','GIT_CONFIG_KEY_0','GIT_CONFIG_VALUE_0'];const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const git=async(repo:string,...args:string[])=>{const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')));return (await exec('git',['--no-optional-locks','-C',repo,...args],{env:{...env,GIT_OPTIONAL_LOCKS:'0'}})).stdout.trim()};
 const write=async(path:string,data:unknown)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,stringify(data))};
 try{
  for(const [repo,text] of [[source,'export const scope="SOURCE";\n'],[other,'export const scope="OTHER_SYNTHETIC";\n']]){await mkdir(repo);await writeFile(join(repo,'source.ts'),text);await git(repo,'init','-q');await git(repo,'config','user.name','Synthetic Fixture');await git(repo,'config','user.email','synthetic@example.invalid');await git(repo,'add','source.ts');await git(repo,'commit','-qm','Synthetic fixture')}
  const expected=await git(source,'rev-parse','HEAD');const otherHead=await git(other,'rev-parse','HEAD');assert.notEqual(expected,otherHead);
  await git(source,'worktree','add','-q','-b','synthetic-worktree',worktree);
  await write(join(source,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'source-workspace',slug:'Source',mode:'single-repository'},source_repositories:[{id:'source-member',workspace_binding:{type:'root'}}]});
  await write(join(worktree,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'worktree-workspace',slug:'Worktree',mode:'single-repository'},source_repositories:[{id:'worktree-member',workspace_binding:{type:'root'}}]});
  const nested=join(source,'nested');await write(join(nested,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id:'nested-workspace',slug:'Nested',mode:'single-repository'},source_repositories:[{id:'nested-member',workspace_binding:{type:'root'}}]});
  await write(join(config,'bootstrap.yaml'),{work_bundle_root:resolve('../work-bundle-main'),project_registry:'$work_bundle_config_root/registry/projects.yaml'});
  await write(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{'source-workspace':{workspace_root:source,repositories:{'source-member':{project_root:source}}},'worktree-workspace':{workspace_root:worktree,repositories:{'worktree-member':{project_root:worktree}}},'nested-workspace':{workspace_root:nested,repositories:{'nested-member':{project_root:nested}}}}});
  Object.assign(process.env,{GIT_DIR:join(other,'.git'),GIT_WORK_TREE:other,GIT_COMMON_DIR:join(other,'.git'),GIT_INDEX_FILE:join(other,'.git/index'),GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.worktree',GIT_CONFIG_VALUE_0:other});
  const snapshot=await new SnapshotReader({configRoot:config,ttlMs:0}).snapshot();const observed=snapshot.workspaces.find(w=>w.id==='source-workspace')!.repositories[0];assert.equal(observed.head,expected,'reported HEAD belongs to bound member despite inherited redirection');assert.equal(observed.available,true);
  for(const [repo,id] of [[source,'source-member'],[worktree,'worktree-member']]){const file={root:repo,path:'source.ts',repositoryId:id};const history=await readHistory(file);assert.equal(history.state,'available');assert.equal(history.repositoryId,id);assert.equal(history.commits[0].id,expected);assert.equal((await readRevision(file,expected)).text,'export const scope="SOURCE";\n');}
  const managed=snapshot.workspaces.find(w=>w.id==='worktree-workspace')!.repositories[0];assert.equal(managed.available,true);assert.equal(managed.head,expected,'own Git worktree common directory is still discovered');
  const mismatched=snapshot.workspaces.find(w=>w.id==='nested-workspace')!.repositories[0];assert.equal(mismatched.available,false,'a parent repository cannot stand in for a bound member root');assert.equal(mismatched.head,undefined);
 }finally{for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key]}await rm(root,{recursive:true,force:true})}
});
