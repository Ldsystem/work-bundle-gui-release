import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {
  MCP_APP_INFO,
  MCP_APP_PROTOCOL_VERSION,
  PRESENTATION_CARD_STYLES,
  applyHostContext,
  createPresentationAppClient,
  extractPresentationCard,
  isLoopbackHttpUrl,
  isValidJsonRpcMessage,
  type DomDocumentLike,
  type DomElementLike,
  type MessageEventLike,
  type PresentationCardData,
  type ResizeObserverLike,
} from '../src/mcp-app/presentation-card.ts';
import {computeFlowDagLayout} from '../src/mcp-app/flowchart.ts';

class MockStyle {
  readonly properties = new Map<string, string>();
  setProperty(name: string, value: string): void {
    this.properties.set(name, value);
  }
}

class MockElement implements DomElementLike {
  readonly tagName: string;
  id = '';
  className = '';
  textContent: string | null = '';
  disabled = false;
  value = '';
  open = false;
  hidden: boolean | string = false;
  tabIndex = 0;
  selected = false;
  focused = false;
  readonly attributes = new Map<string, string>();
  readonly children: MockElement[] = [];
  readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  readonly style = new MockStyle();
  rect = {width: 360, height: 220};

  constructor(tagName: string, readonly namespace?: string) {
    this.tagName = tagName.toLowerCase();
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  appendChild<T extends DomElementLike>(child: T): T {
    this.children.push(child as unknown as MockElement);
    return child;
  }

  replaceChildren(...nodes: DomElementLike[]): void {
    this.children.length = 0;
    for (const node of nodes) {
      this.children.push(node as unknown as MockElement);
    }
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  focus(): void {
    this.focused = true;
  }

  click(): void {
    for (const listener of this.listeners.get('click') ?? []) {
      listener({type: 'click', target: this});
    }
  }

  dispatchEvent(type: string, payload: Record<string, unknown> = {}): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({type, target: this, preventDefault: () => undefined, ...payload});
    }
  }

  getBoundingClientRect(): {width: number; height: number} {
    return {...this.rect};
  }

  allText(): string {
    const parts: string[] = [];
    if (this.textContent) parts.push(this.textContent);
    for (const child of this.children) {
      parts.push(child.allText());
    }
    return parts.join(' ');
  }

  findAll(predicate: (el: MockElement) => boolean): MockElement[] {
    const matches: MockElement[] = [];
    if (predicate(this)) matches.push(this);
    for (const child of this.children) {
      matches.push(...child.findAll(predicate));
    }
    return matches;
  }
}

function createHarness(options: {withCreateElementNS?: boolean} = {}) {
  const docElement = new MockElement('html');
  const root = new MockElement('main');
  const document: DomDocumentLike = {
    documentElement: docElement,
    createElement: tag => new MockElement(tag),
    ...(options.withCreateElementNS
      ? {createElementNS: (ns: string, tag: string) => new MockElement(tag, ns)}
      : {}),
  };

  const sent: Array<{message: any; targetOrigin: string}> = [];
  const parent = {
    postMessage(message: unknown, targetOrigin: string) {
      sent.push({message, targetOrigin});
    },
  };

  const listeners = new Set<(event: MessageEventLike) => void>();
  let resizeCallback: (() => void) | null = null;
  let resizeDisconnected = false;

  const client = createPresentationAppClient({
    parent,
    document,
    root,
    addMessageListener: listener => listeners.add(listener),
    removeMessageListener: listener => listeners.delete(listener),
    createResizeObserver: (cb): ResizeObserverLike => {
      resizeCallback = cb;
      return {
        observe: () => undefined,
        disconnect: () => {
          resizeDisconnected = true;
        },
      };
    },
  });

  const dispatch = (event: MessageEventLike) => {
    for (const listener of [...listeners]) {
      listener(event);
    }
  };

  return {
    client,
    parent,
    docElement,
    root,
    sent,
    listeners,
    dispatch,
    triggerResize: () => resizeCallback?.(),
    isResizeDisconnected: () => resizeDisconnected,
  };
}

test('SEP-1865 2026-01-26 handshake, host context theming, notifications, ping, resize, and teardown', () => {
  const h = createHarness();
  h.client.start();

  // 1. Outbound ui/initialize request
  assert.equal(h.sent.length, 1);
  const initReq = h.sent[0]!.message;
  assert.equal(initReq.jsonrpc, '2.0');
  assert.equal(initReq.method, 'ui/initialize');
  assert.equal(initReq.params.protocolVersion, MCP_APP_PROTOCOL_VERSION);
  assert.deepEqual(initReq.params.appInfo, MCP_APP_INFO);
  assert.deepEqual(initReq.params.appCapabilities, {});
  assert.equal(h.client.isInitialized(), false);

  // 2. Host responds to ui/initialize with theme/vars/safeArea/displayMode
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      id: initReq.id,
      result: {
        protocolVersion: MCP_APP_PROTOCOL_VERSION,
        hostCapabilities: {openLinks: {}},
        hostContext: {
          theme: 'light',
          displayMode: 'inline',
          safeAreaInsets: {top: 8, right: 10, bottom: 12, left: 10},
          styles: {
            variables: {
              '--color-background-primary': '#ffffff',
              '--color-text-primary': '#111111',
              'not-a-var': 'ignored',
              '--bad-val': 'red; background:url(evil)',
            },
          },
        },
      },
    },
  });

  assert.equal(h.client.isInitialized(), true);
  assert.equal(h.docElement.getAttribute('data-theme'), 'light');
  assert.equal(h.docElement.getAttribute('data-display-mode'), 'inline');
  assert.equal(h.docElement.style.properties.get('--color-background-primary'), '#ffffff');
  assert.equal(h.docElement.style.properties.get('--safe-area-inset-top'), '8px');
  assert.equal(h.docElement.style.properties.has('not-a-var'), false);
  assert.equal(h.docElement.style.properties.has('--bad-val'), false);

  // ui/notifications/initialized + initial ui/notifications/size-changed
  const methodsAfterInit = h.sent.slice(1).map(s => s.message.method);
  assert.equal(methodsAfterInit[0], 'ui/notifications/initialized');
  assert.equal(methodsAfterInit[1], 'ui/notifications/size-changed');
  assert.deepEqual(h.sent[2]!.message.params, {width: 360, height: 220});

  // 3. ui/notifications/tool-input -> loading state
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-input',
      params: {arguments: {workspaceId: 'wb-1', view: 'specifications'}},
    },
  });
  assert.equal(h.client.getState().phase, 'loading');
  assert.match(h.root.allText(), /Workspace: wb-1/);

  // 4. ui/notifications/tool-result -> renders presentationCard + Open in Full Browser button
  h.root.rect = {width: 360, height: 310};
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {
        structuredContent: {
          presentationCard: {
            title: 'Spec 002',
            subtitle: 'Focused UI Refactor',
            workspaceId: 'wb-1',
            view: 'specifications',
            section: 'requirements',
            lifecycleStage: 'executing',
            summary: 'Wave 2 components in progress.',
            activePhase: 'phase-focused-ui',
            activeTask: 'task-gui-spec-and-yaml-readers',
            blockingOpenQuestions: 1,
            stageCounts: {total: 6, planned: 2, inProgress: 1, completed: 0, blocked: 0, accepted: 3},
            url: 'http://127.0.0.1:4173/p/0123456789abcdef0123456789abcdef',
            deliveryStatus: 'applied',
          },
        },
      },
    },
  });
  assert.equal(h.client.getState().phase, 'ready');
  const renderedText = h.root.allText();
  assert.match(renderedText, /Spec 002/);
  assert.match(renderedText, /1 blocking question/);
  assert.match(renderedText, /3\/6/);
  assert.match(renderedText, /Open in Full Browser/);

  // Size-changed emitted after height grew to 310
  const lastSizeMsg = [...h.sent].reverse().find(s => s.message.method === 'ui/notifications/size-changed');
  assert.deepEqual(lastSizeMsg?.message.params, {width: 360, height: 310});

  // ResizeObserver callback triggers new size-changed only when dimensions change
  const sentBeforeSameResize = h.sent.length;
  h.triggerResize();
  assert.equal(h.sent.length, sentBeforeSameResize, 'Duplicate size should not re-emit');
  h.root.rect = {width: 400, height: 340};
  h.triggerResize();
  assert.equal(h.sent.at(-1)!.message.method, 'ui/notifications/size-changed');
  assert.deepEqual(h.sent.at(-1)!.message.params, {width: 400, height: 340});

  // Clicking "Open in Full Browser" sends ui/open-link
  const openBtn = h.root.findAll(el => el.tagName === 'button')[0];
  assert.ok(openBtn, 'Expected Open in Full Browser button');
  openBtn.click();
  const openLinkReq = h.sent.at(-1)!.message;
  assert.equal(openLinkReq.method, 'ui/open-link');
  assert.equal(openLinkReq.params.url, 'http://127.0.0.1:4173/p/0123456789abcdef0123456789abcdef');

  // 5. ui/notifications/host-context-changed updates theme live
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: {theme: 'dark', safeAreaInsets: {bottom: 24}},
    },
  });
  assert.equal(h.docElement.getAttribute('data-theme'), 'dark');
  assert.equal(h.docElement.style.properties.get('--safe-area-inset-bottom'), '24px');

  // 6. ping -> empty {} result with matching id
  h.dispatch({
    source: h.parent,
    data: {jsonrpc: '2.0', id: 'ping-42', method: 'ping', params: {}},
  });
  assert.deepEqual(h.sent.at(-1)!.message, {jsonrpc: '2.0', id: 'ping-42', result: {}});

  // 7. ui/notifications/tool-cancelled
  h.dispatch({
    source: h.parent,
    data: {jsonrpc: '2.0', method: 'ui/notifications/tool-cancelled', params: {reason: 'User cancelled'}},
  });
  assert.equal(h.client.getState().phase, 'cancelled');
  assert.match(h.root.allText(), /User cancelled/);

  // 8. ui/resource-teardown -> replies {}, disconnects ResizeObserver, removes message listener
  h.dispatch({
    source: h.parent,
    data: {jsonrpc: '2.0', id: 'td-1', method: 'ui/resource-teardown', params: {}},
  });
  assert.deepEqual(h.sent.at(-1)!.message, {jsonrpc: '2.0', id: 'td-1', result: {}});
  assert.equal(h.client.isDisposed(), true);
  assert.equal(h.isResizeDisconnected(), true);
  assert.equal(h.listeners.size, 0);
});

test('strict event.source === window.parent validation rejects spoofed frames and invalid JSON-RPC payloads', () => {
  const h = createHarness();
  h.client.start();
  const initReq = h.sent[0]!.message;

  const spoofedWindow = {postMessage: () => undefined};

  // Spoofed initialize response must be ignored
  h.dispatch({
    source: spoofedWindow,
    data: {jsonrpc: '2.0', id: initReq.id, result: {hostContext: {theme: 'light'}}},
  });
  assert.equal(h.client.isInitialized(), false);
  assert.equal(h.docElement.getAttribute('data-theme'), null);

  // Null source must be ignored
  h.dispatch({
    source: null,
    data: {jsonrpc: '2.0', id: 'spoof-ping', method: 'ping'},
  });
  assert.equal(h.sent.length, 1);

  // Legitimate initialize completes
  h.dispatch({
    source: h.parent,
    data: {jsonrpc: '2.0', id: initReq.id, result: {hostContext: {theme: 'dark'}}},
  });
  assert.equal(h.client.isInitialized(), true);
  const sentBeforeSpoof = h.sent.length;

  // Spoofed tool-result, host-context-changed, ping, and teardown must ALL be ignored
  h.dispatch({
    source: spoofedWindow,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {structuredContent: {presentationCard: {title: 'SPOOFED'}}},
    },
  });
  h.dispatch({
    source: spoofedWindow,
    data: {jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: {theme: 'light'}},
  });
  h.dispatch({
    source: spoofedWindow,
    data: {jsonrpc: '2.0', id: 'p-spoof', method: 'ping'},
  });
  h.dispatch({
    source: spoofedWindow,
    data: {jsonrpc: '2.0', id: 'td-spoof', method: 'ui/resource-teardown'},
  });

  // Invalid JSON-RPC version from real parent must also be ignored
  h.dispatch({
    source: h.parent,
    data: {jsonrpc: '1.0', id: 'old', method: 'ping'},
  });
  assert.equal(isValidJsonRpcMessage({jsonrpc: '1.0', method: 'ping'}), false);
  assert.equal(isValidJsonRpcMessage({jsonrpc: '2.0', method: 'ping', params: 'not-object'}), false);

  assert.equal(h.sent.length, sentBeforeSpoof);
  assert.equal(h.client.getState().card, null);
  assert.equal(h.docElement.getAttribute('data-theme'), 'dark');
  assert.equal(h.client.isDisposed(), false);
});

test('ui/open-link strictly enforces loopback http://127.0.0.1 or http://localhost URLs', () => {
  // Valid loopback URLs
  assert.equal(isLoopbackHttpUrl('http://127.0.0.1:4173/'), true);
  assert.equal(isLoopbackHttpUrl('http://127.0.0.1:4173/p/abcdef?workspace=wb-1#overview'), true);
  assert.equal(isLoopbackHttpUrl('http://localhost:3000/'), true);
  assert.equal(isLoopbackHttpUrl('http://localhost/'), true);

  // Disallowed URLs
  const disallowed = [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'https://127.0.0.1:4173/',
    'https://evil.example/phish',
    'http://evil.example/',
    'http://127.0.0.1.evil.com/',
    'http://user:pass@127.0.0.1:4173/',
    'http://localhost@evil.example/',
    ' http://127.0.0.1:4173/',
    '',
  ];
  for (const url of disallowed) {
    assert.equal(isLoopbackHttpUrl(url), false, `Expected rejected URL: ${url}`);
  }

  const h = createHarness();
  h.client.start();
  h.dispatch({source: h.parent, data: {jsonrpc: '2.0', id: h.sent[0]!.message.id, result: {}}});

  // Tool result with non-loopback URL must NOT render an Open in Full Browser button
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {
        structuredContent: {
          presentationCard: {
            title: 'Untrusted Link Test',
            url: 'https://evil.example/steal',
          },
        },
      },
    },
  });
  assert.equal(h.client.getState().card?.url, undefined);
  assert.equal(h.root.findAll(el => el.tagName === 'button').length, 0);

  // Direct client.openLink with non-loopback URL must return false and emit NO ui/open-link message
  const countBefore = h.sent.length;
  assert.equal(h.client.openLink('javascript:alert(1)'), false);
  assert.equal(h.client.openLink('https://evil.example/'), false);
  assert.equal(h.sent.filter(s => s.message.method === 'ui/open-link').length, 0);
  assert.equal(h.client.openLink('http://localhost:4173/p/abc'), true);
  assert.equal(h.sent.filter(s => s.message.method === 'ui/open-link').length, 1);
  assert.ok(h.sent.length > countBefore);
});

test('XSS-safe card rendering uses textContent only and source contains zero innerHTML injection sinks', () => {
  const sourcePath = resolve(import.meta.dirname, '../src/mcp-app/presentation-card.ts');
  const sourceWithoutComments = readFileSync(sourcePath, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(sourceWithoutComments, /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/);

  const xssPayload = '<img src=x onerror="alert(1)"><script>steal()</script>';
  const extracted = extractPresentationCard({
    structuredContent: {
      presentationCard: {
        title: xssPayload,
        subtitle: '<svg onload=alert(2)>',
        summary: '<b>not bold</b>',
        badges: [{label: '<script>badge</script>', tone: 'red'}],
        highlights: [{label: '<a href="javascript:alert(3)">click</a>', detail: '<iframe></iframe>'}],
      },
    },
  });
  assert.ok(extracted);

  const h = createHarness();
  h.client.start();
  h.dispatch({source: h.parent, data: {jsonrpc: '2.0', id: h.sent[0]!.message.id, result: {}}});
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {structuredContent: {presentationCard: extracted}},
    },
  });

  // Verify no script/img/svg/iframe/a DOM elements were created; payloads remain literal textContent
  const unsafeTags = h.root.findAll(el => ['script', 'img', 'svg', 'iframe', 'a'].includes(el.tagName));
  assert.equal(unsafeTags.length, 0);
  const titleEl = h.root.findAll(el => el.tagName === 'h2')[0];
  assert.equal(titleEl?.textContent, xssPayload);

  // applyHostContext ignores invalid themes/insets safely
  applyHostContext({documentElement: h.docElement, createElement: tag => new MockElement(tag)}, {
    theme: 'malicious" onclick="alert(1)',
    safeAreaInsets: {top: -10, bottom: 9999},
  });
  assert.equal(h.docElement.getAttribute('data-theme'), null);
  assert.equal(h.docElement.style.properties.has('--safe-area-inset-top'), false);
  assert.equal(h.docElement.style.properties.has('--safe-area-inset-bottom'), false);
});


function buildRichHydratedCard(): PresentationCardData {
  return {
    title: 'Spec 003: Hydrated MCP App',
    subtitle: 'Interactive Workbench',
    workspaceId: 'wb-alpha',
    workspaceLabel: 'Alpha Workspace',
    view: 'specifications',
    lifecycleStage: 'executing',
    blockingOpenQuestions: 1,
    stageCounts: {total: 5, planned: 1, inProgress: 2, completed: 0, blocked: 0, accepted: 2},
    url: 'http://127.0.0.1:4311/#wb=%7B%7D',
    initialTab: 'activity',
    capabilities: {
      interactiveQueries: true,
      fullBrowserUrl: 'http://127.0.0.1:4311/#wb=%7B%7D',
    },
    globalLifecycle: {
      workspaceId: 'wb-alpha',
      workspaceSlug: 'Alpha Workspace',
      primarySpecId: 'spec-003',
      primarySpecRecordKey: 'a'.repeat(64),
      primarySpecTitle: 'Spec 003: Hydrated MCP App',
      primarySpecFamily: 'specification',
      stage: 'executing',
      specStatus: 'active',
      planId: 'plan-003',
      activePhaseId: 'phase-ui',
      activePhaseTitle: 'UI Rendering',
      activeTaskId: 'task-flowchart',
      activeTaskTitle: 'Implement SVG DAG',
      blockingOpenQuestions: 1,
      blockedTasksCount: 0,
      reviewingCount: 1,
      inFlightCount: 2,
      activeTaskPlansCount: 1,
      amendmentDivergence: true,
      stageCounts: {total: 5, planned: 1, inProgress: 2, completed: 0, blocked: 0, accepted: 2},
      workspaces: [
        {workspaceId: 'wb-alpha', slug: 'Alpha Workspace', state: 'available', specsCount: 2},
        {workspaceId: 'wb-beta', slug: 'Beta Workspace', state: 'available', specsCount: 1},
      ],
      attentionItems: [
        {
          id: 'spec-003',
          title: 'Spec 003: Hydrated MCP App',
          family: 'specification',
          stage: 'executing',
          recordKey: 'a'.repeat(64),
          planId: 'plan-003',
          activeTaskId: 'task-flowchart',
          blockingOpenQuestions: 1,
          stageCounts: {total: 5, planned: 1, inProgress: 2, completed: 0, blocked: 0, accepted: 2},
          reason: '1 blocking question requires resolution',
        },
      ],
      recentOutcomes: [
        {
          id: 'task-styles',
          family: 'task',
          title: 'Add Technical Atlas CSS',
          verdictOrStatus: 'accepted',
          recordedAt: '2026-11-26T10:00:00Z',
          recordKey: 'b'.repeat(64),
        },
      ],
    },
    artifact: {
      id: 'spec-003',
      recordKey: 'a'.repeat(64),
      title: 'Spec 003: Hydrated MCP App',
      family: 'specification',
      schemaVersion: 2,
      status: 'active',
      lifecycle: 'executing',
      path: '.work-bundle/specs/spec-003.yaml',
      purpose: 'Render rich interactive WorkBundle views inside SEP-1865 panes.',
      initialUserPurpose: 'Upgrade the MCP App pane from a static card to an interactive workbench.',
      tags: ['mcp-app', 'ui'],
      repositoryIds: ['work-bundle-gui'],
      obligations: [
        {
          id: 'OB-1',
          kind: 'requirement',
          title: 'Zero innerHTML',
          status: 'accepted',
          severity: 'must',
          text: 'Never use string-injection DOM sinks.',
          linkedNodeIds: ['node-dom'],
        },
        {
          id: 'OB-2',
          kind: 'interface',
          title: 'SEP-1865 tools/call',
          text: 'Limit concurrent server tool calls to 4.',
          linkedNodeIds: ['node-rpc'],
        },
      ],
      decisions: [
        {
          id: 'DEC-1',
          title: 'Pure-DOM SVG DAG',
          rationale: 'Avoid external runtime dependencies inside the self-contained iframe.',
          alternatives: ['elkjs runtime bundle'],
          obligationIds: ['OB-1'],
          linkedNodeIds: ['node-dom'],
        },
      ],
      openQuestions: [
        {
          id: 'OQ-1',
          prompt: 'Should Discuss in Chat remain hidden when hostCapabilities.message is absent?',
          bucket: 'blocking',
          scope: 'mcp-app',
          source: 'spec-003',
          requiredResolution: 'Confirm strict capability gating.',
          advisedOptions: ['Hide when hostCapabilities.message is falsy', 'Show disabled placeholder', 'Always show'],
          linkedNodeIds: ['node-rpc'],
        },
        {
          id: 'OQ-2',
          prompt: 'Default zoom step size?',
          bucket: 'resolved',
          resolution: 'Use 0.15 increments.',
        },
      ],
      taskPlanGoal: 'Deliver interactive SEP-1865 views.',
      taskPlanSteps: [
        {id: 'step-1', summary: 'Create styles and SVG flowchart layout', sourceNodeIds: ['node-dom']},
      ],
      taskPlanOutcomeSummary: 'All tests green.',
      businessFlow: {
        mode: 'business',
        title: 'Business Flow',
        nodes: [
          {
            id: 'node-dom',
            title: 'Safe DOM Renderer',
            kind: 'capability',
            summary: 'Renders tabs and accordions without string HTML.',
            obligationIds: ['OB-1'],
            decisionIds: ['DEC-1'],
            evidenceCount: 3,
          },
          {
            id: 'node-rpc',
            title: 'SEP-1865 Protocol Client',
            kind: 'component',
            summary: 'Handles tools/call and capability-gated ui/message.',
            obligationIds: ['OB-2'],
            questionIds: ['OQ-1'],
            expandable: true,
            childCount: 2,
          },
        ],
        edges: [{id: 'e1', sourceId: 'node-dom', targetId: 'node-rpc', kind: 'feeds', label: 'binds'}],
      },
      timelines: [
        {
          id: 'plan-003',
          title: 'Implementation Plan 003',
          status: 'executing',
          stageCounts: {total: 2, planned: 0, inProgress: 1, completed: 0, blocked: 0, accepted: 1},
          phases: [
            {
              id: 'phase-ui',
              title: 'Phase 1: UI Components',
              status: 'in_progress',
              order: 0,
              stageCounts: {total: 2, planned: 0, inProgress: 1, completed: 0, blocked: 0, accepted: 1},
              tasks: [
                {
                  id: 'task-flowchart',
                  title: 'Implement SVG Flowchart',
                  status: 'in_progress',
                  order: 0,
                  objective: 'Build topological DAG layout with cubic bezier edges.',
                  steps: ['Compute layers', 'Emit SVG elements via createElementNS'],
                  dependsOn: ['task-styles'],
                  validationSummary: ['SVG nodes render with textContent'],
                  targetFiles: ['src/mcp-app/flowchart.ts'],
                  sourceFiles: ['src/mcp-app/types.ts'],
                  bindingSummary: 'work-bundle-gui active',
                  elapsedLabel: '12m',
                  reviewVerdict: 'pending',
                  reviewSummary: 'Awaiting unit verification.',
                },
                {
                  id: 'task-styles',
                  title: 'Add Technical Atlas CSS',
                  status: 'accepted',
                  acceptanceStatus: 'accepted',
                  order: 1,
                  acceptedAt: '2026-11-26T10:00:00Z',
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

test('zero innerHTML/outerHTML/insertAdjacentHTML/document.write across ALL src/mcp-app/*.ts and valid CSS rules', () => {
  const mcpAppDir = resolve(import.meta.dirname, '../src/mcp-app');
  const files = readdirSync(mcpAppDir).filter(f => f.endsWith('.ts'));
  assert.ok(files.includes('styles.ts'));
  assert.ok(files.includes('flowchart.ts'));
  assert.ok(files.includes('views.ts'));
  assert.ok(files.includes('presentation-card.ts'));
  assert.ok(files.includes('types.ts'));

  for (const file of files) {
    const raw = readFileSync(resolve(mcpAppDir, file), 'utf8');
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(
      stripped,
      /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/,
      `Forbidden DOM injection sink found in ${file}`,
    );
  }

  assert.match(PRESENTATION_CARD_STYLES, /color-scheme:\s*light dark/);
  assert.match(PRESENTATION_CARD_STYLES, /:root\[data-theme="light"\]/);
  assert.match(PRESENTATION_CARD_STYLES, /:root\[data-theme="dark"\]/);
  assert.match(PRESENTATION_CARD_STYLES, /container-type:\s*inline-size/);
  assert.match(PRESENTATION_CARD_STYLES, /@container\s*\(min-width:\s*520px\)/);
  assert.match(PRESENTATION_CARD_STYLES, /@container\s*\(min-width:\s*760px\)/);
});

test('tools/call enforces <= 4 concurrent in-flight calls and rejects pending promises on dispose', async () => {
  const h = createHarness();
  h.client.start();
  const initReq = h.sent[0]!.message;
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      id: initReq.id,
      result: {hostCapabilities: {serverTools: {}, message: {}, updateModelContext: {}}},
    },
  });

  const p1 = h.client.callServerTool('wb_gui_app_query', {operation: 'workspace_overview'});
  const p2 = h.client.callServerTool('wb_gui_app_query', {operation: 'workspace_overview'});
  const p3 = h.client.callServerTool('wb_gui_app_query', {operation: 'workspace_overview'});
  const p4 = h.client.callServerTool('wb_gui_app_query', {operation: 'workspace_overview'});

  // 5th concurrent call must reject immediately while 4 are in flight
  await assert.rejects(
    h.client.callServerTool('wb_gui_app_query', {operation: 'workspace_overview'}),
    /max 4/i,
  );

  // Resolve p1, allowing another call to proceed
  const toolReqs = h.sent.filter(s => s.message.method === 'tools/call');
  assert.equal(toolReqs.length, 4);
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      id: toolReqs[0]!.message.id,
      result: {structuredContent: {ok: true, operation: 'workspace_overview'}},
    },
  });
  const res1 = await p1;
  assert.equal((res1.structuredContent as any).ok, true);

  const p5 = h.client.callServerTool('wb_gui_app_query', {operation: 'workspace_overview'});

  // Disposing rejects all remaining in-flight promises cleanly
  h.client.dispose();
  await assert.rejects(p2, /disposed/i);
  await assert.rejects(p3, /disposed/i);
  await assert.rejects(p4, /disposed/i);
  await assert.rejects(p5, /disposed/i);
});

test('capability-gated ui/message and ui/update-model-context respect hostCapabilities', async () => {
  // Host WITHOUT message/updateModelContext capabilities
  const hNoCap = createHarness();
  hNoCap.client.start();
  hNoCap.dispatch({
    source: hNoCap.parent,
    data: {jsonrpc: '2.0', id: hNoCap.sent[0]!.message.id, result: {hostCapabilities: {openLinks: {}}}},
  });
  assert.equal(await hNoCap.client.sendMessage('hello'), false);
  assert.equal(await hNoCap.client.updateModelContext('ctx'), false);
  assert.equal(hNoCap.sent.some(s => s.message.method === 'ui/message'), false);
  assert.equal(hNoCap.sent.some(s => s.message.method === 'ui/update-model-context'), false);

  const hydrated = buildRichHydratedCard();
  hNoCap.dispatch({
    source: hNoCap.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {structuredContent: {presentationCard: hydrated}},
    },
  });
  assert.equal(hNoCap.root.findAll(el => el.getAttribute('data-discuss-question') !== null).length, 0);

  // Host WITH message & updateModelContext capabilities
  const hWithCap = createHarness();
  hWithCap.client.start();
  hWithCap.dispatch({
    source: hWithCap.parent,
    data: {
      jsonrpc: '2.0',
      id: hWithCap.sent[0]!.message.id,
      result: {hostCapabilities: {openLinks: {}, message: {}, updateModelContext: {}}},
    },
  });
  hWithCap.dispatch({
    source: hWithCap.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {structuredContent: {presentationCard: hydrated}},
    },
  });

  const discussBtn = hWithCap.root.findAll(el => el.getAttribute('data-discuss-question') === 'OQ-1')[0];
  assert.ok(discussBtn, 'Expected Discuss in Chat button when hostCapabilities.message is truthy');
  discussBtn.click();
  const msgReq = hWithCap.sent.find(s => s.message.method === 'ui/message');
  assert.ok(msgReq, 'Expected ui/message JSON-RPC request');
  assert.match(msgReq.message.params.content[0].text, /OQ-1/);
});

test('hydrated Global Header, all 5 tabs, SVG Flowchart createElementNS, Open Questions triage, and Timeline <details>', async () => {
  const h = createHarness({withCreateElementNS: true});
  h.client.start();
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      id: h.sent[0]!.message.id,
      result: {hostCapabilities: {openLinks: {}, serverTools: {}, message: {}, updateModelContext: {}}},
    },
  });

  const hydrated = buildRichHydratedCard();
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {structuredContent: {presentationCard: hydrated}},
    },
  });

  const allText = h.root.allText();
  // Global header signals
  assert.match(allText, /Alpha Workspace/);
  assert.match(allText, /Beta Workspace/);
  assert.match(allText, /Drafting/);
  assert.match(allText, /Executing/);
  assert.match(allText, /2\/5 accepted/);
  assert.match(allText, /Amendment divergence/);
  assert.match(allText, /1 blocking question/);

  // 5 ARIA tabs rendered
  const tabs = h.root.findAll(el => el.getAttribute('role') === 'tab');
  assert.equal(tabs.length, 5);
  assert.equal(tabs[0]!.getAttribute('aria-selected'), 'true');

  // Keyboard navigation ArrowRight -> End -> Home
  tabs[0]!.dispatchEvent('keydown', {key: 'ArrowRight'});
  let updatedTabs = h.root.findAll(el => el.getAttribute('role') === 'tab');
  assert.equal(updatedTabs[1]!.getAttribute('aria-selected'), 'true');
  updatedTabs[1]!.dispatchEvent('keydown', {key: 'End'});
  updatedTabs = h.root.findAll(el => el.getAttribute('role') === 'tab');
  assert.equal(updatedTabs[4]!.getAttribute('aria-selected'), 'true');
  updatedTabs[4]!.dispatchEvent('keydown', {key: 'Home'});
  updatedTabs = h.root.findAll(el => el.getAttribute('role') === 'tab');
  assert.equal(updatedTabs[0]!.getAttribute('aria-selected'), 'true');

  // Workspace switcher triggers wb_gui_app_query workspace_overview
  const wsSelect = h.root.findAll(el => el.tagName === 'select')[0]!;
  assert.ok(wsSelect);
  wsSelect.value = 'wb-beta';
  wsSelect.dispatchEvent('change', {target: {value: 'wb-beta'}});
  const wsQueryReq = h.sent.find(
    s => s.message.method === 'tools/call' && s.message.params?.arguments?.operation === 'workspace_overview',
  );
  assert.ok(wsQueryReq);
  assert.equal(wsQueryReq.message.params.arguments.workspaceId, 'wb-beta');

  // Lazy-loading Workspace Context sub-view in Activity tab
  const repoSubBtn = h.root.findAll(el => el.tagName === 'button' && el.textContent === 'Repositories')[0]!;
  repoSubBtn.click();
  // Context query only triggers if workspaceContext wasn't loaded
  const ctxQueryReq = h.sent.find(
    s => s.message.method === 'tools/call' && s.message.params?.arguments?.operation === 'workspace_context',
  );
  assert.ok(ctxQueryReq);
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      id: ctxQueryReq.message.id,
      result: {
        structuredContent: {
          ok: true,
          operation: 'workspace_context',
          workspaceContext: {
            workspaceId: 'wb-alpha',
            agendas: [],
            sprints: [],
            notes: [{id: 'note-1', title: 'Architecture Note', status: 'accepted', tags: ['mcp']}],
            repositories: [{id: 'work-bundle-gui', available: true, branch: 'main'}],
          },
        },
      },
    },
  });
  await new Promise(r => setTimeout(r, 0));
  assert.match(h.root.allText(), /work-bundle-gui/);
  assert.match(h.root.allText(), /main/);

  // SVG Flowchart created with SVG namespace & Node Inspector works
  const svgs = h.root.findAll(el => el.tagName === 'svg');
  assert.equal(svgs.length, 1);
  assert.equal(svgs[0]!.namespace, 'http://www.w3.org/2000/svg');
  const flowNodes = h.root.findAll(el => el.getAttribute('data-node-id') !== null);
  assert.equal(flowNodes.length, 2);
  flowNodes[1]!.click();
  const inspector = h.root.findAll(el => el.className.includes('wb-flow-inspector'))[0]!;
  assert.match(inspector.allText(), /SEP-1865 Protocol Client/);
  assert.match(inspector.allText(), /Drill into children/);

  // Drill into children triggers semantic_flow query
  const drillBtn = inspector.findAll(el => el.tagName === 'button' && el.textContent === 'Drill into children')[0]!;
  drillBtn.click();
  const flowQueryReq = h.sent.find(
    s => s.message.method === 'tools/call' && s.message.params?.arguments?.operation === 'semantic_flow',
  );
  assert.ok(flowQueryReq);
  assert.equal(flowQueryReq.message.params.arguments.parentId, 'node-rpc');

  // Open Questions triage filter & A/B/C options
  const oqCard = h.root.findAll(el => el.getAttribute('data-question-id') === 'OQ-1')[0]!;
  assert.match(oqCard.allText(), /Required Resolution/);
  assert.match(oqCard.allText(), /A\s+Hide when hostCapabilities\.message is falsy/);

  // Timeline <details> cards contain ZERO heading tags inside <summary>
  const detailsEls = h.root.findAll(el => el.tagName === 'details');
  assert.ok(detailsEls.length >= 3);
  for (const det of detailsEls) {
    const summary = det.findAll(el => el.tagName === 'summary')[0]!;
    assert.ok(summary);
    const headingsInSummary = summary.findAll(el => /^h[1-6]$/.test(el.tagName));
    assert.equal(headingsInSummary.length, 0, 'Must never place heading tags inside <summary>');
  }

  // Blocked and Archived lifecycle states render cleanly
  const blockedCard: PresentationCardData = {
    ...hydrated,
    globalLifecycle: {...hydrated.globalLifecycle!, stage: 'blocked', blockingOpenQuestions: 0},
  };
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {structuredContent: {presentationCard: blockedCard}},
    },
  });
  assert.ok(h.root.findAll(el => el.className.includes('is-blocked')).length >= 1);

  const archivedCard: PresentationCardData = {
    ...hydrated,
    globalLifecycle: {...hydrated.globalLifecycle!, stage: 'archived'},
  };
  h.dispatch({
    source: h.parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {structuredContent: {presentationCard: archivedCard}},
    },
  });
  assert.match(h.root.allText(), /Archived/);
});

test('computeFlowDagLayout handles cycles safely and esbuild bundles presentation-card.ts without errors', async () => {
  const layout = computeFlowDagLayout({
    mode: 'business',
    title: 'Cyclic Test',
    nodes: [
      {id: 'n1', title: 'Node 1', kind: 'capability'},
      {id: 'n2', title: 'Node 2', kind: 'component'},
    ],
    edges: [
      {id: 'e1', sourceId: 'n1', targetId: 'n2', kind: 'calls'},
      {id: 'e2', sourceId: 'n2', targetId: 'n1', kind: 'returns'},
    ],
  });
  assert.equal(layout.nodes.length, 2);
  assert.equal(layout.edges.length, 2);
  assert.equal(layout.edges.some(e => e.isBackEdge), true);

  // Verify esbuild IIFE bundle succeeds in memory without writing lib/*
  const bundle = await build({
    entryPoints: [resolve(import.meta.dirname, '../src/mcp-app/presentation-card.ts')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify: true,
    logLevel: 'silent',
  });
  const code = bundle.outputFiles[0]?.text ?? '';
  assert.ok(code.length > 1000);
  assert.match(code, /wb_gui_app_query/);
});
