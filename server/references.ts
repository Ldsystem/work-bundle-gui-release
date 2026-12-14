import { posix } from 'node:path';
import { validateRelative } from './safe-read.ts';
import type { Artifact, Note, ContentLink } from '../shared/contracts.ts';
import type { Catalog } from './orchestration.ts';
export interface AdmittedReference {path:string;contentRef?:string;recordKey?:string}

const relations=new Set(['confirms','implements','derives_from','validates','supersedes','observes']);
const fileTypes=new Set(['source_code','deployment_record','delivery_record','runtime_observation']);
const legacyTypes=new Set(['specification','plan','handoff','plan_review','source_note']);
const canonicalId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value);
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);

// Canonical evidence never grants admission or stores a resolved path. Resolve
// only the current catalog namespace against the already-admitted projection.
export function evidenceLinks(metadata:Record<string,unknown>,workspaceId:string,catalog:Catalog|undefined,artifacts:readonly Artifact[],notes:readonly Note[],admitted:readonly AdmittedReference[],files:readonly AdmittedReference[]):ContentLink[]{
 if(metadata.evidence===undefined)return [];
 if(!Array.isArray(metadata.evidence))return [{label:'Evidence',workspaceId,reason:'Invalid evidence array'}];
 const version=metadata.schema_version===undefined?1:metadata.schema_version;
 return metadata.evidence.slice(0,100).map((entry:unknown)=>{
  const row=object(entry)?entry:{};
  const type=typeof row.type==='string'?row.type:'unknown',identity=typeof row.id==='string'?row.id:typeof row.path==='string'?row.path:'unavailable';
  const bindings=object(row.bindings)?row.bindings:{};
  const namespace=Object.entries(bindings).filter((pair):pair is [string,string]=>typeof pair[1]==='string').sort(([a],[b])=>a.localeCompare(b));
  const label=type+':'+identity+(namespace.length?' ['+namespace.map(([name,id])=>name+'='+id).join(', ')+']':'')+(typeof row.relation==='string'?' · '+row.relation:'');
  const unavailable=(reason:string):ContentLink=>({label,workspaceId,reason});
  const available=(target:AdmittedReference|undefined):ContentLink=>target?.contentRef?{label,workspaceId,contentRef:target.contentRef,...(target.recordKey?{recordKey:target.recordKey}:{})}:unavailable('Evidence target unavailable or ambiguous');
  if(![1,2,3].includes(version as number))return unavailable('Unsupported note schema version');
  if(typeof row.relation!=='string'||!relations.has(row.relation)||typeof row.type!=='string')return unavailable('Invalid evidence entry');
  if('path' in row){
   if(Object.keys(row).some(k=>!['type','path','relation'].includes(k))||typeof row.path!=='string'||!row.path)return unavailable('Invalid file evidence entry');
   if(legacyTypes.has(type))return unavailable('Historical path reference; typed identity unavailable');
   if(!fileTypes.has(type))return unavailable('Unsupported file evidence type');
   try{validateRelative(row.path)}catch{return unavailable('File evidence unavailable or excluded')}
   const matches=files.filter(f=>f.path===row.path);return available(matches.length===1?matches[0]:undefined);
  }
  if(![2,3].includes(version as number)||Object.keys(row).some(k=>!['type','id','relation','bindings'].includes(k))||!canonicalId(row.id)||row.bindings!==undefined&&!object(row.bindings)||Object.values(bindings).some(v=>!canonicalId(v)))return unavailable('Invalid typed evidence entry');
  if(type==='source_note'){
   if(Object.keys(bindings).length)return unavailable('Invalid source_note bindings');
   // readNotes has a historical fallback display ID; evidence requires the ID
   // explicitly declared by canonical note metadata.
   const matches=notes.filter(n=>n.metadata.id===row.id);const note=matches.length===1?matches[0]:undefined;
   const targets=note?admitted.filter(a=>a.path===note.path&&a.contentRef===note.contentRef):[];
   return available(targets.length===1?targets[0]:undefined);
  }
  const families=catalog?.families.filter(f=>f.name===type&&f.anchor==='workspace_root')??[];
  if(families.length!==1)return unavailable('Evidence family unavailable');
  const family=families[0],declared=family.relationships.bindings;
  if(!new RegExp(family.identity.pattern).test(row.id)||Object.keys(bindings).some(name=>!declared.some(b=>b.name===name))||family.locator.variables.filter(name=>!['id','state'].includes(name)).some(name=>!canonicalId(bindings[name])||!declared.some(b=>b.name===name)))return unavailable('Invalid or incomplete evidence namespace');
  const matches=artifacts.filter(a=>a.family===type&&a.id===row.id&&Object.entries(bindings).every(([name,id])=>a.data[declared.find(b=>b.name===name)!.field]===id));
  const target=matches.length===1?matches[0]:undefined;
  const targets=target?admitted.filter(a=>a.path===target.path&&a.contentRef===target.contentRef):[];
  return available(targets.length===1?targets[0]:undefined);
 });
}
// Link lookup never opens a target. Only existing admitted maps can resolve it.
export function contentLinks(text:string,sourcePath:string,workspaceId:string,admitted:readonly AdmittedReference[]):ContentLink[]{const byPath=new Map<string,AdmittedReference[]>();for(const row of admitted)byPath.set(row.path,[...(byPath.get(row.path)??[]),row]);const links:ContentLink[]=[];const seen=new Set<string>();const body=text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|<!--[\s\S]*?-->/g,'');for(const m of body.matchAll(/(?<!!)\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+["'][^"'\n]*["'])?\s*\)/g)){if(links.length>=100)break;let raw=m[2]??m[3];try{raw=decodeURIComponent(raw.split('#')[0])}catch{continue}if(!raw||/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(raw)||raw.includes('\\')||/[\u0000-\u001f]/.test(raw))continue;const path=posix.normalize(raw.startsWith('.work-bundle/')?raw:posix.join(posix.dirname(sourcePath),raw));try{validateRelative(path)}catch{continue}if(seen.has(path))continue;seen.add(path);const rows=byPath.get(path),target=rows?.length===1?rows[0]:undefined;links.push({label:m[1],workspaceId,...(target?.contentRef?{contentRef:target.contentRef}:{}),...(target?.recordKey?{recordKey:target.recordKey}:{}),...(!target?{reason:'Internal target unavailable or ambiguous'}:{})})}return links}
