import { McpServer, type CallToolResult, type Implementation, type RegisteredTool, type ServerContext, type Tool, type ToolAnnotations, type Transport } from '@modelcontextprotocol/server';
import { z } from 'zod';

/** Internal carriage extension; MCP owns the request and response envelope. */
export { LIVE_PAGE_EXPIRY_META } from './socket-transport.ts';
import { LIVE_PAGE_EXPIRY_META } from './socket-transport.ts';

export function callIsActive(context: ServerContext, now = Date.now()): boolean {
  const expiry = context.mcpReq._meta?.[LIVE_PAGE_EXPIRY_META];
  return !context.mcpReq.signal.aborted && (expiry === undefined || (typeof expiry === 'number' && Number.isFinite(expiry) && expiry > now));
}

export interface DispatcherOptions {
  /** Application policy, evaluated after SDK input validation and before effects. */
  authorize?: (name: string, arguments_: unknown, context: ServerContext) => boolean | Promise<boolean>;
}
export interface BrowserToolConfig<Input extends z.ZodType> {
  inputSchema: Input;
  outputSchema?: z.ZodType;
  title?: string;
  description?: string;
  annotations?: ToolAnnotations;
}

/** Browser-safe MCP tool owner. Handlers own their application's effects. */
export class BrowserToolDispatcher {
  private readonly server: McpServer;
  private readonly tools = new Map<string, RegisteredTool>();
  private disposed = false;

  constructor(identity: Implementation, private readonly options: DispatcherOptions = {}) {
    this.server = new McpServer(identity);
  }

  register<Input extends z.ZodType>(name: string, config: BrowserToolConfig<Input>, handler: (arguments_: z.output<Input>, context: ServerContext) => CallToolResult | Promise<CallToolResult>): RegisteredTool {
    if (this.disposed) throw new Error('DISPATCHER_DISPOSED');
    if (this.tools.has(name)) throw new Error('TOOL_ALREADY_REGISTERED');
    const registered = this.server.registerTool(name, { ...config, inputSchema: config.inputSchema as z.ZodType }, async (arguments_, context) => {
      if (!callIsActive(context)) return { isError: true, content: [{ type: 'text', text: 'CALL_EXPIRED_OR_CANCELLED' }] };
      let authorized = true;
      try { authorized = await this.options.authorize?.(name, arguments_, context) ?? true; }
      catch { authorized = false; }
      if (!authorized) return { isError: true, content: [{ type: 'text', text: 'TOOL_NOT_AUTHORIZED' }] };
      if (!callIsActive(context)) return { isError: true, content: [{ type: 'text', text: 'CALL_EXPIRED_OR_CANCELLED' }] };
      return handler(arguments_ as z.output<Input>, context);
    });
    this.tools.set(name, registered);
    return registered;
  }

  unregister(name: string): void { this.tools.get(name)?.remove(); this.tools.delete(name); }

  /** Uses the maintained Zod JSON-schema exporter, matching SDK schema inputs. */
  definitions(): Tool[] {
    return [...this.tools].filter(([, tool]) => tool.enabled).map(([name, tool]) => ({
      name, ...(tool.title ? { title: tool.title } : {}), ...(tool.description ? { description: tool.description } : {}),
      inputSchema: z.toJSONSchema(tool.inputSchema as z.ZodType) as Tool['inputSchema'],
      ...(tool.outputSchema ? { outputSchema: z.toJSONSchema(tool.outputSchema as z.ZodType) as Tool['outputSchema'] } : {}),
      ...(tool.annotations ? { annotations: tool.annotations } : {}),
    }));
  }

  async connect(transport: Transport): Promise<void> {
    if (this.disposed) throw new Error('DISPATCHER_DISPOSED');
    await this.server.connect(transport);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const name of this.tools.keys()) this.unregister(name);
    await this.server.close();
  }
}
