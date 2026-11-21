import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import type { ObservationFacade } from '../server/facade.ts';
import {
  buildPresentationAppDocument,
  buildPresentationCard,
  PRESENTATION_APP_MIME_TYPE,
  PRESENTATION_APP_RESOURCE_META,
  PRESENTATION_APP_URI,
  PRESENTATION_PANE_META,
  PRESENTATION_TOOL_META,
  renderPresentationCardHtml,
} from '../server/mcp-app.ts';
import { registerMcpTools, type PresentationToolOptions, type RuntimeToolClient } from '../server/mcp-tools.ts';
import { extractPresentationCard } from '../src/mcp-app/presentation-card.ts';

const defaultRuntime: RuntimeToolClient = {
  discover: async () => ({
    ok: true,
    handle: {
      schema_version: 1,
      pid: 1,
      instance_id: 'fixture-instance',
      origin: 'http://127.0.0.1:4311',
      installation_root: '/synthetic',
      config_root: '/synthetic-config',
    },
  }),
  ensure: async () => ({ ok: false, reason: 'RUNTIME_UNAVAILABLE' }),
};

async function connect(
  facade: ObservationFacade,
  presentation?: PresentationToolOptions,
  runtime: RuntimeToolClient = defaultRuntime,
) {
  const server = new McpServer({ name: 'wb-mcp-app-test', version: '1' });
  registerMcpTools(server, facade, runtime, presentation);
  const client = new Client({ name: 'wb-mcp-app-client', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

test('buildPresentationAppDocument escapes script/style closures and emits zero external assets', () => {
  const html = buildPresentationAppDocument('console.log("</script><!--hi-->");', 'body{content:"</style>"}');
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<main id="wb-mcp-app-root"/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+href=/i);
  assert.doesNotMatch(html, /<\/script><!--hi-->/i);
  assert.match(html, /<\\\/script><\\!--hi-->/);
  assert.match(html, /<\\\/style>/);
});

test('renderPresentationCardHtml reads compiled lib/server/mcp-app-presentation.html safely and refuses symlinks', async () => {
  const compiledPath = resolve('lib/server/mcp-app-presentation.html');
  const html = await renderPresentationCardHtml();
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /id="wb-mcp-app-root"/);
  assert.match(html, /id="wb-mcp-app-styles"/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+href=/i);
  // Compiled bundle contains the SEP-1865 handshake when lib/server/mcp-app-presentation.html is present
  const diskHtml = await readFile(compiledPath, 'utf8');
  assert.equal(html, diskHtml);
  assert.match(diskHtml, /ui\/initialize/);
  assert.match(diskHtml, /2026-01-26/);

  const dir = await mkdtemp(join(tmpdir(), 'wb-mcp-app-symlink-'));
  try {
    const target = join(dir, 'target.html');
    const link = join(dir, 'link.html');
    await writeFile(target, '<!doctype html><html><body>SECRET_SYMLINK</body></html>', 'utf8');
    await symlink(target, link);
    const fallback = await renderPresentationCardHtml({ htmlPath: link });
    assert.doesNotMatch(fallback, /SECRET_SYMLINK/);
    assert.match(fallback, /id="wb-mcp-app-root"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buildPresentationCard strips non-loopback URLs and redacts session/bearer/credential tokens', () => {
  const card = buildPresentationCard({
    title: 'Spec wb_session=secret123456',
    subtitle: 'Bearer abcdef0123456789abcdef',
    summary: 'Never expose credentials.yaml contents',
    workspaceId: 'wb-alpha',
    view: 'specifications',
    section: 'requirements',
    url: 'https://evil.example.invalid/steal',
    delivery: { status: 'not_delivered', reason: 'CHANNEL_NOT_OPEN' },
  });
  assert.doesNotMatch(JSON.stringify(card), /secret123456|abcdef0123456789|credentials\.yaml|evil\.example/);
  assert.equal(card.url, undefined);
  assert.equal(card.deliveryStatus, 'not_delivered');
  assert.equal(card.deliveryReason, 'CHANNEL_NOT_OPEN');

  const safeCard = buildPresentationCard({
    title: 'Spec',
    url: 'http://127.0.0.1:4311/p/1234567890abcdef1234567890abcdef#wb=%7B%7D',
  });
  assert.equal(safeCard.url, 'http://127.0.0.1:4311/p/1234567890abcdef1234567890abcdef#wb=%7B%7D');
});

test('MCP server exposes SEP-1865 resource ui://work-bundle-gui/presentation and metadata on both listing and read', async () => {
  const facade = {
    listWorkspaces: async () => ({
      state: 'available',
      provenance: {},
      data: {
        items: [
          {
            workspaceId: 'wb-alpha',
            slug: 'Alpha Workspace',
            state: 'available',
            counts: { specifications: 3, notes: 5, rules: 2, credentials: 1 },
          },
        ],
        nextCursor: null,
      },
    }),
  } as unknown as ObservationFacade;

  const c = await connect(facade);
  try {
    const resources = await c.client.listResources();
    const uiResource = resources.resources.find(r => r.uri === PRESENTATION_APP_URI);
    assert.ok(uiResource, 'expected ui://work-bundle-gui/presentation in resources/list');
    assert.equal(uiResource.mimeType, PRESENTATION_APP_MIME_TYPE);
    assert.deepEqual((uiResource as any)._meta, PRESENTATION_APP_RESOURCE_META);

    const read = await c.client.readResource({ uri: PRESENTATION_APP_URI });
    assert.equal(read.contents.length, 1);
    const content = read.contents[0] as { uri: string; mimeType?: string; text?: string; _meta?: unknown };
    assert.equal(content.uri, PRESENTATION_APP_URI);
    assert.equal(content.mimeType, PRESENTATION_APP_MIME_TYPE);
    assert.deepEqual(content._meta, PRESENTATION_APP_RESOURCE_META);
    assert.ok(typeof content.text === 'string' && content.text.includes('id="wb-mcp-app-root"'));
    assert.doesNotMatch(content.text, /<script[^>]+src=/i);
    assert.doesNotMatch(content.text, /<link[^>]+href=/i);
  } finally {
    await c.close();
  }
});

test('wb_gui_open_presentation_pane handles {} launches cleanly without presentation grant and produces extractable card', async () => {
  const facade = {
    listWorkspaces: async () => ({
      state: 'available',
      provenance: {},
      data: {
        items: [
          {
            workspaceId: 'wb-alpha',
            slug: 'Alpha Workspace',
            state: 'available',
            counts: { specifications: 4, notes: 9, rules: 3, credentials: 0 },
          },
        ],
        nextCursor: null,
      },
    }),
  } as unknown as ObservationFacade;

  const c = await connect(facade, { granted: false });
  try {
    const tools = (await c.client.listTools()).tools;
    const pane = tools.find(t => t.name === 'wb_gui_open_presentation_pane');
    assert.ok(pane);
    assert.equal(pane.annotations?.readOnlyHint, true);
    assert.deepEqual((pane as any)._meta, PRESENTATION_PANE_META);

    const present = tools.find(t => t.name === 'wb_gui_present');
    assert.ok(present);
    assert.deepEqual((present as any)._meta, PRESENTATION_TOOL_META);

    // Entrypoint launches call the tool with {}
    const res = await c.client.callTool({ name: 'wb_gui_open_presentation_pane', arguments: {} });
    assert.ok(!res.isError, JSON.stringify(res));
    const card = extractPresentationCard(res);
    assert.ok(card);
    assert.equal(card.title, 'Alpha Workspace');
    assert.equal(card.workspaceId, 'wb-alpha');
    assert.equal(card.view, 'overview');
    assert.match(card.url ?? '', /^http:\/\/127\.0\.0\.1:4311\/#wb=/);

    // Extra unknown fields are rejected by closed schema
    const bad = await c.client.callTool({
      name: 'wb_gui_open_presentation_pane',
      arguments: { secret: 'nope' },
    });
    assert.equal(bad.isError, true);

    // wb_gui_present still enforces strict workspaceId validation
    const missingWs = await c.client.callTool({
      name: 'wb_gui_present',
      arguments: { view: 'overview' },
    });
    assert.equal(missingWs.isError, true);
  } finally {
    await c.close();
  }
});

test('wb_gui_present returns non-secret presentationCard alongside admitted data.url on CHANNEL_NOT_OPEN and applied', async () => {
  const channelId = 'abcdef0123456789abcdef0123456789';
  const facade = {
    presentDestination: async (workspaceId: string, view: string, target: any, origin: string) => {
      const selection = { workspaceId, workspaceView: view, ...(target.section ? { section: target.section } : {}) };
      return {
        state: 'available',
        provenance: { workspaceId, source: 'authenticated-local-gui' },
        data: { url: origin + '/#wb=' + encodeURIComponent(JSON.stringify(selection)), selection },
      };
    },
  } as unknown as ObservationFacade;

  const c = await connect(facade, {
    granted: true,
    autoPresentGranted: true,
    publish: async (_input, destination) => ({
      ...destination,
      data: {
        ...destination.data,
        url: destination.data.url.replace('/#wb=', `/p/${channelId}#wb=`),
        delivery: { status: 'not_delivered', reason: 'CHANNEL_NOT_OPEN' },
      },
    }),
  });
  try {
    const res = await c.client.callTool({
      name: 'wb_gui_present',
      arguments: { workspaceId: 'wb-alpha', view: 'specifications', section: 'questions', channelMode: 'auto' },
    });
    assert.ok(!res.isError);
    const sc = res.structuredContent as any;
    assert.deepEqual(sc.data.delivery, { status: 'not_delivered', reason: 'CHANNEL_NOT_OPEN' });
    assert.match(sc.data.url, new RegExp(`^http://127\\.0\\.0\\.1:4311/p/${channelId}#wb=`));
    const card = extractPresentationCard(res);
    assert.ok(card);
    assert.equal(card.workspaceId, 'wb-alpha');
    assert.equal(card.view, 'specifications');
    assert.equal(card.section, 'questions');
    assert.equal(card.url, sc.data.url);
    assert.equal(card.deliveryStatus, 'not_delivered');
    assert.equal(card.deliveryReason, 'CHANNEL_NOT_OPEN');
  } finally {
    await c.close();
  }
});
