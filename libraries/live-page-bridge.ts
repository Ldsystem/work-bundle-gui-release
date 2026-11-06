import { Client, ProtocolError } from '@modelcontextprotocol/client';
import type { CallToolResult, Transport } from '@modelcontextprotocol/client';
import { LIVE_PAGE_EXPIRY_META, MessageNotSentError } from './socket-transport.ts';
export { MessageNotSentError } from './socket-transport.ts';

export interface PageEndpoint<Summary> { clientId: string; summary: Summary }
export interface PageConnection<Summary> extends PageEndpoint<Summary> { transport: Transport }
export interface BridgeOptions<Summary> {
  authenticateConnection?: (endpoint: PageEndpoint<Summary>) => boolean | Promise<boolean>;
  eligible: (endpoint: PageEndpoint<Summary>) => boolean | Promise<boolean>;
  authorizeCall?: (endpoint: PageEndpoint<Summary>, name: string, arguments_: Record<string, unknown>) => boolean | Promise<boolean>;
}
export interface PageCallOptions { deadlineMs?: number; signal?: AbortSignal; meta?: Record<string, unknown> }
export interface PageCallOutcome {
  /** completed means a tool result; only the application can claim its effects. */
  status: 'completed' | 'not_delivered' | 'rejected' | 'unknown';
  reason?: string;
  clientId?: string;
  result?: CallToolResult;
}

/** Bounds supplied asynchronous policy without adding a second RPC timer. */
function within<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('CALL_EXPIRED_OR_CANCELLED'));
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(new Error('CALL_EXPIRED_OR_CANCELLED')); };
    signal.addEventListener('abort', abort, { once: true });
    operation.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

/** Exact endpoint selection and lifecycle; MCP Client owns request correlation. */
export class LivePageBridge<Summary> {
  private readonly endpoints = new Map<string, PageEndpoint<Summary> & { client: Client; ready: boolean }>();
  private disposed = false;
  constructor(private readonly options: BridgeOptions<Summary>) {}

  async connect(connection: PageConnection<Summary>): Promise<void> {
    if (this.disposed || this.endpoints.has(connection.clientId)) throw new Error('ENDPOINT_UNAVAILABLE');
    const signal = AbortSignal.timeout(5000);
    const authenticate = this.options.authenticateConnection ?? this.options.eligible;
    try { if (!await within(Promise.resolve(authenticate(connection)), signal)) throw new Error('ENDPOINT_INELIGIBLE'); }
    catch (error) { await connection.transport.close(); throw error; }
    const client = new Client({ name: 'live-page-bridge', version: '1' }, { versionNegotiation: { mode: 'legacy' } });
    const endpoint = { clientId: connection.clientId, summary: connection.summary, client, ready: false };
    this.endpoints.set(connection.clientId, endpoint);
    client.onclose = () => { if (this.endpoints.get(connection.clientId) === endpoint) this.endpoints.delete(connection.clientId); };
    try {
      await client.connect(connection.transport, { timeout: 5000, signal });
      if (this.disposed || this.endpoints.get(connection.clientId) !== endpoint || !await within(Promise.resolve(authenticate(endpoint)), signal)) throw new Error('ENDPOINT_INELIGIBLE');
      endpoint.ready = true;
    } catch (error) { await this.disconnect(connection.clientId); throw error; }
  }
  update(clientId: string, summary: Summary): void { const endpoint = this.endpoints.get(clientId); if (endpoint) endpoint.summary = summary; }
  async disconnect(clientId: string): Promise<void> { const endpoint = this.endpoints.get(clientId); this.endpoints.delete(clientId); await endpoint?.client.close(); }
  async listEligible(): Promise<Array<PageEndpoint<Summary>>> {
    const eligible: Array<PageEndpoint<Summary>> = [];
    const signal = AbortSignal.timeout(5000);
    for (const endpoint of this.endpoints.values()) {
      if (!endpoint.ready) continue;
      try { if (await within(Promise.resolve(this.options.eligible(endpoint)), signal) && this.endpoints.get(endpoint.clientId) === endpoint) eligible.push({ clientId: endpoint.clientId, summary: endpoint.summary }); } catch { if (signal.aborted) break; }
    }
    return eligible;
  }
  async call(clientId: string, name: string, arguments_: Record<string, unknown>, options: PageCallOptions = {}): Promise<PageCallOutcome> {
    const duration = options.deadlineMs ?? 5000;
    if (!Number.isFinite(duration) || duration <= 0 || duration > 5000) return { status: 'not_delivered', reason: 'INVALID_DEADLINE' };
    const expiry = Date.now() + duration;
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(duration)]) : AbortSignal.timeout(duration);
    const endpoint = this.endpoints.get(clientId);
    if (!endpoint || !endpoint.ready || this.disposed) return { status: 'not_delivered', reason: 'PAGE_UNAVAILABLE' };
    if (options.signal?.aborted) return { status: 'not_delivered', reason: 'CALL_CANCELLED', clientId };
    try {
      if (!await within(Promise.resolve(this.options.eligible(endpoint)), signal)) return { status: 'not_delivered', reason: 'PAGE_INELIGIBLE', clientId };
      if (this.options.authorizeCall && !await within(Promise.resolve(this.options.authorizeCall(endpoint, name, arguments_)), signal)) return { status: 'not_delivered', reason: 'CALL_NOT_AUTHORIZED', clientId };
    } catch { return { status: 'not_delivered', reason: signal.aborted ? 'CALL_EXPIRED_OR_CANCELLED' : 'CALL_NOT_AUTHORIZED', clientId }; }
    if (this.endpoints.get(clientId) !== endpoint || options.signal?.aborted || Date.now() >= expiry) return { status: 'not_delivered', reason: 'CALL_EXPIRED_OR_CANCELLED', clientId };
    try {
      const remaining = expiry - Date.now();
      const result = await endpoint.client.callTool({ name, arguments: arguments_, _meta: { ...options.meta, [LIVE_PAGE_EXPIRY_META]: expiry } }, { timeout: remaining, maxTotalTimeout: remaining, signal, resetTimeoutOnProgress: false });
      if (Date.now() >= expiry || signal.aborted) return { status: 'unknown', reason: 'RESULT_UNCONFIRMED', clientId };
      return { status: result.isError ? 'rejected' : 'completed', ...(result.isError ? { reason: 'TOOL_REJECTED' } : {}), clientId, result };
    } catch (error) {
      if (error instanceof MessageNotSentError) return { status: 'not_delivered', reason: 'TRANSPORT_DISCONNECTED', clientId };
      if (error instanceof ProtocolError && !signal.aborted && Date.now() < expiry) return { status: 'rejected', reason: 'TOOL_REJECTED', clientId };
      return { status: 'unknown', reason: 'RESULT_UNCONFIRMED', clientId };
    }
  }
  async dispose(): Promise<void> { this.disposed = true; await Promise.all([...this.endpoints.keys()].map(id => this.disconnect(id))); }
}
