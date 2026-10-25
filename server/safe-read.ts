import { constants, openSync, readSync, closeSync, fstatSync, lstatSync, realpathSync } from 'node:fs';
import { relative, resolve, isAbsolute, sep, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import type { Content } from '../shared/contracts.ts';
const LIMIT=2*1024*1024;
const blocked=/^(?:credentials?|runtime|\.git|\.local|node_modules|\.env(?:\..*)?|.*\.(?:pem|key|p12|sqlite3?|db))$/i;
const extensions=new Set(['.md','.yaml','.yml','.json','.jsonl','.ts','.tsx','.js','.mjs','.css','.html','.txt','.vue','.py','.sh','.sql']);
export class SafeReadError extends Error { constructor(public code='CONTENT_UNAVAILABLE'){super(code)} }
export function validateRelative(input:string):void {if(!input||isAbsolute(input)||input.includes('\\')||input.includes('\0')||input.split('/').some(p=>p==='..'||p==='.'||blocked.test(p))||!extensions.has(extname(input).toLowerCase()))throw new SafeReadError('CONTENT_EXCLUDED')}
function openContained(root:string,input:string):number {
 validateRelative(input);if(resolve(root).split(sep).some(part=>blocked.test(part))||lstatSync(root).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED');const base=realpathSync(root),target=resolve(base,input);if(base.split(sep).some(part=>blocked.test(part)))throw new SafeReadError('CONTENT_EXCLUDED');const rel=relative(base,target);
 if(rel.startsWith('..'+sep)||isAbsolute(rel))throw new SafeReadError('CONTENT_EXCLUDED');
 let current=base;if(lstatSync(current).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED');
 for(const part of rel.split(sep)){current=resolve(current,part);if(lstatSync(current).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED')}
 const actual=realpathSync(target);if(actual!==target||relative(base,actual).startsWith('..'))throw new SafeReadError('CONTENT_EXCLUDED');
 const expected=lstatSync(target);if(!expected.isFile()||expected.size>LIMIT)throw new SafeReadError();
 const fd=openSync(target,constants.O_RDONLY|constants.O_NOFOLLOW);const opened=fstatSync(fd);
 if(opened.dev!==expected.dev||opened.ino!==expected.ino){closeSync(fd);throw new SafeReadError()}
 return fd;
}
export function frontmatter(text:string):{data:Record<string,unknown>;body:string} {const m=text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);if(!m)return {data:{},body:text};const d=parse(m[1]);return {data:d&&typeof d==='object'&&!Array.isArray(d)?d:{},body:text.slice(m[0].length)}}
// Retain boundary lengths only, never metadata or permission decisions. Every
// admission reparses the current header from an independently contained fd.
const headerBoundaries=new Map<string,number>();
function noteHeader(fd:number):string {
 const stat=fstatSync(fd,{bigint:true}),key=[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
 const known=headerBoundaries.get(key);
 if(known!==undefined){const buffer=Buffer.alloc(known);let offset=0;while(offset<known){const n=readSync(fd,buffer,offset,known-offset,offset);if(!n)throw new SafeReadError('NOTE_METADATA_UNAVAILABLE');offset+=n;}return buffer.toString('utf8');}
 const b=Buffer.alloc(1);let text='';
 while(text.length<32768&&readSync(fd,b,0,1,text.length)){
  text+=b.toString('latin1');
  if(text.endsWith('\n---\n')||text.endsWith('\n---\r\n')){if(headerBoundaries.size>=1024)headerBoundaries.delete(headerBoundaries.keys().next().value!);headerBoundaries.set(key,text.length);return Buffer.from(text,'latin1').toString('utf8');}
 }
 throw new SafeReadError('NOTE_METADATA_UNAVAILABLE');
}
export function noteMetadata(root:string,input:string):Record<string,unknown>{const fd=openContained(root,input);try{const {data}=frontmatter(noteHeader(fd));if(['secret','confidential'].includes(String(data.sensitivity)))throw new SafeReadError('NOTE_EXCLUDED');return data;}finally{closeSync(fd)}}
export async function safeRead(root:string,input:string,kind?:string):Promise<string>{const fd=openContained(root,input);try{let head='';if(kind==='note'){head=noteHeader(fd);const {data}=frontmatter(head);if(['secret','confidential'].includes(String(data.sensitivity)))throw new SafeReadError('NOTE_EXCLUDED')}
 const pieces:Buffer[]=[];const buffer=Buffer.alloc(32768);let size=Buffer.byteLength(head),n;while((n=readSync(fd,buffer,0,buffer.length,size))>0){size+=n;if(size>LIMIT)throw new SafeReadError();pieces.push(Buffer.from(buffer.subarray(0,n)))}return head+Buffer.concat(pieces).toString('utf8');}finally{closeSync(fd)}}
export function assertSafeFile(root:string,path:string):void {const fd=openContained(root,path);closeSync(fd)}
export interface ProjectFile { root:string; path:string; repositoryId:string }
export class ContentStore {
 private refs=new Map<string,{root:string;path:string;kind:Content['kind'];title:string;repositoryId?:string}>();
 /** A declaration is a stable opaque locator, not content admission. get/project
  * still enforce containment; public detail readers also re-admit canonical scope. */
 declare(root:string,path:string,kind:Content['kind'],title:string,repositoryId?:string):string|undefined {try{validateRelative(path);const id=createHash('sha256').update(root+'\0'+path+'\0'+kind+'\0'+(repositoryId??'')).digest('hex').slice(0,32);this.refs.set(id,{root,path,kind,title,repositoryId});return id;}catch{return undefined}}
 register(root:string,path:string,kind:Content['kind'],title:string,repositoryId?:string):string|undefined {try{if(kind==='note')noteMetadata(root,path);else assertSafeFile(root,path);return this.declare(root,path,kind,title,repositoryId);}catch{return undefined}}
 async get(id:string):Promise<Content>{const item=this.refs.get(id);if(!item)throw new SafeReadError();return {title:item.title,kind:item.kind,path:item.path,...(item.repositoryId?{repositoryId:item.repositoryId,historyAvailable:true}:{}),text:await safeRead(item.root,item.path,item.kind)}}
 project(id:string):ProjectFile {const item=this.refs.get(id);if(!item||item.kind!=='project-file'||!item.repositoryId)throw new SafeReadError();assertSafeFile(item.root,item.path);return {root:item.root,path:item.path,repositoryId:item.repositoryId}}
 location(id:string):{root:string;path:string}|undefined {const item=this.refs.get(id);return item?{root:item.root,path:item.path}:undefined}
 clear(){this.refs.clear()}
}

export function safeDirectory(root:string,input:string):string {if(isAbsolute(input)||input.includes('\\')||input.split('/').some(p=>p==='..'||p==='.'||blocked.test(p))||resolve(root).split(sep).some(p=>blocked.test(p))||lstatSync(root).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED');const base=realpathSync(root);if(base.split(sep).some(p=>blocked.test(p)))throw new SafeReadError('CONTENT_EXCLUDED');let path=base;for(const part of input.split('/').filter(Boolean)){path=resolve(path,part);if(lstatSync(path).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED')}return path}
