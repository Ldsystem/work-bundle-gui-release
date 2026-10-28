import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Rule} from '../shared/contracts.ts';
import {markDuplicateRules} from '../server/indexes.ts';
const rule=(id:string,scope:Rule['scope'],workspaceId?:string):Rule=>({id,scope,workspaceId,path:scope+'/'+(workspaceId??'shared')+'/'+id+'.md',status:null,appliesWhen:[],metadata:{},diagnostics:[]});
const duplicate='Duplicate rule identity across visible scopes';
test('same local identity in separate workspaces is not a rule collision',()=>{
 const marked=markDuplicateRules([rule('local','workspace','wb-a'),rule('local','workspace','wb-b')]);
 assert.deepEqual(marked.map(r=>r.diagnostics),[[],[]]);
});
test('shared collisions warn only the affected workspace and shared rule',()=>{
 const marked=markDuplicateRules([rule('same','toolkit'),rule('same','workspace','wb-a'),rule('other','workspace','wb-b')]);
 assert.deepEqual(marked.map(r=>r.diagnostics),[[duplicate],[duplicate],[]]);
 assert.deepEqual(markDuplicateRules(marked),marked,'dashboard aggregation must not append the same warning again');
});
test('shared scopes and duplicates within one workspace still collide',()=>{
 const marked=markDuplicateRules([rule('shared','toolkit'),rule('shared','global'),rule('local','workspace','wb-a'),rule('local','workspace','wb-a'),rule('local','workspace','wb-b')]);
 assert.deepEqual(marked.map(r=>r.diagnostics),[[duplicate],[duplicate],[duplicate],[duplicate],[]]);
});

import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {stringify} from 'yaml';
import {SnapshotReader} from '../server/registry.ts';
import {resolveTestToolkitRoot} from './fixtures.ts';
test('SnapshotReader dashboard aggregation preserves each workspace collision domain',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wb-rule-domains-')),config=join(root,'config');
 const yaml=async(path:string,value:unknown)=>{await mkdir(dirname(path),{recursive:true});await writeFile(path,stringify(value))};
 const local='fixture-local-cross-workspace',shared='fixture-global-local-collision';
 try{
  const toolkit=await resolveTestToolkitRoot();
  await yaml(join(config,'bootstrap.yaml'),{work_bundle_root:toolkit,project_registry:'$work_bundle_config_root/registry/projects.yaml'});
  await yaml(join(config,'registry/projects.yaml'),{projects:[],device_bindings:{'wb-a':{workspace_root:join(root,'a')},'wb-b':{workspace_root:join(root,'b')}}});
  await yaml(join(config,'rules/index.yaml'),{rules:[{id:shared,path:shared+'.md'}]});
  for(const [name,id,ids] of [['a','wb-a',[local,shared]],['b','wb-b',[local]]] as const){
   await yaml(join(root,name,'.work-bundle/project.yaml'),{metadata_version:4,workspace:{id,slug:name,mode:'multi-repository'},source_repositories:[]});
   await yaml(join(root,name,'.work-bundle/rules/index.yaml'),{rules:ids.map(id=>({id,path:id+'.md'}))});
  }
  const reader=new SnapshotReader({configRoot:config,ttlMs:0}),snapshot=await reader.snapshot();
  assert.equal(snapshot.workspaces.filter(w=>w.available).length,2);
  const warnings=(records:Rule[],id:string)=>records.filter(r=>r.id===id).map(r=>r.diagnostics.filter(d=>d===duplicate));
  assert.deepEqual(warnings(snapshot.rules,local),[[],[]]);
  assert.deepEqual(warnings(snapshot.rules,shared),[[duplicate],[duplicate]]);
  const a=snapshot.workspaces.find(w=>w.id==='wb-a')!,b=snapshot.workspaces.find(w=>w.id==='wb-b')!;
  assert.deepEqual(warnings(a.rules,shared),[[duplicate],[duplicate]]);
  assert.deepEqual(warnings(b.rules,shared),[[]]);
  assert.deepEqual(warnings(a.rules,local),[[]]);assert.deepEqual(warnings(b.rules,local),[[]]);
  const scoped=await reader.snapshot('wb-b',{view:'workspace',workspaceId:'wb-b',operation:'rules'});
  assert.deepEqual(warnings(scoped.rules,shared),[[]]);assert.deepEqual(warnings(scoped.rules,local),[[]]);
 }finally{await rm(root,{recursive:true,force:true})}
});
