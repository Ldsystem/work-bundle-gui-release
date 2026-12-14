import test from 'node:test';
import assert from 'node:assert/strict';
import { initialSelection, readSelection, readSelectionFromLocation, selectionHash, reconcileSnapshot, RefreshLoop, buildKnowledgeLayout, exactArtifact, exactTask, elapsedLabel } from '../src/state.ts';
import { encodeSelection, decodeSelection, encodeSelectionQuery } from '../shared/navigation.ts';
import { ApiError, request as apiRequest } from '../src/api.ts';
import { LatestNavigation, resolvePresentation, planningRecordFragment, leaveRevokedChannelRoute, type PresentationReaders } from '../src/presentation.ts';

import type { Artifact, TimelinePlan, Snapshot } from '../shared/contracts.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpecificationExplorer, SpecificationExplorerView } from '../src/components/workspace/SpecificationExplorer.tsx';
import { TaskTimelineView } from '../src/components/TaskTimeline.tsx';
import { AdmittedMarkdown, AdmittedLinks } from '../src/components/ReadOnlyViewer.tsx';
import * as THREE from 'three';
import { createSceneControls, projectSceneLabel, sceneLabelsOverlap } from '../src/components/KnowledgeScene.tsx';

const snapshot=()=>({revision:'a',capturedAt:'now',workspaces:[{id:'one',slug:'First',notes:[{id:'n',title:'Note'}]},{id:'two',slug:'Second',notes:[]}],rules:[],defects:[],invocations:{state:'unavailable'},contracts:{catalog:'current',families:[]},diagnostics:[]}) as unknown as Snapshot;
test('middle drag pans focus with the camera; left orbit and wheel zoom keep their behavior',()=>{
 const document=new EventTarget();
 class Canvas extends EventTarget {style={touchAction:''};clientWidth=800;clientHeight=600;ownerDocument=document;getRootNode(){return document}setPointerCapture(_id:number){}releasePointerCapture(_id:number){}}
 const element=new Canvas(),camera=new THREE.PerspectiveCamera(48,4/3,.1,2000);camera.position.set(3,6,12);
 const controls=createSceneControls(camera,element as unknown as HTMLElement);
 camera.updateMatrixWorld(); // The scene renders the initialized camera before pointer input.
 const pointer=(target:EventTarget,type:string,button:number,x:number,y:number)=>{const event=new Event(type,{cancelable:true});Object.assign(event,{pointerId:1,pointerType:'mouse',button,clientX:x,clientY:y,pageX:x,pageY:y,ctrlKey:false,metaKey:false,shiftKey:false});target.dispatchEvent(event)};
 const drag=(button:number)=>{pointer(element,'pointerdown',button,300,250);pointer(document,'pointermove',button,350,285);pointer(document,'pointerup',button,350,285)};
 try{
  const target=controls.target.clone(),position=camera.position.clone(),offset=position.clone().sub(target),rotation=camera.quaternion.clone();
  const right=new THREE.Vector3(1,0,0).applyQuaternion(rotation),up=new THREE.Vector3(0,1,0).applyQuaternion(rotation),forward=new THREE.Vector3(0,0,-1).applyQuaternion(rotation);
  const fov=camera.fov,zoom=camera.zoom,projection=camera.projectionMatrix.clone();
  drag(1);
  const movedTarget=controls.target.clone().sub(target),movedCamera=camera.position.clone().sub(position);
  assert.ok(movedTarget.length()>.1,'middle drag must move the camera focus, not dolly');
  assert.ok(movedCamera.distanceTo(movedTarget)<1e-8,'camera and focus move together');
  assert.ok(camera.position.clone().sub(controls.target).distanceTo(offset)<1e-8,'pan preserves orbit offset and distance');
  assert.ok(camera.quaternion.angleTo(rotation)<1e-7,'pan preserves viewing direction');
  assert.ok(Math.abs(movedTarget.dot(forward))<1e-8,'pan stays in the camera local right/up plane');
  assert.ok(movedTarget.dot(right)<0&&movedTarget.dot(up)>0,'drag translates along local right/up axes');
  assert.ok(Math.abs(movedTarget.dot(right)/movedTarget.dot(up)+50/35)<1e-8,'local axis translation follows pointer movement');
  assert.equal(camera.fov,fov);assert.equal(camera.zoom,zoom);assert.deepEqual(camera.projectionMatrix.elements,projection.elements);
  const panTarget=controls.target.clone(),panRotation=camera.quaternion.clone();drag(0);
  assert.ok(controls.target.distanceTo(panTarget)<1e-8,'left orbit retains the panned focus');assert.ok(camera.quaternion.angleTo(panRotation)>.01);
  const distance=camera.position.distanceTo(controls.target),wheel=new Event('wheel',{cancelable:true});Object.assign(wheel,{deltaY:100,deltaMode:0,clientX:300,clientY:250,ctrlKey:false});element.dispatchEvent(wheel);
  assert.ok(camera.position.distanceTo(controls.target)>distance,'wheel still zooms');assert.ok(controls.target.distanceTo(panTarget)<1e-8);
 }finally{controls.dispose()}
});
test('scene labels keep world size while camera depth and zoom change projected bounds',()=>{
 const camera=new THREE.PerspectiveCamera(48,1.5,.1,2000);camera.updateMatrixWorld();
 const viewport={width:900,height:600},size={width:96,height:30};
 const near=projectSceneLabel(new THREE.Vector3(0,0,-12),camera,viewport,size)!,far=projectSceneLabel(new THREE.Vector3(0,0,-24),camera,viewport,size)!;
 assert.ok(near&&far);assert.ok(Math.abs(near.width/far.width-2)<1e-10);assert.ok(Math.abs(near.height/far.height-2)<1e-10);
 const worldPixels=viewport.height*camera.projectionMatrix.elements[5]/2;assert.ok(Math.abs(near.width*12/worldPixels-size.width/24)<1e-10);
 camera.zoom=2;camera.updateProjectionMatrix();const zoomed=projectSceneLabel(new THREE.Vector3(0,0,-12),camera,viewport,size)!;assert.ok(Math.abs(zoomed.width/near.width-2)<1e-10);
});
test('scene billboard projection uses camera-space depth and axis-aligned scaled bounds during orbit',()=>{
 const camera=new THREE.PerspectiveCamera(48,1.5,.1,2000),viewport={width:900,height:600},size={width:96,height:30};camera.updateMatrixWorld();
 const centered=projectSceneLabel(new THREE.Vector3(0,0,-24),camera,viewport,size)!,offAxis=projectSceneLabel(new THREE.Vector3(3,0,-24),camera,viewport,size)!;
 assert.equal(centered.width,offAxis.width);assert.ok(offAxis.x>centered.x);assert.ok(Math.abs(centered.width/centered.height-size.width/size.height)<1e-10);
 const rotation=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI/4);camera.quaternion.copy(rotation);camera.updateMatrixWorld();
 const orbited=projectSceneLabel(new THREE.Vector3(0,0,-24).applyQuaternion(rotation),camera,viewport,size)!;
 assert.ok(Math.abs(orbited.width-centered.width)<1e-10);assert.ok(Math.abs(orbited.x-centered.x)<1e-10);assert.match(orbited.transform,/^translate\(-50%, -100%\) scale\(/);assert.doesNotMatch(orbited.transform,/rotate|skew/);
 assert.equal(projectSceneLabel(new THREE.Vector3(0,0,1).applyQuaternion(rotation),camera,viewport,size),null);assert.equal(projectSceneLabel(new THREE.Vector3(NaN,0,-24),camera,viewport,size),null);
 const overlap={...orbited,left:orbited.left+orbited.width-1};assert.equal(sceneLabelsOverlap(orbited,overlap),true);assert.equal(sceneLabelsOverlap(orbited,{...overlap,left:orbited.left+orbited.width+11}),false);
 const enormous=projectSceneLabel(new THREE.Vector3(0,0,-.2).applyQuaternion(rotation),camera,viewport,size)!;assert.ok(enormous.scale>100);assert.equal(enormous.visible,false);
});
test('history round trip retains exact workspace, operation, task, category, viewer and note identities',()=>{
 const chosen={...initialSelection,view:'workspace' as const,workspaceId:'one / two',operation:'specifications' as const,specificationId:'s',taskId:'t',category:'project-files',itemRef:'opaque',noteId:'n'};
 assert.deepEqual(readSelection(selectionHash(chosen)),chosen);
 assert.equal(readSelection('#/workspace?op=write').operation,'overview');
 assert.equal(readSelection('#/records').view,'dashboard');
});
test('exact namespace survives routes when task IDs repeat across plans and artifact families',()=>{
 const chosen={...initialSelection,view:'workspace' as const,workspaceId:'second',operation:'specifications' as const,specificationId:'same',specificationPath:'spec/second.md',specificationFamily:'specification',artifactPath:'result/same.yaml',artifactFamily:'executor-result',planPath:'plan/two.yaml',phasePath:'phase/two.yaml',taskPath:'task/two/same.yaml',taskId:'same',breadcrumbs:['spec/second.md','plan/two.yaml']};
 assert.deepEqual(readSelection(selectionHash(chosen)),chosen);
});
test('exact artifact and task lookup never selects a first ID collision',()=>{
 const artifacts=[{id:'same',family:'executor-result',path:'results/same.yaml'},{id:'same',family:'implementation-review',path:'reviews/same.yaml'}] as Artifact[];
 assert.equal(exactArtifact(artifacts,'','','same'),undefined);
 assert.equal(exactArtifact(artifacts,'reviews/same.yaml','implementation-review'),artifacts[1]);
 assert.equal(exactArtifact(artifacts,'reviews/same.yaml','executor-result'),undefined);
 const plans=[{id:'one',path:'plans/one.yaml',phases:[{id:'phase',path:'one/phase.yaml',tasks:[{id:'same',path:'one/task.yaml'}]}]},{id:'two',path:'plans/two.yaml',phases:[{id:'phase',path:'two/phase.yaml',tasks:[{id:'same',path:'two/task.yaml'}]}]}] as TimelinePlan[];
 assert.equal(exactTask(plans,{...initialSelection,taskId:'same'}),undefined);
 assert.equal(exactTask(plans,{...initialSelection,planPath:'plans/two.yaml',phasePath:'two/phase.yaml',taskPath:'two/task.yaml'}),plans[1].phases[0].tasks[0]);
 assert.equal(exactTask(plans,{...initialSelection,planPath:'plans/one.yaml',taskPath:'two/task.yaml'}),undefined);
});
test('clicking the second duplicate task binds its plan, phase and path',()=>{
 const make=(name:string)=>({id:name,path:name+'/plan.yaml',specificationId:'spec',title:name,status:null,ordering:'canonical' as const,phases:[{id:'phase',path:name+'/phase.yaml',title:'phase',status:null,order:0,tasks:[{id:'same',path:name+'/task.yaml',planId:name,phaseId:'phase',title:'same',purpose:'',status:null,order:0,timing:{state:'unavailable' as const,totalMs:null,basis:'',intervals:[],timestamps:[],sources:[]},categories:[]}]}]});
 let patch:Partial<typeof initialSelection>|undefined;
 const tree=TaskTimelineView({plans:[make('one'),make('two')],selection:initialSelection,navigate:p=>{patch=p;},statusFilter:'all',onStatusFilterChange:()=>{},searchQuery:'',onSearchQueryChange:()=>{},activeTab:'overview',onTabChange:()=>{}});
 const buttons:any[]=[];const walk=(node:any)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return;}if(node.type==='button'&&node.props['data-task-path'])buttons.push(node);walk(node.props?.children);};walk(tree);
 buttons.find(b=>b.props['data-task-path']==='two/task.yaml').props.onClick();
 assert.equal(patch?.taskPath,'two/task.yaml');assert.equal(patch?.planPath,'two/plan.yaml');assert.equal(patch?.phasePath,'two/phase.yaml');
});
test('opaque admitted keys round trip without path resolution or nearest-ID fallback',()=>{
 const opaque={workspaceId:'w2',recordKey:'a'.repeat(64),specificationKey:'b'.repeat(64),taskKey:'c'.repeat(64)};
 const fragment=encodeSelection(opaque);const selected=readSelection(fragment);
 assert.equal(selected.workspaceId,'w2');assert.equal(selected.recordKey,opaque.recordKey);assert.equal(selected.specificationPath,'');assert.equal(selected.taskPath,'');
 assert.equal(selected.operation,'specifications');assert.deepEqual(decodeSelection(selectionHash(selected)),{...opaque,workspaceView:'specifications'});
 assert.equal(decodeSelection('#wb='+encodeURIComponent(JSON.stringify({...opaque,path:'../../credentials'}))),null);
 assert.equal(decodeSelection('#wb=malformed'),null);
});
test('Dashboard remains reachable from a pending or unavailable opaque record link',()=>{
 const selected=readSelection(encodeSelection({workspaceId:'wb-a',recordKey:'d'.repeat(64)}));
 const fragment=selectionHash({...selected,view:'dashboard'});
 assert.match(fragment,/^#\/dashboard(?:\?|$)/);
 const dashboard=readSelection(fragment);assert.equal(dashboard.view,'dashboard');assert.equal(dashboard.workspaceId,'wb-a');assert.equal(dashboard.recordKey,'');
 assert.equal(dashboard.specificationPath,'');assert.equal(dashboard.taskPath,'');
});
test('Markdown display labels never choose destinations; duplicate admitted labels use their own opaque target',()=>{
 const links:import('../shared/contracts.ts').ContentLink[]=[{label:'Related-note',workspaceId:'w',contentRef:'a'.repeat(32)},{label:'Related-note',workspaceId:'w',contentRef:'b'.repeat(32)},{label:'Other anchor',workspaceId:'w',reason:'Target unavailable'}];
 const content:import('../shared/contracts.ts').Content={title:'Source',kind:'note',text:'[Related-note](note.md)\n[Related-note](other.md)\n[Other anchor](Related-note)\n[External](https://example.org)',links};
 const markdown=renderToStaticMarkup(createElement(AdmittedMarkdown,{content}));
 assert.match(markdown,/Related-note/);assert.match(markdown,/Other anchor/);assert.doesNotMatch(markdown,/<button/);assert.match(markdown,/href="https:\/\/example.org"/);
 const opened:import('../shared/contracts.ts').ContentLink[]=[];const panel=AdmittedLinks({links,busy:false,onFollow:link=>opened.push(link)});const markup=renderToStaticMarkup(panel);assert.match(markup,/Target unavailable/);
 const buttons:any[]=[];const walk=(node:any)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return;}if(node.type==='button')buttons.push(node);walk(node.props?.children);};walk(panel);
 assert.equal(buttons.length,2);buttons[1].props.onClick();buttons[0].props.onClick();assert.deepEqual(opened,[links[1],links[0]]);
});
test('elapsed estimate is independent of metadata timing; unavailable never becomes zero',()=>{
 assert.match(elapsedLabel({state:'available',totalMs:7200000,endpoints:{startedAt:'2026-10-10T00:00:00Z',acceptedAt:'2026-10-10T02:00:00Z'},basis:'start to acceptance including review',sources:['task','accepted']}),/^2\.00 h$/);
 assert.match(elapsedLabel({state:'unavailable',totalMs:null,endpoints:null,basis:'',sources:[],reason:'UTC acceptance missing'}),/Unavailable.*UTC acceptance missing/);
 assert.match(elapsedLabel(undefined),/Unavailable/);
 assert.equal(elapsedLabel({state:'available',totalMs:0,endpoints:{startedAt:'same',acceptedAt:'same'},basis:'',sources:[]}),'0 ms');
});
test('outline context keeps lightweight inline closure and full descendant timeline separate',()=>{
 const artifact=(id:string,path:string,family:string,data:Record<string,unknown>={}):Artifact=>({id,path,family,title:id,artifactType:family==='specification'?'specification':family,schemaVersion:1,status:null,lifecycle:'active',data,references:[]});
 const outline={...artifact('root','outline.md','outline-specification',{stages:[{stage_id:'light',execution_mode:'lightweight',closure:{delivery:'inline measured delivery'}},{stage_id:'full',execution_mode:'full'}]}),artifactType:'outline-specification'};
 const ordinary=artifact('ordinary','ordinary.md','specification');const plan=artifact('same','plan.yaml','root-plan');const result=artifact('same','result.yaml','executor-result');
 const planTwo=artifact('same','plan-two.yaml','root-plan');
 const workspace={id:'w',specifications:[outline,ordinary],artifacts:[outline,ordinary,plan,planTwo,result],relationships:[{source:'outline.md',target:'ordinary.md',field:'stages.specification_id',stageId:'full'},{source:'plan.yaml',target:'ordinary.md',field:'source_spec_id'},{source:'plan-two.yaml',target:'ordinary.md',field:'source_spec_id'},{source:'result.yaml',target:'plan.yaml',field:'plan_id'}],unresolved:[{source:'result.yaml',targetId:'missing-owner',field:'task_id',reason:'Owner unavailable'}],timelines:[{id:'same',path:'plan.yaml',specificationId:'ordinary',title:'Exact ordinary plan',status:null,ordering:'canonical',phases:[]},{id:'same',path:'plan-two.yaml',specificationId:'ordinary',title:'Second exact plan',status:null,ordering:'canonical',phases:[]}],diagnostics:[]} as unknown as import('../shared/contracts.ts').Workspace;
 const selection={...initialSelection,workspaceId:'w',specificationId:'root',specificationPath:'outline.md',specificationFamily:'outline-specification',breadcrumbs:['outline.md']};
 const render=(patch:Partial<typeof selection>,section?:string)=>renderToStaticMarkup(createElement(SpecificationExplorer,{workspace,selection:{...selection,...patch},navigate:()=>{},onRead:()=>{},...(section?{section}:{})}));
 const light=render({});assert.match(light,/inline measured delivery/);assert.doesNotMatch(light,/Task timeline for/);assert.match(light,/Stage specification/);assert.match(light,/stages.specification_id/);
 const full=render({artifactPath:'ordinary.md',artifactFamily:'specification',breadcrumbs:['outline.md','ordinary.md']},'timeline');assert.match(full,/Exact ordinary plan/);assert.match(full,/Specification context/);assert.match(full,/Task timeline for Exact ordinary plan/);assert.match(full,/Task timeline for Second exact plan/);
 const selectedPlan=render({artifactPath:'plan.yaml',artifactFamily:'root-plan',breadcrumbs:['outline.md','ordinary.md','plan.yaml']});assert.match(selectedPlan,/Task timeline for Exact ordinary plan/);assert.doesNotMatch(selectedPlan,/Task timeline for Second exact plan/);
 const detail=render({artifactPath:'result.yaml',artifactFamily:'executor-result'});assert.match(detail,/Outgoing/);assert.match(detail,/Parent plan/);assert.match(detail,/plan_id/);assert.match(detail,/missing-owner/);assert.match(detail,/executor-result/);
});
test('equal observations retain object references; changes replace only affected branches',()=>{
 const first=snapshot(); const equal=structuredClone(first); equal.capturedAt='later';
 const next=reconcileSnapshot(first,equal);
 assert.equal(next.workspaces,first.workspaces); assert.equal(next.rules,first.rules);
 const changed=structuredClone(equal); changed.workspaces[0].slug='Renamed';
 const last=reconcileSnapshot(next,changed);
 assert.notEqual(last.workspaces[0],first.workspaces[0]); assert.equal(last.workspaces[1],first.workspaces[1]);
 assert.equal(last.workspaces[0].notes,first.workspaces[0].notes);
});
const deferred=<T>()=>{let resolve!:(v:T)=>void;let reject!:(v:unknown)=>void;const promise=new Promise<T>((r,j)=>{resolve=r;reject=j});return {promise,resolve,reject};};
const tick=()=>new Promise<void>(r=>setImmediate(r));
test('latest request wins even if canceled transport resolves late',async()=>{
 const requests:{signal:AbortSignal;result:ReturnType<typeof deferred<string>>}[]=[];const committed:string[]=[];
 const loop=new RefreshLoop({load:signal=>{const result=deferred<string>();requests.push({signal,result});return result.promise;},commit:v=>committed.push(v),fail:()=>assert.fail('stale error exposed'),schedule:()=>1,cancel:()=>{}});
 loop.setActive(true); loop.refresh(); assert.equal(requests.length,2); assert.equal(requests[0].signal.aborted,true);
 requests[1].result.resolve('new'); await tick(); requests[0].result.resolve('old'); await tick(); assert.deepEqual(committed,['new']); loop.dispose();
});
test('hidden or disposed view cancels timers and in-flight work, resume observes immediately',async()=>{
 let pending:(()=>void)|undefined;let canceled=0;let calls=0;const signals:AbortSignal[]=[];const values:string[]=[];const results:ReturnType<typeof deferred<string>>[]=[];
 const loop=new RefreshLoop({load:signal=>{calls++;signals.push(signal);const p=deferred<string>();results.push(p);return p.promise;},commit:v=>values.push(v),fail:()=>{},schedule:work=>{pending=work;return 10;},cancel:()=>{canceled++;pending=undefined;}});
 loop.setActive(true);results[0].resolve('visible');await tick();assert.ok(pending);
 loop.setActive(false);assert.equal(canceled,1);assert.equal(signals[0].aborted,true);assert.equal(calls,1);
 loop.setActive(true);assert.equal(calls,2);loop.dispose();assert.equal(signals[1].aborted,true);
 results[1].resolve('late hidden');await tick();assert.deepEqual(values,['visible']);
});
test('a current failure retains usable data and schedules a bounded next observation',async()=>{
 const p=deferred<string>();let errors=0;let scheduled=0;const values:string[]=[];
 const loop=new RefreshLoop({load:()=>p.promise,commit:v=>values.push(v),fail:()=>errors++,schedule:()=>{scheduled++;return 1;},cancel:()=>{}});
 loop.setActive(true);p.reject(new Error('offline'));await tick();assert.equal(errors,1);assert.equal(scheduled,1);assert.deepEqual(values,[]);loop.dispose();
});

const note=(id:string,tags:string[]=[],relations:import('../shared/contracts.ts').Note['relations']=[]):import('../shared/contracts.ts').Note=>({id,title:id,path:id+'.md',status:null,tags,relations,metadata:{}});
const graphNotes=[note('a',['Shared'],[{target:'b.md',type:'related_notes'},{target:'missing',type:'related_notes'},{target:'f',type:'supersedes'}]),note('b',['Shared'],[{target:'c',type:'related_notes'},{target:'d',type:'related_notes'}]),note('c',['Other']),note('d',['Other'],[{target:'e',type:'related_notes'}]),note('e',['Other']),note('f')];
test('Notes layout uses only exact directed related_notes, exposes unavailable targets, and remains genuinely 3D without tag inference',()=>{
 const layout=buildKnowledgeLayout(graphNotes,'notes');
 assert.deepEqual(layout.edges,[{source:'a',target:'b'},{source:'b',target:'c'},{source:'b',target:'d'},{source:'d',target:'e'}]);
 assert.deepEqual(layout.unresolved,[{source:'a',target:'missing'}]);assert.equal(layout.tags.length,0);assert.equal(layout.notes.length,6);
 for(const axis of ['x','y','z'] as const){const values=layout.notes.map(n=>n.position[axis]);assert.ok(values.every(Number.isFinite));assert.ok(Math.max(...values)-Math.min(...values)>1,axis+' has genuine depth/spread');}
 const metadataOnly=graphNotes.map(n=>({...n,title:'Renamed '+n.title,tags:['Changed']})).reverse();assert.deepEqual(buildKnowledgeLayout(metadataOnly,'notes'),layout);
 const relative=[{...note('one',[],[{target:'notes/topic/two.md',type:'related_notes'}]),path:'.work-bundle/knowledge/notes/one.md'},{...note('two'),path:'.work-bundle/knowledge/notes/topic/two.md'}];
 assert.deepEqual(buildKnowledgeLayout(relative,'notes').edges,[{source:'one',target:'two'}]);
});
test('Tags layout has stable random volume and count-driven radius/spread; focused members use every declared tag',()=>{
 const notes=[note('a',['Small','Large']),...['b','c','d','e'].map(id=>note(id,['Large']))];
 const overview=buildKnowledgeLayout(notes,'tags');assert.equal(overview.notes.length,0);const small=overview.tags.find(t=>t.id==='Small')!,large=overview.tags.find(t=>t.id==='Large')!;
 assert.ok(small&&large);
 assert.equal(small.count,1);assert.equal(large.count,5);assert.ok(large.radius>small.radius);assert.ok(large.spread>small.spread);assert.notDeepEqual(small.position,large.position);
 const focus=buildKnowledgeLayout(notes,'tags','Large');assert.deepEqual(focus.notes.map(n=>n.id),['a','b','c','d','e']);assert.equal(focus.edges.length,0);
 for(const axis of ['x','y','z'] as const){const values=focus.notes.map(n=>n.position[axis]);assert.ok(Math.max(...values)-Math.min(...values)>1);}
 assert.deepEqual(buildKnowledgeLayout(notes.map(n=>({...n,title:'Other'})).reverse(),'tags','Large'),focus);
 assert.deepEqual(buildKnowledgeLayout(notes,'tags','Small').notes.map(n=>n.id),['a']);
});
test('knowledge view and focused tag survive route navigation and invalid view falls back to Notes',()=>{
 const chosen={...initialSelection,view:'workspace' as const,workspaceId:'w',operation:'knowledge' as const,knowledgeView:'tags' as const,knowledgeTag:'Tag / A',noteId:'a'};
 assert.deepEqual(readSelection(selectionHash(chosen)),chosen);assert.equal(readSelection('#/workspace?op=knowledge&kview=invalid').knowledgeView,'notes');
});

const presentationFixture=()=>{
 const artifact=(id:string,path:string,family:string):Artifact=>({id,path,family,title:id,artifactType:family,schemaVersion:1,status:null,lifecycle:'active',data:{},references:[]});
 const root=artifact('spec','spec.md','specification'),task=artifact('same','two/task.yaml','task');
 const workspace={id:'w',slug:'Workspace',available:true,specifications:[root],artifacts:[root,task],relationships:[{source:task.path,target:root.path,field:'source_spec_id'}],notes:[],rules:[],unresolved:[],timelines:[{id:'two',path:'two/plan.yaml',specificationId:root.id,title:'Plan',status:null,ordering:'canonical',phases:[{id:'phase',path:'two/phase.yaml',title:'Phase',status:null,order:0,tasks:[{id:task.id,path:task.path,planId:'two',phaseId:'phase',title:'Exact task',purpose:'',status:null,order:0,categories:[],timing:{state:'unavailable',totalMs:null,basis:'',intervals:[],timestamps:[],sources:[]}}]}]}]} as unknown as import('../shared/contracts.ts').Workspace;
 const current={...snapshot(),workspaces:[workspace]};
 const summaries=[{recordKey:'a'.repeat(64),workspaceId:'w',collection:'specifications',id:root.id,title:root.title,family:root.family,path:root.path,sourceScope:'workspace'},{recordKey:'b'.repeat(64),workspaceId:'w',collection:'artifacts',id:task.id,title:task.title,family:task.family,path:task.path,sourceScope:'workspace'}] as import('../server/facade.ts').RecordSummary[];
 const readers:PresentationReaders={record:async(workspaceId,key)=>{const record=summaries.find(record=>record.recordKey===key&&record.workspaceId===workspaceId);if(!record)throw new Error('RECORD_UNAVAILABLE');return {state:'available',provenance:{},data:{record,detail:{},relationships:{items:[],nextCursor:null},unresolved:{items:[],nextCursor:null}}};},content:async()=>({kind:'artifact',title:'Admitted document',text:'# Exact content'})};
 return {current,workspace,readers};
};
const taskPlanPresentationFixture=(sourceSpecId:string|null=null)=>{
 const fixture=presentationFixture();fixture.workspace.diagnostics=[];const root=fixture.workspace.specifications[0];root.id='spec-linked';
 const plan:Artifact={id:'task-plan-retained',path:'.work-bundle/orchestration/plan/active/task-plan-retained.task-plan.md',family:'task-plan',artifactType:'task-plan',title:'Retained local plan',schemaVersion:1,status:'active',lifecycle:'active',contentRef:'f'.repeat(32),data:{source_spec_id:sourceSpecId,outcome:null},references:[]};
 fixture.workspace.artifacts.push(plan);if(sourceSpecId===root.id)fixture.workspace.relationships.push({source:plan.path,target:root.path,field:'source_spec_id'});
 const contentReads:string[]=[];const recordKey='f'.repeat(64);const readers:PresentationReaders={...fixture.readers,record:async(workspaceId,key,signal)=>key===recordKey?{state:'available',provenance:{},data:{record:{recordKey,workspaceId,collection:'artifacts',id:plan.id,title:plan.title,family:plan.family,path:plan.path,contentRef:plan.contentRef,sourceScope:'workspace'},detail:{},relationships:{items:[],nextCursor:null},unresolved:{items:[],nextCursor:null}}}:fixture.readers.record(workspaceId,key,signal),content:async(ref,signal,workspaceId)=>{contentReads.push(ref);return ref===plan.contentRef?{kind:'artifact',title:plan.title,path:plan.path,text:'## Scope\nPreserve the real source boundary.\n\n## Steps\n1. Inspect the current reader.\n2. Observe the retained result.'}:fixture.readers.content(ref,signal,workspaceId);}};
 return {...fixture,plan,recordKey,readers,contentReads};
};
test('task-plan opaque admission preserves genuine unbound and exact linked context across archive',async()=>{
 for(const sourceSpecId of [null,'spec-linked']){
  const {current,workspace,plan,recordKey,readers,contentReads}=taskPlanPresentationFixture(sourceSpecId);const link={workspaceId:'w',recordKey};
  const active=await resolvePresentation(link,current,readers,new AbortController().signal);
  assert.equal(active.selection.operation,'specifications');assert.equal(active.selection.artifactPath,plan.path);assert.equal(active.selection.artifactFamily,'task-plan');assert.equal(active.selection.taskPath,'');assert.equal(active.viewer,null);assert.deepEqual(contentReads,[],'plan content remains lazy until the explicit read');
  assert.equal(active.selection.specificationPath,sourceSpecId===null?'':workspace.specifications[0].path);assert.deepEqual(active.selection.breadcrumbs,sourceSpecId===null?[plan.path]:[workspace.specifications[0].path,plan.path]);
  const oldPath=plan.path;plan.path=plan.path.replace('/active/','/archived/');plan.lifecycle='archived';plan.status='completed';workspace.relationships=workspace.relationships.map(r=>r.source===oldPath?{...r,source:plan.path}:r);
  const restored=await resolvePresentation(decodeSelection(selectionHash(active.selection))!,current,readers,new AbortController().signal);
  assert.equal(restored.selection.artifactPath,plan.path);assert.equal(restored.selection.recordKey,recordKey);assert.ok(!restored.selection.breadcrumbs.includes(oldPath));assert.equal(restored.selection.planPath,'');
 }
});
test('task-plan admission preserves unreadable source context without inventing a specification',async()=>{
 const unbound=taskPlanPresentationFixture();await assert.rejects(resolvePresentation({workspaceId:'w',recordKey:unbound.recordKey,specificationKey:'a'.repeat(64)},unbound.current,unbound.readers,new AbortController().signal),/TARGET_UNAVAILABLE/);
 const missing=taskPlanPresentationFixture('spec-missing');const retained=await resolvePresentation({workspaceId:'w',recordKey:missing.recordKey},missing.current,missing.readers,new AbortController().signal);assert.equal(retained.selection.artifactPath,missing.plan.path);assert.equal(retained.selection.specificationPath,'');
 const ambiguous=taskPlanPresentationFixture('spec-linked');ambiguous.workspace.relationships.push({...ambiguous.workspace.relationships.at(-1)!});const unresolved=await resolvePresentation({workspaceId:'w',recordKey:ambiguous.recordKey},ambiguous.current,ambiguous.readers,new AbortController().signal);assert.equal(unresolved.selection.specificationPath,'');assert.equal(unresolved.selection.artifactPath,ambiguous.plan.path);
 unbound.workspace.artifacts=unbound.workspace.artifacts.filter(a=>a!==unbound.plan);await assert.rejects(resolvePresentation({workspaceId:'w',recordKey:unbound.recordKey},unbound.current,unbound.readers,new AbortController().signal),/TARGET_UNAVAILABLE/);
});
test('linked task-plan navigation retains its true outline grouping and inline settlement',async()=>{
 const {current,workspace,plan,recordKey,readers}=taskPlanPresentationFixture('spec-linked');const spec=workspace.specifications[0];
 const outline:Artifact={id:'outline-group',path:'outline-group.md',family:'outline-specification',artifactType:'outline-specification',title:'Grouped work',schemaVersion:2,status:'verified',lifecycle:'active',data:{stages:[{id:'stage-light',execution_path:'lightweight',disposition:'selected',closure:{delivery:'Original inline settlement'}}]},references:[]};workspace.specifications.push(outline);workspace.artifacts.push(outline);workspace.relationships.push({source:outline.path,target:spec.path,field:'stages.specification_id',stageId:'stage-light'});
 const resolved=await resolvePresentation({workspaceId:'w',recordKey},current,readers,new AbortController().signal);assert.equal(resolved.selection.specificationPath,outline.path);assert.deepEqual(resolved.selection.breadcrumbs,[outline.path,spec.path,plan.path]);
 const back={...resolved.selection,recordKey:'',artifactPath:'',artifactFamily:'',breadcrumbs:[outline.path]};const markup=renderToStaticMarkup(createElement(SpecificationExplorer,{workspace,selection:back,navigate:()=>{},onRead:()=>{}}));assert.match(markup,/Original inline settlement/);assert.doesNotMatch(markup,/Task timeline for|Retained outcome/);
 let patch:Partial<typeof initialSelection>|undefined;const tree=SpecificationExplorerView({workspace,selection:{...back,artifactPath:spec.path,artifactFamily:spec.family,breadcrumbs:[outline.path,spec.path]},navigate:value=>{patch=value;},onRead:()=>{}});const buttons:any[]=[];const walk=(node:any)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return;}if(node.type==='button')buttons.push(node);walk(node.props?.children);};walk(tree);buttons.find(button=>[button.props.children].flat().join('')==='Explore task-plan')?.props.onClick();assert.equal(patch?.artifactPath,plan.path);assert.equal(patch?.specificationPath,outline.path);assert.deepEqual(patch?.breadcrumbs,[outline.path,spec.path,plan.path]);assert.equal(patch?.taskPath,'');
});
test('selected unbound task-plan exposes its retained outcome and opens authored scope and steps through the admitted viewer',async()=>{
 const {workspace,plan,readers,contentReads}=taskPlanPresentationFixture();const selection={...initialSelection,workspaceId:'w',operation:'specifications' as const,artifactPath:plan.path,artifactFamily:plan.family,breadcrumbs:[plan.path]};
 const render=()=>renderToStaticMarkup(createElement(SpecificationExplorer,{workspace,selection,navigate:()=>{},onRead:()=>{}}));
 const active=render();assert.match(active,/<h1>Retained local plan<\/h1>/);assert.match(active,/No retained outcome declared/);assert.doesNotMatch(active,/Task timeline for|Purpose|Declared task-plan detail/);
 plan.lifecycle='archived';plan.status='completed';plan.data.outcome={summary:'Measured delivery retained',validation_outcomes:['Native reader passed'],controller_assessment:'Controller confirmed the bounded work',knowledge_disposition:'No durable knowledge change',advice:['One optional follow-up']};
 const terminal=render();for(const text of ['Measured delivery retained','Native reader passed','Controller confirmed the bounded work','No durable knowledge change','One optional follow-up'])assert.ok(terminal.includes(text));assert.doesNotMatch(terminal,/No retained outcome declared|Task timeline for|acceptance_review|Inline stage closure/);
 let opened:import('../src/components/ReadOnlyViewer.tsx').ViewerTarget|undefined;const tree=SpecificationExplorerView({workspace,selection,navigate:()=>{},onRead:target=>{opened=target;}});const buttons:any[]=[];const walk=(node:any)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return;}if(node.type==='button')buttons.push(node);walk(node.props?.children);};walk(tree);buttons.find(button=>[button.props.children].flat().join('')==='Read task-plan')?.props.onClick();assert.equal(opened?.ref,plan.contentRef);assert.equal(opened?.workspaceId,'w');
 assert.deepEqual(contentReads,[]);const content=await readers.content(opened!.ref,new AbortController().signal,opened!.workspaceId);const authoredBody=renderToStaticMarkup(createElement(AdmittedMarkdown,{content}));assert.match(authoredBody,/<h2>Scope<\/h2>/);assert.match(authoredBody,/Preserve the real source boundary/);assert.match(authoredBody,/<ol>/);assert.match(authoredBody,/Observe the retained result/);assert.deepEqual(contentReads,[plan.contentRef]);
});
test('unresolved task-plan sources stay unavailable while the retained plan remains readable',()=>{
 const {workspace,plan}=taskPlanPresentationFixture('spec-missing');const selection={...initialSelection,workspaceId:'w',artifactPath:plan.path,artifactFamily:plan.family};const markup=renderToStaticMarkup(createElement(SpecificationExplorer,{workspace,selection,navigate:()=>{},onRead:()=>{}}));assert.match(markup,/Declared source specification unavailable/);assert.match(markup,/<h1>Retained local plan<\/h1>/);assert.match(markup,/Retained outcome/);
 plan.data.source_spec_id=null;const fakeContext=renderToStaticMarkup(createElement(SpecificationExplorer,{workspace,selection:{...selection,specificationPath:workspace.specifications[0].path,specificationFamily:'specification'},navigate:()=>{},onRead:()=>{}}));assert.match(fakeContext,/Exact selected task plan or its declared source unavailable/);assert.doesNotMatch(fakeContext,/<h1>Retained local plan<\/h1>|Retained outcome/);
});
test('every explicit workspace view starts fresh and reads no record or content for an empty destination',async()=>{
 const {current}=presentationFixture();const signal=new AbortController().signal;
 const readers:PresentationReaders={record:async()=>assert.fail('unexpected record lookup'),content:async()=>assert.fail('unexpected content lookup')};
 for(const operation of ['overview','agenda','specifications','knowledge','rules','credentials'] as const){
  const encoded=encodeSelection({workspaceId:'w',workspaceView:operation});const pending=readSelection(encoded);assert.equal(pending.operation,operation);
  const resolved=await resolvePresentation(decodeSelection(encoded)!,current,readers,signal);
  assert.deepEqual(resolved,{selection:{...initialSelection,view:'workspace',workspaceId:'w',operation},viewer:null});
 }
});
test('old opaque task plus content links retain exact owner and drill-down, and close leaves the workspace view',async()=>{
 const {current,readers}=presentationFixture();const opaque={workspaceId:'w',recordKey:'b'.repeat(64),specificationKey:'a'.repeat(64),taskKey:'b'.repeat(64),contentRef:'c'.repeat(32)};
 const resolved=await resolvePresentation(decodeSelection(encodeSelection(opaque))!,current,readers,new AbortController().signal);
 assert.equal(resolved.selection.operation,'specifications');assert.equal(resolved.selection.specificationPath,'spec.md');assert.equal(resolved.selection.taskPath,'two/task.yaml');assert.equal(resolved.selection.phasePath,'two/phase.yaml');assert.equal(resolved.selection.planPath,'two/plan.yaml');assert.equal(resolved.viewer?.ref,opaque.contentRef);
 assert.equal(resolved.selection.workspaceId,'w');assert.equal(readSelection(selectionHash(resolved.selection)).operation,'specifications');
 const oldContent=await resolvePresentation({workspaceId:'w',contentRef:opaque.contentRef},current,readers,new AbortController().signal);assert.equal(oldContent.selection.operation,'overview');assert.equal(oldContent.viewer?.ref,opaque.contentRef);
});
test('admission waits for content and refuses wrong view, missing exact target, and mismatched record workspace',async()=>{
 const {current,readers}=presentationFixture();const content=deferred<import('../shared/contracts.ts').Content>();let finished=false;
 const pending=resolvePresentation({workspaceId:'w',workspaceView:'rules',contentRef:'c'.repeat(32)},current,{...readers,content:()=>content.promise},new AbortController().signal).then(value=>{finished=true;return value;});
 await tick();assert.equal(finished,false);content.resolve({kind:'rule',title:'Rule',text:'Admitted'});assert.equal((await pending).selection.operation,'rules');
 await assert.rejects(resolvePresentation({workspaceId:'w',workspaceView:'knowledge',recordKey:'b'.repeat(64)},current,readers,new AbortController().signal),/VIEW_INCOMPATIBLE/);
 await assert.rejects(resolvePresentation({workspaceId:'w',workspaceView:'specifications',recordKey:'d'.repeat(64)},current,readers,new AbortController().signal),/RECORD_UNAVAILABLE/);
 await assert.rejects(resolvePresentation({workspaceId:'w',workspaceView:'overview',contentRef:'c'.repeat(32)},current,{...readers,content:async()=>{throw new Error('CONTENT_UNAVAILABLE');}},new AbortController().signal),/CONTENT_UNAVAILABLE/);
 await assert.rejects(resolvePresentation({workspaceId:'w',recordKey:'a'.repeat(64)},current,{...readers,record:async(...args)=>{const value=await readers.record(...args);return {...value,data:{...value.data,record:{...value.data.record,workspaceId:'wrong'}}};}},new AbortController().signal),/TARGET_UNAVAILABLE/);
});
test('exact note records admit content and use one scene viewer while content-only and distinct legacy targets keep their viewer',async()=>{
 const {current,workspace,readers}=presentationFixture();const first={...note('first'),title:'Same title',path:'notes/first.md',contentRef:'c'.repeat(32)},second={...note('second'),title:'Same title',path:'notes/second.md',contentRef:'d'.repeat(32)};workspace.notes=[first,second];
 const record={recordKey:'e'.repeat(64),workspaceId:'w',collection:'notes' as const,id:second.id,title:second.title,path:second.path,contentRef:second.contentRef,sourceScope:'workspace'};
 const admission=deferred<import('../shared/contracts.ts').Content>();const reads:{ref:string;workspaceId:string|undefined}[]=[];
 const noteReaders:PresentationReaders={...readers,record:async()=>({state:'available',provenance:{},data:{record,detail:{},relationships:{items:[],nextCursor:null},unresolved:{items:[],nextCursor:null}}}),content:async(ref,_signal,workspaceId)=>{reads.push({ref,workspaceId});return admission.promise;}};
 let resolved=false;const pending=resolvePresentation({workspaceId:'w',workspaceView:'knowledge',recordKey:record.recordKey},current,noteReaders,new AbortController().signal).then(value=>{resolved=true;return value;});
 await tick();assert.equal(resolved,false);assert.deepEqual(reads,[{ref:second.contentRef,workspaceId:'w'}]);
 admission.resolve({kind:'note',title:second.title,text:'Exact second note'});const result=await pending;assert.equal(result.selection.noteId,second.id);assert.equal(result.viewer,null);assert.equal(result.selection.operation,'knowledge');
 const old=await resolvePresentation({workspaceId:'w',recordKey:record.recordKey,contentRef:second.contentRef},current,noteReaders,new AbortController().signal);assert.equal(old.selection.noteId,second.id);assert.equal(old.viewer,null);
 const contentOnly=await resolvePresentation({workspaceId:'w',workspaceView:'knowledge',contentRef:second.contentRef},current,noteReaders,new AbortController().signal);assert.equal(contentOnly.selection.noteId,'');assert.equal(contentOnly.viewer?.ref,second.contentRef);
 const distinctLegacy=await resolvePresentation({workspaceId:'w',recordKey:record.recordKey,contentRef:first.contentRef},current,noteReaders,new AbortController().signal);assert.equal(distinctLegacy.selection.noteId,second.id);assert.equal(distinctLegacy.viewer?.ref,first.contentRef);
 await assert.rejects(resolvePresentation({workspaceId:'w',recordKey:record.recordKey},current,{...noteReaders,content:async()=>{throw new Error('CONTENT_UNAVAILABLE');}},new AbortController().signal),/CONTENT_UNAVAILABLE/);
 workspace.notes.push({...second,path:'notes/sibling.md'});await assert.rejects(resolvePresentation({workspaceId:'w',recordKey:record.recordKey},current,noteReaders,new AbortController().signal),/TARGET_UNAVAILABLE/);
});
test('new live command and manual navigation supersede delayed commands before any commit',async()=>{
 const navigation=new LatestNavigation();const old=deferred<string>();const committed:string[]=[];
 const first=navigation.run(()=>old.promise,value=>{committed.push(value);});const rejected=assert.rejects(first,/NAVIGATION_SUPERSEDED/);
 await navigation.run(async()=> 'new',value=>{committed.push(value);});await rejected;old.resolve('old');await tick();assert.deepEqual(committed,['new']);
 const late=deferred<string>();const second=navigation.run(()=>late.promise,value=>{committed.push(value);});const canceled=assert.rejects(second,/NAVIGATION_SUPERSEDED/);navigation.cancel();await canceled;late.resolve('manual overridden');await tick();assert.deepEqual(committed,['new']);
});
test('expired or SDK-canceled admission never commits, including late transport completion',async()=>{
 const navigation=new LatestNavigation();const late=deferred<string>();const committed:string[]=[];
 const expired=navigation.run(()=>late.promise,value=>{committed.push(value);},{expiresAt:Date.now()+10});await assert.rejects(expired,/COMMAND_EXPIRED/);late.resolve('expired');await tick();assert.deepEqual([...committed],[]);
 let loads=0;await assert.rejects(navigation.run(async()=>{loads++;return 'expired';},()=>assert.fail('expired effect'),{expiresAt:Date.now()-1}),/COMMAND_EXPIRED/);assert.equal(loads,0);
 const external=new AbortController();const pending=deferred<string>();const cancelled=navigation.run(()=>pending.promise,value=>{committed.push(value);},{signal:external.signal});const rejection=assert.rejects(cancelled,/COMMAND_CANCELLED/);external.abort();await rejection;pending.resolve('cancelled');await tick();assert.deepEqual(committed,[]);
});
test('navigation result waits for the committed page acknowledgment',async()=>{
 const navigation=new LatestNavigation();const acknowledgment=deferred<void>();let complete=false;let applied=false;
 const result=navigation.run(async()=> 'destination',async()=>{applied=true;await acknowledgment.promise;}).then(()=>{complete=true;});
 await tick();assert.equal(applied,true);assert.equal(complete,false);acknowledgment.resolve();await result;assert.equal(complete,true);
});

import {SprintHistoryReader,mergeSprintHistory} from '../src/state.ts';
import type {Observation,SprintPolicy,SprintHistoryPage,SprintEntry} from '../shared/contracts.ts';
const policyObservation=(enabled:boolean):Observation<SprintPolicy>=>({state:'available',provenance:{},data:{enabled,valid:true,global:{present:true,enabled,valid:true,diagnostics:[]},workspace:{present:false,enabled:true,valid:true,diagnostics:[]},diagnostics:[]}});
const historyPage=(entries:SprintEntry[]=[],extra:Partial<SprintHistoryPage>={}):SprintHistoryPage=>({entries,count:entries.length,total:entries.length,next_cursor:null,range:{first_recorded_at:entries[0]?.recorded_at??null,last_recorded_at:entries.at(-1)?.recorded_at??null},retention:{},partial_history:false,limitations:[],effective_policy:policyObservation(true).data,diagnostics:[],...extra});
test('effective policy gates automatic history, retained reads remain intentional, disabling aborts late auto replies',async()=>{
 const policies=[deferred<Observation<SprintPolicy>>(),deferred<Observation<SprintPolicy>>(),deferred<Observation<SprintPolicy>>()];let policyCalls=0;const reads:{signal:AbortSignal;result:ReturnType<typeof deferred<Observation<SprintHistoryPage>>>;cursor:string|undefined}[]=[];const pages:SprintHistoryPage[]=[];
 const reader=new SprintHistoryReader({policy:()=>policies[policyCalls++].promise,history:(cursor,signal)=>{const result=deferred<Observation<SprintHistoryPage>>();reads.push({signal,result,cursor});return result.promise},onPolicy:()=>{},onPage:p=>pages.push(p),onError:()=>{},onPolicyError:()=>{},onBusy:()=>{},schedule:()=>1,cancel:()=>{}});
 reader.setActive(true);policies[0].resolve(policyObservation(false));await tick();assert.equal(reads.length,0,'disabled policy must not open history');
 const manual=reader.read('retained-page');assert.equal(reads.length,1);assert.equal(reads[0].cursor,'retained-page');reads[0].result.resolve({state:'empty',provenance:{},data:historyPage()});await manual;assert.equal(pages.length,1);
 reader.refreshPolicy();policies[1].resolve(policyObservation(true));await tick();assert.equal(reads.length,2);
 reader.refreshPolicy();policies[2].resolve(policyObservation(false));await tick();assert.equal(reads[1].signal.aborted,true);reads[1].result.resolve({state:'empty',provenance:{},data:historyPage()});await tick();assert.equal(pages.length,1,'late disabled automatic response cannot commit');
 reader.dispose();
});
test('history cancellation and disposal prevent obsolete manual page effects',async()=>{
 const pending=deferred<Observation<SprintHistoryPage>>();let committed=0;let signal:AbortSignal|undefined;
 const reader=new SprintHistoryReader({policy:async()=>policyObservation(false),history:(_cursor,s)=>{signal=s;return pending.promise},onPolicy:()=>{},onPage:()=>committed++,onError:()=>{},onPolicyError:()=>{},onBusy:()=>{},schedule:()=>1,cancel:()=>{}});
 const request=reader.read();reader.cancel();assert.equal(signal?.aborted,true);reader.dispose();pending.resolve({state:'empty',provenance:{},data:historyPage()});await request;assert.equal(committed,0);
});
test('chronological page reconciliation preserves producer order and resets entries after retained cleanup',()=>{
 const entry=(id:string):SprintEntry=>({schema_version:1,id,workspace_id:'w',recorded_at:'2026-10-23T00:00:00Z',kind:'comment',text:id,target:{type:'workspace'}});
 const first=historyPage([entry('z')],{total:2,next_cursor:'later'});const second=historyPage([entry('a')],{total:2});const merged=mergeSprintHistory(first,second,true);assert.deepEqual(merged.entries.map(e=>e.id),['z','a'],'equal instants retain core sequence, not lexical ID order');assert.equal(merged.next_cursor,null);
 const cleared=historyPage([],{partial_history:true,limitations:['Selected history cleared.']});assert.deepEqual(mergeSprintHistory(merged,cleared).entries,[]);assert.equal(mergeSprintHistory(merged,cleared).partial_history,true);
});

test('retained cleanup invalidates cached middle entries even when count and boundary times stay equal',()=>{
 const entry=(id:string,time:string):SprintEntry=>({schema_version:1,id,workspace_id:'w',recorded_at:time,kind:'comment',text:id,target:{type:'workspace'}});
 const first=entry('first','2026-10-23T00:00:00Z'),removed=entry('removed','2026-10-23T00:01:00Z'),last=entry('last','2026-10-23T00:02:00Z');
 const old=historyPage([first,removed,last],{total:3,next_cursor:'obsolete',range:{first_recorded_at:first.recorded_at,last_recorded_at:last.recorded_at},retention:{cleared_entries:0,pruned_entries:0,retained_entries:3,compressed_bytes:300}});
 const fresh=historyPage([first],{total:3,next_cursor:'fresh',range:old.range,retention:{cleared_entries:1,pruned_entries:0,retained_entries:3,compressed_bytes:300},partial_history:true});
 const merged=mergeSprintHistory(old,fresh);assert.deepEqual(merged.entries.map(e=>e.id),['first']);assert.equal(merged.next_cursor,'fresh');assert.equal(merged.partial_history,true);
});
test('an append replaces stale opaque continuation while retaining previously loaded unremoved text',()=>{
 const entry=(id:string):SprintEntry=>({schema_version:1,id,workspace_id:'w',recorded_at:'2026-10-23T00:00:00Z',kind:'comment',text:id,target:{type:'workspace'}});
 const old=historyPage([entry('first'),entry('loaded-later')],{total:3,next_cursor:'old-generation',retention:{cleared_entries:0,pruned_entries:0,retained_entries:3,compressed_bytes:300}});
 const next=historyPage([entry('first')],{total:4,next_cursor:'fresh-generation',retention:{cleared_entries:0,pruned_entries:0,retained_entries:4,compressed_bytes:400}});
 const merged=mergeSprintHistory(old,next);assert.deepEqual(merged.entries.map(e=>e.id),['first','loaded-later']);assert.equal(merged.next_cursor,'fresh-generation');
});

test('outline stages present canonical execution path, disposition and intended outcome without inventing v1 path',()=>{
 const outline=(version:number):Artifact=>({id:'outline-native',family:'outline-specification',artifactType:'outline-specification',title:'Native outline',path:'outline.md',schemaVersion:version,status:'verified',lifecycle:'active',data:{stages:[{id:'stage-native',title:'Native stage',disposition:'selected',intended_outcome:'Produce the measured outcome',...(version===2?{execution_path:'full'}:{})}]},references:[]});
 const render=(version:number)=>{const artifact=outline(version);const workspace={id:'w',specifications:[artifact],artifacts:[artifact],relationships:[],unresolved:[],timelines:[],diagnostics:[]} as unknown as import('../shared/contracts.ts').Workspace;return renderToStaticMarkup(createElement(SpecificationExplorer,{workspace,selection:{...initialSelection,workspaceId:'w',specificationPath:artifact.path,specificationFamily:artifact.family},navigate:()=>{},onRead:()=>{}}))};
 const v2=render(2);assert.match(v2,/Execution path: full/);assert.match(v2,/Disposition: selected/);assert.match(v2,/Produce the measured outcome/);assert.doesNotMatch(v2,/Execution mode:|State: Unavailable/);
 const v1=render(1);assert.match(v1,/Execution path: Not declared/);assert.match(v1,/Disposition: selected/);assert.match(v1,/Produce the measured outcome/);assert.doesNotMatch(v1,/Execution path: full|Execution path: lightweight/);
});

test('agenda source-note Explore follows its admitted collection and back retains exact planning context',async()=>{
 const {current,workspace,readers}=presentationFixture();const sourceNote={...note('oq-migrated'),path:'notes/oq-migrated.md',contentRef:'c'.repeat(32)};workspace.notes=[sourceNote];
 const key='e'.repeat(64);const record={recordKey:key,workspaceId:'w',collection:'notes' as const,id:sourceNote.id,title:sourceNote.title,path:sourceNote.path,contentRef:sourceNote.contentRef,sourceScope:'workspace'};
 const noteReaders:PresentationReaders={...readers,record:async()=>({state:'available',provenance:{},data:{record,detail:{},relationships:{items:[],nextCursor:null},unresolved:{items:[],nextCursor:null}}})};
 const link:import('../shared/contracts.ts').PlanningLink={reference:{type:'source_note',id:sourceNote.id},workspaceId:'w',state:'available',recordKey:key,contentRef:sourceNote.contentRef,progress:{acceptedResults:[],closures:[],currentAmendment:null}};
 const previous={...initialSelection,view:'workspace' as const,workspaceId:'w',operation:'agenda' as const,artifactPath:'agendas/agenda-one.agenda.yaml',artifactFamily:'agenda',agendaLayout:'board' as const,agendaStatus:'open',sprintId:'sprint-one'};
 const back=selectionHash(previous);const fragment=planningRecordFragment(link);const resolved=await resolvePresentation(decodeSelection(fragment)!,current,noteReaders,new AbortController().signal);
 assert.equal(resolved.selection.operation,'knowledge');assert.equal(resolved.selection.noteId,sourceNote.id);assert.equal(resolved.selection.recordKey,key);assert.equal(decodeSelection(fragment)?.workspaceView,undefined);assert.deepEqual(readSelection(back),previous);
});

test('manual refresh performs only explicit reads; live pause aborts late commits and visibility stays quiet',async()=>{
 let loads=0,commits=0;const tasks=new Map<number,()=>void>();let index=0;const signals:AbortSignal[]=[];const resolvers:((value:number)=>void)[]=[];
 const loop=new RefreshLoop<number>({automatic:false,load:signal=>{loads++;signals.push(signal);return new Promise(resolve=>resolvers.push(resolve))},commit:()=>commits++,fail:()=>{},schedule:work=>{tasks.set(++index,work);return index},cancel:id=>{tasks.delete(id as number)}});
 loop.setActive(true);assert.equal(loads,0);loop.refresh();assert.equal(loads,1);resolvers.shift()!(1);await new Promise(r=>setImmediate(r));assert.equal(commits,1);assert.equal(tasks.size,0);
 loop.setActive(false);loop.setActive(true);assert.equal(loads,1);loop.setAutomatic(true);assert.equal(loads,2);loop.setAutomatic(false);assert.equal(signals.at(-1)!.aborted,true);resolvers.shift()!(2);await new Promise(r=>setImmediate(r));assert.equal(commits,1);assert.equal(tasks.size,0);loop.dispose();
});

import {readLivePreference,observationFor,observationReady} from '../src/refresh.tsx';
test('live preference defaults to event-driven Live with explicit Pause override, and detail navigation cannot render an unloaded projection as empty',()=>{
 assert.equal(readLivePreference({getItem:()=>null}),true);
 assert.equal(readLivePreference({getItem:()=>'false'}),false);
 assert.equal(readLivePreference({getItem:()=>{throw new Error('storage unavailable')}}),true);assert.equal(readLivePreference({getItem:()=> 'true'}),true);
 const selection={...initialSelection,view:'workspace' as const,workspaceId:'w',operation:'specifications' as const,specificationPath:'spec.md'};
 const query=observationFor(selection,'#/workspace');assert.deepEqual(query,{view:'workspace',workspaceId:'w',operation:'specifications',detail:true});
 const catalog={request:{view:'workspace',workspaceId:'w',operation:'specifications'},workspaces:[{id:'w',available:true,projection:'specifications'}]} as Snapshot;
 assert.equal(observationReady(catalog,query),false);assert.equal(observationReady({...catalog,workspaces:[{id:'w',available:true,projection:'detail'} as any]},query),true);
 assert.deepEqual(observationFor(selection,'#/dashboard'),query);
});

test('completed missing or unavailable exact workspace requests leave loading and render the refusal',()=>{
 const query={view:'workspace',workspaceId:'w',operation:'specifications',detail:true} as const;
 for(const workspaces of [[],[{id:'w',available:false,reason:'Binding unavailable'}]])assert.equal(observationReady({request:query,workspaces} as Snapshot,query),true);
});

test('view-only opaque links keep section projections; opaque targets explicitly demand detail',()=>{
 for(const operation of ['rules','credentials','remote'] as const){const query=observationFor(initialSelection,encodeSelection({workspaceId:'w',workspaceView:operation}));assert.deepEqual(query,{view:'workspace',workspaceId:'w',operation,detail:false});}
 assert.equal((observationFor(initialSelection,encodeSelection({workspaceId:'w',recordKey:'a'.repeat(64)})) as {detail?:boolean}).detail,true);
});
test('pausing an enabled automatic history read clears busy; explicit retained read remains usable while paused',async()=>{
 let busy=false;const pending:{signal:AbortSignal;result:ReturnType<typeof deferred<Observation<SprintHistoryPage>>>}[]=[];
 const reader=new SprintHistoryReader({policy:async()=>policyObservation(true),history:(_cursor,signal)=>{const result=deferred<Observation<SprintHistoryPage>>();pending.push({signal,result});return result.promise},onPolicy:()=>{},onPage:()=>{},onError:()=>{},onPolicyError:()=>{},onBusy:value=>busy=value,schedule:()=>1,cancel:()=>{}});
 reader.setActive(true);await tick();assert.equal(busy,true);reader.setActive(false);assert.equal(pending[0].signal.aborted,true);assert.equal(busy,false);
 const manual=reader.read();assert.equal(busy,true);reader.setActive(false);assert.equal(busy,true);pending[1].result.resolve({state:'empty',provenance:{},data:historyPage()});await manual;assert.equal(busy,false);reader.dispose();
});

test('canonical query-string URLs boot directly into workspace observations with legacy #wb= fallback',()=>{
 const specKey='a'.repeat(64);
 const queryStr=encodeSelectionQuery({workspaceId:'wb-main',workspaceView:'specifications',recordKey:specKey,section:'questions'});
 const fromQuery=readSelectionFromLocation(queryStr,'');
 assert.equal(fromQuery.view,'workspace');
 assert.equal(fromQuery.workspaceId,'wb-main');
 assert.equal(fromQuery.operation,'specifications');
 assert.equal(fromQuery.recordKey,specKey);
 assert.equal(fromQuery.section,'questions');

 // observationFor queries view=workspace (not dashboard) directly from query string
 const obs=observationFor(initialSelection,'',queryStr);
 assert.deepEqual(obs,{view:'workspace',workspaceId:'wb-main',operation:'specifications',detail:true});

 // Query-first precedence over legacy #wb= hash; legacy #wb= still works when search is empty
 const legacyHash=encodeSelection({workspaceId:'wb-legacy',workspaceView:'rules'});
 assert.equal(readSelectionFromLocation(queryStr,legacyHash).workspaceId,'wb-main');
 assert.equal(readSelectionFromLocation('',legacyHash).workspaceId,'wb-legacy');
 assert.deepEqual(observationFor(initialSelection,legacyHash,''),{view:'workspace',workspaceId:'wb-legacy',operation:'rules',detail:false});

 // leaveRevokedChannelRoute resets /p/:channelId cleanly back to / and ignores ordinary /
 const replaced:string[]=[];
 const hist={replaceState:(_d:unknown,_t:string,url?:string|URL|null)=>{if(url)replaced.push(String(url));}};
 assert.equal(leaveRevokedChannelRoute({pathname:'/p/'+'f'.repeat(32)},hist),true);
 assert.deepEqual(replaced,['/']);
 assert.equal(leaveRevokedChannelRoute({pathname:'/'},hist),false);
 assert.deepEqual(replaced,['/']);
});

test('resolvePresentation reuses already-admitted artifact recordKeys from fresh snapshot without redundant /api/record fetches',async()=>{
 const {current,workspace}=presentationFixture();
 const rootKey='a'.repeat(64);
 const taskKey='b'.repeat(64);
 workspace.specifications[0].recordKey=rootKey;
 workspace.artifacts[0].recordKey=rootKey;
 workspace.artifacts[1].recordKey=taskKey;
 let recordCalls=0;
 const readers:PresentationReaders={
  record:async()=>{recordCalls++;throw new Error('should not fetch cached artifact records');},
  content:async()=>({kind:'artifact',title:'Doc',text:'Body'}),
 };
 const resolved=await resolvePresentation({workspaceId:'w',workspaceView:'specifications',recordKey:taskKey,specificationKey:rootKey,taskKey},current,readers,new AbortController().signal);
 assert.equal(recordCalls,0);
 assert.equal(resolved.selection.operation,'specifications');
 assert.equal(resolved.selection.specificationPath,'spec.md');
 assert.equal(resolved.selection.taskPath,'two/task.yaml');
});

test('api.ts suppresses wb-auth-expired on 401 scopeRequired="full" while preserving logout on ordinary 401',async()=>{
 const originalFetch=globalThis.fetch;
 const originalWindow=(globalThis as Record<string,unknown>).window;
 const events:string[]=[];
 (globalThis as Record<string,unknown>).window={dispatchEvent:(ev:Event)=>{events.push(ev.type);return true;}};
 try{
  globalThis.fetch=(async()=>new Response(JSON.stringify({error:'AUTH_REQUIRED',scopeRequired:'full'}),{status:401,headers:{'Content-Type':'application/json'}})) as typeof fetch;
  await assert.rejects(
   ()=>apiRequest('/api/storage/wb-1'),
   (err:unknown)=>err instanceof ApiError&&err.status===401&&err.code==='AUTH_REQUIRED'&&err.scopeRequired==='full',
  );
  assert.deepEqual(events,[],'scopeRequired="full" 401 must NEVER dispatch wb-auth-expired');

  globalThis.fetch=(async()=>new Response(JSON.stringify({error:'AUTH_REQUIRED'}),{status:401,headers:{'Content-Type':'application/json'}})) as typeof fetch;
  await assert.rejects(
   ()=>apiRequest('/api/snapshot'),
   (err:unknown)=>err instanceof ApiError&&err.status===401&&err.scopeRequired===undefined,
  );
  assert.deepEqual(events,['wb-auth-expired'],'ordinary 401 must still dispatch wb-auth-expired');
 }finally{
  globalThis.fetch=originalFetch;
  if(originalWindow===undefined)delete (globalThis as Record<string,unknown>).window;
  else (globalThis as Record<string,unknown>).window=originalWindow;
 }
});
