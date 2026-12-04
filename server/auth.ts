import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Preferences } from '../shared/contracts.ts';

export const SESSION_SLIDING_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const SESSION_HARD_CAP_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_COOKIE_MAX_AGE_SECONDS = Math.floor(SESSION_SLIDING_TTL_MS / 1000);
export const PRESENT_TICKET_TTL_MS = 60 * 1000;
export const PRESENT_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_PRESENT_TICKETS = 500;
const MAX_PRESENT_SESSIONS = 500;

export interface PresentationSession {
 channelId: string;
 workspaceId: string;
 instanceId: string;
 expiresAt: number;
}

interface PresentationTicket {
 channelId: string;
 workspaceId: string;
 instanceId: string;
 expiresAt: number;
}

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
 private presentTickets=new Map<string,PresentationTicket>();
 private presentSessions=new Map<string,PresentationSession>();

 constructor(path:string,private clock=()=>Date.now()){
  if(process.platform==='win32')mkdirSync(dirname(path),{recursive:true,mode:0o700});
  else ensurePosixPrivateState(path);
  this.db=new DatabaseSync(path);
  this.db.exec('CREATE TABLE IF NOT EXISTS account(username TEXT PRIMARY KEY,salt TEXT NOT NULL,hash TEXT NOT NULL); CREATE TABLE IF NOT EXISTS session(token_hash TEXT PRIMARY KEY,username TEXT NOT NULL,expires INTEGER NOT NULL,created_at INTEGER); CREATE TABLE IF NOT EXISTS preferences(username TEXT PRIMARY KEY,value TEXT NOT NULL)');
  const cols=this.db.prepare('PRAGMA table_info(session)').all() as Array<{name:string}>;
  if(!cols.some(c=>c.name==='created_at')){
   this.db.exec('ALTER TABLE session ADD COLUMN created_at INTEGER');
  }
  tightenPosixFiles(path);
 }

 setupRequired(){return Number((this.db.prepare('SELECT count(*) AS n FROM account').get() as {n:number}).n)===0}

 create(username:string,password:string){
  if(!/^[a-zA-Z0-9._-]{1,64}$/.test(username)||password.length<12||password.length>1024)throw new Error('Use a username and a password of at least 12 characters.');
  const salt=randomBytes(16).toString('hex');
  const hash=scryptSync(password,salt,64).toString('hex');
  this.db.prepare('INSERT INTO account VALUES(?,?,?)').run(username,salt,hash);
 }

 login(username:string,password:string):string|null {
  const row=this.db.prepare('SELECT salt,hash FROM account WHERE username=?').get(username) as {salt:string;hash:string}|undefined;
  const derived=scryptSync(password,row?.salt??'invalid-account',64);
  if(!row||!timingSafeEqual(derived,Buffer.from(row.hash,'hex')))return null;
  const token=randomBytes(32).toString('hex');
  const now=this.clock();
  this.db.prepare('INSERT INTO session(token_hash,username,expires,created_at) VALUES(?,?,?,?)').run(this.hash(token),username,now+SESSION_SLIDING_TTL_MS,now);
  return token;
 }

 private readSessionRow(token:string|undefined):{tokenHash:string;username:string;expires:number;createdAt:number;hardCap:number}|null {
  if(!token)return null;
  const tokenHash=this.hash(token);
  const row=this.db.prepare('SELECT username,expires,created_at FROM session WHERE token_hash=?').get(tokenHash) as {username:string;expires:number;created_at:number|null}|undefined;
  if(!row)return null;
  const now=this.clock();
  const createdAt=typeof row.created_at==='number'&&Number.isFinite(row.created_at)?row.created_at:(row.expires-SESSION_SLIDING_TTL_MS);
  const hardCap=createdAt+SESSION_HARD_CAP_MS;
  if(row.expires<=now||now>=hardCap)return null;
  return {tokenHash,username:row.username,expires:row.expires,createdAt,hardCap};
 }

 /** Read-only session check (does not slide TTL, so background timers cannot keep idle sessions alive). */
 username(token:string|undefined):string|null {
  return this.readSessionRow(token)?.username??null;
 }

 /** Slides full loopback wb_session by 14d up to the 30d hard cap on explicit user activity. */
 touchSession(token:string|undefined):{username:string;expiresAt:number;maxAgeSeconds:number;extended:boolean}|null {
  const row=this.readSessionRow(token);
  if(!row)return null;
  const now=this.clock();
  const nextExpires=Math.min(now+SESSION_SLIDING_TTL_MS,row.hardCap);
  const extended=nextExpires-row.expires>=60_000;
  if(nextExpires>row.expires){
   this.db.prepare('UPDATE session SET expires=? WHERE token_hash=?').run(nextExpires,row.tokenHash);
  }
  return {
   username:row.username,
   expiresAt:nextExpires,
   maxAgeSeconds:Math.max(1,Math.floor((nextExpires-now)/1000)),
   extended,
  };
 }

 logout(token:string|undefined){if(token)this.db.prepare('DELETE FROM session WHERE token_hash=?').run(this.hash(token))}

 /** Layer 2: Mint a ~60s single-use channel-bound redemption ticket (non-sensitive views ONLY; caller enforces view allowlist). */
 mintPresentationTicket(params:{channelId:string;workspaceId:string;instanceId:string}):string {
  this.sweepPresentationState();
  while(this.presentTickets.size>=MAX_PRESENT_TICKETS){
   const oldest=this.presentTickets.keys().next().value;
   if(oldest)this.presentTickets.delete(oldest);else break;
  }
  const ticket=randomBytes(32).toString('hex');
  this.presentTickets.set(this.hash(ticket),{
   channelId:params.channelId,
   workspaceId:params.workspaceId,
   instanceId:params.instanceId,
   expiresAt:this.clock()+PRESENT_TICKET_TTL_MS,
  });
  return ticket;
 }

 /** Layer 2: Atomically burn a single-use ticket and issue a strictly scoped wb_present_session token. */
 redeemPresentationTicket(ticket:string|undefined,expectedChannelId:string,expectedInstanceId:string):{token:string;session:PresentationSession}|null {
  this.sweepPresentationState();
  if(!ticket||!/^[a-f0-9]{64}$/.test(ticket))return null;
  const key=this.hash(ticket);
  const entry=this.presentTickets.get(key);
  // Single-use atomic burn BEFORE any validity check or async boundary.
  this.presentTickets.delete(key);
  if(!entry)return null;
  const now=this.clock();
  if(entry.expiresAt<=now||entry.channelId!==expectedChannelId||entry.instanceId!==expectedInstanceId)return null;
  while(this.presentSessions.size>=MAX_PRESENT_SESSIONS){
   const oldest=this.presentSessions.keys().next().value;
   if(oldest)this.presentSessions.delete(oldest);else break;
  }
  const token=randomBytes(32).toString('hex');
  const session:PresentationSession={
   channelId:entry.channelId,
   workspaceId:entry.workspaceId,
   instanceId:entry.instanceId,
   expiresAt:now+PRESENT_SESSION_TTL_MS,
  };
  this.presentSessions.set(this.hash(token),session);
  return {token,session};
 }

 /** Read-only lookup for scoped wb_present_session. */
 presentationSession(token:string|undefined,expectedInstanceId?:string):PresentationSession|null {
  if(!token||!/^[a-f0-9]{64}$/.test(token))return null;
  const key=this.hash(token);
  const session=this.presentSessions.get(key);
  if(!session)return null;
  if(session.expiresAt<=this.clock()){
   this.presentSessions.delete(key);
   return null;
  }
  if(expectedInstanceId!==undefined&&session.instanceId!==expectedInstanceId)return null;
  return session;
 }

 touchPresentationSession(token:string|undefined,expiresAt?:number):PresentationSession|null {
  if(!token||!/^[a-f0-9]{64}$/.test(token))return null;
  const session=this.presentSessions.get(this.hash(token));
  if(!session||session.expiresAt<=this.clock())return null;
  session.expiresAt=expiresAt??(this.clock()+PRESENT_SESSION_TTL_MS);
  return session;
 }

 revokePresentationSession(token:string|undefined):void {
  if(token&&/^[a-f0-9]{64}$/.test(token))this.presentSessions.delete(this.hash(token));
 }

 revokePresentationSessionsForChannel(channelId:string):void {
  for(const [key,ticket] of this.presentTickets)if(ticket.channelId===channelId)this.presentTickets.delete(key);
  for(const [key,session] of this.presentSessions)if(session.channelId===channelId)this.presentSessions.delete(key);
 }

 private sweepPresentationState():void {
  const now=this.clock();
  for(const [key,ticket] of this.presentTickets)if(ticket.expiresAt<=now)this.presentTickets.delete(key);
  for(const [key,session] of this.presentSessions)if(session.expiresAt<=now)this.presentSessions.delete(key);
 }

 preferences(username:string):Preferences {
  const row=this.db.prepare('SELECT value FROM preferences WHERE username=?').get(username) as {value:string}|undefined;
  return row?JSON.parse(row.value):{};
 }

 savePreferences(username:string,value:Preferences){
  this.db.prepare('INSERT OR REPLACE INTO preferences VALUES(?,?)').run(username,JSON.stringify(value));
 }

 private hash(token:string){return createHash('sha256').update(token).digest('hex')}

 close(){
  this.presentTickets.clear();
  this.presentSessions.clear();
  this.db.close();
 }
}
