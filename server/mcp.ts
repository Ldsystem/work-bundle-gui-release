import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { ObservationFacade } from './facade.ts';
import { parseLaunchGrant,validateLaunchGrant,hasPresentationGrant,hasStartupGrant } from './mcp-grant.ts';
import { registerMcpTools,type PresentationToolOptions } from './mcp-tools.ts';
import { createPresentationPublisher } from './presentation.ts';
import { join } from 'node:path';
import { createRuntimeClient,runtimeContextFromLaunch } from './runtime.ts';

async function main(){
 const ids=parseLaunchGrant(process.argv.slice(2));
 const grant=await validateLaunchGrant(ids,process.env.WB_GUI_CONFIG_ROOT);
 const context=runtimeContextFromLaunch(import.meta.url);
 const runtime=createRuntimeClient(context);
 const facade=new ObservationFacade({configRoot:grant.configRoot,allowedWorkspaceIds:grant.workspaceIds});
 const args=process.argv.slice(2),granted=hasPresentationGrant(args),startup={granted:hasStartupGrant(args)};
 const publish:PresentationToolOptions['publish']=granted?((input,destination,deadline,signal,handle)=>createPresentationPublisher(context.presentationStateRoot??join(context.installationRoot,'.local'),handle.origin,handle.instance_id)(input,destination,deadline,signal)):undefined;
 const handle=serveStdio(()=>{const server=new McpServer({name:'work-bundle-gui',version:'0.1.0'});registerMcpTools(server,facade,runtime,{granted,publish},startup);return server},{onerror:()=>{console.error('MCP_TRANSPORT_ERROR')}});
 for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{void handle.close()});
}
const launchCodes=new Set(['GRANT_REQUIRED','INVALID_GRANT','WORKSPACE_UNAVAILABLE','CONFIG_UNAVAILABLE','ORIGIN_UNAVAILABLE']);
void main().catch(error=>{console.error(error instanceof Error&&launchCodes.has(error.message)?error.message:'MCP_STARTUP_UNAVAILABLE');process.exitCode=1});
