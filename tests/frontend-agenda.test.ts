import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeSelection,decodeSelection,workspaceViewSchema} from '../shared/navigation.ts';
import {readSelection,selectionHash,initialSelection} from '../src/state.ts';
import {presentationInputSchema} from '../shared/presentation.ts';

test('agenda is an admitted closed workspace view through ordinary, opaque and live routes',()=>{
 assert.equal(workspaceViewSchema.parse('agenda'),'agenda');
 assert.equal(presentationInputSchema.parse({workspaceId:'wb-a',view:'agenda'}).view,'agenda');
 const fragment=encodeSelection({workspaceId:'wb-a',workspaceView:'agenda' as any});
 assert.equal(decodeSelection(fragment)?.workspaceView,'agenda');
 assert.equal(readSelection(fragment).operation,'agenda');
 assert.equal(readSelection(selectionHash({...initialSelection,view:'workspace',workspaceId:'wb-a',operation:'agenda' as any})).operation,'agenda');
 assert.equal(workspaceViewSchema.safeParse('arbitrary-command').success,false);
 assert.equal(presentationInputSchema.safeParse({workspaceId:'wb-a',view:'agenda',path:'/tmp/unadmitted'}).success,false);
});

import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import AgendaView,{PlanningDetail} from '../src/components/AgendaView.tsx';
import SprintTimeline,{SprintHistoryContent,timelineQuery} from '../src/components/SprintTimeline.tsx';
import {resolvePresentation} from '../src/presentation.ts';
import {ObservationFacade} from '../server/facade.ts';
import {planningFixture} from './agenda.test.ts';

test('native-produced planning reaches exact detail, board/filter and safe shared viewer routes',async()=>{
 const f=await planningFixture();try{
  const [a]=f.workspaces;await f.cli(a.path,'write-agenda',['--id','agenda-native'],{title:'Long native planning entry with 中文全称',kind:'idea',status:'open',description:'## Native description\n\n**Literal text** <script>unsafe()</script>',tags:[],links:[],resolution:null});
  await f.cli(a.path,'write-sprint',['--id','sprint-native'],{title:'Native group',goal:'Preserve ordering',status:'planned',members:[{type:'agenda',id:'agenda-native'}]});
  const facade=new ObservationFacade({configRoot:f.config,ttlMs:0});const snapshot=await facade.snapshot();const workspace=snapshot.workspaces.find(w=>w.id===a.id)!;const agenda=workspace.planning!.agendas[0];const sprint=workspace.planning!.sprints[0];
  const readers={record:async(w:string,key:string)=>facade.getRecord(w,key),content:async(ref:string,_signal:AbortSignal,w?:string)=>facade.browserContent(ref,w)};
  const resolved=await resolvePresentation({workspaceId:a.id,workspaceView:'agenda',recordKey:agenda.recordKey!},snapshot,readers,new AbortController().signal);assert.equal(resolved.selection.operation,'agenda');assert.equal(resolved.selection.artifactPath,agenda.artifact.path);assert.equal(resolved.selection.specificationPath,'');
  const detail=renderToStaticMarkup(createElement(PlanningDetail,{record:agenda,workspace,onRead:()=>{},onOpen:()=>{}}));assert.match(detail,/<h2>Native description<\/h2>/);assert.match(detail,/<strong>Literal text<\/strong>/);assert.doesNotMatch(detail,/<script>/);
  const sprintHtml=renderToStaticMarkup(createElement(PlanningDetail,{record:sprint,workspace,onRead:()=>{},onOpen:()=>{}}));assert.match(sprintHtml,/Ordered sprint members/);assert.match(sprintHtml,/agenda-native/);
  const board=renderToStaticMarkup(createElement(AgendaView,{workspace,selection:{...initialSelection,view:'workspace',workspaceId:a.id,operation:'agenda',agendaLayout:'board'},navigate:()=>{},onRead:()=>{}}));assert.match(board,/agenda-board/);assert.match(board,/Long native planning entry/);assert.match(board,/aria-expanded="false"/);
  const filtered=renderToStaticMarkup(createElement(AgendaView,{workspace,selection:{...initialSelection,view:'workspace',workspaceId:a.id,operation:'agenda',agendaStatus:'resolved'},navigate:()=>{},onRead:()=>{}}));assert.match(filtered,/No planning records match these filters/);assert.match(filtered,/0 of 1 records/);
  await assert.rejects(resolvePresentation({workspaceId:a.id,workspaceView:'specifications',recordKey:agenda.recordKey!},snapshot,readers,new AbortController().signal),/VIEW_INCOMPATIBLE/);
 }finally{await f.close()}
});
test('producer history pages render annotation clocks, missing references and truthful retained cleanup',async()=>{
 const f=await planningFixture();try{
  const [a]=f.workspaces;const facade=new ObservationFacade({configRoot:f.config,ttlMs:0});
  await f.cli(a.path,'append-sprint-entry',[],{kind:'summary',text:'## Native activity\n\n**Safe literal** <script>unsafe()</script>',target:{type:'activity',key:'build',label:'Caller build'},author:{role:'agent',label:'Supplied label'},observed_at:'2026-10-22T10:00:00+08:00',display_status:'Finished annotation'});
  const result=await facade.getSprintHistory(a.id,{activityKey:'build',limit:1});assert.equal(result.state,'available');const html=renderToStaticMarkup(createElement(SprintHistoryContent,{page:result.data}));assert.match(html,/<h2>Native activity<\/h2>/);assert.match(html,/Author observed/);assert.match(html,/Recorded/);assert.match(html,/Authored status: Finished annotation/);assert.match(html,/Caller build/);assert.doesNotMatch(html,/<script>/);
  await f.cli(a.path,'clear-sprint-history',['--workspace','--apply']);const cleared=await facade.getSprintHistory(a.id);const empty=renderToStaticMarkup(createElement(SprintHistoryContent,{page:cleared.data}));assert.match(empty,/Partial retained history/);assert.match(empty,/does not establish that no activity was ever recorded/);
 }finally{await f.close()}
});

test('sprint filter follows canonical ordered membership without requiring agenda backlinks',()=>{
 const artifact=(id:string,family:string)=>({id,family,artifactType:family,title:id,path:family+'/'+id,schemaVersion:1,status:'open',lifecycle:'active',data:{},references:[]});
 const agenda={artifact:artifact('agenda-member','agenda'),recordKey:'1'.repeat(64),links:[],members:[]};const outsider={...agenda,artifact:artifact('agenda-other','agenda'),recordKey:'2'.repeat(64)};
 const group={artifact:{...artifact('sprint-one','sprint'),data:{goal:'Native grouping goal'}},recordKey:'3'.repeat(64),links:[],members:[{reference:{type:'agenda',id:agenda.artifact.id},workspaceId:'w',state:'available' as const,recordKey:agenda.recordKey,artifact:agenda.artifact,progress:{acceptedResults:[],closures:[],currentAmendment:null}}]};
 const workspace={id:'w',planning:{agendas:[agenda,outsider],sprints:[group]}} as unknown as import('../shared/contracts.ts').Workspace;
 const html=renderToStaticMarkup(createElement(AgendaView,{workspace,selection:{...initialSelection,view:'workspace',workspaceId:'w',operation:'agenda',sprintId:'sprint-one'},navigate:()=>{},onRead:()=>{}}));assert.match(html,/agenda-member/);assert.doesNotMatch(html,/agenda-other/);assert.match(html,/1 of 2 records/);
 const detail=renderToStaticMarkup(createElement(PlanningDetail,{record:group,workspace,onRead:()=>{},onOpen:()=>{}}));assert.match(detail,/Native grouping goal/);
});

test('explicit workspace and activity contexts release contextual sprint and exact artifact filters',()=>{
 const context={recordKey:'a'.repeat(64),stageId:'stage-one',sprintId:'sprint-one'};
 assert.deepEqual(timelineQuery('context',context,''),{...context,limit:100});
 assert.deepEqual(timelineQuery('workspace',context,''),{limit:100});
 assert.deepEqual(timelineQuery('context',{sprintId:'sprint-one'},''),{sprintId:'sprint-one',limit:100});
 assert.deepEqual(timelineQuery('activity',context,'ungrouped-build'),{activityKey:'ungrouped-build',limit:100});
});

test('sprint detail requests grouped task and stage annotations across target types',()=>{
 const group={artifact:{id:'sprint-one',family:'sprint',artifactType:'sprint',title:'Group',path:'sprint-one',schemaVersion:1,status:'planned',lifecycle:'active',data:{goal:'Group task and stage observations'},references:[]},recordKey:'a'.repeat(64),links:[],members:[]};
 const panel=PlanningDetail({record:group,workspace:{id:'w'} as import('../shared/contracts.ts').Workspace,onRead:()=>{},onOpen:()=>{}});
 let timeline:any;const walk=(node:any)=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return}if(node.type===SprintTimeline)timeline=node;walk(node.props?.children)};walk(panel);
 assert.ok(timeline);assert.equal(timeline.props.recordKey,undefined,'group history must not force an exact sprint artifact target');
 assert.deepEqual(timelineQuery('context',timeline.props,''),{sprintId:'sprint-one',limit:100});
});
