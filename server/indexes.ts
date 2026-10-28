import { parse } from 'yaml';
import { posix } from 'node:path';
import { ContentStore, noteMetadata, safeRead, frontmatter } from './safe-read.ts';
import { filesWithin } from './orchestration.ts';
import type { Rule, Defect, Note, Diagnostic } from '../shared/contracts.ts';
export async function readRules(root:string,path:string,scope:Rule['scope'],store:ContentStore,workspaceId?:string,optional=false,deferred=false):Promise<{rules:Rule[];available:boolean;diagnostics:Diagnostic[]}> {let data;try{data=parse(await safeRead(root,path));if(data&&Object.hasOwn(data,'rules')&&data.rules===null)data.rules=[];if(!Array.isArray(data?.rules)||data.rules.some((r:unknown)=>!r||typeof r!=='object'))throw new Error()}catch(error){if(optional&&(error as NodeJS.ErrnoException).code==='ENOENT')return {rules:[],available:true,diagnostics:[]};return {rules:[],available:false,diagnostics:[{code:'RULE_INDEX_UNAVAILABLE',message:'Rule index unavailable or malformed',source:scope}]}}return {available:true,diagnostics:[],rules:data.rules.map((entry:any)=>{const diagnostics:string[]=[];const p=typeof entry.path==='string'?path.slice(0,path.lastIndexOf('/')+1)+entry.path:'';const contentRef=p?(deferred?store.declare(root,p,'rule',String(entry.id)):store.register(root,p,'rule',String(entry.id))):undefined;if(!contentRef)diagnostics.push('Indexed rule body unavailable or excluded');return {id:String(entry.id??'unavailable'),scope,workspaceId,path:p,status:typeof entry.status==='string'?entry.status:null,appliesWhen:entry.applies_when??null,metadata:entry,contentRef,diagnostics}})}}
/** Shared scopes participate in each workspace independently; local IDs never collide across workspaces. */
export function markDuplicateRules(rules:Rule[]):Rule[]{
 const shared=new Map<string,number>(),local=new Map<string,Map<string|undefined,number>>();
 for(const rule of rules){
  if(rule.scope!=='workspace')shared.set(rule.id,(shared.get(rule.id)??0)+1);
  else {const counts=local.get(rule.id)??new Map<string|undefined,number>();counts.set(rule.workspaceId,(counts.get(rule.workspaceId)??0)+1);local.set(rule.id,counts)}
 }
 const warning='Duplicate rule identity across visible scopes';
 return rules.map(rule=>{
  const common=shared.get(rule.id)??0,counts=local.get(rule.id);
  const duplicate=rule.scope==='workspace'?common+(counts?.get(rule.workspaceId)??0)>1:common>1||!!counts?.size;
  return {...rule,diagnostics:[...rule.diagnostics.filter(message=>message!==warning),...(duplicate?[warning]:[])]};
 });
}
export async function readDefects(configRoot:string,store?:ContentStore):Promise<{defects:Defect[];diagnostics:Diagnostic[]}>{try{const data=parse(await safeRead(configRoot,'defect/index.yaml'));const defects:Defect[]=[];for(const status of ['active','archived'])for(const [id,v] of Object.entries(data[status]??{})){const entry=v as any;defects.push({id,status:typeof entry.status==='string'?entry.status:null,lifecycle:status,severity:typeof entry.severity==='string'?entry.severity:null,deviation:typeof entry.deviation==='string'?entry.deviation:null,...(typeof entry.path==='string'?{path:'defect/'+entry.path,contentRef:store?.register(configRoot,'defect/'+entry.path,'artifact',id)}:{}),action:typeof entry.action==='string'?entry.action:null})}return {defects,diagnostics:[]}}catch{return {defects:[],diagnostics:[{code:'DEFECT_INDEX_UNAVAILABLE',message:'Defect index unavailable'}]}}}
interface DeclaredNoteReference { target:string; origin:'metadata'|'body' }
function bodyRelatedNotes(body:string,knownIds:Set<string>):DeclaredNoteReference[] {
 const refs:DeclaredNoteReference[]=[];let sectionDepth:number|undefined,fence:{char:string;length:number}|undefined,comment=false;
 for(const raw of body.split(/\r?\n/)) {
  if(fence){const close=/^ {0,3}(`{3,}|~{3,})\s*$/.exec(raw);if(close&&close[1][0]===fence.char&&close[1].length>=fence.length)fence=undefined;continue}
  let line='',offset=0;
  while(offset<raw.length){if(comment){const end=raw.indexOf('-->',offset);if(end<0)break;comment=false;offset=end+3}else{const start=raw.indexOf('<!--',offset);if(start<0){line+=raw.slice(offset);break}line+=raw.slice(offset,start);comment=true;offset=start+4}}
  const open=/^ {0,3}(`{3,}|~{3,})/.exec(line);if(open){fence={char:open[1][0],length:open[1].length};continue}
  const heading=/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
  if(heading){const level=heading[1].length;if(sectionDepth!==undefined&&level<=sectionDepth)sectionDepth=undefined;if(sectionDepth===undefined&&heading[2].trim().toLowerCase()==='related notes')sectionDepth=level;continue}
  if(sectionDepth===undefined)continue;
  const bullet=/^ {0,3}(?:[-*+]|\d+[.)])[ \t]+(.+)$/.exec(line);if(!bullet)continue;
  // A label is never an ID. Only explicit destinations and complete literal ID
  // list entries are declarations; other prose and inline code examples are not.
  const literal=bullet[1].trim().replace(/^`([^`]+)`$/,'$1');
  if(knownIds.has(literal)||/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(literal))refs.push({target:literal,origin:'body'});
  const withoutCode=bullet[1].replace(/(`+)[\s\S]*?\1/g,'');
  for(const link of withoutCode.matchAll(/(?<!!)\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+["'][^"'\n]*["'])?\s*\)/g))refs.push({target:link[1]??link[2],origin:'body'});
 }
 return refs;
}
function noteReferenceId(ref:DeclaredNoteReference,source:Note,ids:Map<string,Note[]>,paths:Map<string,Note>):string|undefined {
 const raw=ref.target.trim();if(!raw||/[\\\u0000-\u001f]/.test(raw)||/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(raw))return undefined;
 const target=raw.split('#',1)[0];const direct=ids.get(target);if(direct)return direct.length===1?direct[0].id:undefined;
 let path=target;
 if(ref.origin==='metadata'&&target.startsWith('notes/'))path='.work-bundle/knowledge/'+target;
 else if(!target.startsWith('.work-bundle/knowledge/notes/'))path=posix.join(posix.dirname(source.path),target);
 const note=paths.get(posix.normalize(path));return note&&ids.get(note.id)?.length===1?note.id:undefined;
}
export async function readNotes(root:string,store:ContentStore,metadataOnly=false):Promise<{notes:Note[];diagnostics:Diagnostic[];available:boolean}> {
 const notes:Note[]=[],diagnostics:Diagnostic[]=[];const paths=await filesWithin(root,'.work-bundle/knowledge/notes');
 for(const path of paths.filter(p=>p.endsWith('.md')).slice(0,5000)){try{
  const data=noteMetadata(root,path);const metadata:Record<string,unknown>={};for(const k of ['id','title','lifecycle_stage','perspective','status','summary','tags','evidence','related_notes','supersedes','superseded_by','owner','visibility','sensitivity','created_at','updated_at'])if(data[k]!==undefined)metadata[k]=data[k];
  const relations:Note['relations']=[];for(const field of ['supersedes','superseded_by'])for(const target of Array.isArray(data[field])?data[field]:[])if(typeof target==='string')relations.push({target,type:field});
  notes.push({id:String(data.id??path),title:String(data.title??path.split('/').pop()),path,status:typeof data.status==='string'?data.status:null,tags:Array.isArray(data.tags)?data.tags.filter((t):t is string=>typeof t==='string'):[],relations,metadata,contentRef:metadataOnly?undefined:store.register(root,path,'note',String(data.title??data.id??path))});
 }catch{diagnostics.push({code:'NOTE_UNAVAILABLE',message:'Note excluded or metadata unavailable',source:path})}}
 // Resolve only against the already-admitted set. No linked target is opened,
 // searched by basename, or followed outside canonical curated notes.
 if(metadataOnly){let available=true;try{await safeRead(root,'.work-bundle/knowledge/project.yaml')}catch{available=paths.length>0}return {notes,diagnostics,available};}
 const byId=new Map<string,Note[]>(),byPath=new Map<string,Note>();for(const note of notes){byId.set(note.id,[...(byId.get(note.id)??[]),note]);byPath.set(note.path,note)}
 let unavailableReferences=0;
 for(const note of notes){
  const refs:DeclaredNoteReference[]=(Array.isArray(note.metadata.related_notes)?note.metadata.related_notes:[]).filter((v):v is string=>typeof v==='string').map(target=>({target,origin:'metadata'}));
  try{const {body}=frontmatter(await safeRead(root,note.path,'note'));refs.push(...bodyRelatedNotes(body,new Set(byId.keys())))}catch{diagnostics.push({code:'NOTE_BODY_UNAVAILABLE',message:'Admitted note body unavailable or excluded',source:note.path})}
  const seen=new Set<string>(),seenUnavailable=new Set<string>();
  for(const ref of refs){const id=noteReferenceId(ref,note,byId,byPath);if(id){if(!seen.has(id)){note.relations.push({target:id,type:'related_notes'});seen.add(id)}}else if(!seenUnavailable.has(ref.target)){seenUnavailable.add(ref.target);unavailableReferences++;if(unavailableReferences<=20)diagnostics.push({code:'NOTE_REFERENCE_UNAVAILABLE',message:'Declared related note reference unavailable or ambiguous',source:note.path})}}
 }
 if(unavailableReferences>20)diagnostics.push({code:'NOTE_REFERENCE_DIAGNOSTICS_LIMIT',message:'Additional unavailable related note references omitted'});
 let available=true;try{await safeRead(root,'.work-bundle/knowledge/project.yaml')}catch{available=paths.length>0}return {notes,diagnostics,available};
}
