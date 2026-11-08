import { createInterface } from 'node:readline/promises';
import { emitKeypressEvents, type Key } from 'node:readline';
import { stdin, stdout, stderr } from 'node:process';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Auth } from './auth.ts';
import { stateRootFromModule } from './state-paths.ts';
import { windowsPrivateState } from './windows-private-state.ts';
const defaultState=join(stateRootFromModule(import.meta.url),'gui.sqlite3');

async function passwordFromTerminal():Promise<string> {
 emitKeypressEvents(stdin);const wasRaw=stdin.isRaw;stdin.setRawMode(true);stdout.write('Local password: ');stdin.resume();
 return new Promise((resolve,reject)=>{
  let value='';
  const finish=(error?:Error)=>{stdin.off('keypress',keypress);stdin.setRawMode(wasRaw);stdin.pause();stdout.write('\n');if(error)reject(error);else resolve(value)};
  const keypress=(text:string|undefined,key:Key)=>{
   if(key.ctrl&&['c','d'].includes(key.name??'')){finish(new Error('ACCOUNT_INPUT_CANCELLED'));return}
   if(key.name==='return'||key.name==='enter'){finish();return}
   if(key.name==='backspace'){value=Array.from(value).slice(0,-1).join('');return}
   if(!key.ctrl&&!key.meta&&text&&!/[\u0000-\u001f\u007f]/.test(text))value+=text;
   if(value.length>1024)finish(new Error('ACCOUNT_INPUT_INVALID'));
  };
  stdin.on('keypress',keypress);
 });
}
async function chosenAccount():Promise<{username:string;password:string}> {
 if(stdin.isTTY){const prompt=createInterface({input:stdin,output:stdout});const abort=new AbortController();prompt.once('SIGINT',()=>abort.abort());let username:string;try{username=await prompt.question('Local username: ',{signal:abort.signal})}finally{prompt.close()}return {username,password:await passwordFromTerminal()}}
 // Piped input is two lines: username, then password. Read no arguments/default
 // credentials and never echo either input line or an exception containing it.
 const chunks:Buffer[]=[];let size=0;for await(const value of stdin){const chunk=Buffer.isBuffer(value)?value:Buffer.from(value);size+=chunk.length;if(size>8192)throw new Error('ACCOUNT_INPUT_INVALID');chunks.push(chunk)}
 const lines=Buffer.concat(chunks).toString('utf8').split(/\r?\n/);if(lines.at(-1)==='')lines.pop();if(lines.length!==2)throw new Error('ACCOUNT_INPUT_INVALID');return {username:lines[0],password:lines[1]};
}
// The optional state path is a programmatic seam for disposable verification.
// `pnpm account` always uses the same GUI-owned ignored state as the local API.
export async function runAccount(statePath=defaultState):Promise<number> {
 let auth:Auth|undefined;
 try{const {username,password}=await chosenAccount();if(!/^[a-zA-Z0-9._-]{1,64}$/.test(username)||password.length<12||password.length>1024)throw new Error('ACCOUNT_INPUT_INVALID');if(process.platform==='win32')windowsPrivateState(dirname(statePath),true,['','-journal','-wal','-shm'].map(suffix=>basename(statePath)+suffix));auth=new Auth(statePath);auth.create(username,password);stdout.write('Local account created.\n');return 0}
 catch(error){stderr.write(error instanceof Error&&['ACCOUNT_INPUT_INVALID','ACCOUNT_INPUT_CANCELLED'].includes(error.message)?error.message+'\n':'ACCOUNT_CREATION_FAILED\n');return 1}
 finally{auth?.close()}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==2){stderr.write('Run pnpm account and supply username/password through stdin.\n');process.exitCode=1}else process.exitCode=await runAccount();
}
