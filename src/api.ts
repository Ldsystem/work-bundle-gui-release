import type {FlowQuery,FlowData} from '../shared/semantic-flows.ts';
import type {StorageUsage} from '../shared/storage.ts';
import {repositoryDataSchema,type RepositoryQuery,type RepositoryData} from '../shared/repository.ts';
import type {BrowserObservation} from '../shared/observation.ts';
import type { Observation, SprintPolicy, SprintHistoryPage, SprintHistoryQuery, Content, GitDiff, GitHistory, GitRevision, Invocations, Session, Snapshot } from '../shared/contracts.ts';
import type { ObservationFacade } from '../server/facade.ts';
export type RecordObservation=Awaited<ReturnType<ObservationFacade['getRecord']>>;
export class ApiError extends Error { constructor(public status:number,public code:string){super(code);} }
export async function request<T>(path:string,signal?:AbortSignal,body?:unknown):Promise<T>{
 const response=await fetch(path,{signal,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:undefined,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
 const value=await response.json();if(!response.ok){if(response.status===401&&typeof window!=='undefined')window.dispatchEvent(new Event('wb-auth-expired'));throw new ApiError(response.status,value.error??'REQUEST_FAILED');}return value as T;
}
export const api={
 flow:(query:FlowQuery,signal:AbortSignal)=>{const params=new URLSearchParams();for(const [key,value] of Object.entries(query))if(value!==undefined)params.set(key,String(value));return request<Observation<FlowData>>('/api/flow?'+params,signal)},
 storage:(workspaceId:string,signal:AbortSignal)=>request<StorageUsage>('/api/storage/'+encodeURIComponent(workspaceId),signal),
 repository:async(query:RepositoryQuery,signal:AbortSignal):Promise<Observation<RepositoryData>>=>{const params=new URLSearchParams();for(const [key,value] of Object.entries(query))if(value!==undefined)params.set(key,String(value));const value=await request<Observation<RepositoryData>>('/api/repository?'+params,signal);const data=repositoryDataSchema.parse(value.data);if(value.state!=='unavailable'){const matches=query.operation==='summary'?'items'in data&&!('repositoryId'in data):'repositoryId'in data&&data.repositoryId===query.repositoryId&&(query.operation==='inventory'?'producerCoverage'in data:query.operation==='log'?'commits'in data:'commit'in data&&data.commit===query.commit&&(query.operation==='commit'?'changes'in data:query.operation==='tree'?'entries'in data&&data.directory===(query.directory??''):'text'in data&&data.path===query.path));if(!matches)throw new Error('REPOSITORY_UNAVAILABLE');}return {...value,data};},
 session:(signal?:AbortSignal)=>request<Session>('/api/session',signal),
 login:(username:string,password:string)=>request<Session>('/api/auth/login',undefined,{username,password}),
 logout:()=>request<Session>('/api/auth/logout',undefined,{}),
 snapshot:(signal:AbortSignal,query?:BrowserObservation)=>{const params=new URLSearchParams();for(const [key,value] of Object.entries(query??{}))if(value!==undefined)params.set(key,String(value));return request<Snapshot>('/api/snapshot'+(query?'?'+params:''),signal)},
 invocations:(from:string,to:string,signal:AbortSignal)=>request<Invocations>('/api/invocations?'+new URLSearchParams({from,to}),signal),
 record:(workspaceId:string,key:string,signal:AbortSignal)=>request<RecordObservation>('/api/record/'+encodeURIComponent(workspaceId)+'/'+encodeURIComponent(key),signal),
 content:(ref:string,signal:AbortSignal,workspaceId?:string)=>request<Content>('/api/content/'+encodeURIComponent(ref)+(workspaceId?'?'+new URLSearchParams({workspaceId}):''),signal),
 history:(ref:string,signal:AbortSignal,workspaceId?:string)=>request<GitHistory>('/api/git/'+encodeURIComponent(ref)+'/history'+(workspaceId?'?'+new URLSearchParams({workspaceId}):''),signal),
 revision:(ref:string,commit:string,signal:AbortSignal,workspaceId?:string)=>request<GitRevision>('/api/git/'+encodeURIComponent(ref)+'/revision?'+new URLSearchParams({commit,...(workspaceId?{workspaceId}:{})}),signal),
 sprintPolicy:(workspaceId:string,signal:AbortSignal)=>request<Observation<SprintPolicy>>('/api/sprint-policy/'+encodeURIComponent(workspaceId),signal),
 sprintEntries:(workspaceId:string,query:SprintHistoryQuery,signal:AbortSignal)=>{const params=new URLSearchParams();for(const [key,value] of Object.entries(query))if(value!==undefined)params.set(key,String(value));return request<Observation<SprintHistoryPage>>('/api/sprint-history/'+encodeURIComponent(workspaceId)+'?'+params,signal)},
 diff:(ref:string,from:string,to:string,signal:AbortSignal,workspaceId?:string)=>request<GitDiff>('/api/git/'+encodeURIComponent(ref)+'/diff?'+new URLSearchParams({from,to,...(workspaceId?{workspaceId}:{})}),signal)
};
