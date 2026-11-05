import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {ContentStore} from '../server/safe-read.ts';
import {loadCatalog} from '../server/orchestration.ts';
import {taskPlanPresentation} from '../server/task-plan-presentation.ts';
import type {Artifact} from '../shared/contracts.ts';

const artifact=(id:string,family:string,data:Record<string,unknown>={}):Artifact=>({id,family,artifactType:family,title:id,schemaVersion:1,status:'active',lifecycle:'active',path:id+'.md',data,references:[]});
test('task-plan presentation resolves exact declared records and distinguishes current files from revision targets',async()=>{
 const root=await mkdtemp(join(tmpdir(),'wbgui-products-'));try{
  await mkdir(join(root,'member'));await writeFile(join(root,'member/source.ts'),'current source');
  await writeFile(join(root,'spec-one.md'),'spec');
  const store=new ContentStore(),catalog=(await loadCatalog(process.env.WB_GUI_TEST_TOOLKIT_ROOT??resolve('../work-bundle-main'))).catalog;
  const spec={...artifact('spec-one','specification'),contentRef:store.register(root,'spec-one.md','artifact','Spec')};
  const plan=artifact('task-plan-one','task-plan',{related_artifacts:[{type:'specification',id:'spec-one'},{type:'task',id:'task-missing',bindings:{plan:'plan-missing'}}],products:[{repository_id:'member',path:'source.ts'},{repository_id:'member',path:'source.ts',commit:'a'.repeat(40)},{repository_id:'member',path:'missing.ts'},{repository_id:'removed',path:'source.ts'},{repository_id:'member',path:'../spec-one.md'},{repository_id:'member',path:'credentials/secret.yaml'}]});
  const graph=taskPlanPresentation([spec,plan],catalog,'workspace',store,[{id:'member',root:join(root,'member'),prefix:'member'}],true);
  assert.deepEqual(graph.relationships,[{source:plan.path,target:spec.path,field:'related_artifacts'}]);assert.equal(graph.unresolved.length,1);
  assert.deepEqual(plan.references[0].artifactTarget,{path:spec.path,family:spec.family});assert.equal(plan.references[0].contentRef,spec.contentRef);
  const current=plan.references.find(r=>r.kind==='project-file'&&r.label==='member/source.ts')!;assert.ok(current.contentRef);assert.equal((await store.get(current.contentRef)).text,'current source');
  const revision=plan.references.find(r=>r.kind==='product-revision')!;assert.equal(revision.contentRef,undefined);assert.equal(revision.repositoryTarget?.commit,'a'.repeat(40));
  for(const label of ['member/missing.ts','removed/source.ts','member/../spec-one.md','member/credentials/secret.yaml']){const row=plan.references.find(r=>r.label===label)!;assert.ok(row.reason);assert.equal(row.contentRef,undefined);}
 }finally{await rm(root,{recursive:true,force:true});}
});
