import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';
import { z } from 'zod';
import { BrowserToolDispatcher, callIsActive, LIVE_PAGE_EXPIRY_META } from '../libraries/browser-tool-dispatcher.ts';
import { LivePageBridge } from '../libraries/live-page-bridge.ts';
import { SocketMcpTransport } from '../libraries/socket-transport.ts';

async function direct(dispatcher: BrowserToolDispatcher) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await dispatcher.connect(b);
  const client = new Client({ name: 'independent-caller', version: '1' });
  await client.connect(a);
  return client;
}

test('non-GUI schema-backed dispatcher discovers, invokes and refuses invalid/unknown/disabled tools before effects', async () => {
  const dispatcher = new BrowserToolDispatcher({ name: 'arithmetic', version: '1' });
  let effects = 0;
  const tool = dispatcher.register('double', { inputSchema: z.strictObject({ value: z.number() }), outputSchema: z.strictObject({ value: z.number() }) }, ({ value }) => {
    effects++; return { content: [{ type: 'text', text: String(value * 2) }], structuredContent: { value: value * 2 } };
  });
  const client = await direct(dispatcher);
  try {
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['double']);
    assert.equal(dispatcher.definitions()[0]?.inputSchema.additionalProperties, false);
    assert.deepEqual((await client.callTool({ name: 'double', arguments: { value: 21 } })).structuredContent, { value: 42 });
    for (const arguments_ of [{ value: 'bad' }, { value: 2, extra: true }]) assert.equal((await client.callTool({ name: 'double', arguments: arguments_ })).isError, true);
    await assert.rejects(client.callTool({ name: 'unknown', arguments: {} }));
    tool.disable(); assert.deepEqual(dispatcher.definitions(), []);
    await assert.rejects(client.callTool({ name: 'double', arguments: { value: 1 } }));
    dispatcher.unregister('double'); assert.deepEqual((await client.listTools()).tools, []);
    assert.equal(effects, 1);
  } finally { await client.close(); await dispatcher.dispose(); }
});

test('expired and cancelled calls cannot pass asynchronous authorization into effects', async () => {
  let effects = 0;
  let authorized = false;
  let waitForAuth = false;
  const dispatcher = new BrowserToolDispatcher({ name: 'guarded', version: '1' }, { authorize: async () => { if (waitForAuth) await new Promise(resolve => setTimeout(resolve, 40)); return authorized; } });
  dispatcher.register('effect', { inputSchema: z.strictObject({}) }, (_args, ctx) => { assert.ok(callIsActive(ctx)); effects++; return { content: [] }; });
  const client = await direct(dispatcher);
  try {
    assert.equal((await client.callTool({ name: 'effect', arguments: {} })).isError, true);
    authorized = true;
    assert.equal((await client.callTool({ name: 'effect', arguments: {}, _meta: { [LIVE_PAGE_EXPIRY_META]: Date.now() - 1 } })).isError, true);
    waitForAuth = true;
    assert.equal((await client.callTool({ name: 'effect', arguments: {}, _meta: { [LIVE_PAGE_EXPIRY_META]: Date.now() + 10 } })).isError, true);
    const controller = new AbortController();
    const call = client.callTool({ name: 'effect', arguments: {} }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 5);
    await assert.rejects(call);
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(effects, 0);
  } finally { await client.close(); await dispatcher.dispose(); }
});

async function page(bridge: LivePageBridge<string>, id: string, handler: Parameters<BrowserToolDispatcher['register']>[2]) {
  const dispatcher = new BrowserToolDispatcher({ name: id, version: '1' });
  dispatcher.register('effect', { inputSchema: z.strictObject({}) }, handler);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await dispatcher.connect(b);
  await bridge.connect({ clientId: id, summary: id, transport: a });
  return dispatcher;
}

test('bridge calls one exact endpoint with supplied auth and never selects or broadcasts to siblings', async () => {
  let permitted = true;
  const bridge = new LivePageBridge<string>({ eligible: () => permitted });
  const effects = { a: 0, b: 0 };
  const a = await page(bridge, 'a', () => { effects.a++; return { content: [] }; });
  const b = await page(bridge, 'b', () => { effects.b++; return { content: [] }; });
  try {
    assert.equal((await bridge.listEligible()).length, 2);
    assert.equal((await bridge.call('missing', 'effect', {})).status, 'not_delivered');
    assert.equal((await bridge.call('b', 'unknown', {})).status, 'rejected');
    assert.equal((await bridge.call('b', 'effect', {})).status, 'completed');
    assert.deepEqual(effects, { a: 0, b: 1 });
    permitted = false;
    assert.deepEqual(await bridge.listEligible(), []);
    assert.equal((await bridge.call('a', 'effect', {})).status, 'not_delivered');
    assert.deepEqual(effects, { a: 0, b: 1 });
  } finally { await bridge.dispose(); await a.dispose(); await b.dispose(); }
});

test('bridge timeout/cancellation does not apply delayed effects or upgrade a returned unknown', async () => {
  let effects = 0;
  let signalWasAborted = false;
  const bridge = new LivePageBridge<string>({ eligible: () => true });
  const dispatcher = await page(bridge, 'slow', async (_args, ctx) => {
    await new Promise(resolve => setTimeout(resolve, 60));
    signalWasAborted = ctx.mcpReq.signal.aborted;
    if (callIsActive(ctx)) effects++;
    return { content: [] };
  });
  try {
    const outcome = await bridge.call('slow', 'effect', {}, { deadlineMs: 10 });
    assert.equal(outcome.status, 'unknown');
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(signalWasAborted, true); assert.equal(effects, 0); assert.equal(outcome.status, 'unknown');
    const controller = new AbortController(); controller.abort();
    assert.equal((await bridge.call('slow', 'effect', {}, { signal: controller.signal })).status, 'not_delivered');
    await bridge.disconnect('slow');
    assert.equal((await bridge.call('slow', 'effect', {})).status, 'not_delivered');
  } finally { await bridge.dispose(); await dispatcher.dispose(); }
});

test('bridge bounds hanging supplied policy and separates connection auth from selected-page eligibility', async () => {
  let policyHangs = false;
  const bridge = new LivePageBridge<string | null>({ authenticateConnection: () => true, eligible: endpoint => policyHangs ? new Promise<boolean>(() => {}) : endpoint.summary !== null });
  const dispatcher = new BrowserToolDispatcher({ name: 'unselected', version: '1' });
  let effects = 0;
  dispatcher.register('effect', { inputSchema: z.strictObject({}) }, () => { effects++; return { content: [] }; });
  const [a, b] = InMemoryTransport.createLinkedPair(); await dispatcher.connect(b);
  await bridge.connect({ clientId: 'page', summary: null, transport: a });
  try {
    assert.deepEqual(await bridge.listEligible(), []);
    bridge.update('page', 'selected');
    policyHangs = true;
    const started = Date.now();
    assert.equal((await bridge.call('page', 'effect', {}, { deadlineMs: 20 })).status, 'not_delivered');
    assert.ok(Date.now() - started < 250);
    assert.equal(effects, 0);
  } finally { await bridge.dispose(); await dispatcher.dispose(); }
});

test('same independent dispatcher and bridge carry SDK calls through actual Socket.IO without disconnected replay', async () => {
  const http = createServer(); const sockets = new Server(http);
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
  const address = http.address(); assert.ok(address && typeof address === 'object');
  const bridge = new LivePageBridge<string>({ eligible: () => true });
  const connected = new Promise<void>((resolve, reject) => sockets.once('connection', socket => { socket.once('ready', () => { bridge.connect({ clientId: 'socket-page', summary: 'synthetic', transport: new SocketMcpTransport(socket) }).then(resolve, reject); }); }));
  const socket = io(`http://127.0.0.1:${address.port}`, { transports: ['websocket'], autoConnect: false, reconnection: false });
  const dispatcher = new BrowserToolDispatcher({ name: 'socket-page', version: '1' });
  let effects = 0;
  dispatcher.register('effect', { inputSchema: z.strictObject({}) }, () => { effects++; return { content: [{ type: 'text', text: 'ok' }] }; });
  const transport = new SocketMcpTransport(socket);
  await dispatcher.connect(transport);
  socket.on('connect', () => socket.emit('ready')); socket.connect();
  try {
    await connected;
    assert.equal((await bridge.call('socket-page', 'effect', {})).status, 'completed');
    assert.equal(effects, 1);
    await transport.close();
    assert.equal(socket.connected, true, 'transport.close() must not call socket.disconnect() and abort reconnection');
    await assert.rejects(transport.send({ jsonrpc: '2.0', method: 'ping', id: 100 }));
    socket.disconnect();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal((await bridge.call('socket-page', 'effect', {})).status, 'not_delivered');
    assert.equal(effects, 1);
  } finally { await bridge.dispose(); await dispatcher.dispose(); await new Promise<void>(resolve => sockets.close(() => resolve())); }
});

test('SocketMcpTransport close() preserves Socket.IO multi-attempt auto-reconnection', async () => {
  const http1 = createServer(); const io1 = new Server(http1);
  await new Promise<void>(resolve => http1.listen(0, '127.0.0.1', resolve));
  const address = http1.address(); assert.ok(address && typeof address === 'object');
  const port = address.port;
  let disconnectCalls = 0;
  const socket = io(`http://127.0.0.1:${port}`, {
    transports: ['websocket'],
    autoConnect: false,
    reconnection: true,
    reconnectionAttempts: 8,
    reconnectionDelay: 40,
    reconnectionDelayMax: 80,
    randomizationFactor: 0,
  });
  const origDisconnect = socket.disconnect.bind(socket);
  socket.disconnect = (() => { disconnectCalls++; return origDisconnect(); }) as typeof socket.disconnect;

  let activeTransport: SocketMcpTransport | null = null;
  let reconnectAttempts = 0;
  const cycleTransport = async () => {
    const prev = activeTransport;
    activeTransport = null;
    if (prev) await prev.close();
    const next = new SocketMcpTransport(socket);
    await next.start();
    activeTransport = next;
  };
  socket.io.on('reconnect_attempt', () => { reconnectAttempts++; void cycleTransport(); });

  let io2: Server | undefined;
  let http2: ReturnType<typeof createServer> | undefined;
  try {
    await cycleTransport();
    const firstConnected = new Promise<void>(resolve => socket.once('connect', resolve));
    socket.connect();
    await firstConnected;

    // Shut down server so multiple reconnect attempts fail while closing/recreating SocketMcpTransport
    await new Promise<void>(resolve => io1.close(() => resolve()));
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(reconnectAttempts >= 2, `expected >= 2 reconnect attempts, saw ${reconnectAttempts}`);
    assert.equal(disconnectCalls, 0, 'transport.close() during failed reconnects must never call socket.disconnect()');

    // Bring replacement server back on the same port and confirm auto-reconnect completes
    http2 = createServer();
    io2 = new Server(http2);
    const reconnected = new Promise<void>(resolve => socket.once('connect', resolve));
    await new Promise<void>(resolve => http2!.listen(port, '127.0.0.1', resolve));
    await Promise.race([reconnected, new Promise((_, reject) => setTimeout(() => reject(new Error('RECONNECT_TIMEOUT')), 2000))]);
    assert.equal(socket.connected, true);
    assert.equal(disconnectCalls, 0);
  } finally {
    origDisconnect();
    const t = activeTransport as SocketMcpTransport | null;
    if (t) await t.close().catch(() => {});
    if (io2) await new Promise<void>(resolve => io2!.close(() => resolve()));
  }
});

test('disconnect after eligibility but before emit reports no delivery; sent-but-lost remains unknown', async () => {
  // A deterministic structural socket pair isolates the send boundary from OS scheduling.
  class SocketFixture {
    connected = true;
    peer!: SocketFixture;
    dropToolCalls = false;
    emittedToolCalls = 0;
    listeners = new Map<string, Set<(...args: any[]) => void>>();
    on(event: string, listener: (...args: any[]) => void) { const listeners = this.listeners.get(event) ?? new Set(); listeners.add(listener); this.listeners.set(event, listeners); }
    off(event: string, listener: (...args: any[]) => void) { this.listeners.get(event)?.delete(listener); }
    emit(event: string, ...args: any[]) {
      if (event === 'mcp' && args[0]?.method === 'tools/call') {
        this.emittedToolCalls++;
        if (this.dropToolCalls) return;
      }
      for (const listener of this.peer.listeners.get(event) ?? []) listener(...args);
    }
    disconnect() { this.connected = false; for (const listener of this.listeners.get('disconnect') ?? []) listener(); }
  }
  const outgoing = new SocketFixture(), incoming = new SocketFixture(); outgoing.peer = incoming; incoming.peer = outgoing;
  let disconnectAfterEligibility = false;
  const bridge = new LivePageBridge<string>({ eligible: () => { if (disconnectAfterEligibility) outgoing.connected = false; return true; } });
  const dispatcher = new BrowserToolDispatcher({ name: 'race-page', version: '1' });
  let effects = 0;
  dispatcher.register('effect', { inputSchema: z.strictObject({}) }, () => { effects++; return { content: [] }; });
  await dispatcher.connect(new SocketMcpTransport(incoming));
  await bridge.connect({ clientId: 'race-page', summary: 'synthetic', transport: new SocketMcpTransport(outgoing) });
  try {
    disconnectAfterEligibility = true;
    assert.deepEqual(await bridge.call('race-page', 'effect', {}), { status: 'not_delivered', reason: 'TRANSPORT_DISCONNECTED', clientId: 'race-page' });
    assert.equal(outgoing.emittedToolCalls, 0); assert.equal(effects, 0);
    disconnectAfterEligibility = false; outgoing.connected = true; outgoing.dropToolCalls = true;
    assert.equal((await bridge.call('race-page', 'effect', {}, { deadlineMs: 20 })).status, 'unknown');
    assert.equal(outgoing.emittedToolCalls, 1); assert.equal(effects, 0);
  } finally { await bridge.dispose(); await dispatcher.dispose(); }
});
