import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {RepositoryView,type RepositoryControls} from '../src/components/repository/RepositoryView.tsx';
import {CommitGraph} from '../src/components/repository/CommitGraph.tsx';
import {primaryDraft} from '../src/repository/fixtures.ts';
import {projectRepository} from '../src/repository/derive.ts';
import {complete,known,unknown,unloaded,type RepositoryInventory,type RepositoryItem} from '../shared/repository.ts';

const sha='a'.repeat(40),parent='b'.repeat(40),base='c'.repeat(40);
const controls:RepositoryControls={workspaceId:'workspace',selectItem:()=>{},selectCommit:()=>{},selectPath:()=>{},inventoryFirst:()=>{},logFirst:()=>{},busy:{},errors:{},selectedPath:'src/deep/file.ts',blobOffset:0,parents:[parent]};
const render=(draft:typeof primaryDraft)=>renderToStaticMarkup(createElement(RepositoryView,{draft,controls}));
const values=(html:string)=>[...html.matchAll(/data-copy-value="([^"]*)"/g)].map(m=>m[1]);
function validControls(html:string){
 const stack:string[]=[];
 for(const token of html.matchAll(/<\/?(button|a|summary)\b[^>]*>/g)){
  const name=token[1];
  if(token[0].startsWith('</')){assert.equal(stack.pop(),name);continue;}
  if(name==='button')assert.equal(stack.length,0,'copy/select buttons must not nest in buttons, links or summaries');
  stack.push(name);
 }
 assert.equal(stack.length,0);
}

test('commit copying retains full SHAs and the raw ref corresponding to the visible label',()=>{
 const html=renderToStaticMarkup(createElement(CommitGraph,{commits:[{id:sha,parents:[],subject:'Subject',date:primaryDraft.observedAt,refs:['HEAD','refs/heads/topic','refs/tags/hidden']}],selected:sha,onSelect:()=>{}}));
 assert.deepEqual(values(html),[sha,'refs/heads/topic']);
 assert.match(html,/>aaaaaaa</);assert.match(html,/>topic</);assert.match(html,/\+1/);
 assert.ok(!values(html).includes('topic'));assert.ok(!values(html).includes('refs/tags/hidden'));validControls(html);
});

test('repository draft copies displayed IDs, refs and complete paths without exposing routing keys',()=>{
 const selected={...primaryDraft.items[1],key:'opaque-routing-key',head:known(sha),runtime:{...primaryDraft.items[1].runtime!,baseCommit:base}};
 const draft={...primaryDraft,items:[selected],selectedKey:selected.key,selectedCommit:sha,preview:{path:'',text:''},selectedCommitFiles:[{path:'src/deep/file.ts',status:'M' as const}],tree:[{path:'src/deep',type:'tree' as const},{path:'src/deep/file.ts',type:'blob' as const}]};
 const html=render(draft),copied=values(html);
 for(const value of [draft.repositoryId,draft.defaultBranch,selected.path!,selected.branch.state==='known'?selected.branch.value!:'',sha,base,selected.runtime.executionId!,parent,'src/deep/','src/','src/deep/file.ts','task-perspective-catalog','accepted-perspective-catalog'])assert.ok(copied.includes(value),'missing copy target '+value);
 assert.ok(!copied.includes(selected.key));assert.ok(!copied.includes('file.ts'));assert.ok(!copied.includes('deep'));assert.ok(!copied.includes('aaaaaaa'));validControls(html);
 assert.ok(copied.filter(value=>value==='src/deep/').length>=2,'both breadcrumb and basename tree entry copy the full directory path');
});

test('live display refs copy their original inventory refs and checkout tips',()=>{
 const zero=known(0),counts={branches:zero,checkouts:zero,ownedCheckouts:zero,changed:zero,integrated:zero,accepted:zero,attributed:zero,unattributed:zero,unknownAttribution:zero,retiredOrMissing:zero};
 const checkoutTip='e'.repeat(40);
 const item:RepositoryItem={itemKey:'opaque-item',rowKind:'branch',branch:known('refs/heads/topic'),tip:known(sha),checkouts:{items:[{checkoutKey:'opaque-checkout',path:'relative/checkout',presence:known('present'),type:known('member-checkout'),branch:known('refs/heads/topic'),tip:known(checkoutTip),status:unknown(),associations:{items:[],coverage:complete},drift:[],acceptance:unknown(),acceptanceFreshness:unknown()}],coverage:complete},status:unknown(),associations:{items:[],coverage:complete},acceptance:unknown(),ancestry:unknown(),upstream:known({ref:'refs/remotes/origin/topic',ahead:0,behind:0,basis:'as of last fetch'}),mandatoryRoles:[],latestChain:unknown(),additionalTaskCount:zero};
 const inventory:RepositoryInventory={schemaVersion:1,repositoryId:'repo',observedAt:primaryDraft.observedAt,defaultBranch:known('refs/heads/main'),remoteHost:unknown(),member:known({checkoutKey:'opaque-checkout',branch:known('refs/heads/topic'),tip:known(sha)}),counts,coverage:complete,detail:'owners',mandatoryBranches:{items:[{ref:'refs/heads/main',roles:['default'],present:known(true)}],coverage:complete},items:[item],nextCursor:null,producerCoverage:{runtime_records:complete,bindings:complete,owner_chains:unloaded,accepted_results:unloaded}};
 const html=render(projectRepository(inventory,{itemKey:item.itemKey,commit:'',path:''})),copied=values(html);
 for(const value of ['refs/heads/main','refs/heads/topic','refs/remotes/origin/topic','relative/checkout',sha,checkoutTip])assert.ok(copied.includes(value),'missing raw live copy target '+value);
 for(const value of ['main','topic','origin/topic','opaque-item','opaque-checkout','Unborn','Unavailable'])assert.ok(!copied.includes(value),'unexpected copy target '+value);
 validControls(html);
});

test('ownership navigation retains its link and gets a separate ID copy action',()=>{
 const chain={source:'toolkit-reader' as const,references:[{id:'task-visible',type:'task' as const,state:'active' as const,plan_id:null,phase_id:null,path:'.work-bundle/tasks/task.yaml',recordKey:'d'.repeat(64)}],association:{executionId:'execution-visible',relation:'current-checkout' as const,nativeOwner:unknown(),lifecycle:known('active' as const),bindingCount:known(1),chains:{items:[],coverage:complete}},acceptedEntries:[{reference:{id:'accepted-visible',type:'accepted-task-result' as const,state:'active' as const,plan_id:null,phase_id:null,path:'.work-bundle/results/result.yaml'}}]};
 const selected={...primaryDraft.items[1],attribution:known([chain])},html=render({...primaryDraft,items:[selected],selectedKey:selected.key,preview:{path:'',text:''}});
 for(const value of ['task-visible','execution-visible','accepted-visible'])assert.ok(values(html).includes(value));
 const link=html.match(/<a class="mono" href="[^"]+">[\s\S]*?<\/a>/)?.[0];
 assert.ok(link?.includes('task-visible'),'the artifact ID remains a navigation link');validControls(html);
});

test('preview header copies its exact relative path and unavailable labels are not copy values',()=>{
 const html=render({...primaryDraft,preview:{path:'src/deep/file.ts',text:''}});
 assert.match(html,/<div class="file-preview-head">[\s\S]*?data-copy-value="src\/deep\/file.ts"/);
 const empty=render({...primaryDraft,preview:{path:'',text:''},tree:[],selectedCommitFiles:[]});
 assert.ok(!values(empty).includes('No file selected'));validControls(html);
});
