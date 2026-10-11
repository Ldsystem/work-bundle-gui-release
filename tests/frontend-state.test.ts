import test from 'node:test';
import assert from 'node:assert/strict';
import { initialSelection, readSelection, selectionHash, reconcileSnapshot, RefreshLoop, buildKnowledgeLayout } from '../src/state.ts';
import type { Snapshot } from '../shared/contracts.ts';

const snapshot=()=>({revision:'a',capturedAt:'now',workspaces:[{id:'one',slug:'First',notes:[{id:'n',title:'Note'}]},{id:'two',slug:'Second',notes:[]}],rules:[],defects:[],invocations:{state:'unavailable'},contracts:{catalog:'current',families:[]},diagnostics:[]}) as unknown as Snapshot;
test('history round trip retains exact workspace, operation, task, category, viewer and note identities',()=>{
 const chosen={...initialSelection,view:'workspace' as const,workspaceId:'one / two',operation:'specifications' as const,specificationId:'s',taskId:'t',category:'project-files',itemRef:'opaque',noteId:'n'};
 assert.deepEqual(readSelection(selectionHash(chosen)),chosen);
 assert.equal(readSelection('#/workspace?op=write').operation,'overview');
 assert.equal(readSelection('#/records').view,'dashboard');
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
