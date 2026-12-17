import { homedir } from 'node:os';
import { isAbsolute,join,dirname,basename } from 'node:path';
import { parse } from 'yaml';
import { safeRead } from './safe-read.ts';
import { LIVE_SKILL_HARNESS_IDS,type LiveSkillHarnessId } from '../shared/contracts.ts';

const LIVE_HOSTS=new Set<string>(LIVE_SKILL_HARNESS_IDS);
const CLIENT_INFO_PATTERNS:readonly (readonly [LiveSkillHarnessId,RegExp])[]=[
 ['antigravity',/(?:^|[^a-z0-9])antigravity(?:[^a-z0-9]|$)/],
 ['codex',/(?:^|[^a-z0-9])codex(?:[^a-z0-9]|$)/],
 ['claude',/(?:^|[^a-z0-9])claude(?:[^a-z0-9]|$)/],
 ['cursor',/(?:^|[^a-z0-9])cursor(?:[^a-z0-9]|$)/],
 ['gemini-cli',/(?:^|[^a-z0-9])gemini[-_\s]*cli(?:[^a-z0-9]|$)/],
];

export interface LaunchGrant {
 host?:LiveSkillHarnessId;
}

/** Pure best-effort case-insensitive match of MCP clientInfo.name against the 5 live host harnesses. */
export function resolveClientInfoHarness(name?:string):LiveSkillHarnessId|undefined{
 if(typeof name!=='string')return undefined;
 const normalized=name.replace(/([a-z0-9])([A-Z])/g,'$1 $2').trim().toLowerCase();
 if(!normalized)return undefined;
 for(const [id,pattern] of CLIENT_INFO_PATTERNS){
  if(pattern.test(normalized))return id;
 }
 return undefined;
}

export function parseLaunchGrant(args:readonly string[]):LaunchGrant{
 let consent=false,present=false,autoPresent=false,start=false;
 let host:LiveSkillHarnessId|undefined;
 for(let i=0;i<args.length;i++){
  if(args[i]==='--grant-local-read'&&!consent){consent=true;continue}
  if(args[i]==='--grant-local-present'&&!present){present=true;continue}
  if(args[i]==='--grant-local-auto-present'&&!autoPresent){autoPresent=true;continue}
  if(args[i]==='--grant-local-start'&&!start){start=true;continue}
  if(args[i]==='--host'&&host===undefined){
   const value=args[++i];
   if(value===undefined||!LIVE_HOSTS.has(value))throw new Error('INVALID_GRANT');
   host=value as LiveSkillHarnessId;
   continue;
  }
  throw new Error('INVALID_GRANT');
 }
 if(!consent)throw new Error('GRANT_REQUIRED');
 if(autoPresent&&!present)throw new Error('INVALID_GRANT');
 return host?{host}:{};
}
/** Presentation is a separate, additive effect grant; reading never implies it. */
export function hasPresentationGrant(args:readonly string[]):boolean {parseLaunchGrant(args);return args.includes('--grant-local-present')}
/** Auto-connecting /p/:channelId presentation requires both local-present and local-auto-present grants. */
export function hasAutoPresentGrant(args:readonly string[]):boolean {parseLaunchGrant(args);return args.includes('--grant-local-auto-present')}
/** Starting the shared GUI never follows from read or presentation permission. */
export function hasStartupGrant(args:readonly string[]):boolean {parseLaunchGrant(args);return args.includes('--grant-local-start')}
/** Bootstrap/registry identity discovery only. No workspace file or reader is opened. */
export async function validateLaunchGrant(configRoot=join(homedir(),'.work-bundle')):Promise<{configRoot:string}>{
 let registry:any;
 try{
  if(!isAbsolute(configRoot))throw new Error();
  const bootstrap=parse(await safeRead(configRoot,'bootstrap.yaml'));
  if(typeof bootstrap?.project_registry!=='string')throw new Error();
  const raw=bootstrap.project_registry.replaceAll('$work_bundle_config_root',configRoot).replaceAll('${work_bundle_config_root}',configRoot);
  const path=raw.startsWith('~/')?join(homedir(),raw.slice(2)):raw;
  if(!isAbsolute(path))throw new Error();
  registry=parse(await safeRead(dirname(path),basename(path)));
  if(!registry||typeof registry!=='object'||Array.isArray(registry)||registry.device_bindings!==undefined&&(!registry.device_bindings||typeof registry.device_bindings!=='object'||Array.isArray(registry.device_bindings)))throw new Error();
 }catch{throw new Error('CONFIG_UNAVAILABLE')}
 return {configRoot};
}
