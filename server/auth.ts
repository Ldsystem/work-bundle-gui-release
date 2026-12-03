import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Preferences } from '../shared/contracts.ts';
const SQLITE_SUFFIXES=['','-journal','-wal','-shm'] as const;
function ensurePosixPrivateState(path:string):void {
 if(process.platform==='win32')return;
 const dir=dirname(path);
 mkdirSync(dir,{recursive:true,mode:0o700});
 const dirStat=lstatSync(dir);
 if(dirStat.isSymbolicLink()||!dirStat.isDirectory()||dirStat.uid!==process.getuid?.())throw new Error('UNSAFE_ACCOUNT_STATE');
 chmodSync(dir,0o700);
 for(const suffix of SQLITE_SUFFIXES){
  const target=path+suffix;
  if(!safeLstat(target))continue;
  const stat=lstatSync(target);
  if(stat.isSymbolicLink()||!stat.isFile()||stat.nlink!==1||stat.uid!==process.getuid?.())throw new Error('UNSAFE_ACCOUNT_STATE');
 }
}
function safeLstat(path:string):boolean {try{lstatSync(path);return true}catch{return false}}
function tightenPosixFiles(path:string):void {
 if(process.platform==='win32')return;
 for(const suffix of SQLITE_SUFFIXES){
  const target=path+suffix;
  if(!safeLstat(target))continue;
  const stat=lstatSync(target);
  if(stat.isSymbolicLink()||!stat.isFile()||stat.nlink!==1||stat.uid!==process.getuid?.())throw new Error('UNSAFE_ACCOUNT_STATE');
  chmodSync(target,0o600);
 }
}
export class Auth {
 readonly db:DatabaseSync;
 constructor(path:string,private clock=()=>Date.now()){
  if(process.platform==='win32')mkdirSync(dirname(path),{recursive:true,mode:0o700});
  else ensurePosixPrivateState(path);
  this.db=new DatabaseSync(path);
  this.db.exec('CREATE TABLE IF NOT EXISTS account(username TEXT PRIMARY KEY,salt TEXT NOT NULL,hash TEXT NOT NULL); CREATE TABLE IF NOT EXISTS session(token_hash TEXT PRIMARY KEY,username TEXT NOT NULL,expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS preferences(username TEXT PRIMARY KEY,value TEXT NOT NULL)');
  tightenPosixFiles(path);
 }
 setupRequired(){return Number((this.db.prepare('SELECT count(*) AS n FROM account').get() as {n:number}).n)===0}
 create(username:string,password:string){if(!/^[a-zA-Z0-9._-]{1,64}$/.test(username)||password.length<12||password.length>1024)throw new Error('Use a username and a password of at least 12 characters.');const salt=randomBytes(16).toString('hex');const hash=scryptSync(password,salt,64).toString('hex');this.db.prepare('INSERT INTO account VALUES(?,?,?)').run(username,salt,hash)}
 login(username:string,password:string):string|null {const row=this.db.prepare('SELECT salt,hash FROM account WHERE username=?').get(username) as {salt:string;hash:string}|undefined;const derived=scryptSync(password,row?.salt??'invalid-account',64);if(!row||!timingSafeEqual(derived,Buffer.from(row.hash,'hex')))return null;const token=randomBytes(32).toString('hex');this.db.prepare('INSERT INTO session VALUES(?,?,?)').run(this.hash(token),username,this.clock()+8*60*60*1000);return token}
 username(token:string|undefined):string|null {if(!token)return null;const row=this.db.prepare('SELECT username,expires FROM session WHERE token_hash=?').get(this.hash(token)) as {username:string;expires:number}|undefined;return row&&row.expires>this.clock()?row.username:null}
 logout(token:string|undefined){if(token)this.db.prepare('DELETE FROM session WHERE token_hash=?').run(this.hash(token))}
 preferences(username:string):Preferences {const row=this.db.prepare('SELECT value FROM preferences WHERE username=?').get(username) as {value:string}|undefined;return row?JSON.parse(row.value):{}}
 savePreferences(username:string,value:Preferences){this.db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?)').run(username,JSON.stringify(value))}
 private hash(token:string){return createHash('sha256').update(token).digest('hex')}
 close(){this.db.close()}
}
