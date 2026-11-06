import {test} from 'node:test';
import assert from 'node:assert/strict';
import {access,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {ObservationFacade} from '../server/facade.ts';
import {planningFixture} from './agenda.test.ts';

test('core policy and native history retain literal chronology, cursor filters, disabled reads and partial cleanup',async()=>{
 const f=await planningFixture();try{
  const [a,b]=f.workspaces;const facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:[a.id,b.id],ttlMs:0});
  const before=await readFile(join(a.path,'.work-bundle/project.yaml'));
  assert.equal((await facade.getSprintPolicy(a.id)).data.enabled,true);
  assert.equal((await facade.getSprintHistory(a.id)).state,'empty');
  await assert.rejects(()=>access(join(a.path,'.work-bundle/runtime/sprint')));
  const texts=['First **literal**\n\n<script>untrusted</script>','Second summary','Third progress'];
  for(let i=0;i<texts.length;i++)await f.cli(a.path,'append-sprint-entry',[],{kind:['comment','summary','progress'][i],text:texts[i],target:{type:'activity',key:'build'}});
  const first=await facade.getSprintHistory(a.id,{activityKey:'build',limit:2});assert.deepEqual(first.data.entries.map(e=>e.text),texts.slice(0,2));assert.ok(first.data.next_cursor);
  const second=await facade.getSprintHistory(a.id,{activityKey:'build',limit:2,cursor:first.data.next_cursor!});assert.deepEqual(second.data.entries.map(e=>e.text),texts.slice(2));
  assert.equal((await facade.getSprintHistory(b.id)).data.total,0);
  await promisify(execFile)('uv',['run','--python','3.13','--script',join(f.toolkit,'scripts/wb.py'),'set-sprint-enabled','--scope','global','--enabled','false','--config-root',f.config],{cwd:f.root,timeout:20000,env:{...process.env,WB_CONFIG_ROOT:f.config,WORK_BUNDLE_INVOCATION_LOG:'0'}});
  assert.equal((await facade.getSprintPolicy(a.id)).data.enabled,false);assert.equal((await facade.getSprintHistory(a.id)).data.total,3);
  await f.cli(a.path,'clear-sprint-history',['--workspace','--apply']);
  const cleared=await facade.getSprintHistory(a.id);assert.equal(cleared.state,'empty');assert.equal(cleared.data.partial_history,true);assert.equal(cleared.data.retention.cleared_entries,3);
  assert.deepEqual(await readFile(join(a.path,'.work-bundle/project.yaml')),before);
 }finally{await f.close()}
});
test('history admission precedes adapter spawn for malformed bounds, workspace, opaque record and target combinations',async()=>{
 const f=await planningFixture();try{
  const facade=new ObservationFacade({configRoot:f.config,allowedWorkspaceIds:['wb-a'],ttlMs:0});
  for(const query of [{limit:501},{limit:0}])await assert.rejects(()=>facade.getSprintHistory('wb-a',query),/INVALID_BOUND/);
  await assert.rejects(()=>facade.getSprintHistory('wb-a',{cursor:'x'.repeat(513)}),/CURSOR_UNAVAILABLE/);
  for(const query of [{activityKey:' '},{activityKey:'a',recordKey:'a'.repeat(64)},{stageId:'stage-one'},{recordKey:'f'.repeat(64)},{command:'clear-sprint-history'},{path:'/tmp/input'}])await assert.rejects(()=>facade.getSprintHistory('wb-a',query as any),/TARGET_UNAVAILABLE/);
  await assert.rejects(()=>facade.getSprintPolicy('wb-b'),/WORKSPACE_UNAVAILABLE/);
  await assert.rejects(()=>access(join(f.workspaces[0].path,'.work-bundle/runtime/sprint')));
 }finally{await f.close()}
});
