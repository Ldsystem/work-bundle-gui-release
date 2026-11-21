import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  MCP_APP_INFO,
  MCP_APP_PROTOCOL_VERSION,
  applyHostContext,
  createPresentationAppClient,
  extractPresentationCard,
  isLoopbackHttpUrl,
  isValidJsonRpcMessage,
  type DomDocumentLike,
  type DomElementLike,
  type MessageEventLike,
  type ResizeObserverLike,
} from '../src/mcp-app/presentation-card.ts';

class MockStyle {
  readonly properties = new Map<string, string>();
  setProperty(name: string, value: string): void {
    this.properties.set(name, value);
  }
}

class MockElement implements DomElementLike {
  readonly tagName: string;
  className = '';
  textContent: string | null = '';
  readonly attributes = new Map<string, string>();
  readonly children: MockElement[] = [];
  readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  readonly style = new MockStyle();
  rect = {width: 360, height: 220};

  constructor(tagName: string) {
    this.tagName = tagName.toLowerCase();
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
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

  click(): void {
    for (const listener of this.listeners.get('click') ?? []) {
      listener({type: 'click'});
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

function createHarness() {
  const docElement = new MockElement('html');
  const root = new MockElement('main');
  const document: DomDocumentLike = {
    documentElement: docElement,
    createElement: tag => new MockElement(tag),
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
