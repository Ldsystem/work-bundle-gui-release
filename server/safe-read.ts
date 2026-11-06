import { constants, openSync, readSync, closeSync, fstatSync, lstatSync, realpathSync } from 'node:fs';
import { relative, resolve, isAbsolute, sep, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import type { Content } from '../shared/contracts.ts';
const LIMIT=2*1024*1024;
const blocked=/^(?:credentials?|runtime|\.git|\.local|node_modules|\.env(?:\..*)?|.*\.(?:pem|key|p12|sqlite3?|db))$/i;
const extensions=new Set(['.md','.yaml','.yml','.json','.jsonl','.ts','.tsx','.js','.mjs','.css','.html','.txt','.vue','.java','.py','.sh','.sql']);
export class SafeReadError extends Error { constructor(public code='CONTENT_UNAVAILABLE'){super(code)} }
export function validateComponents(input:string,allowRoot=false):void {if(allowRoot&&input==='')return;if(!input||input.length>4096||isAbsolute(input)||input.includes('\\')||/[\x00-\x1f\x7f]/.test(input)||input.split('/').some(p=>!p||p==='..'||p==='.'||blocked.test(p)))throw new SafeReadError('CONTENT_EXCLUDED')}
export function validateRelative(input:string):void {validateComponents(input);if(!extensions.has(extname(input).toLowerCase()))throw new SafeReadError('CONTENT_EXCLUDED')}
/** Historical eligibility does not require a current file. Existing components
 * still receive the current containment/link checks before object content opens. */
export function historicalCounterpart(root:string,input:string,directory=false):boolean {
 if(directory)validateComponents(input,true);else validateRelative(input);
 const base=safeDirectory(root,'');let current=base;
 for(const part of input.split('/').filter(Boolean)){
  current=resolve(current,part);let stat;
  try{stat=lstatSync(current)}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw new SafeReadError('CONTENT_EXCLUDED')}
  if(stat.isSymbolicLink()||realpathSync(current)!==current)throw new SafeReadError('CONTENT_EXCLUDED');
  if(current!==resolve(base,input)&&!stat.isDirectory())throw new SafeReadError('CONTENT_EXCLUDED');
  if(current===resolve(base,input)&&(directory?!stat.isDirectory():!stat.isFile()||stat.nlink!==1))throw new SafeReadError('CONTENT_EXCLUDED');
 }
 return true;
}
export const historicalNotePath=(input:string)=>/^\.work-bundle\/knowledge\/notes\/.+\.md$/.test(input);
const noteSensitivities=['normal','public','internal','confidential','secret'];
export function currentHistoricalNoteMetadata(root:string,input:string):void {
 if(!historicalNotePath(input))return;
 const data=noteMetadata(root,input);
 if(typeof data.sensitivity!=='string'||!noteSensitivities.includes(data.sensitivity))throw new SafeReadError('NOTE_METADATA_UNAVAILABLE');
}
export function historicalNoteMetadata(text:string,input:string):void {
 if(!/\.md$/i.test(input))return;
 const required=historicalNotePath(input),starts=/^---\r?\n/.test(text);
 if(!starts){if(required)throw new SafeReadError('NOTE_METADATA_UNAVAILABLE');return}
 const header=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
 if(!header||Buffer.byteLength(header[0])>32768){if(required)throw new SafeReadError('NOTE_METADATA_UNAVAILABLE');return}
 let data:Record<string,unknown>;try{data=frontmatter(header[0]).data}catch{if(required)throw new SafeReadError('NOTE_METADATA_UNAVAILABLE');return}
 if(required&&(typeof data.sensitivity!=='string'||!noteSensitivities.includes(data.sensitivity)))throw new SafeReadError('NOTE_METADATA_UNAVAILABLE');
 if(['secret','confidential'].includes(String(data.sensitivity)))throw new SafeReadError('NOTE_EXCLUDED');
}
function openContained(root:string,input:string):number {
 validateRelative(input);if(resolve(root).split(sep).some(part=>blocked.test(part))||lstatSync(root).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED');const base=realpathSync(root),target=resolve(base,input);if(base.split(sep).some(part=>blocked.test(part)))throw new SafeReadError('CONTENT_EXCLUDED');const rel=relative(base,target);
 if(rel.startsWith('..'+sep)||isAbsolute(rel))throw new SafeReadError('CONTENT_EXCLUDED');
 let current=base;if(lstatSync(current).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED');
 for(const part of rel.split(sep)){current=resolve(current,part);if(lstatSync(current).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED')}
 const actual=realpathSync(target);if(actual!==target||relative(base,actual).startsWith('..'))throw new SafeReadError('CONTENT_EXCLUDED');
 const expected=lstatSync(target);if(!expected.isFile()||expected.size>LIMIT||expected.nlink!==1)throw new SafeReadError('CONTENT_EXCLUDED');
 // Nonblocking open prevents a raced FIFO from blocking before descriptor
 // admission. A hardlink alias shares identity, so identity alone is not enough.
 const fd=openSync(target,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const opened=fstatSync(fd);
  if(!opened.isFile()||opened.size>LIMIT||opened.size!==expected.size||opened.nlink!==1||opened.dev!==expected.dev||opened.ino!==expected.ino)throw new SafeReadError('CONTENT_EXCLUDED');
  return fd;
 }catch(error){closeSync(fd);throw error}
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

export function safeDirectory(root:string,input:string):string {validateComponents(input,true);if(resolve(root).split(sep).some(p=>blocked.test(p))||lstatSync(root).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED');const base=realpathSync(root);if(base.split(sep).some(p=>blocked.test(p)))throw new SafeReadError('CONTENT_EXCLUDED');let path=base;for(const part of input.split('/').filter(Boolean)){path=resolve(path,part);if(lstatSync(path).isSymbolicLink())throw new SafeReadError('CONTENT_EXCLUDED')}return path}
