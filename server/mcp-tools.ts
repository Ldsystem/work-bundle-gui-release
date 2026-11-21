import {flowQuerySchema} from '../shared/semantic-flows.ts';
import { McpServer, type ToolCallback,type ServerContext } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { ObservationFacade } from './facade.ts';
import { presentationInputSchema,type PresentationInput,type PresentationData,type PresentationDelivery,type PresentDestination } from '../shared/presentation.ts';
import { admitPresentation } from './presentation.ts';
import type { Observation } from '../shared/contracts.ts';
import { INVOCATION_INSTANT, invocationInstant } from '../shared/invocation-range.ts';
import type { RuntimeHandle } from '../shared/runtime.ts';
import { repositoryQuerySchema, repositoryReasons } from '../shared/repository.ts';
import { interactionId,publicReferenceInput,type InteractionRequest } from '../shared/interaction.ts';
import { encodeSelection,sectionAnchorSchema,workspaceViewSchema } from '../shared/navigation.ts';
import { buildPresentationCard,buildPresentationCardFromResult,PRESENTATION_PANE_META,PRESENTATION_TOOL_META,registerPresentationAppResource } from './mcp-app.ts';

const error='INVALID_ARGUMENTS';
const workspaceId=z.string({error}).min(1,{error}).max(128,{error}).regex(/^[^\u0000-\u001f\u007f/\\]+$/,{error});
const recordKey=z.string({error}).regex(/^[a-f0-9]{64}$/,{error});
const contentRef=z.string({error}).regex(/^[a-f0-9]{32}$/,{error});
const commit=z.string({error}).regex(/^[a-f0-9]{40}$/,{error});
const instant=z.string({error}).regex(INVOCATION_INSTANT,{error}).refine(v=>invocationInstant(v)!==null,{error});
const integer=(max:number,min=1)=>z.number({error}).int({error}).min(min,{error}).max(max,{error});
const page={cursor:z.string({error}).max(512,{error}).optional(),limit:integer(100).optional()};
const text={offset:integer(Number.MAX_SAFE_INTEGER,0).optional(),maxChars:integer(65536).optional()};
const families=['agenda','sprint','outline-specification','specification','root-plan','task-plan','phase','task','executor-result','implementation-review','accepted-task-result','final-workflow-review'] as const;
const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const safeCodes=new Set(['FLOW_UNAVAILABLE','FLOW_READ_CANCELLED','FLOW_REFERENCE_UNAVAILABLE','WORKSPACE_UNAVAILABLE','RECORD_UNAVAILABLE','CONTENT_UNAVAILABLE','CONTENT_EXCLUDED','NOTE_EXCLUDED','CURSOR_UNAVAILABLE','COLLECTION_UNAVAILABLE','FAMILY_UNAVAILABLE','SECTION_UNAVAILABLE','INVALID_BOUND','INVALID_GIT_QUERY','TARGET_UNAVAILABLE','ORIGIN_UNAVAILABLE','HISTORY_UNAVAILABLE','VIEW_UNAVAILABLE','PRESENTATION_GRANT_REQUIRED','RUNTIME_START_GRANT_REQUIRED','RUNTIME_UNAVAILABLE','PRESENTATION_CANCELLED','PRESENTATION_EXPIRED','SPRINT_READ_UNAVAILABLE','SPRINT_READ_CANCELLED','INVALID_RANGE']);
for(const code of repositoryReasons)safeCodes.add(code);
safeCodes.add('PAGE_HANDLE_REQUIRED');safeCodes.add('INTERACTION_UNAVAILABLE');
safeCodes.add('CHANNEL_NOT_OPEN');safeCodes.add('CHANNEL_REVOKED');safeCodes.add('AUTO_PRESENT_GRANT_REQUIRED');
export interface RuntimeToolClient {
 discover(options?:{deadline?:number;signal?:AbortSignal}):Promise<{ok:true;handle:RuntimeHandle}|{ok:false;reason:string}>;
 ensure():Promise<{ok:true;handle:RuntimeHandle;status:'started'|'reused'}|{ok:false;reason:string}>;
}
export interface PresentationToolOptions {granted:boolean;autoPresentGranted?:boolean;publish?:(input:PresentationInput,destination:Observation<PresentDestination>,deadline:number,signal:AbortSignal|undefined,handle:RuntimeHandle)=>Promise<Observation<PresentationData>>;interact?:(input:Exclude<InteractionRequest,{operation:'register'|'renew'|'close'}>,signal:AbortSignal|undefined,handle:RuntimeHandle)=>Promise<unknown>}
export interface StartupToolOptions {granted:boolean}
const failureCode=(error:unknown)=>error instanceof Error&&safeCodes.has(error.message)?error.message:'OBSERVATION_UNAVAILABLE';
class PresentationFailure extends Error {
 constructor(readonly workspaceId:string,readonly delivery:PresentationDelivery,code:string){super(code)}
}
/** SDK schema validation precedes handlers; facade enforces current bindings and exact refs again. */
export function registerMcpTools(server:McpServer,facade:ObservationFacade,runtime:RuntimeToolClient,presentation:PresentationToolOptions={granted:false},startup:StartupToolOptions={granted:false}):void{
 registerPresentationAppResource(server);
 function add<S extends z.ZodType>(name:string,description:string,inputSchema:S,read:(args:z.output<S>,context:ServerContext)=>Promise<unknown>,hints=annotations,meta?:Record<string,unknown>,title?:string){
  const handler=async(args:z.output<S>,context:ServerContext)=>{
   try{const output=await read(args as z.output<S>,context);const state=(output as {state?:string;status?:string}).state??(output as {status?:string}).status??'available';return {structuredContent:output as Record<string,unknown>,content:[{type:'text' as const,text:state}]}}
   catch(e){const code=failureCode(e);return {isError:true,...(e instanceof PresentationFailure?{structuredContent:{state:'unavailable',provenance:{workspaceId:e.workspaceId,source:'local-gui-presentation'},reason:code,data:{delivery:e.delivery}}}:{}),content:[{type:'text' as const,text:code}]}}
  };
  server.registerTool(name,{...(title?{title}:{}),description,inputSchema,annotations:hints,...(meta?{_meta:meta}:{})},handler as ToolCallback<S>);
 }
 add('wb_gui_list_workspaces','List current device-bound registered workspaces in the trusted local configuration; bounded page.',z.strictObject(page,{error}),args=>facade.listWorkspaces(args));
 add('wb_gui_list_records','List scoped records including public credential metadata; family filter only for artifacts.',z.strictObject({workspaceId,collection:z.enum(['specifications','artifacts','notes','rules','defects','credentials'],{error}),family:z.enum(families,{error}).optional(),...page},{error}).refine(a=>a.family===undefined||a.collection==='artifacts',{error}),({workspaceId,collection,...page})=>facade.listRecords(workspaceId,collection,page));
 add('wb_gui_get_sprint_policy','Read shared core optional sprint policy without opening history.',z.strictObject({workspaceId},{error}),(args,context)=>facade.getSprintPolicy(args.workspaceId,context.mcpReq.signal));
 add('wb_gui_list_sprint_entries','Read explicitly authored retained annotations; core owns chronological bounded pagination and policy. Reads remain available when disabled.',z.strictObject({workspaceId,recordKey:recordKey.optional(),stageId:z.string({error}).regex(/^stage-[a-z0-9][a-z0-9-]*$/,{error}).optional(),activityKey:z.string({error}).min(1,{error}).max(256,{error}).regex(/\S/,{error}).optional(),sprintId:z.string({error}).regex(/^sprint-[a-z0-9][a-z0-9._-]*$/,{error}).optional(),limit:integer(500).optional(),cursor:page.cursor},{error}).refine(a=>(a.stageId===undefined||a.recordKey!==undefined)&&(a.activityKey===undefined||a.recordKey===undefined&&a.stageId===undefined),{error}),({workspaceId,...query},context)=>facade.getSprintHistory(workspaceId,query,context.mcpReq.signal));
 add('wb_gui_flow','Read bounded semantic graph pages, lazy detail and selected task links. Follow returned cursors explicitly; node-view omits view. Resolve task link IDs with resolve-link; evidence reference IDs use reference. Diagnostic projections are unavailable, including on successful native exit.',flowQuerySchema,(args,context)=>facade.getFlow(args,context.mcpReq.signal));
 add('wb_gui_get_record','Read one exact admitted record and bounded linked details.',z.strictObject({workspaceId,recordKey},{error}),args=>facade.getRecord(args.workspaceId,args.recordKey));
 add('wb_gui_repository','Read selected-workspace local repository summary, inventory (summary default; owners explicitly resolves references), captured log, exact commit changes, direct historical tree or guarded text blob. Metadata pages default50/max100; blob slices default16384/max65536 characters. Full commit IDs and fresh admission are required; no remote access or writes.',repositoryQuerySchema,(args,context)=>facade.getRepository(args,context.mcpReq.signal));
 add('wb_gui_get_invocations','Read selected-workspace retained rows only, scoped before aggregation or failure selection. Latency items carry per-command medianMs (median duration). Optional from/to (both or neither; UTC YYYY-MM-DDTHH:MM:SS(.sss)?Z, from <= to) limit every section to started_at_utc within the inclusive range; provenance echoes range, window and overall median.',z.strictObject({workspaceId,section:z.enum(['frequency','latency','failures'],{error}),from:instant.optional(),to:instant.optional(),...page},{error}).refine(a=>a.from===undefined&&a.to===undefined||invocationInstant(a.from)!==null&&invocationInstant(a.to)!==null&&invocationInstant(a.from)!<=invocationInstant(a.to)!,{error}),({workspaceId,section,from,to,...page})=>facade.getInvocations(workspaceId,section,page,from!==undefined&&to!==undefined?{from,to}:undefined));
 add('wb_gui_get_content','Read an admitted content slice; default16384/max65536 chars with nextOffset.',z.strictObject({workspaceId,contentRef,...text},{error}),({workspaceId,contentRef,...page})=>facade.getContent(workspaceId,contentRef,page));
 const git=z.strictObject({workspaceId,contentRef,operation:z.enum(['history','revision','diff'],{error}),commit:commit.optional(),from:commit.optional(),to:commit.optional(),cursor:page.cursor,limit:integer(50).optional(),...text},{error}).refine(a=>a.operation==='history'?a.commit===undefined&&a.from===undefined&&a.to===undefined&&a.offset===undefined&&a.maxChars===undefined:a.cursor===undefined&&a.limit===undefined&&(a.operation==='revision'?a.commit!==undefined&&a.from===undefined&&a.to===undefined:a.from!==undefined&&a.to!==undefined&&a.commit===undefined),{error});
 add('wb_gui_git','Exact admitted member file Git: history(default20/max50), revision(commit), diff(from/to); full commit IDs only.',git,({workspaceId,contentRef,...query})=>facade.getGit(workspaceId,contentRef,query));
 async function discover(options:{deadline?:number;signal?:AbortSignal}){const read=()=>runtime.discover(options);const result=options.deadline===undefined?await read():await admitPresentation(read,options.deadline,options.signal);if(!result.ok)throw new Error('RUNTIME_UNAVAILABLE');return result.handle}
 add('wb_gui_deep_link','Link exactly one admitted record/content to the discovered local GUI; browser authentication remains required.',z.strictObject({workspaceId,recordKey:recordKey.optional(),contentRef:contentRef.optional()},{error}).refine(a=>(a.recordKey!==undefined)!==(a.contentRef!==undefined),{error}),async({workspaceId,...target},context)=>{const handle=await discover({signal:context.mcpReq.signal});return facade.deepLink(workspaceId,target,handle.origin)});
 add('wb_gui_ensure_runtime','Start or reuse the shared local GUI; requires the separate local-start launch grant and does not sign in or widen workspace access.',z.strictObject({},{error}),async()=>{if(!startup.granted)throw new Error('RUNTIME_START_GRANT_REQUIRED');const result=await runtime.ensure();return result.ok?{status:result.status,origin:result.handle.origin,pid:result.handle.pid,instance_id:result.handle.instance_id}:{status:'unavailable',reason:result.reason}},{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false});
 add('wb_gui_present','Present an admitted workspace view on an explicitly approved pageHandle owned by this adapter or an auto-connecting /p/:channelId channel when channelMode is "auto". Requires local-present (and local-auto-present for channelMode:"auto").',presentationInputSchema,async (input,context)=>{
  let publicationAttempted=false;
  let admittedDestination:Observation<PresentDestination>|undefined;
  const withCard=(obs:Observation<PresentationData>)=>({...obs,presentationCard:buildPresentationCardFromResult(input,obs)});
  try{
   if(!presentation.granted)throw new Error('PRESENTATION_GRANT_REQUIRED');
   if(input.channelMode==='auto'){
    if(!presentation.autoPresentGranted)throw new Error('AUTO_PRESENT_GRANT_REQUIRED');
    if(input.pageHandle)throw new Error('INVALID_ARGUMENTS');
   }else{
    if(!input.pageHandle)throw Error('PAGE_HANDLE_REQUIRED');
   }
   const deadline=Date.now()+5000,signal=context.mcpReq.signal;
   const handle=await discover({deadline,signal});
   const destination=await admitPresentation(()=>facade.presentDestination(input.workspaceId,input.view,{recordKey:input.recordKey,contentRef:input.contentRef,modelId:input.modelId,nodeId:input.nodeId,flowView:input.flowView,repositoryId:input.repositoryId,itemKey:input.itemKey,commit:input.commit,path:input.path,...(input.section!==undefined?{section:input.section}:{})},handle.origin,signal),deadline,signal);
   admittedDestination=destination;
   if(signal?.aborted)throw new Error('PRESENTATION_CANCELLED');
   if(Date.now()>=deadline)throw new Error('PRESENTATION_EXPIRED');
   if(!presentation.publish)return withCard({...destination,data:{...destination.data,delivery:{status:'not_delivered',reason:'PUBLISHER_UNAVAILABLE'}}});
   publicationAttempted=true;
   return withCard(await presentation.publish(input,destination,deadline,signal,handle));
  }catch(error){
   const code=failureCode(error);
   if(code==='CHANNEL_NOT_OPEN'&&admittedDestination){
    return withCard({...admittedDestination,data:{...admittedDestination.data,delivery:{status:'not_delivered' as const,reason:'CHANNEL_NOT_OPEN'}}});
   }
   throw new PresentationFailure(input.workspaceId,{status:publicationAttempted?'unknown':'not_delivered',reason:publicationAttempted?'APPLICATION_UNKNOWN':code},code);
  }
 },{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},PRESENTATION_TOOL_META);
 add('wb_gui_open_presentation_pane','Open the read-only WorkBundle presentation side pane or sidebar view. Accepts empty {} input and returns a compact non-secret workspace summary card.',z.strictObject({workspaceId:workspaceId.optional(),view:workspaceViewSchema.optional(),section:sectionAnchorSchema.optional()},{error}),async(args,context)=>{
  type ListedWorkspace={workspaceId:string;slug:string;state:string;counts?:{specifications:number|null;notes:number|null;rules:number|null;credentials:number|null}};
  let items:ListedWorkspace[]=[];
  try{
   if(typeof facade.listWorkspaces==='function'){
    const listed=await facade.listWorkspaces({limit:10});
    if(Array.isArray(listed?.data?.items))items=listed.data.items as ListedWorkspace[];
   }
  }catch{items=[];}
  const selected=args.workspaceId?items.find(w=>w.workspaceId===args.workspaceId):items.find(w=>w.state==='available')??items[0];
  if(args.workspaceId&&items.length>0&&!selected)throw new Error('WORKSPACE_UNAVAILABLE');
  let origin:string|undefined;
  try{const discovered=await runtime.discover({signal:context.mcpReq.signal});if(discovered.ok)origin=discovered.handle.origin;}catch{origin=undefined;}
  const view=args.view??'overview';
  const effectiveWorkspaceId=selected?.workspaceId??args.workspaceId;
  let url:string|undefined;
  if(origin){
   if(effectiveWorkspaceId){
    try{url=origin+'/'+encodeSelection({workspaceId:effectiveWorkspaceId,workspaceView:view,...(args.section?{section:args.section}:{})});}
    catch{url=origin+'/';}
   }else{url=origin+'/';}
  }
  const availableCount=items.filter(w=>w.state==='available').length;
  const metrics=selected?.counts?[
   {label:'Workspaces',value:items.length},
   ...(selected.counts.specifications!==null?[{label:'Specs',value:selected.counts.specifications}]:[]),
   ...(selected.counts.notes!==null?[{label:'Notes',value:selected.counts.notes}]:[]),
   ...(selected.counts.rules!==null?[{label:'Rules',value:selected.counts.rules}]:[]),
  ]:[{label:'Workspaces',value:items.length}];
  const highlights=items.slice(0,5).map(w=>({
   label:w.slug||w.workspaceId,
   status:w.state,
   ...(w.counts&&w.counts.specifications!==null?{detail:`${w.counts.specifications} specs · ${w.counts.notes??0} notes · ${w.counts.rules??0} rules`}:{}),
  }));
  const presentationCard=buildPresentationCard({
   title:selected?(selected.slug||selected.workspaceId):'WorkBundle',
   subtitle:items.length>0?`${availableCount} of ${items.length} registered workspace${items.length===1?'':'s'} available`:'No registered workspaces discovered yet',
   workspaceId:effectiveWorkspaceId,
   workspaceLabel:selected?.slug,
   view,
   section:args.section,
   status:items.length>0?'available':'empty',
   summary:items.length>0?'Call wb_gui_present to focus a specific specification, plan, flow, or section in this pane.':'Register a WorkBundle workspace to present specifications, plans, and flows here.',
   metrics,
   highlights,
   url,
   empty:items.length===0,
  });
  return {
   state:items.length>0?'available':'empty',
   provenance:{source:'local-gui-presentation-pane',...(effectiveWorkspaceId?{workspaceId:effectiveWorkspaceId}:{})},
   data:{workspaces:items.map(w=>({workspaceId:w.workspaceId,slug:w.slug,state:w.state})),...(url?{url}:{})},
   presentationCard,
  };
 },annotations,PRESENTATION_PANE_META,'WorkBundle');
 async function interact(input:Exclude<InteractionRequest,{operation:'register'|'renew'|'close'}>,context:ServerContext){if(!presentation.granted)throw Error('PRESENTATION_GRANT_REQUIRED');const handle=await discover({deadline:Date.now()+5000,signal:context.mcpReq.signal});if(!presentation.interact)throw Error('INTERACTION_UNAVAILABLE');return presentation.interact(input,context.mcpReq.signal,handle);}
 add('wb_gui_prepare_attachment','Prepare an exact copied wbgui1. page reference for this isolated adapter owner. The request automatically reaches that exact authenticated page; genuine page-local approval is required. Shared adapters share one owner. No private proof enters tool I/O.',z.strictObject({workspaceId,reference:publicReferenceInput}),async(args,context)=>interact({operation:'prepare',...args},context),{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false});
 add('wb_gui_get_attachment','Read authoritative pairing status for this owner. Only ready returns an owned page handle; request delivery alone grants nothing.',z.strictObject({requestRef:interactionId}),async(args,context)=>interact({operation:'status',...args},context));
 add('wb_gui_list_pages','List only ready pages explicitly approved for this isolated adapter owner. Unpaired and foreign pages are excluded.',z.strictObject({}),async(_args,context)=>interact({operation:'pages'},context));
 add('wb_gui_page_capabilities','Discover the existing registered presentation operation for an exact current owned page handle.',z.strictObject({pageHandle:interactionId}),async(args,context)=>interact({operation:'capabilities',...args},context));
 add('wb_gui_detach_page','Revoke this owner’s exact page binding without closing the tab or stopping ordinary page reads. Fresh approval is required to attach again.',z.strictObject({pageHandle:interactionId}),async(args,context)=>interact({operation:'detach',...args},context),{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false});
}
