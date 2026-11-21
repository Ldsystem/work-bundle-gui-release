import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Artifact, PlanningRecord, TimelinePlan, Workspace} from '../shared/contracts.ts';
import {initialSelection} from '../src/state.ts';
import TaskTimeline,{TaskTimelineView} from '../src/components/TaskTimeline.tsx';
import AgendaView,{PlanningDetail} from '../src/components/AgendaView.tsx';
import {SpecificationExplorer,SpecificationExplorerView} from '../src/components/workspace/SpecificationExplorer.tsx';
import {Overview} from '../src/components/workspace/Overview.tsx';
import {ArtifactRepositories} from '../src/components/ArtifactRepositories.tsx';
import {compareArtifacts} from '../src/artifact-order.ts';

const artifact=(id:string,date?:string,status='open'):Artifact=>({id,family:'specification',artifactType:'specification',title:id,schemaVersion:1,status,lifecycle:'active',path:`spec/${id}.md`,data:date?{date_created:date}:{},references:[]});
const workspace=(specifications:Artifact[]=[]):Workspace=>({id:'workspace-id',slug:'Workspace',available:true,metadata:{},repositories:[],specifications,artifacts:specifications,relationships:[],unresolved:[],timelines:[],notes:[],rules:[],counts:{specifications:specifications.length,notes:0,rules:0,credentials:0},specificationCounts:null,latestSpec:null,latestCommit:null,activity:[],credentials:{state:'available',reason:'',entries:[]},diagnostics:[]});
const selection={...initialSelection,workspaceId:'workspace-id'};
const renderSpec=(w:Workspace)=>renderToStaticMarkup(createElement(SpecificationExplorer,{workspace:w,selection,navigate:()=>{},onRead:()=>{}}));

test('root rows omit absent optional purpose text and preserve authored purpose',()=>{
 const declared={...artifact('spec-purpose'),data:{purpose:'Authored purpose'}};
 const empty=[undefined,null,'','   '].map((purpose,i)=>({...artifact('spec-empty-'+i),data:{purpose}}));
 const light={...artifact('light-purpose'),family:'task-plan',artifactType:'task-plan',data:{source_spec_id:null}};
 const w={...workspace([declared,...empty]),artifacts:[declared,...empty,light]};
 const html=renderSpec(w);assert.match(html,/Authored purpose/);assert.equal((html.match(/class="clip spec-purpose"/g)??[]).length,1);assert.doesNotMatch(html,/>Unavailable</);
 const detail=renderToStaticMarkup(createElement(SpecificationExplorer,{workspace:w,selection:{...selection,specificationPath:empty[0].path,specificationFamily:'specification'},navigate:()=>{},onRead:()=>{}}));
 assert.doesNotMatch(detail,/aria-label="Purpose"/);
});

test('root catalog includes linked and unbound lightweight plans without resolving their detail context',()=>{
 const spec=artifact('spec-root');
 const lights=['linked-light','unbound-light'].map(id=>({...artifact(id),family:'task-plan',artifactType:'task-plan',path:id+'.task-plan.md',data:{}}));
 const w={...workspace([spec]),artifacts:[spec,...lights]};
 const html=renderSpec(w);for(const a of lights)assert.ok(html.includes('>'+a.title+'</'));
 let patch:Partial<typeof selection>={};
 const tree=SpecificationExplorer({workspace:w,selection,navigate:next=>{patch=next;},onRead:()=>{}});
 let button:any;walk(tree,node=>{if(node.type==='button'&&node.props.className==='specification-open'&&node.props.children?.[0]?.props?.text==='linked-light')button=node;});
 assert.ok(button);button.props.onClick();
 assert.equal(patch.artifactPath,lights[0].path);assert.equal(patch.artifactFamily,'task-plan');assert.equal(patch.specificationPath,'');
});
const records=(family:string):PlanningRecord[]=>[
 artifact('settled','2026-10-28','complete'),artifact('old','2026-10-01'),artifact('new','2026-10-27'),artifact('unknown'),artifact('tied','2026-10-27')
].map(a=>({artifact:{...a,family},members:[],links:[]}));
function assertOrder(html:string,ids:string[]){const positions=ids.map(id=>html.indexOf(`>${id}</`));assert.ok(positions.every(p=>p>=0));assert.deepEqual([...positions].sort((a,b)=>a-b),positions,ids.join(' before '));}

test('catalogs place settled records lower, then newest declared creation first, with stable ties and unknown dates last',()=>{
 const specs=records('specification').map(r=>r.artifact),original=specs.map(a=>a.id);assertOrder(renderSpec(workspace(specs)),['new','tied','old','unknown','settled']);assert.deepEqual(specs.map(a=>a.id),original);
 for(const agendaTab of ['entries','sprints'] as const){const w={...workspace(),planning:{agendas:records('agenda'),sprints:records('sprint')}};const html=renderToStaticMarkup(createElement(AgendaView,{workspace:w,selection:{...selection,agendaTab},navigate:()=>{},onRead:()=>{}}));assertOrder(html,['new','tied','old','unknown','settled']);}
});

function plan(name:string):TimelinePlan{return {id:name,path:`${name}/plan.yaml`,specificationId:'spec',title:name,status:'open',ordering:'canonical',phases:[{id:'phase',path:`${name}/phase.yaml`,title:'Phase',status:'open',order:0,tasks:['first','same','last'].map((id,order)=>({id,path:`${name}/${id}.yaml`,planId:name,phaseId:'phase',title:`${name} ${id}`,purpose:'Retain canonical order',status:'open',order,timing:{state:'unavailable',totalMs:null,basis:'',intervals:[],timestamps:[],sources:[]},categories:[]}))}]};}
function walk(node:any,visit:(node:any)=>void){if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(n=>walk(n,visit));return;}visit(node);walk(node.props?.children,visit);}
function ancestorPath(node:any,target:any,parents:any[]=[]):any[]|undefined{if(!node||typeof node!=='object')return;if(node===target)return parents;if(Array.isArray(node)){for(const child of node){const found=ancestorPath(child,target,parents);if(found)return found;}return;}return ancestorPath(node.props?.children,target,[...parents,node]);}
function timelineTree(props:Parameters<typeof TaskTimeline>[0]){
 return TaskTimelineView({...props,statusFilter:'all',onStatusFilterChange:()=>{},searchQuery:'',onSearchQueryChange:()=>{},activeTab:props.selection.category||props.selection.itemRef?'validation':'overview',onTabChange:()=>{}});
}
test('selected exact task card contains its drawer before the next task and closes all task detail selection',()=>{
 const plans=[plan('one'),plan('two')],selected={...selection,taskId:'same',taskPath:'one/same.yaml',planPath:'one/plan.yaml',phasePath:'one/phase.yaml',category:'knowledge',itemRef:'stale'};let patch:any;
 const tree=timelineTree({plans,selection:selected,navigate:p=>patch=p}),html=renderToStaticMarkup(tree);
 const card=html.indexOf('data-task-path="one/same.yaml"'),drawer=html.indexOf('data-testid="task-tree"'),later=html.indexOf('data-task-path="one/last.yaml"');
 assert.ok(card<drawer&&drawer<later,'drawer must appear inside the selected task before the next task');assert.equal((html.match(/data-testid="task-tree"/g)??[]).length,1);
 let selectedCard:any;walk(tree,node=>{if(typeof node.props?.className==='string'&&node.props.className.split(' ').includes('task-card')&&node.props.className.split(' ').includes('selected'))selectedCard=node;});assert.ok(selectedCard);
 let containedDrawer=false;walk(selectedCard,node=>{if(node.props?.['data-testid']==='task-tree'||(typeof node.type==='function'&&node.type.name==='TaskDrawer'))containedDrawer=true;});assert.equal(containedDrawer,true,'the drawer must descend from the selected task card');
 const parents=ancestorPath(tree,selectedCard)!;assert.ok(parents.some(parent=>parent.props?.className?.split(' ').includes('timeline-selected-row')),'the selected card belongs to a normal HTML timeline row');assert.ok(!parents.some(parent=>parent.type==='foreignObject'||parent.type==='svg'),'the auto-height selected card cannot be trapped in an SVG slot');
 assert.doesNotMatch(html,/>Collapse<|aria-label="Collapse details for/,'the card summary is the only collapse trigger');
 assert.equal((html.match(/data-task-path="one\/same.yaml"/g)??[]).length,1,'the selected summary is rendered once');
 let trigger:any;walk(tree,node=>{if(node.type==='button'&&node.props['data-task-path']==='one/same.yaml')trigger=node;});assert.equal(trigger.props['aria-expanded'],true);assert.ok(trigger.props['aria-controls']);assert.ok(html.includes(`id="${trigger.props['aria-controls']}"`));trigger.props.onClick();assert.equal(patch.taskId,'');assert.equal(patch.taskPath,'');assert.equal(patch.category,'');assert.equal(patch.itemRef,'');
 assert.ok(html.indexOf('data-task-path="one/first.yaml"')<card);assert.ok(later<html.indexOf('data-task-path="two/first.yaml"'));
});

test('task-card summary whitespace toggles while copy, controls, drawer content and selected text do not',()=>{
 const plans=[plan('one')],chosen={...selection,taskId:'same',taskPath:'one/same.yaml',planPath:'one/plan.yaml',phasePath:'one/phase.yaml',category:'knowledge',itemRef:'chosen-item'};const changes:any[]=[];
 const tree=timelineTree({plans,selection:chosen,navigate:p=>changes.push(p)});let selectedCard:any;walk(tree,node=>{if(typeof node.props?.className==='string'&&node.props.className.split(' ').includes('task-card')&&node.props.className.split(' ').includes('selected'))selectedCard=node;});assert.ok(selectedCard);assert.equal(typeof selectedCard.props.onClick,'function');
 const event=(matches:string[]=[],text='',defaultPrevented=false)=>({defaultPrevented,target:{closest:(selector:string)=>selector.split(',').some(part=>matches.includes(part.trim()))?{}:null,ownerDocument:{getSelection:()=>({toString:()=>text})}}});
 selectedCard.props.onClick(event());assert.equal(changes.length,1,'clicking ordinary summary content collapses');assert.equal(changes[0].taskPath,'');assert.equal(changes[0].category,'');assert.equal(changes[0].itemRef,'');
 for(const blocked of ['button','a','.copyable','.copy-control','.task-tree'])selectedCard.props.onClick(event([blocked]));selectedCard.props.onClick(event([],'selected text'));selectedCard.props.onClick(event([], '',true));assert.equal(changes.length,1,'nested controls, drawer content and text selection never collapse');
 let closedCard:any;walk(tree,node=>{if(typeof node.props?.className!=='string'||!node.props.className.split(' ').includes('task-card')||node.props.className.split(' ').includes('selected'))return;let matches=false;walk(node,child=>{if(child.props?.['data-task-path']==='one/last.yaml')matches=true;});if(matches)closedCard=node;});assert.ok(closedCard);closedCard.props.onClick(event());assert.equal(changes.length,2);assert.equal(changes[1].taskId,'last');assert.equal(changes[1].taskPath,'one/last.yaml');assert.equal(changes[1].planPath,'one/plan.yaml');assert.equal(changes[1].phasePath,'one/phase.yaml');assert.equal(changes[1].category,'');assert.equal(changes[1].itemRef,'');
});

test('selected task uses its native summary toggle without a standalone Collapse button',()=>{
 const html=renderToStaticMarkup(createElement(TaskTimeline,{plans:[plan('one')],selection:{...selection,taskPath:'one/same.yaml'},navigate:()=>{}}));assert.doesNotMatch(html,/>Collapse<|aria-label="Collapse details for/);assert.equal((html.match(/>one same</g)??[]).length,1,'the drawer does not repeat its task title');
});

test('authored updates are confined to Sprints and sprint detail',()=>{
 const spec=artifact('selected'),w=workspace([spec]);const specHtml=renderToStaticMarkup(createElement(SpecificationExplorer,{workspace:w,selection:{...selection,specificationPath:spec.path,specificationFamily:spec.family},navigate:()=>{},onRead:()=>{}}));assert.doesNotMatch(specHtml,/Authored updates/);
 assert.doesNotMatch(renderToStaticMarkup(createElement(Overview,{workspace:w,navigate:()=>{}})),/Authored updates/);
 for(const family of ['agenda','sprint']){const record={artifact:{...spec,family},members:[],links:[]};const html=renderToStaticMarkup(createElement(PlanningDetail,{record,workspace:w,onRead:()=>{},onOpen:()=>{}}));if(family==='agenda')assert.doesNotMatch(html,/Authored updates/);else assert.match(html,/Authored updates/);}
 const sprint={artifact:{...spec,family:'sprint'},members:[],links:[]};const planning={...w,planning:{agendas:[],sprints:[sprint]}};
 const entries=renderToStaticMarkup(createElement(AgendaView,{workspace:planning,selection:{...selection,artifactFamily:'sprint',artifactPath:spec.path,agendaTab:'entries'},navigate:()=>{},onRead:()=>{}}));assert.doesNotMatch(entries,/Authored updates/,'even an off-tab selected sprint cannot mount history on Entries');
});

test('catalog date comparisons use declared creation instants and never invent dates from IDs or updates',()=>{
 const invalid=artifact('invalid','2026-02-30'),unknown=artifact('unknown');invalid.data.last_updated='2099-01-01';assert.equal(compareArtifacts(invalid,unknown),0);
 const offset=artifact('offset','2026-10-28T02:00:00+08:00'),utc=artifact('utc','2026-10-27T18:30:00Z');assert.ok(compareArtifacts(utc,offset)<0,'offset timestamps compare as instants even across UTC calendar days');
 assert.equal(compareArtifacts(artifact('first','2026-10-27'),artifact('second','2026-10-27')),0);
 const archived=artifact('archived','2099-01-01');archived.lifecycle='archived';assert.ok(compareArtifacts(archived,artifact('active','2026-01-01'))>0);
});

test('ranking sprint groups leaves their declared member order untouched',()=>{
 const members=['old-member','new-member'].map((id,i)=>({reference:{type:'agenda',id},workspaceId:'workspace-id',state:'available' as const,artifact:{...artifact(id,i?'2026-10-28':'2026-10-01'),family:'agenda'},progress:{acceptedResults:[],closures:[],currentAmendment:false}}));
 const group={artifact:{...artifact('group'),family:'sprint'},members,links:[]};
 const html=renderToStaticMarkup(createElement(PlanningDetail,{record:group,workspace:workspace(),onRead:()=>{},onOpen:()=>{}}));assertOrder(html,['old-member','new-member']);assert.deepEqual(members.map(m=>m.reference.id),['old-member','new-member']);
});

test('drawer item navigation keeps the selected duplicate task namespace and admitted viewer target',()=>{
 const plans=[plan('one'),plan('two')];for(const p of plans)p.phases[0].tasks[1].categories=[{kind:'knowledge',items:[{id:'same-note',label:`${p.id} note`,path:`${p.id}/note.md`,type:'note',sourceScope:'workspace',availability:'available',contentRef:`opaque-${p.id}`}]}];
 const chosen={...selection,taskId:'same',taskPath:'two/same.yaml',planPath:'two/plan.yaml',phasePath:'two/phase.yaml',category:'knowledge',itemRef:''};let patch:any;
 const tree=timelineTree({plans,selection:chosen,navigate:p=>patch=p});
 const expand=(node:any):any=>!node||typeof node!=='object'?node:Array.isArray(node)?node.map(expand):typeof node.type==='function'&&node.type.name==='TaskDrawer'?expand(node.type(node.props)):{...node,props:node.props?{...node.props,children:expand(node.props.children)}:node.props};
 const expandedTree=expand(tree);let opener:any;walk(expandedTree,node=>{if(node.type==='button'&&node.props.className==='task-item-open')opener=node;});assert.ok(opener);opener.props.onClick();assert.deepEqual(patch,{itemRef:'opaque-two'});
 const opened=expand(timelineTree({plans,selection:{...chosen,...patch},navigate:()=>{}}));let target:any;walk(opened,node=>{if(typeof node.type==='function'&&node.type.name==='ReadOnlyViewer')target=node.props.target;});assert.deepEqual(target,{ref:'opaque-two',label:'two note',type:'note',scope:'workspace',workspaceId:selection.workspaceId});
});

function assertNoNestedCopy(html:string){
 const stack:string[]=[];
 for(const token of html.matchAll(/<\/?([a-zA-Z][\w:-]*)([^>]*)>/g)){
  const tag=token[1].toLowerCase(),attrs=token[2];if(token[0].startsWith('</')){const index=stack.lastIndexOf(tag);if(index>=0)stack.splice(index);continue;}
  if(/data-copy-value=/.test(attrs))assert.ok(!stack.some(parent=>['button','a','summary'].includes(parent)),`copy action has interactive ancestor: ${stack.join('/')}`);
  if(!['input','br','hr','img','path','circle','line','rect','polyline'].includes(tag)&&!token[0].endsWith('/>'))stack.push(tag);
 }
}
test('visible copy targets retain raw individual values and use sibling controls',()=>{
 const spec=artifact('spec-exact');spec.artifactType='outline-specification';spec.data.stages=[{id:'stage-exact',title:'Stage title'}];spec.references=[{kind:'artifact',label:'spec/target.md'},{kind:'artifact',label:'Descriptive prose'}];
 const related=artifact('related-id');const w={...workspace([spec]),artifacts:[spec,related],relationships:[{source:spec.path,target:related.path,field:'source_spec_id',stageId:'stage-exact'}],repositories:[{id:'source-repo',available:true,branch:'refs/heads/topic',head:'abcdef'.repeat(7)}]};
 const catalog=renderSpec(w),detail=renderToStaticMarkup(createElement(SpecificationExplorer,{workspace:w,selection:{...selection,specificationPath:spec.path,specificationFamily:spec.family},navigate:()=>{},onRead:()=>{}})),overview=renderToStaticMarkup(createElement(Overview,{workspace:w,navigate:()=>{}}));
 for(const value of [spec.id,spec.path])assert.ok(catalog.includes(`data-copy-value="${value}"`));
 for(const value of [spec.id,spec.path,'stage-exact',related.id,related.path,'spec/target.md'])assert.ok(detail.includes(`data-copy-value="${value}"`),value);
 assert.ok(!detail.includes('data-copy-value="Descriptive prose"'));
 for(const value of [w.id,'source-repo','refs/heads/topic','abcdef'.repeat(7)])assert.ok(overview.includes(`data-copy-value="${value}"`),value);
 const plans=[plan('one')];plans[0].phases[0].tasks[1].categories=[{kind:'project-files',items:[{id:'file-id',path:'src/full/path.ts',label:'File label',type:'project-file',sourceScope:'source',availability:'available',contentRef:'opaque-hidden'},{id:'same-path',path:'src/label-path.ts',label:'src/label-path.ts',type:'project-file',sourceScope:'source',availability:'unavailable'}]}];
 const tasks=renderToStaticMarkup(createElement(TaskTimeline,{plans,selection:{...selection,taskPath:'one/same.yaml',category:'project-files'},navigate:()=>{}}));
 for(const value of ['one','one/plan.yaml','same','one/same.yaml','file-id','src/full/path.ts','src/label-path.ts'])assert.ok(tasks.includes(`data-copy-value="${value}"`),value);
 assert.ok(!tasks.includes('data-copy-value="opaque-hidden"'));assert.equal((tasks.match(/>src\/label-path.ts</g)??[]).length,1,'a path used as the label remains one visible field');
 const evidence=artifact('result-id'),record={artifact:{...spec,family:'sprint'},links:[],members:[{reference:{type:'agenda',id:'reference-id'},workspaceId:w.id,state:'available' as const,progress:{acceptedResults:[evidence],closures:[],currentAmendment:false}}]};
 const planning=renderToStaticMarkup(createElement(PlanningDetail,{record,workspace:w,onRead:()=>{},onOpen:()=>{}}));for(const value of [spec.id,'reference-id','result-id'])assert.ok(planning.includes(`data-copy-value="${value}"`));
 for(const html of [catalog,detail,overview,tasks,planning])assertNoNestedCopy(html);
});

 test('repository labels distinguish undeclared, explicitly empty and unavailable member identities',()=>{
 const render=(ids:unknown)=>renderToStaticMarkup(createElement(ArtifactRepositories,{ids,members:['member']}));
 assert.match(render(undefined),/Repositories not declared/);assert.match(render([]),/No repositories/);
 const html=render(['member','removed']);assert.match(html,/>member</);assert.match(html,/removed · unavailable/);assert.doesNotMatch(html,/Repositories not declared/);
 });

test('an unbound plan explores an exact related specification and keeps declared member labels',()=>{
 const spec={...artifact('spec-related'),data:{repository_ids:['member']}};
 const plan={...artifact('task-plan-unbound'),family:'task-plan',artifactType:'task-plan',path:'unbound.task-plan.md',data:{source_spec_id:null}};
 const w={...workspace([spec]),metadata:{source_repositories:[{id:'member'}]},artifacts:[spec,plan],relationships:[{source:plan.path,target:spec.path,field:'related_artifacts'}]};
 const selected={...selection,artifactPath:plan.path,artifactFamily:plan.family};let patch:Partial<typeof selected>={};
 const tree=SpecificationExplorerView({workspace:w,selection:selected,navigate:p=>{patch=p;},onRead:()=>{}});let button:any;
 walk(tree,node=>{if(node.type==='button'&&node.props.children?.[0]==='Explore ')button=node;});assert.ok(button);button.props.onClick();
 const opened=renderToStaticMarkup(createElement(SpecificationExplorer,{workspace:w,selection:{...selected,...patch},navigate:()=>{},onRead:()=>{}}));
 assert.match(opened,/<h1>spec-related<\/h1>/);assert.equal(patch.specificationPath,spec.path);
 const html=renderToStaticMarkup(tree);assert.doesNotMatch(html,/member · unavailable/);
});
