import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { LiveSkillHarnessId } from '../shared/contracts.ts';
import { ObservationFacade } from './facade.ts';
import { parseLaunchGrant,validateLaunchGrant,hasPresentationGrant,hasAutoPresentGrant,hasStartupGrant,resolveClientInfoHarness } from './mcp-grant.ts';
import { registerMcpTools,type PresentationToolOptions } from './mcp-tools.ts';
import { createInteractionClient } from './presentation.ts';
import { refreshMcpSession,registerMcpSession,type McpSessionOptions } from './mcp-session.ts';
import { createRuntimeClient,runtimeContextFromLaunch } from './runtime.ts';
import { installationStateRoot } from './state-paths.ts';

async function main(){
 const args=process.argv.slice(2);
 const launch=parseLaunchGrant(args);
 const validated=await validateLaunchGrant(process.env.WB_GUI_CONFIG_ROOT);
 const grant={...validated,...(launch.host?{host:launch.host}:{})};
 const context=runtimeContextFromLaunch(import.meta.url);
 const runtime=createRuntimeClient(context);
 let activeServer:McpServer|undefined;
 const getHarness=():LiveSkillHarnessId|undefined=>grant.host??resolveClientInfoHarness(activeServer?.server.getClientVersion()?.name);
 const facade=new ObservationFacade({configRoot:grant.configRoot,deviceBoundOnly:true,getHarness});
 const granted=hasPresentationGrant(args),autoPresentGranted=hasAutoPresentGrant(args),startup={granted:hasStartupGrant(args)};
 const sessionOptions:McpSessionOptions={grants:{read:true,start:startup.granted,present:granted,autoPresent:autoPresentGranted},...(grant.host?{harness:grant.host}:{})};
 let releaseSession:(()=>void)|undefined,sessionReleased=false,recordedLeaseHarness:LiveSkillHarnessId|undefined;
 try{releaseSession=registerMcpSession(sessionOptions);recordedLeaseHarness=grant.host;}catch{}
 const release=()=>{sessionReleased=true;releaseSession?.();};
 let current:{instanceId:string;client:ReturnType<typeof createInteractionClient>}|undefined;
 const client=(handle:{origin:string;instance_id:string})=>{if(current?.instanceId!==handle.instance_id){if(current)void current.client.close();current={instanceId:handle.instance_id,client:createInteractionClient(context.presentationStateRoot??installationStateRoot(context.installationRoot),handle.origin,handle.instance_id,{getHarness})};}return current.client;};
 const publish:PresentationToolOptions['publish']=granted?((input,destination,deadline,signal,handle)=>client(handle).publish(input,destination,deadline,signal)):undefined;
 const interact:PresentationToolOptions['interact']=granted?((input,signal,handle)=>client(handle).call(input,signal)):undefined;
 const handle=serveStdio(()=>{const server=new McpServer({name:'work-bundle-gui',version:'0.1.0'});activeServer=server;server.server.oninitialized=()=>{if(server!==activeServer)return;const harness=grant.host??resolveClientInfoHarness(server.server.getClientVersion()?.name);if(!sessionReleased&&releaseSession&&harness!==undefined&&harness!==recordedLeaseHarness){try{if(refreshMcpSession({...sessionOptions,harness}))recordedLeaseHarness=harness;}catch{}}if(harness!==undefined)void current?.client.syncHarness();};registerMcpTools(server,facade,runtime,{granted,autoPresentGranted,publish,interact},startup);return server},{onerror:()=>{console.error('MCP_TRANSPORT_ERROR')}});
 const close=async()=>{release();await current?.client.close();await handle.close();};
 process.once('exit',release);
 process.stdin.once('end',()=>{void close();});
 for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{void close();});
}
const launchCodes=new Set(['GRANT_REQUIRED','INVALID_GRANT','WORKSPACE_UNAVAILABLE','CONFIG_UNAVAILABLE','ORIGIN_UNAVAILABLE']);
void main().catch(error=>{console.error(error instanceof Error&&launchCodes.has(error.message)?error.message:'MCP_STARTUP_UNAVAILABLE');process.exitCode=1});
