import type {FlowQuery,FlowData} from '../shared/semantic-flows.ts';
import type {StorageUsage} from '../shared/storage.ts';
import {repositoryDataSchema,type RepositoryQuery,type RepositoryData} from '../shared/repository.ts';
import type {BrowserObservation} from '../shared/observation.ts';
import type { Observation, SprintPolicy, SprintHistoryPage, SprintHistoryQuery, Content, GitDiff, GitHistory, GitRevision, Invocations, Session, Snapshot, WorkspaceRemoteViewData } from '../shared/contracts.ts';
import type { LiveExecutionQueryParams, LiveExecutionSnapshot } from '../shared/live-execution.ts';
import type { ObservationFacade } from '../server/facade.ts';
export type RecordObservation=Awaited<ReturnType<ObservationFacade['getRecord']>>;
export class ApiError extends Error {
 constructor(public status:number,public code:string,public scopeRequired?:string){super(code);}
}
export const DOCUMENT_REF_HEADER='X-WB-Document-Ref';
export function documentRefHeaders(documentRef?:string):Record<string,string>|undefined{
 return documentRef?{[DOCUMENT_REF_HEADER]:documentRef}:undefined;
}
export async function request<T>(path:string,signal?:AbortSignal,body?:unknown,extraHeaders?:Record<string,string>):Promise<T>{
 const headers:Record<string,string>={...(extraHeaders??{}),...(body?{'Content-Type':'application/json'}:{})};
 const response=await fetch(path,{signal,credentials:'same-origin',headers:Object.keys(headers).length?headers:undefined,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
 let value:Record<string,unknown>={};
 try{
  const parsed=await response.json();
  if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))value=parsed as Record<string,unknown>;
 }catch{
  value={};
 }
 if(!response.ok){
  const code=typeof value.error==='string'?value.error:'REQUEST_FAILED';
  const scopeRequired=typeof value.scopeRequired==='string'?value.scopeRequired:undefined;
  // Never dispatch wb-auth-expired on scopeRequired='full' 401s while scoped wb_present_session is active.
  if(response.status===401&&scopeRequired!=='full'&&typeof window!=='undefined'){
   window.dispatchEvent(new Event('wb-auth-expired'));
  }
  throw new ApiError(response.status,code,scopeRequired);
 }
 return value as T;
}
function unavailableLiveSnapshot(state:'adapter-unavailable'|'not-found',reason:string,workspaceId:string,taskId?:string):LiveExecutionSnapshot{
 return {state,reason,adapterId:null,workspaceId,...(taskId?{taskId}:{}),capturedAt:new Date().toISOString(),workers:[],redactedCount:0,truncated:false,diagnostics:[]};
}
export async function fetchLiveExecution(workspaceId:string,params?:LiveExecutionQueryParams,signal?:AbortSignal):Promise<LiveExecutionSnapshot>{
 const query=new URLSearchParams();
 if(params?.taskId)query.set('taskId',params.taskId);
 if(params?.planId)query.set('planId',params.planId);
 if(params?.maxSteps!==undefined)query.set('maxSteps',String(params.maxSteps));
 const suffix=query.toString()?'?'+query.toString():'';
 try{
  return await request<LiveExecutionSnapshot>('/api/execution-live/'+encodeURIComponent(workspaceId)+suffix,signal);
 }catch(error){
  if(signal?.aborted||(error instanceof Error&&error.name==='AbortError'))throw error;
  if(error instanceof ApiError){
   if(error.status===404)return unavailableLiveSnapshot('not-found',error.code||'WORKSPACE_UNAVAILABLE',workspaceId,params?.taskId);
   return unavailableLiveSnapshot('adapter-unavailable',error.code||'LIVE_EXECUTION_UNAVAILABLE',workspaceId,params?.taskId);
  }
  return unavailableLiveSnapshot('adapter-unavailable','LIVE_EXECUTION_UNAVAILABLE',workspaceId,params?.taskId);
 }
}
export async function fetchRemoteStatus(workspaceId:string,signal?:AbortSignal):Promise<Observation<WorkspaceRemoteViewData>>{
 return request<Observation<WorkspaceRemoteViewData>>('/api/remote/'+encodeURIComponent(workspaceId),signal);
}
export const api={
 flow:(query:FlowQuery,signal:AbortSignal)=>{const params=new URLSearchParams();for(const [key,value] of Object.entries(query))if(value!==undefined)params.set(key,String(value));return request<Observation<FlowData>>('/api/flow?'+params,signal)},
 liveExecution:fetchLiveExecution,
 remoteStatus:fetchRemoteStatus,
 storage:(workspaceId:string,signal:AbortSignal)=>request<StorageUsage>('/api/storage/'+encodeURIComponent(workspaceId),signal),
 repository:async(query:RepositoryQuery,signal:AbortSignal):Promise<Observation<RepositoryData>>=>{const params=new URLSearchParams();for(const [key,value] of Object.entries(query))if(value!==undefined)params.set(key,String(value));const value=await request<Observation<RepositoryData>>('/api/repository?'+params,signal);const data=repositoryDataSchema.parse(value.data);if(value.state!=='unavailable'){const matches=query.operation==='summary'?'items'in data&&!('repositoryId'in data):'repositoryId'in data&&data.repositoryId===query.repositoryId&&(query.operation==='inventory'?'producerCoverage'in data:query.operation==='log'?'commits'in data:'commit'in data&&data.commit===query.commit&&(query.operation==='commit'?'changes'in data:query.operation==='tree'?'entries'in data&&data.directory===(query.directory??''):'text'in data&&data.path===query.path));if(!matches)throw new Error('REPOSITORY_UNAVAILABLE');}return {...value,data};},
 session:(signal?:AbortSignal)=>request<Session>('/api/session',signal),
 login:(username:string,password:string)=>request<Session>('/api/auth/login',undefined,{username,password}),
 logout:()=>request<Session>('/api/auth/logout',undefined,{}),
 snapshot:(signal:AbortSignal,query?:BrowserObservation,documentRef?:string)=>{const params=new URLSearchParams();for(const [key,value] of Object.entries(query??{}))if(value!==undefined)params.set(key,String(value));return request<Snapshot>('/api/snapshot'+(query?'?'+params:''),signal,undefined,documentRefHeaders(documentRef))},
 invocations:(from:string,to:string,signal:AbortSignal)=>request<Invocations>('/api/invocations?'+new URLSearchParams({from,to}),signal),
 record:(workspaceId:string,key:string,signal:AbortSignal,documentRef?:string)=>request<RecordObservation>('/api/record/'+encodeURIComponent(workspaceId)+'/'+encodeURIComponent(key),signal,undefined,documentRefHeaders(documentRef)),
 content:(ref:string,signal:AbortSignal,workspaceId?:string,documentRef?:string)=>request<Content>('/api/content/'+encodeURIComponent(ref)+(workspaceId?'?'+new URLSearchParams({workspaceId}):''),signal,undefined,documentRefHeaders(documentRef)),
 history:(ref:string,signal:AbortSignal,workspaceId?:string)=>request<GitHistory>('/api/git/'+encodeURIComponent(ref)+'/history'+(workspaceId?'?'+new URLSearchParams({workspaceId}):''),signal),
 revision:(ref:string,commit:string,signal:AbortSignal,workspaceId?:string)=>request<GitRevision>('/api/git/'+encodeURIComponent(ref)+'/revision?'+new URLSearchParams({commit,...(workspaceId?{workspaceId}:{})}),signal),
 sprintPolicy:(workspaceId:string,signal:AbortSignal)=>request<Observation<SprintPolicy>>('/api/sprint-policy/'+encodeURIComponent(workspaceId),signal),
 sprintEntries:(workspaceId:string,query:SprintHistoryQuery,signal:AbortSignal)=>{const params=new URLSearchParams();for(const [key,value] of Object.entries(query))if(value!==undefined)params.set(key,String(value));return request<Observation<SprintHistoryPage>>('/api/sprint-history/'+encodeURIComponent(workspaceId)+'?'+params,signal)},
 diff:(ref:string,from:string,to:string,signal:AbortSignal,workspaceId?:string)=>request<GitDiff>('/api/git/'+encodeURIComponent(ref)+'/diff?'+new URLSearchParams({from,to,...(workspaceId?{workspaceId}:{})}),signal)
};
