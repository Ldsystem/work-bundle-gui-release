import { execFileSync } from 'node:child_process';
import { lstatSync,readFileSync } from 'node:fs';
import { dirname,join,resolve,win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

export class WindowsPrivateStateError extends Error {
 constructor(readonly reason:'UNSAFE_PRIVATE_STATE'|'WINDOWS_SECURITY_UNAVAILABLE'){super(reason);}
}
const securityDeadlineMs=2000;
/** The bridge receives paths and operation metadata only, never private bytes.
 * Its fixed native code creates new GUI-owned private directories or rechecks
 * current ownership/ACLs. It cannot repair an existing unsafe namespace. */
export function windowsPrivateState(root:string,create=false,files:readonly string[]=[]):void {
 if(process.platform!=='win32')throw new WindowsPrivateStateError('WINDOWS_SECURITY_UNAVAILABLE');
 const systemRoot=process.env.SystemRoot;
 if(!systemRoot||!win32.isAbsolute(systemRoot)||!win32.isAbsolute(root)||files.length>16||files.some(name=>!/^[-A-Za-z0-9_.]{1,255}$/.test(name)||name==='.'||name==='..'))throw new WindowsPrivateStateError('UNSAFE_PRIVATE_STATE');
 try{
  for(let cursor=resolve(root);;cursor=dirname(cursor)){
   try{const stat=lstatSync(cursor);if(!stat.isDirectory()||stat.isSymbolicLink())throw new WindowsPrivateStateError('UNSAFE_PRIVATE_STATE');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
   if(dirname(cursor)===cursor)break;
  }
  for(const name of files){try{const stat=lstatSync(join(root,name));if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw new WindowsPrivateStateError('UNSAFE_PRIVATE_STATE');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
  const script=readFileSync(fileURLToPath(new URL('./windows-private-state.ps1',import.meta.url)),'utf8');
  const stdout=execFileSync(win32.join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{env:{...process.env,WB_GUI_PRIVATE_ROOT:resolve(root),WB_GUI_PRIVATE_CREATE:create?'1':'0',WB_GUI_PRIVATE_FILES:files.join('|')},stdio:['ignore','pipe','ignore'],encoding:'utf8',timeout:securityDeadlineMs,maxBuffer:1024,windowsHide:true});
  const result=JSON.parse(stdout.trim());
  if(result?.ok!==true||Object.keys(result).length!==1)throw new WindowsPrivateStateError('UNSAFE_PRIVATE_STATE');
 }catch(error){
  if(error instanceof WindowsPrivateStateError)throw error;
  // Native failure text and filesystem metadata never enter tool diagnostics.
  const raw=(error as {stdout?:unknown}).stdout,stdout=Buffer.isBuffer(raw)&&raw.length<=1024?raw.toString('utf8'):raw;
  try{if(typeof stdout==='string'&&JSON.parse(stdout.trim())?.reason==='UNSAFE_PRIVATE_STATE')throw new WindowsPrivateStateError('UNSAFE_PRIVATE_STATE');}catch(parsed){if(parsed instanceof WindowsPrivateStateError)throw parsed;}
  throw new WindowsPrivateStateError('WINDOWS_SECURITY_UNAVAILABLE');
 }
}
