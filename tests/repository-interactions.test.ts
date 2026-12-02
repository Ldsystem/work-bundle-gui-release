import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeSelection,encodeSelection,selectionSchema} from '../shared/navigation.ts';
import {initialSelection,readSelection,selectionHash} from '../src/state.ts';

const repository={workspaceId:'workspace-a',workspaceView:'repository',repositoryId:'source-a',itemKey:'a'.repeat(64),commit:'b'.repeat(40)} as const;
test('repository selection round trips root, directory and file without weakening artifact links',()=>{
 for(const path of [undefined,'src/','src/main.ts']){
  const target={...repository,...(path?{path}:{})};
  assert.equal(selectionSchema.safeParse(target).success,true);
  const fragment=encodeSelection(target as any);assert.deepEqual(decodeSelection(fragment),target);
  const selected=readSelection(fragment);assert.equal(selected.operation,'repository');
  assert.equal((selected as any).repositoryId,'source-a');assert.equal((selected as any).path,path??'');
  assert.deepEqual(decodeSelection(selectionHash(selected)),target);
 }
 assert.deepEqual(decodeSelection(encodeSelection({workspaceId:'workspace-a',recordKey:'c'.repeat(64)})),{workspaceId:'workspace-a',recordKey:'c'.repeat(64)});
});
test('repository fields cannot accompany artifact selections, unrelated views or incomplete paths',()=>{
 for(const value of [{...repository,workspaceView:'overview'},{...repository,workspaceView:'remote'},{...repository,recordKey:'c'.repeat(64)},{...repository,commit:undefined,path:'src/'},{...repository,path:'src//'}, {...repository,path:'../private'}])assert.equal(selectionSchema.safeParse(value).success,false);
});

import {RepositoryReadSlot,repositoryReadIntents} from '../src/state.ts';
import {countText,liveMetricParts,projectRepository} from '../src/repository/derive.ts';
import {complete,known,unknown,unloaded,type RepositoryInventory,type RepositoryCheckout,type RepositoryItem} from '../shared/repository.ts';
const tick=()=>new Promise<void>(r=>setImmediate(r));
test('changing repository clears the prior result and cancels late transport publication',async()=>{
 const values:(string|null)[]=[],signals:AbortSignal[]=[];let oldResolve!:(value:string)=>void,newResolve!:(value:string)=>void;
 const slot=new RepositoryReadSlot<string>(value=>values.push(value));
 const old=slot.read(signal=>{signals.push(signal);return new Promise(r=>oldResolve=r)});oldResolve('repo-a');await old;
 const stale=slot.read(signal=>{signals.push(signal);return new Promise(r=>oldResolve=r)});
 const current=slot.read(signal=>{signals.push(signal);return new Promise(r=>newResolve=r)});
 assert.equal(signals[1].aborted,true);assert.equal(values.at(-1),null);
 newResolve('repo-b');await current;oldResolve('late repo-a');await stale;assert.equal(values.at(-1),'repo-b');assert.ok(!values.includes('late repo-a'));slot.dispose();
});
test('inventory selection never schedules history or blob work until explicitly selected',()=>{
 const selected={...initialSelection,workspaceId:'w',repositoryId:'r'};
 assert.deepEqual(repositoryReadIntents(selected),[]);
 assert.deepEqual(repositoryReadIntents({...selected,itemKey:'a'.repeat(64)}).map(q=>q.operation),['log']);
 assert.deepEqual(repositoryReadIntents({...selected,commit:'b'.repeat(40),path:'src/'}).map(q=>q.operation),['commit','tree']);
 const file=repositoryReadIntents({...selected,commit:'b'.repeat(40),path:'src/main.ts'});assert.deepEqual(file.map(q=>q.operation),['commit','tree','blob']);
 assert.equal((file.find(q=>q.operation==='tree') as any).directory,'src');assert.equal((file.find(q=>q.operation==='blob') as any).maxChars,65536);
});
const zero={state:'known',value:0} as const;
const counts={branches:zero,checkouts:zero,ownedCheckouts:zero,changed:zero,integrated:zero,accepted:zero,attributed:zero,unattributed:zero,unknownAttribution:zero,retiredOrMissing:zero};
test('unknown, intentionally unloaded and partial counts never become complete zero',()=>{
 assert.equal(countText({state:'not-loaded'}),'Not loaded');assert.equal(countText({state:'unavailable',reason:'ATTRIBUTION_UNAVAILABLE'}),'Unavailable');assert.equal(countText({state:'partial',minimum:0,unknownItems:3}),'0+');
 const metric=liveMetricParts({...counts,unattributed:{state:'not-loaded'},unknownAttribution:{state:'known',value:3}}).map(p=>p.text).join(' · ');
 assert.match(metric,/Attribution not loaded/);assert.match(metric,/3 attribution unknown/);assert.doesNotMatch(metric,/0 unattributed/);
});
test('live projection preserves every checkout and historical accepted task facts without current native ownership',()=>{
 const checkout=(key:string):RepositoryCheckout=>({checkoutKey:key.repeat(64),path:'/synthetic/'+key,presence:known('present'),type:unknown(),branch:known('refs/heads/topic'),tip:known('b'.repeat(40)),status:unknown(),associations:{items:[],coverage:unloaded},drift:[],acceptance:unknown(),acceptanceFreshness:unknown()});
 const item:RepositoryItem={itemKey:'a'.repeat(64),rowKind:'branch',branch:known('refs/heads/topic'),tip:known('b'.repeat(40)),checkouts:{items:[checkout('c'),checkout('d')],coverage:complete},status:unknown(),associations:{items:[],coverage:unloaded},acceptance:known(true),ancestry:unknown(),upstream:unknown(),mandatoryRoles:[],latestChain:unknown(),additionalTaskCount:{state:'not-loaded'}};
 const inventory:RepositoryInventory={schemaVersion:1,repositoryId:'r',observedAt:'2026-10-26T00:00:00Z',defaultBranch:known('refs/heads/main'),remoteHost:unknown(),member:unknown(),counts:{...counts,checkouts:{state:'known',value:2},accepted:{state:'known',value:1}},coverage:complete,detail:'owners',mandatoryBranches:{items:[],coverage:complete},items:[item],nextCursor:null,producerCoverage:{runtime_records:complete,bindings:complete,owner_chains:unloaded,accepted_results:unloaded}};
 const draft=projectRepository(inventory,{itemKey:item.itemKey,commit:'',path:''});assert.equal(draft.items[0].live?.checkouts.items.length,2);assert.equal(draft.items[0].workingTree.state,'unknown');assert.equal(draft.items[0].owner,'unknown');assert.equal(draft.items[0].acceptance,'accepted-result');assert.equal(draft.inventory?.counts.accepted.state,'known');assert.equal(draft.preview.path,'');assert.deepEqual(draft.commits,[]);
});

import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {RepositoryView,type RepositoryControls} from '../src/components/repository/RepositoryView.tsx';
import {CommitGraph} from '../src/components/repository/CommitGraph.tsx';
import {primaryDraft} from '../src/repository/fixtures.ts';
import {api} from '../src/api.ts';
test('inherited controls are native selected buttons and dispatch exact item, commit and path identities',()=>{
 const events:string[]=[],controls:RepositoryControls={workspaceId:'w',selectItem:key=>events.push('item:'+key),selectCommit:key=>events.push('commit:'+key),selectPath:path=>events.push('path:'+path),inventoryFirst:()=>{},logFirst:()=>{},busy:{},errors:{},selectedPath:'',blobOffset:0};
 const draft={...primaryDraft,preview:{path:'',text:''}},view=RepositoryView({draft,controls});
 const buttons:any[]=[];function walk(node:any):void{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return;}if(node.type==='button')buttons.push(node);if(typeof node.type==='function'&&!['Clip','CopyButton','Copyable'].includes(node.type.name))walk(node.type(node.props));else walk(node.props?.children);}walk(view);
 const item=buttons.find(b=>b.props.className==='mono item-branch'&&b.props['aria-pressed']);assert.ok(item);item.props.onClick();assert.equal(events.at(-1),'item:'+draft.selectedKey);
 const commit=buttons.find(b=>b.props.className==='commit-sha mono'&&b.props['aria-pressed']);assert.ok(commit);commit.props.onClick();assert.equal(events.at(-1),'commit:'+draft.selectedCommit);
 const file=buttons.find(b=>b.props.className==='mono'&&b.props.children?.props?.text===draft.selectedCommitFiles[0].path);assert.ok(file);file.props.onClick();assert.equal(events.at(-1),'path:'+draft.selectedCommitFiles[0].path);
 const html=renderToStaticMarkup(view);assert.match(html,/aria-pressed="true"/);assert.doesNotMatch(html,/Admission decided in stage 2/);
 const commits=Array.from({length:150},(_,i)=>({id:i.toString(16).padStart(40,'0'),parents:[],subject:'commit '+i,date:'2026-10-26T00:00:00Z',refs:[]}));
 const bounded=renderToStaticMarkup(createElement(CommitGraph,{commits,selected:'',onSelect:()=>{}}));assert.equal((bounded.match(/class="commit-row/g)??[]).length,100);
});
test('repository transport rejects a valid-shaped response for another repository or exact commit',async()=>{
 const original=globalThis.fetch,commit='b'.repeat(40);let returned={schemaVersion:1,repositoryId:'foreign',commit,path:'file.ts',text:'safe',totalChars:4,nextOffset:null};
 globalThis.fetch=async()=>new Response(JSON.stringify({state:'available',provenance:{},data:returned}),{status:200,headers:{'Content-Type':'application/json'}});
 try{const query={workspaceId:'w',repositoryId:'selected',operation:'blob' as const,commit,path:'file.ts'};await assert.rejects(()=>api.repository(query,new AbortController().signal),/REPOSITORY_UNAVAILABLE/);returned={...returned,repositoryId:'selected',commit:'c'.repeat(40)};await assert.rejects(()=>api.repository(query,new AbortController().signal),/REPOSITORY_UNAVAILABLE/);returned={...returned,commit};assert.equal((await api.repository(query,new AbortController().signal)).state,'available');}finally{globalThis.fetch=original}
});

import {repositoryOptions} from '../src/state.ts';
test('repository chooser uses admitted metadata IDs without Git summary work or a first-row fallback',()=>{
 assert.deepEqual(repositoryOptions({repositories:[],metadata:{source_repositories:[{id:'selected'},{id:'other'},{id:'../invalid'}]}}),['selected','other']);
 assert.deepEqual(repositoryOptions({repositories:[{id:'same',available:true}],metadata:{source_repositories:[{id:'same'}]}}),['same']);
 assert.equal(readSelection(encodeSelection({workspaceId:'w',workspaceView:'repository'})).repositoryId,'');
});

import {RepositoryInventoryPager} from '../src/state.ts';
test('chooser entry commits the page scope so selecting a loaded row reuses inventory; off-page seek and refresh remain exact',()=>{
 const main='a'.repeat(64),offPage='b'.repeat(64),pager=new RepositoryInventoryPager({scope:':capture-1'});
 const entry=pager.current('member:capture-1','');assert.equal(entry.anchor,undefined);
 assert.strictEqual(pager.current('member:capture-1',main),entry,'an ordinary loaded-row click must preserve the exact inventory query');
 pager.set({scope:'member:capture-1',anchor:offPage});const sought=pager.current('member:capture-1',offPage);assert.equal(sought.anchor,offPage);
 assert.strictEqual(pager.current('member:capture-1',main),sought,'a loaded-row selection on the sought page also reuses that observation');
 pager.set({scope:'member:capture-1',cursor:'captured-next'});assert.equal(pager.current('member:capture-1',main).cursor,'captured-next');
 const refreshed=pager.current('member:capture-2',main);assert.deepEqual(refreshed,{scope:'member:capture-2',anchor:main});
 assert.strictEqual(pager.current('member:capture-2',offPage),refreshed,'scope transition must persist before later selection renders');
 assert.deepEqual(pager.current('other:capture-2',''),{scope:'other:capture-2',anchor:undefined});
});
