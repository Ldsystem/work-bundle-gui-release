import test from 'node:test';
import assert from 'node:assert/strict';
import { initialSelection, readSelection, selectionHash, reconcileSnapshot, RefreshLoop, buildKnowledgeLayout, exactArtifact, exactTask, elapsedLabel } from '../src/state.ts';
import { encodeSelection, decodeSelection } from '../shared/navigation.ts';
import type { Artifact, TimelinePlan, Snapshot } from '../shared/contracts.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpecificationExplorer } from '../src/App.tsx';
import TaskTimeline from '../src/components/TaskTimeline.tsx';
import { AdmittedMarkdown, AdmittedLinks } from '../src/components/ReadOnlyViewer.tsx';
import * as THREE from 'three';
import { projectSceneLabel, sceneLabelsOverlap } from '../src/components/KnowledgeScene.tsx';

const snapshot=()=>({revision:'a',capturedAt:'now',workspaces:[{id:'one',slug:'First',notes:[{id:'n',title:'Note'}]},{id:'two',slug:'Second',notes:[]}],rules:[],defects:[],invocations:{state:'unavailable'},contracts:{catalog:'current',families:[]},diagnostics:[]}) as unknown as Snapshot;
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
 const tree=TaskTimeline({plans:[make('one'),make('two')],selection:initialSelection,navigate:p=>{patch=p;}});
 const buttons:any[]=[];const walk=(node:any)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return;}if(node.type==='button'&&node.props['data-task-path'])buttons.push(node);walk(node.props?.children);};walk(tree);
 buttons.find(b=>b.props['data-task-path']==='two/task.yaml').props.onClick();
 assert.equal(patch?.taskPath,'two/task.yaml');assert.equal(patch?.planPath,'two/plan.yaml');assert.equal(patch?.phasePath,'two/phase.yaml');
});
test('opaque admitted keys round trip without path resolution or nearest-ID fallback',()=>{
 const opaque={workspaceId:'w2',recordKey:'a'.repeat(64),specificationKey:'b'.repeat(64),taskKey:'c'.repeat(64)};
 const fragment=encodeSelection(opaque);const selected=readSelection(fragment);
 assert.equal(selected.workspaceId,'w2');assert.equal(selected.recordKey,opaque.recordKey);assert.equal(selected.specificationPath,'');assert.equal(selected.taskPath,'');
 assert.deepEqual(decodeSelection(selectionHash(selected)),opaque);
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
 const render=(patch:Partial<typeof selection>)=>renderToStaticMarkup(createElement(SpecificationExplorer,{workspace,selection:{...selection,...patch},navigate:()=>{},onRead:()=>{}}));
 const light=render({});assert.match(light,/inline measured delivery/);assert.doesNotMatch(light,/SVG task timeline/);assert.match(light,/stages.specification_id/);
 const full=render({artifactPath:'ordinary.md',artifactFamily:'specification',breadcrumbs:['outline.md','ordinary.md']});assert.match(full,/Exact ordinary plan/);assert.match(full,/Specification context/);assert.match(full,/SVG task timeline for Exact ordinary plan/);assert.match(full,/SVG task timeline for Second exact plan/);
 const selectedPlan=render({artifactPath:'plan.yaml',artifactFamily:'root-plan',breadcrumbs:['outline.md','ordinary.md','plan.yaml']});assert.match(selectedPlan,/SVG task timeline for Exact ordinary plan/);assert.doesNotMatch(selectedPlan,/SVG task timeline for Second exact plan/);
 const detail=render({artifactPath:'result.yaml',artifactFamily:'executor-result'});assert.match(detail,/Outgoing/);assert.match(detail,/plan_id/);assert.match(detail,/missing-owner/);assert.match(detail,/executor-result/);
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
