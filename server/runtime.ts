import { constants, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync, type Stats, type BigIntStats } from 'node:fs';
import { spawn } from 'node:child_process';
import { request, type ClientRequest, type IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { installationFromModule,installationStateRoot,stateRootFromModule,userDataRoot } from './state-paths.ts';
import { windowsPrivateState,WindowsPrivateStateError } from './windows-private-state.ts';
import { runtimeHandleSchema, runtimeIdentitySchema, RUNTIME_IDENTITY_PATH, type RuntimeHandle, type RuntimeResult, type EnsureResult } from '../shared/runtime.ts';
export { RUNTIME_IDENTITY_PATH } from '../shared/runtime.ts';
export type { RuntimeHandle, RuntimeResult, EnsureResult } from '../shared/runtime.ts';
export const STARTUP_GRANT_REQUIRED='STARTUP_GRANT_REQUIRED';
export const RUNTIME_HANDLE_FILENAME='runtime.json';
export const RUNTIME_LOCK_FILENAME='owner.lock';
export const DEFAULT_PREFERRED_PORT=43127;
export interface RuntimeContext {installationRoot:string;configRoot:string;runtimeRoot?:string;port?:number;preferredPort?:number;entryPath?:string;presentationStateRoot?:string}
export interface RuntimeOptions {deadline?:number;signal?:AbortSignal}
type BoundContext=Required<RuntimeContext>;
const require=createRequire(import.meta.url);
let native:typeof import('fs-native-extensions')|undefined;
function tryLock(fd:number){native??=require('fs-native-extensions');return native!.tryLock(fd)}
class RuntimeFailure extends Error {constructor(readonly reason:string){super(reason)}}
const failure=(reason:string)=>({ok:false as const,reason});
const code=(error:unknown)=>(error as NodeJS.ErrnoException)?.code;
function supported(){if(!['darwin','linux','win32'].includes(process.platform))throw new RuntimeFailure('PLATFORM_UNSUPPORTED')}
function canonical(path:string):string {let cursor=resolve(path);const parts:string[]=[];while(!existsSync(cursor)){parts.unshift(basename(cursor));const parent=dirname(cursor);if(parent===cursor)throw new RuntimeFailure('RUNTIME_UNAVAILABLE');cursor=parent}return resolve(realpathSync(cursor),...parts)}
export function defaultRuntimeRoot():string {return join(userDataRoot(),'runtime')}
export function runtimeContextFromLaunch(moduleUrl:string):RuntimeContext {
 const moduleDir=dirname(fileURLToPath(moduleUrl));const {installationRoot}=installationFromModule(moduleUrl);
 const isolated=process.env.WB_GUI_ISOLATED_TEST==='1';
 if(isolated&&!process.env.WB_GUI_TEST_RUNTIME_ROOT)throw new RuntimeFailure('TEST_RUNTIME_ROOT_REQUIRED');
 const hasExplicitPort=process.env.WB_GUI_PORT!==undefined&&process.env.WB_GUI_PORT!=='';
 const port=hasExplicitPort?Number(process.env.WB_GUI_PORT):0;
 const preferredPort=hasExplicitPort?0:(isolated?0:DEFAULT_PREFERRED_PORT);
 return {installationRoot,configRoot:process.env.WB_GUI_CONFIG_ROOT??join(homedir(),'.work-bundle'),runtimeRoot:isolated?process.env.WB_GUI_TEST_RUNTIME_ROOT:defaultRuntimeRoot(),port,preferredPort,entryPath:join(moduleDir,'index'+extname(fileURLToPath(moduleUrl))),presentationStateRoot:isolated?join(process.env.WB_GUI_TEST_RUNTIME_ROOT!,'private'):stateRootFromModule(moduleUrl)};
}
function bind(context:RuntimeContext):BoundContext {
 supported();
 const port=context.port??0;
 const preferredPort=context.preferredPort??0;
 if(!Number.isInteger(port)||port<0||port>65535)throw new RuntimeFailure('INVALID_PORT');
 if(!Number.isInteger(preferredPort)||preferredPort<0||preferredPort>65535)throw new RuntimeFailure('INVALID_PORT');
 const installationRoot=canonical(context.installationRoot),configRoot=canonical(context.configRoot);
 const entryPath=resolve(context.entryPath??join(installationRoot,'lib/server/index.js'));
 return {installationRoot,configRoot,runtimeRoot:resolve(context.runtimeRoot??defaultRuntimeRoot()),port,preferredPort,entryPath,presentationStateRoot:resolve(context.presentationStateRoot??installationStateRoot(installationRoot))};
}
function privateStat(stat:Stats|BigIntStats,directory=false){if(stat.isSymbolicLink()||(directory?!stat.isDirectory():!stat.isFile()||Number(stat.nlink)!==1)||(process.platform!=='win32'&&(Number(stat.uid)!==process.getuid?.()||(Number(stat.mode)&0o077)!==0)))throw new RuntimeFailure('UNSAFE_RUNTIME_STATE')}
function checkAncestors(root:string){
 for(let cursor=root;;cursor=dirname(cursor)){
  try{
   const stat=lstatSync(cursor);
   const trustedOwner=stat.uid===0||stat.uid===process.getuid?.();
   const writable=(stat.mode&0o022)!==0;
   const sticky=(stat.mode&0o1000)!==0;
   // A private leaf cannot preserve its lock inode in a renameable namespace.
   // Root/user-owned sticky temp directories protect entries owned by this user.
   if(stat.isSymbolicLink()||!stat.isDirectory()||!trustedOwner||(writable&&!sticky))throw new RuntimeFailure('UNSAFE_RUNTIME_STATE');
  }catch(error){if(code(error)!=='ENOENT')throw error}
  if(cursor===dirname(cursor))break;
 }
}
function stateRoot(context:BoundContext,create:boolean){
 if(process.platform==='win32'){
  if(!create&&!existsSync(context.runtimeRoot))throw Object.assign(new Error(),{code:'ENOENT'});
  windowsPrivateState(context.runtimeRoot,create,[RUNTIME_LOCK_FILENAME,RUNTIME_HANDLE_FILENAME]);
 }else{checkAncestors(context.runtimeRoot);if(create)mkdirSync(context.runtimeRoot,{recursive:true,mode:0o700});privateStat(lstatSync(context.runtimeRoot),true)}
}
function safeOpen(path:string,flags:number):number {const before=lstatSync(path,{bigint:true});privateStat(before);const fd=openSync(path,flags|(constants.O_NOFOLLOW??0));try{const after=fstatSync(fd,{bigint:true});privateStat(after);if(before.ino!==after.ino||before.dev!==after.dev)throw new RuntimeFailure('UNSAFE_RUNTIME_STATE');return fd}catch(error){closeSync(fd);throw error}}
function readHandle(context:BoundContext,admitted=false):RuntimeHandle|undefined {
 if(process.platform==='win32'&&!admitted)windowsPrivateState(context.runtimeRoot,false,[RUNTIME_LOCK_FILENAME,RUNTIME_HANDLE_FILENAME]);
 const path=join(context.runtimeRoot,RUNTIME_HANDLE_FILENAME);let fd:number;try{fd=safeOpen(path,constants.O_RDONLY)}catch(error){if(code(error)==='ENOENT')return;throw error}
 try{if(fstatSync(fd).size>4096)throw new RuntimeFailure('UNSAFE_RUNTIME_STATE');let data:unknown;try{data=JSON.parse(readFileSync(fd,'utf8'))}catch{throw new RuntimeFailure('UNSAFE_RUNTIME_STATE')}const parsed=runtimeHandleSchema.safeParse(data);if(!parsed.success)throw new RuntimeFailure('UNSAFE_RUNTIME_STATE');if(parsed.data.installation_root!==context.installationRoot||parsed.data.config_root!==context.configRoot)throw new RuntimeFailure('CONTEXT_MISMATCH');return parsed.data}finally{closeSync(fd)}
}
function openClaim(context:BoundContext,create:boolean):number {
 stateRoot(context,create);const path=join(context.runtimeRoot,RUNTIME_LOCK_FILENAME);
 try{return safeOpen(path,constants.O_RDWR)}catch(error){if(code(error)!=='ENOENT'||!create)throw error}
 // A ready handle without the permanent lock's inode is ambiguous, never stale proof.
 if(existsSync(join(context.runtimeRoot,RUNTIME_HANDLE_FILENAME)))throw new RuntimeFailure('LIVE_OWNER_AMBIGUOUS');
 try{const fd=openSync(path,constants.O_RDWR|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);privateStat(fstatSync(fd));return fd}catch(error){if(code(error)==='EEXIST')return safeOpen(path,constants.O_RDWR);throw error}
}
function exactHandle(first:RuntimeHandle,second:RuntimeHandle){return first.schema_version===second.schema_version&&first.pid===second.pid&&first.instance_id===second.instance_id&&first.origin===second.origin&&first.installation_root===second.installation_root&&first.config_root===second.config_root}
function removeMatching(context:BoundContext,handle:RuntimeHandle){const current=readHandle(context);if(current&&exactHandle(current,handle))unlinkSync(join(context.runtimeRoot,RUNTIME_HANDLE_FILENAME))}
function publish(context:BoundContext,handle:RuntimeHandle){readHandle(context);const temporary=join(context.runtimeRoot,'.runtime-'+randomUUID()+'.tmp');let fd:number|undefined;try{fd=openSync(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);writeFileSync(fd,JSON.stringify(handle)+'\n');closeSync(fd);fd=undefined;renameSync(temporary,join(context.runtimeRoot,RUNTIME_HANDLE_FILENAME))}finally{if(fd!==undefined)closeSync(fd);try{unlinkSync(temporary)}catch{}}}
function deadline(options:RuntimeOptions){return Math.min(options.deadline??Date.now()+10000,Date.now()+10000)}
function interrupted(until:number,signal?:AbortSignal){if(signal?.aborted)throw new RuntimeFailure('RUNTIME_CANCELLED');if(!Number.isFinite(until)||Date.now()>=until)throw new RuntimeFailure('STARTUP_TIMEOUT')}
function pause(until:number,signal?:AbortSignal){return new Promise<void>((done,reject)=>{const abort=()=>{clearTimeout(timer);reject(new RuntimeFailure('RUNTIME_CANCELLED'))};const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);done()},Math.max(1,Math.min(25,until-Date.now())));signal?.addEventListener('abort',abort,{once:true})})}
async function identity(handle:RuntimeHandle,until:number,signal?:AbortSignal):Promise<'matching'|'absent'|'ambiguous'> {
 const remaining=Math.min(250,until-Date.now());
 if(remaining<=0||signal?.aborted)return 'ambiguous';
 const port=Number(new URL(handle.origin).port);
 return new Promise(resolveProbe=>{
  let probe:ClientRequest|undefined,response:IncomingMessage|undefined;
  let settled=false;
  const abort=()=>finish('ambiguous');
  const timer=setTimeout(abort,remaining);
  function finish(result:'matching'|'absent'|'ambiguous'){
   if(settled)return;
   settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
   response?.destroy();probe?.destroy();resolveProbe(result);
  }
  signal?.addEventListener('abort',abort,{once:true});
  try{
   // A fresh connection makes refusal evidence specific to this origin, never a pooled socket.
   probe=request(handle.origin+RUNTIME_IDENTITY_PATH,{method:'GET',agent:false},incoming=>{
    response=incoming;
    if(incoming.statusCode!==200){finish('ambiguous');return}
    const declared=incoming.headers['content-length'];
    if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>1024)){finish('ambiguous');return}
    const chunks:Buffer[]=[];let length=0;
    incoming.on('data',(chunk:Buffer)=>{if(settled)return;length+=chunk.length;if(length>1024){finish('ambiguous');return}chunks.push(chunk)});
    incoming.once('end',()=>{try{const parsed=runtimeIdentitySchema.safeParse(JSON.parse(Buffer.concat(chunks).toString()));finish(parsed.success&&parsed.data.pid===handle.pid&&parsed.data.instance_id===handle.instance_id?'matching':'ambiguous')}catch{finish('ambiguous')}});
    incoming.once('aborted',()=>finish('ambiguous'));
    incoming.once('error',()=>finish('ambiguous'));
    incoming.once('close',()=>{if(!incoming.complete)finish('ambiguous')});
   });
   probe.once('error',(error:NodeJS.ErrnoException&{address?:string;port?:number})=>{
    // Only this exact refused TCP connection plus the free native claim permits recovery.
    const refused=!response&&error.code==='ECONNREFUSED'&&error.syscall==='connect'&&error.address==='127.0.0.1'&&error.port===port;
    finish(refused?'absent':'ambiguous');
   });
   probe.end();
  }catch{finish('ambiguous')}
 });
}
function safeReason(error:unknown){if(error instanceof RuntimeFailure)return error.reason;if(error instanceof WindowsPrivateStateError)return error.reason==='UNSAFE_PRIVATE_STATE'?'UNSAFE_RUNTIME_STATE':error.reason;if(code(error)==='ENOENT')return 'RUNTIME_UNAVAILABLE';if(['ENOSYS','ENOTSUP','EINVAL'].includes(code(error)??''))return 'LOCK_UNSUPPORTED';return 'RUNTIME_UNAVAILABLE'}
async function discoverBound(context:BoundContext,until:number,signal?:AbortSignal):Promise<RuntimeResult>{
 let fd:number|undefined;try{interrupted(until,signal);fd=openClaim(context,false);const handle=readHandle(context,true);const acquired=tryLock(fd);if(acquired)return failure(handle?'STALE_RUNTIME':'RUNTIME_UNAVAILABLE');if(!handle)return failure('LIVE_OWNER_UNAVAILABLE');const result=await identity(handle,until,signal);interrupted(until,signal);if(result!=='matching')return failure(result==='ambiguous'?'LIVE_OWNER_AMBIGUOUS':'LIVE_OWNER_UNAVAILABLE');const current=readHandle(context);if(tryLock(fd))return failure('STALE_RUNTIME');if(context.port!==0&&context.port!==Number(new URL(handle.origin).port))return failure('PORT_CONFLICT');return current&&exactHandle(current,handle)?{ok:true,handle}:failure('LIVE_OWNER_AMBIGUOUS')}catch(error){return failure(safeReason(error))}finally{if(fd!==undefined)closeSync(fd)}
}
export function createRuntimeClient(context:RuntimeContext){
 return {
  async discover(options:RuntimeOptions={}):Promise<RuntimeResult>{try{return await discoverBound(bind(context),deadline(options),options.signal)}catch(error){return failure(safeReason(error))}},
  async ensure(options:RuntimeOptions={}):Promise<EnsureResult>{
   let fd:number|undefined;let child:ReturnType<typeof spawn>|undefined;let startupFailure:string|undefined;let channel='';const until=deadline(options);
   try{const bound=bind(context);interrupted(until,options.signal);
    for(;;){fd=openClaim(bound,true);const handle=readHandle(bound,true);if(!tryLock(fd)){closeSync(fd);fd=undefined;const observed=await discoverBound(bound,until,options.signal);if(observed.ok)return {...observed,status:'reused'};if(['UNSAFE_RUNTIME_STATE','CONTEXT_MISMATCH','LIVE_OWNER_AMBIGUOUS','PORT_CONFLICT','WINDOWS_SECURITY_UNAVAILABLE','LOCK_UNSUPPORTED'].includes(observed.reason))return observed;interrupted(until,options.signal);await pause(until,options.signal);continue}
     if(handle){const state=await identity(handle,until,options.signal);interrupted(until,options.signal);if(state!=='absent')return failure('LIVE_OWNER_AMBIGUOUS');removeMatching(bound,handle)}
     interrupted(until,options.signal);const instanceId=randomUUID();
     child=spawn(process.execPath,[...(bound.entryPath.endsWith('.ts')?['--import',require.resolve('tsx/esm')]:[]),bound.entryPath,'--grant-local-start'],{detached:true,windowsHide:true,stdio:['ignore','ignore','ignore',process.platform==='win32'?'ignore':fd,'pipe'],env:{...process.env,WB_GUI_RUNTIME_INHERITED:process.platform==='win32'?'claim':'3',WB_GUI_RUNTIME_INSTANCE:instanceId,WB_GUI_RUNTIME_CONTEXT:JSON.stringify(bound),WB_GUI_RUNTIME_DEADLINE:String(until)}});
     child.on('error',()=>{startupFailure='STARTUP_FAILED'});child.stdio[4]?.on('data',(chunk:Buffer)=>{channel+=chunk.toString();if(channel.length>1024){startupFailure='STARTUP_FAILED';return}try{const data=JSON.parse(channel);if(data&&data.ok===false&&['BIND_FAILED','STARTUP_TIMEOUT','STARTUP_FAILED','UNSAFE_RUNTIME_STATE','LOCK_UNSUPPORTED','WINDOWS_SECURITY_UNAVAILABLE','RUNTIME_CANCELLED'].includes(data.reason))startupFailure=data.reason}catch{}});
     // POSIX retains the inherited open-file-description lock. Windows children
     // acquire their own LockFileEx claim; an inherited handle cannot own it.
     closeSync(fd);fd=undefined;
     for(;;){interrupted(until,options.signal);if(startupFailure)return failure(startupFailure);const observed=await discoverBound(bound,until,options.signal);if(observed.ok)return observed.handle.instance_id===instanceId?{...observed,status:'started'}:{...observed,status:'reused'};if((child.exitCode!==null&&child.exitCode!==0)||child.signalCode!==null)return failure(startupFailure??'STARTUP_FAILED');if(['UNSAFE_RUNTIME_STATE','CONTEXT_MISMATCH','LIVE_OWNER_AMBIGUOUS','PORT_CONFLICT','WINDOWS_SECURITY_UNAVAILABLE'].includes(observed.reason))return observed;await pause(until,options.signal)}
    }
   }catch(error){return failure(safeReason(error))}finally{if(fd!==undefined)closeSync(fd);child?.stdio[4]?.destroy();child?.unref()}
  }
 };
}

/** Foreground runtime entry and inherited detached entry share the permanent inode claim. */
export async function startRuntime(context:RuntimeContext,options:RuntimeOptions={},appFactory?:typeof import('./index.ts')['createApp']):Promise<EnsureResult>{
 let fd:number|undefined;let app:Awaited<ReturnType<typeof import('./index.ts')['createApp']>>|undefined;let handle:RuntimeHandle|undefined;let cleanupPromise:Promise<void>|undefined;
 let onSignal:(()=>void)|undefined;let onExit:(()=>void)|undefined;const inherited=process.env.WB_GUI_RUNTIME_INHERITED==='3';let published=false;
 const until=deadline(options);
 try{
  const bound=bind(context);interrupted(until,options.signal);
  if(inherited){fd=3;stateRoot(bound,false);const named=lstatSync(join(bound.runtimeRoot,RUNTIME_LOCK_FILENAME),{bigint:true}),held=fstatSync(fd,{bigint:true});privateStat(named);privateStat(held);if(named.ino!==held.ino||named.dev!==held.dev||!tryLock(fd))throw new RuntimeFailure('UNSAFE_RUNTIME_STATE');const contender=safeOpen(join(bound.runtimeRoot,RUNTIME_LOCK_FILENAME),constants.O_RDWR);try{if(tryLock(contender))throw new RuntimeFailure('UNSAFE_RUNTIME_STATE')}finally{closeSync(contender)}}
  else {for(;;){fd=openClaim(bound,true);const old=readHandle(bound,true);if(tryLock(fd)){if(old){const state=await identity(old,until,options.signal);interrupted(until,options.signal);if(state!=='absent')return failure('LIVE_OWNER_AMBIGUOUS');removeMatching(bound,old)}break}closeSync(fd);fd=undefined;const found=await discoverBound(bound,until,options.signal);if(found.ok)return {...found,status:'reused'};if(['UNSAFE_RUNTIME_STATE','CONTEXT_MISMATCH','LIVE_OWNER_AMBIGUOUS','PORT_CONFLICT','WINDOWS_SECURITY_UNAVAILABLE'].includes(found.reason))return found;interrupted(until,options.signal);await pause(until,options.signal)}}
  const instanceId=isDetachedLaunch()?process.env.WB_GUI_RUNTIME_INSTANCE:randomUUID();if(!runtimeIdentitySchema.safeParse({schema_version:1,pid:process.pid,instance_id:instanceId}).success)throw new RuntimeFailure('UNSAFE_RUNTIME_STATE');
  // Lock acquisition precedes Auth construction and private publisher initialization.
  const createApp=appFactory??(await import('./index.ts')).createApp;interrupted(until,options.signal);
  app=createApp({configRoot:bound.configRoot,presentationStateRoot:bound.presentationStateRoot,statePath:join(bound.presentationStateRoot,'gui.sqlite3'),runtimeInstanceId:instanceId});
  const ownedFd=fd;
  const cleanup=()=>cleanupPromise??=(async()=>{try{await app?.close()}finally{try{if(published&&handle)removeMatching(bound,handle)}finally{if(fd!==undefined){closeSync(fd);fd=undefined}if(onSignal){process.off('SIGINT',onSignal);process.off('SIGTERM',onSignal)}if(onExit)process.off('exit',onExit)}}})();
  onSignal=()=>{void cleanup().then(()=>{process.exitCode=0},()=>{process.exitCode=1})};
  onExit=()=>{if(fd!==ownedFd)return;try{if(published&&handle)removeMatching(bound,handle)}catch{}finally{if(fd!==undefined){closeSync(fd);fd=undefined}}};
  process.once('SIGINT',onSignal);process.once('SIGTERM',onSignal);process.once('exit',onExit);
  const abort=()=>{void cleanup()};options.signal?.addEventListener('abort',abort,{once:true});
  const listenOnce=(listenPort:number)=>new Promise<void>((done,reject)=>{
   const timer=setTimeout(()=>{app!.server.off('error',failed);reject(new RuntimeFailure('STARTUP_TIMEOUT'))},Math.max(1,until-Date.now()));
   const failed=(error:Error)=>{clearTimeout(timer);reject(error)};
   app!.server.once('error',failed);
   app!.server.listen(listenPort,'127.0.0.1',()=>{clearTimeout(timer);app!.server.off('error',failed);done()});
  });
  const mapListenError=(error:unknown)=>{
   if(error instanceof RuntimeFailure)return error;
   return new RuntimeFailure(error instanceof Error&&error.message==='PUBLISHER_UNAVAILABLE'?'UNSAFE_RUNTIME_STATE':'BIND_FAILED');
  };
  try{
   if(bound.port!==0){
    try{await listenOnce(bound.port);}catch(error){throw mapListenError(error);}
   }else if(bound.preferredPort!==0){
    try{await listenOnce(bound.preferredPort);}
    catch(error){
     if(code(error)==='EADDRINUSE'){
      try{await listenOnce(0);}catch(fallbackError){throw mapListenError(fallbackError);}
     }else{
      throw mapListenError(error);
     }
    }
   }else{
    try{await listenOnce(0);}catch(error){throw mapListenError(error);}
   }
   interrupted(until,options.signal);const address=app.server.address();if(!address||typeof address==='string')throw new RuntimeFailure('STARTUP_FAILED');handle=runtimeHandleSchema.parse({schema_version:1,pid:process.pid,instance_id:instanceId,origin:'http://127.0.0.1:'+address.port,installation_root:bound.installationRoot,config_root:bound.configRoot});if(await identity(handle,until,options.signal)!=='matching')throw new RuntimeFailure('STARTUP_FAILED');interrupted(until,options.signal);publish(bound,handle);published=true;
   return {ok:true,status:'started',handle};
  }catch(error){await cleanup();throw error}finally{options.signal?.removeEventListener('abort',abort)}
 }catch(error){if(app&&!cleanupPromise)await app.close().catch(()=>{});return failure(safeReason(error))}finally{if(!published&&fd!==undefined){closeSync(fd);fd=undefined}}
}
export function isDetachedLaunch(){return ['3','claim'].includes(process.env.WB_GUI_RUNTIME_INHERITED??'')}
export function inheritedLaunchContext(normal:RuntimeContext):{context:RuntimeContext;options:RuntimeOptions}{
 if(!isDetachedLaunch())return {context:normal,options:{}};
 try{
  const context=JSON.parse(process.env.WB_GUI_RUNTIME_CONTEXT??'');
  const keys=context&&typeof context==='object'&&!Array.isArray(context)?Object.keys(context).sort().join(','):'';
  const legacyKeys=['configRoot','entryPath','installationRoot','port','presentationStateRoot','runtimeRoot'].sort().join(',');
  const currentKeys=['configRoot','entryPath','installationRoot','port','preferredPort','presentationStateRoot','runtimeRoot'].sort().join(',');
  if((keys!==legacyKeys&&keys!==currentKeys)||['installationRoot','configRoot','runtimeRoot','entryPath','presentationStateRoot'].some(key=>typeof context[key]!=='string'))throw new Error();
  if(context.preferredPort!==undefined&&(!Number.isInteger(context.preferredPort)||context.preferredPort<0||context.preferredPort>65535))throw new Error();
  const until=Number(process.env.WB_GUI_RUNTIME_DEADLINE);if(!Number.isFinite(until))throw new Error();
  return {context:{...context,preferredPort:context.preferredPort??0},options:{deadline:until}};
 }catch{throw new RuntimeFailure('UNSAFE_RUNTIME_STATE')}
}
export function reportInheritedFailure(result:EnsureResult){if(isDetachedLaunch()&&!result.ok)try{writeFileSync(4,JSON.stringify(result))}catch{}}
