import { McpServer, type ToolCallback } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { ObservationFacade } from './facade.ts';

const error='INVALID_ARGUMENTS';
const workspaceId=z.string({error}).min(1,{error}).max(128,{error}).regex(/^[^\u0000-\u001f\u007f/\\]+$/,{error});
const recordKey=z.string({error}).regex(/^[a-f0-9]{64}$/,{error});
const contentRef=z.string({error}).regex(/^[a-f0-9]{32}$/,{error});
const commit=z.string({error}).regex(/^[a-f0-9]{40}$/,{error});
const integer=(max:number,min=1)=>z.number({error}).int({error}).min(min,{error}).max(max,{error});
const page={cursor:z.string({error}).max(512,{error}).optional(),limit:integer(100).optional()};
const text={offset:integer(Number.MAX_SAFE_INTEGER,0).optional(),maxChars:integer(65536).optional()};
const families=['outline-specification','specification','root-plan','phase','task','executor-result','implementation-review','accepted-task-result','final-workflow-review'] as const;
const annotations={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const safeCodes=new Set(['WORKSPACE_UNAVAILABLE','RECORD_UNAVAILABLE','CONTENT_UNAVAILABLE','CONTENT_EXCLUDED','NOTE_EXCLUDED','CURSOR_UNAVAILABLE','COLLECTION_UNAVAILABLE','FAMILY_UNAVAILABLE','SECTION_UNAVAILABLE','INVALID_BOUND','INVALID_GIT_QUERY','TARGET_UNAVAILABLE','ORIGIN_UNAVAILABLE','HISTORY_UNAVAILABLE']);
/** SDK schema validation precedes handlers; facade enforces exact grants and refs again. */
export function registerMcpTools(server:McpServer,facade:ObservationFacade,origin='http://127.0.0.1:4311'):void{
 function add<S extends z.ZodType>(name:string,description:string,inputSchema:S,read:(args:z.output<S>)=>Promise<unknown>){
  const handler=async(args:z.output<S>)=>{
   try{const output=await read(args as z.output<S>);const state=(output as {state?:string}).state??'available';return {structuredContent:output as Record<string,unknown>,content:[{type:'text' as const,text:state}]}}
   catch(e){const code=e instanceof Error&&safeCodes.has(e.message)?e.message:'OBSERVATION_UNAVAILABLE';return {isError:true,content:[{type:'text' as const,text:code}]}}
  };
  server.registerTool(name,{description,inputSchema,annotations},handler as ToolCallback<S>);
 }
 add('wb_gui_list_workspaces','List only launch-granted registered workspaces; bounded page.',z.strictObject(page,{error}),args=>facade.listWorkspaces(args));
 add('wb_gui_list_records','List scoped records including public credential metadata; family filter only for artifacts.',z.strictObject({workspaceId,collection:z.enum(['specifications','artifacts','notes','rules','defects','credentials'],{error}),family:z.enum(families,{error}).optional(),...page},{error}).refine(a=>a.family===undefined||a.collection==='artifacts',{error}),({workspaceId,collection,...page})=>facade.listRecords(workspaceId,collection,page));
 add('wb_gui_get_record','Read one exact admitted record and bounded linked details.',z.strictObject({workspaceId,recordKey},{error}),args=>facade.getRecord(args.workspaceId,args.recordKey));
 add('wb_gui_get_invocations','Read selected-workspace retained rows only, scoped before aggregation or failure selection.',z.strictObject({workspaceId,section:z.enum(['frequency','latency','failures'],{error}),...page},{error}),({workspaceId,section,...page})=>facade.getInvocations(workspaceId,section,page));
 add('wb_gui_get_content','Read an admitted content slice; default16384/max65536 chars with nextOffset.',z.strictObject({workspaceId,contentRef,...text},{error}),({workspaceId,contentRef,...page})=>facade.getContent(workspaceId,contentRef,page));
 const git=z.strictObject({workspaceId,contentRef,operation:z.enum(['history','revision','diff'],{error}),commit:commit.optional(),from:commit.optional(),to:commit.optional(),cursor:page.cursor,limit:integer(50).optional(),...text},{error}).refine(a=>a.operation==='history'?a.commit===undefined&&a.from===undefined&&a.to===undefined&&a.offset===undefined&&a.maxChars===undefined:a.cursor===undefined&&a.limit===undefined&&(a.operation==='revision'?a.commit!==undefined&&a.from===undefined&&a.to===undefined:a.from!==undefined&&a.to!==undefined&&a.commit===undefined),{error});
 add('wb_gui_git','Exact admitted member file Git: history(default20/max50), revision(commit), diff(from/to); full commit IDs only.',git,({workspaceId,contentRef,...query})=>facade.getGit(workspaceId,contentRef,query));
 add('wb_gui_deep_link','Link exactly one admitted record/content to the local GUI; browser authentication remains required.',z.strictObject({workspaceId,recordKey:recordKey.optional(),contentRef:contentRef.optional()},{error}).refine(a=>(a.recordKey!==undefined)!==(a.contentRef!==undefined),{error}),({workspaceId,...target})=>facade.deepLink(workspaceId,target,origin));
}
