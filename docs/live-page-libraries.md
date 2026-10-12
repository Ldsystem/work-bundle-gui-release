# Live page libraries

These small TypeScript modules separate communication, browser tool dispatch and application policy. The GUI composes them to present a workspace in an already-open authenticated page. Another application supplies its own authentication, endpoint context, tool schemas and handlers; the modules do not import GUI or WorkBundle code.

```text
caller → live-page bridge → Socket.IO transport → browser tool dispatcher → application handler
         exact endpoint    carriage               MCP tools/schemas         authorized effect
```

The maintained MCP SDK owns protocol messages, correlation, tool discovery and schema validation. Socket.IO is internal duplex carriage, not an advertised standard MCP transport. The bridge owns exact endpoint selection, bounded calls and cancellation. The dispatcher owns registered tool definitions and handlers. The application owns authentication, target admission, effects and the meaning of results. A successful transport acknowledgment does not establish application success or workflow acceptance.

## Distribution and imports

Source entries are `libraries/browser-tool-dispatcher.ts`, `libraries/live-page-bridge.ts` and `libraries/socket-transport.ts`. `pnpm run build:package` compiles each into a separately importable ESM entry under `lib/libraries/` and includes this document in the archive. TypeScript interfaces remain in source; the archive provides runtime JavaScript without declaration files. Install the archive's declared locked production dependencies before importing them. Browser consumers bundle the ESM entries with their declared dependencies; bare package imports require a supported bundler/resolver. No npm publication or embedded agent harness is provided.

```js
import { BrowserToolDispatcher, callIsActive } from './lib/libraries/browser-tool-dispatcher.js';
import { LivePageBridge } from './lib/libraries/live-page-bridge.js';
import { SocketMcpTransport } from './lib/libraries/socket-transport.js';
```

## Public API

| Entry | Operations |
| --- | --- |
| `BrowserToolDispatcher` | Construct with MCP `{name,version}` and optional `authorize(name,args,context)`. `register(name,{inputSchema,outputSchema?,title?,description?,annotations?},handler)` uses Zod schemas and returns the SDK's registered tool. `definitions()` returns MCP tool definitions; `unregister(name)`, `connect(transport)` and `dispose()` manage tools and owned connection. |
| `LivePageBridge<Summary>` | Construct with `eligible(endpoint)` and optional `authenticateConnection(endpoint)` / `authorizeCall(endpoint,name,args)`. `connect({clientId,summary,transport})`, `update(clientId,summary)`, `disconnect(clientId)`, `listEligible()`, `call(clientId,name,args,{deadlineMs?,signal?,meta?})` and `dispose()` manage exact endpoints and calls. Summary is caller-defined. |
| `SocketMcpTransport` | Construct from a connected Socket.IO-compatible socket and optional `{event,authorizeMessage}`. The default event is `mcp`; both ends must use the same event. It implements the maintained MCP `Transport`; SDK clients/servers own starting, sending and closing it. |
| `callIsActive(context)` | Check SDK cancellation and the bridge's `live-page/expiresAt` request metadata. Handlers recheck this after asynchronous work and before applying an effect. |

The dispatcher checks input schemas and authorization before invoking a handler. Handlers return maintained MCP `CallToolResult` values and own output/effect meaning. `definitions()` is local tool metadata; the attached SDK also handles remote discovery. The bridge's optional `authenticateConnection` separates connection authentication from per-call eligibility (when omitted, connection admission uses `eligible`). Its `listEligible()` filters ready endpoint summaries, while the caller chooses an exact page and bounds any public summaries it exposes.

A non-GUI handler can register a strict tool in the page runtime:

```js
import { z } from 'zod';
const tools = new BrowserToolDispatcher({ name: 'sample-page', version: '1' });
tools.register('echo', { inputSchema: z.strictObject({ text: z.string().max(200) }) },
  (args, context) => callIsActive(context)
    ? { content: [{ type: 'text', text: args.text }] }
    : { isError: true, content: [{ type: 'text', text: 'CALL_CANCELLED' }] });
await tools.connect(new SocketMcpTransport(pageSocket));
```

In the caller runtime, supply application-authenticated `serverSocket`, endpoint identity/context and eligibility policy:

```js
const pages = new LivePageBridge({ eligible: endpoint => endpoint.summary.allowed });
await pages.connect({ clientId, summary: { allowed: true },
  transport: new SocketMcpTransport(serverSocket) });
const outcome = await pages.call(clientId, 'echo', { text: 'hello' }, { deadlineMs: 2000 });
// Inspect outcome.status and outcome.result; completed is a tool result, not an effect claim.
await pages.dispose();
```

`pageSocket`, `serverSocket` and `clientId` in these separate-runtime excerpts are supplied by the application. Establish authentication, sockets and page dispatcher before making calls; no socket server or account setup is hidden in the libraries. Dispose the page dispatcher when the page connection ends.

## Delivery and policy

Authenticate a connection before registering an eligible endpoint. Select one exact endpoint; multiple eligible endpoints require a caller decision. Give every effect-bearing call a bounded deadline and cancellation signal. Dispose owned connections on logout/disconnection/shutdown. Connection restoration establishes a new connection; it never replays commands.

`PageCallOutcome.status` is `completed`, `not_delivered`, `rejected` or `unknown`, with optional safe `reason`, `clientId` and MCP `result`. `completed` means a successful SDK tool result; the application decides whether that result confirms an effect. Deadline defaults to 5000 ms; invalid, nonpositive or greater values return `not_delivered`. Abort, expiry, loss of eligibility or disconnection after sending can produce `unknown`.

Report no-send, rejection and uncertain post-send outcomes separately. Missing acknowledgment cannot establish whether an effect occurred; do not automatically retry it. Drop expired calls before a handler applies effects, and ensure late results cannot overwrite a newer selection. Application handlers must check their own cancellation/deadline at the effect boundary; cancellation cannot undo an effect already applied. The GUI handler uses its own navigation generation checks; generic libraries do not decide which application operation is newer.

GUI policy limits presentation to five seconds, requires a separate local presentation grant and an authenticated page, and returns `applied`, `not_delivered`, `rejected` or `unknown`. These meanings belong to its adapter and handler, not generic workflow policy. The runtime manages the private GUI instance capability internally. Agents never read or transfer it, and browser account/session authentication remains independent of MCP read/presentation grants.

An embedded view can supply a host-supported transport adapter in the future. This package implements the current standalone-page carriage only; it does not introduce an agent runtime, durable queue, replay log, semantic gate or WorkBundle lifecycle hook.
