import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRuntimeClient, runtimeContextFromLaunch, STARTUP_GRANT_REQUIRED, type RuntimeContext, type EnsureResult } from './runtime.ts';
export async function runRuntimeCli(args:readonly string[],context?:RuntimeContext):Promise<EnsureResult>{
 if(!args.includes('--grant-local-start'))return {ok:false,reason:STARTUP_GRANT_REQUIRED};
 if(args.length!==1||args[0]!=='--grant-local-start')return {ok:false,reason:'INVALID_ARGUMENTS'};
 try{return await createRuntimeClient(context??runtimeContextFromLaunch(import.meta.url)).ensure()}catch{return {ok:false,reason:'RUNTIME_UNAVAILABLE'}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runRuntimeCli(process.argv.slice(2));process.stdout.write(JSON.stringify(result)+'\n');if(!result.ok)process.exitCode=1}
