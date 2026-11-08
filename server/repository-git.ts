import { spawn, type ChildProcess } from 'node:child_process';
import { realpathSync, lstatSync,readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve, win32 } from 'node:path';
import { isIP } from 'node:net';
import { branchRefSchema, commitSchema, complete, known, unknown, unavailable, type Coverage, type Fact, type StatusCounts } from '../shared/repository.ts';
import { safeDirectory, SafeReadError } from './safe-read.ts';

export const INVENTORY_LIMIT = 8 * 1024 * 1024;
export class RepositoryReadError extends Error {
 constructor(readonly code: 'REPOSITORY_UNAVAILABLE' | 'REPOSITORY_IDENTITY_MISMATCH' | 'REPOSITORY_READ_LIMIT' | 'REPOSITORY_READ_CANCELLED' = 'REPOSITORY_UNAVAILABLE') { super(code); }
}
export function repositoryEnvironment(): NodeJS.ProcessEnv {
 // Deliberately build an environment, rather than filtering a credential-bearing
 // parent environment. Global/system Git configuration and lazy fetch are off.
 const windows=process.platform==='win32',nullDevice=windows?'NUL':'/dev/null';
 return {
  PATH: windows?(process.env.Path??process.env.PATH??'').split(';').filter(path=>win32.isAbsolute(path)&&!path.includes('\0')).join(';'):['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/usr/local/bin', '/opt/homebrew/bin', join(homedir(), '.local/bin')].join(':'),
  HOME: homedir(), TMPDIR: tmpdir(), LANG: 'C.UTF-8', LC_ALL: 'C',
  ...(windows?{SystemRoot:process.env.SystemRoot,USERPROFILE:homedir(),LOCALAPPDATA:process.env.LOCALAPPDATA,APPDATA:process.env.APPDATA,TEMP:tmpdir(),TMP:tmpdir()}:{}),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: nullDevice, GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_GRAFT_FILE: nullDevice, GIT_ALLOW_PROTOCOL: '',
 };
}
export interface SpawnOptions { cwd: string; env: NodeJS.ProcessEnv; stdio: ['ignore', 'pipe'|'ignore', 'pipe'|'ignore']; detached: boolean; shell: false; windowsHide: true }
export type RepositorySpawner = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
/** Fixed native Windows control, exclusively for a PID returned by our spawn.
 * The OS root is launching-process metadata, never repository/query input. */
export function windowsTreeKillCommand(pid:number,systemRoot:string|undefined):{command:string;args:string[]}{
 if(!Number.isSafeInteger(pid)||pid<=0||!systemRoot)throw new RepositoryReadError();
 const root=systemRoot.replaceAll('/','\\');
 if(!/^[A-Za-z]:\\/.test(root)||root.slice(3).split('\\').some(part=>!part||part==='.'||part==='..'||/[\x00-\x1f\x7f<>:"|?*]/.test(part)))throw new RepositoryReadError();
 return {command:win32.join(root,'System32','taskkill.exe'),args:['/PID',String(pid),'/T','/F']};
}
let active = 0;
const waiting: (() => void)[] = [];
async function acquire(signal?: AbortSignal): Promise<() => void> {
 if (signal?.aborted) throw new RepositoryReadError('REPOSITORY_READ_CANCELLED');
 if (active >= 4) await new Promise<void>((resolveWait, reject) => {
  const ready = () => { signal?.removeEventListener('abort', cancel); resolveWait(); };
  const cancel = () => { const index = waiting.indexOf(ready); if (index >= 0) waiting.splice(index, 1); reject(new RepositoryReadError('REPOSITORY_READ_CANCELLED')); };
  waiting.push(ready); signal?.addEventListener('abort', cancel, { once: true });
 });
 // A released slot is reserved for its waiter, including across microtasks.
 else active++;
 if (signal?.aborted) { release(); throw new RepositoryReadError('REPOSITORY_READ_CANCELLED'); }
 return release;
}
function release() { const next = waiting.shift(); if (next) next(); else active--; }
export interface BoundedCommandOptions {
 cwd: string; signal?: AbortSignal; maxBytes?: number; timeoutMs?: number; spawn?: RepositorySpawner; env?: NodeJS.ProcessEnv; budget?: { remaining: number };
 /** Fixed metadata-only storage invocation. Windows creates its native job
  * before spawning uv; closing the wrapper kills every descendant. */
 windowsStorageJob?: boolean;
 /** Internal metadata-only read. Stop the child after a validated bounded
  * prefix; no bytes after that boundary are retained or returned. */
 prefix?: { maxBytes: number; end(buffer: Buffer): number | undefined };
}
export async function boundedCommand(command: string, args: readonly string[], options: BoundedCommandOptions): Promise<Buffer> {
 const windows=process.platform==='win32',systemRoot=windows?process.env.SystemRoot:undefined;
 if(windows)windowsTreeKillCommand(1,systemRoot); // Refuse before launching if native tree control cannot be located safely.
 const done = await acquire(options.signal);
 try {
  return await new Promise<Buffer>((resolveRead, reject) => {
   let child: ChildProcess, settled = false, size = 0, stopped: RepositoryReadError | undefined, prefixComplete=false,groupStopFailed=false;
   let chunks: Buffer[] = [];
   let timer: ReturnType<typeof setTimeout> | undefined,termination:Promise<void>|undefined;
   const finish = (error?: RepositoryReadError) => {
    if (settled) return; settled = true; if (timer) clearTimeout(timer); options.signal?.removeEventListener('abort', cancel);
    if (error) reject(error); else resolveRead(Buffer.concat(chunks));
   };
   const terminate=():Promise<void>=>{
    if(termination)return termination;
    const pid=child?.pid;
     if(windows&&options.windowsStorageJob){child?.kill('SIGKILL');termination=Promise.resolve();return termination}
    if(!windows){
     // Every POSIX reader starts its own group. uv retains a Python parent/child
     // tree and does not forward SIGKILL, so stopping only uv leaves work alive.
     if(typeof pid==='number'&&Number.isSafeInteger(pid)&&pid>0)try{process.kill(-pid,'SIGKILL')}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')groupStopFailed=true}
     child?.kill('SIGKILL');termination=Promise.resolve();return termination;
    }
    termination=new Promise<void>(resolveStop=>{
     let control:ChildProcess|undefined,deadline:ReturnType<typeof setTimeout>|undefined,finished=false;
     const finishControl=(ok:boolean)=>{if(finished)return;finished=true;if(deadline)clearTimeout(deadline);if(!ok){stopped=new RepositoryReadError();child?.kill('SIGKILL');child?.stdout?.destroy();child?.stderr?.destroy()}resolveStop()};
     try{
      const native=windowsTreeKillCommand(pid!,systemRoot);
      // Tree teardown is native control, outside the four-reader pool; routing
      // it through that pool could deadlock when all readers are being stopped.
      control=(options.spawn??spawn)(native.command,native.args,{cwd:options.cwd,env:{...repositoryEnvironment(),SystemRoot:systemRoot!},stdio:['ignore','ignore','ignore'],detached:false,shell:false,windowsHide:true});
      control.once('error',()=>finishControl(false));control.once('close',code=>finishControl(code===0));
      deadline=setTimeout(()=>{control?.kill('SIGKILL');finishControl(false)},1000);
     }catch{finishControl(false)}
    });
    return termination;
   };
   const stop = (error: RepositoryReadError) => { if (!stopped) stopped = error; void terminate(); };
   const cancel = () => stop(new RepositoryReadError('REPOSITORY_READ_CANCELLED'));
   try {
    const env={...(options.env??repositoryEnvironment()),...(windows?{SystemRoot:systemRoot!}:{})};
    let executable=command,argv=args;
    if(windows&&options.windowsStorageJob){
     if(command!=='uv'||args.length>128||args.some(arg=>arg.includes('\0')))throw new RepositoryReadError();
     const script=readFileSync(fileURLToPath(new URL('./windows-child-job.ps1',import.meta.url)),'utf8');
     executable=win32.join(systemRoot!,'System32','WindowsPowerShell','v1.0','powershell.exe');
     argv=['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')];
     Object.assign(env,{WB_GUI_JOB_PROGRAM:command,WB_GUI_JOB_ARG_COUNT:String(args.length)},Object.fromEntries(args.map((arg,index)=>['WB_GUI_JOB_ARG_'+index,arg])));
    }
    child = (options.spawn ?? spawn)(executable, argv, { cwd: options.cwd, env, stdio: ['ignore', 'pipe', 'pipe'],detached:!windows,shell:false,windowsHide:true });
   } catch { finish(new RepositoryReadError()); return; }
   const bytes = (chunk: Buffer, stdout: boolean) => {
    if(stdout&&prefixComplete)return;
    size += chunk.length; if (options.budget) options.budget.remaining -= chunk.length;
    if (size > (options.maxBytes ?? INVENTORY_LIMIT) || options.budget && options.budget.remaining < 0) stop(new RepositoryReadError('REPOSITORY_READ_LIMIT'));
    else if (stdout) {
     if(!options.prefix){chunks.push(Buffer.from(chunk));return}
     try{
      const previous=Buffer.concat(chunks),buffer=Buffer.concat([previous,chunk.subarray(0,Math.max(0,options.prefix.maxBytes-previous.length))]);
      const boundary=options.prefix.end(buffer);
      if(boundary!==undefined){if(!Number.isSafeInteger(boundary)||boundary<0||boundary>buffer.length)throw new RepositoryReadError();chunks=[Buffer.from(buffer.subarray(0,boundary))];prefixComplete=true;void terminate();}
      else if(buffer.length>=options.prefix.maxBytes)stop(new RepositoryReadError('REPOSITORY_READ_LIMIT'));
      else chunks=[buffer];
     }catch{stop(new RepositoryReadError())}
    }
   };
   child.stdout?.on('data', chunk => bytes(chunk, true));
   // Consume and structurally discard stderr. It never enters an Error/log.
   child.stderr?.on('data', chunk => bytes(chunk, false));
   child.once('error', () => finish(new RepositoryReadError()));
   child.once('close', code => {void (termination??Promise.resolve()).then(()=>{
    // macOS can report EPERM for a short-lived Git group after natural exit,
    // while its already-written prefix is still being delivered. Successful
    // exit/closed pipes prove that case; live-tree termination failures refuse.
    if(groupStopFailed&&!(command==='git'&&prefixComplete&&code===0))stopped=new RepositoryReadError();
    finish(stopped ?? (prefixComplete||code === 0 ? undefined : new RepositoryReadError()));
   })});
   timer = setTimeout(() => stop(new RepositoryReadError('REPOSITORY_READ_LIMIT')), options.timeoutMs ?? 5000);
   options.signal?.addEventListener('abort', cancel, { once: true });
   if (options.signal?.aborted) cancel();
  });
 } finally { done(); }
}
const gitFlags = ['--no-optional-locks', '--no-replace-objects', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.hooksPath='+(process.platform==='win32'?'NUL':'/dev/null'), '-c', 'credential.helper=', '-c', 'core.askPass=', '-c', 'protocol.allow=never', '-c', 'submodule.recurse=false', '-c', 'fetch.recurseSubmodules=false', '-c', 'log.showSignature=false', '-c', 'diff.external='];
/** Internal fixed-operation boundary; no transport accepts argv. History readers
 * use this same limiter/environment and validate selectors before calling it. */
export async function runRepositoryGit(root: string, args: readonly string[], options: Omit<BoundedCommandOptions, 'cwd' | 'env'> = {}): Promise<Buffer> {
 return boundedCommand('git', [...gitFlags, '-C', root, ...args], { ...options, cwd: root });
}
export function canonicalPath(path: string): string | undefined {
 try { if (!isAbsolute(path) || lstatSync(path).isSymbolicLink()) return undefined; return realpathSync(path); } catch { return undefined; }
}
export interface GitIdentity { root: string; gitDir: string; commonDir: string }
export type RepositoryGitReadOptions = Omit<BoundedCommandOptions, 'cwd' | 'env'> & { expectedCommonDir?: string; includeStatus?: boolean };
export async function admitRepository(root: string, options: RepositoryGitReadOptions = {}): Promise<GitIdentity> {
 try {
  safeDirectory(root, '');
  const values = (await runRepositoryGit(root, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'], options)).toString('utf8').trimEnd().split('\n');
  const [top, dir, common] = values.map(canonicalPath);
  if (values.length !== 3 || !top || !dir || !common || top !== canonicalPath(root)) throw new RepositoryReadError('REPOSITORY_IDENTITY_MISMATCH');
  // Expected identity is trusted binding data, compared without following its
  // path or silently replacing it with today's observation.
  if (options.expectedCommonDir !== undefined && (!isAbsolute(options.expectedCommonDir) || resolve(options.expectedCommonDir) !== common)) throw new RepositoryReadError('REPOSITORY_IDENTITY_MISMATCH');
  return { root: top, gitDir: dir, commonDir: common };
 } catch (error) { if (error instanceof RepositoryReadError) throw error; throw new RepositoryReadError('REPOSITORY_IDENTITY_MISMATCH'); }
}
export interface GitBranch { ref: string; tip: string; upstream: string | null }
export interface GitCheckout { path: string; registeredTip: string | null; registeredBranch: string | null; identity?: GitIdentity; presence: Fact<'present' | 'missing'>; branch: Fact<string | null>; tip: Fact<string | null>; status: Fact<StatusCounts> }
export interface GitObservation { identity: GitIdentity; branches: GitBranch[]; checkouts: GitCheckout[]; branchCoverage: Coverage; checkoutCoverage: Coverage; signature: string }
function checkoutPresence(path: string): Fact<'present' | 'missing'> {
 try {
  // Exclusion and root-symlink checks precede realpath/Git admission. Only an
  // actual absence error establishes missing; other failures remain unknown.
  safeDirectory(path, '');
  return lstatSync(path).isDirectory() ? known('present') : unknown('CONTENT_EXCLUDED');
 } catch (error) {
  if (error instanceof SafeReadError) return unknown(error.code === 'CONTENT_EXCLUDED' ? 'CONTENT_EXCLUDED' : 'REPOSITORY_UNAVAILABLE');
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR' ? known('missing') : unknown();
 }
}
export function parsePorcelain(buffer: Buffer): StatusCounts {
 const text = buffer.toString('utf8');
 if (text && !text.endsWith('\0')) throw new RepositoryReadError();
 const fields = text.split('\0'); fields.pop();
 const counts: StatusCounts = { staged: 0, unstaged: 0, untracked: 0, conflicted: 0 };
 for (let index = 0; index < fields.length; index++) {
  const field = fields[index], code = field.slice(0, 2);
  if (field.length < 4 || field[2] !== ' ' || code === '  ') throw new RepositoryReadError();
  if (['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(code)) counts.conflicted++;
  else if (code === '??') counts.untracked++;
  else if (code !== '!!') { if (!/^[ MTADRC][ MTDRC]$/.test(code)) throw new RepositoryReadError(); if (code[0] !== ' ') counts.staged++; if (code[1] !== ' ') counts.unstaged++; }
  if (code.includes('R') || code.includes('C')) { if (++index >= fields.length || !fields[index]) throw new RepositoryReadError(); }
 }
 return counts;
}
function parseBranches(buffer: Buffer): GitBranch[] {
 const text = buffer.toString('utf8');
 const rows = text.split('\n').filter(Boolean).map(line => {
  const parts = line.split('\0');
  if (parts.length !== 4 || parts[3] !== '' || !branchRefSchema.safeParse(parts[0]).success || !commitSchema.safeParse(parts[1]).success || parts[2] && !/^refs\/[^\x00-\x20\x7f]+$/.test(parts[2])) throw new RepositoryReadError();
  return { ref: parts[0], tip: parts[1], upstream: parts[2] || null };
 });
 if (new Set(rows.map(row => row.ref)).size !== rows.length) throw new RepositoryReadError();
 return rows.sort((a, b) => a.ref.localeCompare(b.ref));
}
function parseWorktrees(buffer: Buffer): Pick<GitCheckout, 'path' | 'registeredTip' | 'registeredBranch'>[] {
 const text = buffer.toString('utf8');
 if (!text.endsWith('\0\0')) throw new RepositoryReadError();
 return text.split('\0\0').filter(Boolean).flatMap(record => {
  const fields = record.split('\0'), path = fields[0].slice(9);
  if (!fields[0].startsWith('worktree ') || !isAbsolute(path) || /[\x00-\x1f\x7f]/.test(path)) throw new RepositoryReadError();
  // Git also lists a shared bare store. It has no working checkout or HEAD;
  // excluding that record must not discard the linked working trees after it.
  if (fields.includes('bare')) { if (fields.length !== 2) throw new RepositoryReadError(); return []; }
  const head = fields.find(field => field.startsWith('HEAD '))?.slice(5);
  const branch = fields.find(field => field.startsWith('branch '))?.slice(7) ?? null;
  if (head && !commitSchema.safeParse(head).success || branch && !branchRefSchema.safeParse(branch).success) throw new RepositoryReadError();
  return [{ path, registeredTip: head && !/^0+$/.test(head) ? head : null, registeredBranch: branch }];
 });
}
export async function observeGit(root: string, options: RepositoryGitReadOptions = {}): Promise<GitObservation> {
 const identity = await admitRepository(root, options);
 let branches: GitBranch[] = [], entries: ReturnType<typeof parseWorktrees> = [], branchCoverage: Coverage = complete, checkoutCoverage: Coverage = complete;
 try { branches = parseBranches(await runRepositoryGit(root, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(upstream)%00', 'refs/heads/'], options)); }
 catch (error) { if (options.signal?.aborted) throw error; branchCoverage = unavailable(error instanceof RepositoryReadError ? error.code : 'REPOSITORY_UNAVAILABLE'); }
 try { entries = parseWorktrees(await runRepositoryGit(root, ['worktree', 'list', '--porcelain', '-z'], options)); }
 catch (error) { if (options.signal?.aborted) throw error; checkoutCoverage = unavailable(error instanceof RepositoryReadError ? error.code : 'REPOSITORY_UNAVAILABLE'); }
 const checkouts = await Promise.all(entries.map(async entry => {
  const checkout: GitCheckout = { ...entry, presence: checkoutPresence(entry.path), branch: unknown(), tip: unknown(), status: unknown() };
  if (checkout.presence.state === 'known' && checkout.presence.value === 'missing') { checkout.branch = known(entry.registeredBranch); checkout.tip = known(entry.registeredTip); return checkout; }
  if (checkout.presence.state !== 'known') { const reason=checkout.presence.state==='unknown'?checkout.presence.reason:'REPOSITORY_UNAVAILABLE';checkout.branch=unknown(reason);checkout.tip=unknown(reason);checkout.status=unknown(reason);return checkout; }
  try {
   const admitted = await admitRepository(entry.path, options);
   if (admitted.commonDir !== identity.commonDir) throw new RepositoryReadError('REPOSITORY_IDENTITY_MISMATCH');
   checkout.identity = admitted;
   checkout.branch = known(entry.registeredBranch); checkout.tip = known(entry.registeredTip);
   if(options.includeStatus===false){
    // Worktree administrative HEADs can be stale. Historical reachability uses
    // the HEAD of the freshly admitted live checkout, including its ancestors.
    if(entry.registeredTip!==null){const head=(await runRepositoryGit(entry.path,['rev-parse','--verify','HEAD^{commit}'],options)).toString('utf8').trim();
    if(!commitSchema.safeParse(head).success)throw new RepositoryReadError();checkout.tip=known(head);}
   }else checkout.status = known(parsePorcelain(await runRepositoryGit(entry.path, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all'], options)));
  } catch (error) { if (options.signal?.aborted) throw error; const reason = error instanceof RepositoryReadError ? error.code : 'REPOSITORY_UNAVAILABLE'; checkout.status = unknown(reason); if(options.includeStatus===false)checkout.tip=unknown(reason);if (!checkout.identity) { checkout.presence = unknown(reason); checkout.branch = unknown(reason); checkout.tip = unknown(reason); } }
  return checkout;
 }));
 const admittedCheckouts=checkouts.map(checkout=>({path:checkout.path,identity:checkout.identity??null,presence:checkout.presence})).sort((a,b)=>a.path.localeCompare(b.path));
 const signature = JSON.stringify([identity, branches, entries.sort((a, b) => a.path.localeCompare(b.path)),admittedCheckouts]);
 return { identity, branches, checkouts, branchCoverage, checkoutCoverage, signature };
}
export async function readAncestry(root: string, tip: string | null, base: string | undefined, options: Omit<BoundedCommandOptions, 'cwd' | 'env'> = {}): Promise<Fact<{ ahead: number; behind: number; contained: boolean }>> {
 if (!tip || !base) return unknown();
 try {
  if (!commitSchema.safeParse(tip).success || !commitSchema.safeParse(base).success) return unknown();
  const parts = (await runRepositoryGit(root, ['rev-list', '--left-right', '--count', tip + '...' + base], options)).toString('utf8').trim().split(/\s+/).map(Number);
  if (parts.length !== 2 || parts.some(value => !Number.isSafeInteger(value) || value < 0)) return unknown();
  return known({ ahead: parts[0], behind: parts[1], contained: parts[0] === 0 });
 } catch (error) { if (options.signal?.aborted) throw error; return unknown(error instanceof RepositoryReadError ? error.code : 'REPOSITORY_UNAVAILABLE'); }
}
/** Remote values are display input only; never passed to Git or a helper. */
export function remoteAuthorityHost(value: unknown): string | undefined {
 if (typeof value !== 'string' || !value || value.length > 4096 || /[\x00-\x20\x7f\\]/.test(value)) return undefined;
 try {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value)) {
   const url = new URL(value);
   if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol) || !safeHost(url.hostname)) return undefined;
   return url.hostname.toLowerCase();
  }
  const match = /^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?):([^?#]+)$/.exec(value);
  if (!match || !match[1].includes('.') || !safeHost(match[1])) return undefined;
  return match[1].toLowerCase();
 } catch { return undefined; }
}
function safeHost(host: string): boolean {
 if (host.startsWith('[') && host.endsWith(']')) return isIP(host.slice(1, -1)) === 6;
 return host.length <= 253 && host.replace(/\.$/, '').split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}
