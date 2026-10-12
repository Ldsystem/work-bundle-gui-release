import { homedir } from 'node:os';
import { isAbsolute,join,dirname,basename } from 'node:path';
import { parse } from 'yaml';
import { safeRead } from './safe-read.ts';

const validId=(id:unknown):id is string=>typeof id==='string'&&id.length>0&&id.length<=128&&!/[\u0000-\u001f\u007f/\\]/.test(id);
export function parseLaunchGrant(args:readonly string[]):string[]{
 let consent=false,present=false,start=false;const ids:string[]=[];
 for(let i=0;i<args.length;i++){
  if(args[i]==='--grant-local-read'&&!consent){consent=true;continue}
  if(args[i]==='--grant-local-present'&&!present){present=true;continue}
  if(args[i]==='--grant-local-start'&&!start){start=true;continue}
  if(args[i]==='--workspace'&&validId(args[i+1])&&!args[i+1].startsWith('--')){ids.push(args[++i]);continue}
  throw new Error('INVALID_GRANT');
 }
 if(!consent||!ids.length)throw new Error('GRANT_REQUIRED');
 if(ids.length>64||new Set(ids).size!==ids.length)throw new Error('INVALID_GRANT');
 return ids;
}
/** Presentation is a separate, additive effect grant; reading never implies it. */
export function hasPresentationGrant(args:readonly string[]):boolean {parseLaunchGrant(args);return args.includes('--grant-local-present')}
/** Starting the shared GUI never follows from read or presentation permission. */
export function hasStartupGrant(args:readonly string[]):boolean {parseLaunchGrant(args);return args.includes('--grant-local-start')}
/** Bootstrap/registry identity discovery only. No workspace file or reader is opened. */
export async function validateLaunchGrant(ids:readonly string[],configRoot=join(homedir(),'.work-bundle')):Promise<{workspaceIds:string[];configRoot:string}>{
 if(!ids.length||ids.length>64||!ids.every(validId)||new Set(ids).size!==ids.length)throw new Error('INVALID_GRANT');
 let registry:any;
 try{
  if(!isAbsolute(configRoot))throw new Error();
  const bootstrap=parse(await safeRead(configRoot,'bootstrap.yaml'));
  if(typeof bootstrap?.project_registry!=='string')throw new Error();
  const raw=bootstrap.project_registry.replaceAll('$work_bundle_config_root',configRoot).replaceAll('${work_bundle_config_root}',configRoot);
  const path=raw.startsWith('~/')?join(homedir(),raw.slice(2)):raw;
  if(!isAbsolute(path))throw new Error();
  registry=parse(await safeRead(dirname(path),basename(path)));
 }catch{throw new Error('CONFIG_UNAVAILABLE')}
 for(const id of ids){const binding=Object.hasOwn(registry?.device_bindings??{},id)?registry.device_bindings[id]:undefined;if(!binding||typeof binding.workspace_root!=='string'||!isAbsolute(binding.workspace_root))throw new Error('WORKSPACE_UNAVAILABLE')}
 return {workspaceIds:[...ids],configRoot};
}
