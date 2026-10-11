import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { ObservationFacade } from './facade.ts';
import { parseLaunchGrant,validateLaunchGrant } from './mcp-grant.ts';
import { registerMcpTools } from './mcp-tools.ts';

async function main(){
 const ids=parseLaunchGrant(process.argv.slice(2));
 const grant=await validateLaunchGrant(ids,process.env.WB_GUI_CONFIG_ROOT);
 const origin=process.env.WB_GUI_ORIGIN??'http://127.0.0.1:4311';
 const url=new URL(origin);
 if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('ORIGIN_UNAVAILABLE');
 const facade=new ObservationFacade({configRoot:grant.configRoot,allowedWorkspaceIds:grant.workspaceIds});
 const handle=serveStdio(()=>{const server=new McpServer({name:'work-bundle-gui',version:'0.1.0'});registerMcpTools(server,facade,origin);return server},{onerror:()=>{console.error('MCP_TRANSPORT_ERROR')}});
 for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{void handle.close()});
}
const launchCodes=new Set(['GRANT_REQUIRED','INVALID_GRANT','WORKSPACE_UNAVAILABLE','CONFIG_UNAVAILABLE','ORIGIN_UNAVAILABLE']);
void main().catch(error=>{console.error(error instanceof Error&&launchCodes.has(error.message)?error.message:'MCP_STARTUP_UNAVAILABLE');process.exitCode=1});
