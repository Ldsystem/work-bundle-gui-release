import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/server';

export const LIVE_PAGE_EXPIRY_META = 'live-page/expiresAt';

/** A transport may use this only when it knows the message never entered carriage. */
export class MessageNotSentError extends Error {
  constructor() { super('TRANSPORT_DISCONNECTED'); this.name = 'MessageNotSentError'; }
}

/** Structural subset shared by Socket.IO's server and browser sockets. */
export interface McpSocket {
  readonly connected: boolean;
  on(event: string, listener: (...arguments_: any[]) => void): unknown;
  off(event: string, listener: (...arguments_: any[]) => void): unknown;
  emit(event: string, ...arguments_: any[]): unknown;
  disconnect(): unknown;
}
export interface SocketTransportOptions {
  event?: string;
  /** Supplied by the application; carriage has no account or origin semantics. */
  authorizeMessage?: (message: JSONRPCMessage) => boolean | Promise<boolean>;
}

/** One event carries MCP messages unchanged. Disconnected sends never buffer. */
export class SocketMcpTransport implements Transport {
  onclose?: Transport['onclose'];
  onerror?: Transport['onerror'];
  onmessage?: Transport['onmessage'];
  private started = false;
  private closed = false;
  private readonly event: string;
  constructor(private readonly socket: McpSocket, private readonly options: SocketTransportOptions = {}) {
    this.event = options.event ?? 'mcp';
  }
  private readonly receive = async (message: JSONRPCMessage): Promise<void> => {
    if (this.closed) return;
    try {
      if (this.options.authorizeMessage && !await this.options.authorizeMessage(message)) return;
      if (!this.closed) this.onmessage?.(message);
    } catch { this.onerror?.(new Error('MCP_MESSAGE_REJECTED')); }
  };
  private readonly disconnected = (): void => {
    if (this.closed) return;
    this.closed = true;
    this.removeListeners();
    this.onclose?.();
  };
  private removeListeners(): void { this.socket.off(this.event, this.receive); this.socket.off('disconnect', this.disconnected); }
  async start(): Promise<void> {
    if (this.started || this.closed) throw new Error('TRANSPORT_UNAVAILABLE');
    this.started = true;
    this.socket.on(this.event, this.receive);
    this.socket.on('disconnect', this.disconnected);
  }
  async send(message: JSONRPCMessage): Promise<void> {
    if (!this.started || this.closed || !this.socket.connected) throw new MessageNotSentError();
    this.socket.emit(this.event, message);
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.removeListeners();
    this.socket.disconnect();
    this.onclose?.();
  }
}
