import type { Content, GitDiff, GitHistory, GitRevision, Session, Snapshot } from '../shared/contracts.ts';
export class ApiError extends Error { constructor(public status:number,public code:string){super(code);} }
export async function request<T>(path:string,signal?:AbortSignal,body?:unknown):Promise<T>{
 const response=await fetch(path,{signal,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:undefined,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
 const value=await response.json();if(!response.ok)throw new ApiError(response.status,value.error??'REQUEST_FAILED');return value as T;
}
export const api={
 session:(signal?:AbortSignal)=>request<Session>('/api/session',signal),
 login:(username:string,password:string)=>request<Session>('/api/auth/login',undefined,{username,password}),
 logout:()=>request<Session>('/api/auth/logout',undefined,{}),
 snapshot:(signal:AbortSignal)=>request<Snapshot>('/api/snapshot',signal),
 content:(ref:string,signal:AbortSignal)=>request<Content>('/api/content/'+encodeURIComponent(ref),signal),
 history:(ref:string,signal:AbortSignal)=>request<GitHistory>('/api/git/'+encodeURIComponent(ref)+'/history',signal),
 revision:(ref:string,commit:string,signal:AbortSignal)=>request<GitRevision>('/api/git/'+encodeURIComponent(ref)+'/revision?commit='+encodeURIComponent(commit),signal),
 diff:(ref:string,from:string,to:string,signal:AbortSignal)=>request<GitDiff>('/api/git/'+encodeURIComponent(ref)+'/diff?'+new URLSearchParams({from,to}),signal)
};
