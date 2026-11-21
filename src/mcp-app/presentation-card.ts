/**
 * Self-contained SEP-1865 MCP App (protocolVersion 2026-01-26) client & DOM renderer
 * for WorkBundle GUI presentation cards. Zero external runtime dependencies and
 * zero innerHTML injection of untrusted data.
 */

export const MCP_APP_PROTOCOL_VERSION = '2026-01-26' as const;
export const MCP_APP_INFO = {
  name: 'work-bundle-gui-presentation',
  version: '0.1.0',
} as const;

export type JsonRpcId = string | number;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result: Record<string, unknown>;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcMessage =
  | JsonRpcRequest
  | JsonRpcNotification
  | JsonRpcSuccessResponse
  | JsonRpcErrorResponse;

export interface SafeAreaInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface HostContext {
  theme?: 'light' | 'dark' | string;
  displayMode?: string;
  locale?: string;
  timeZone?: string;
  platform?: string;
  safeAreaInsets?: SafeAreaInsets;
  styles?: {
    variables?: Record<string, string>;
  };
  containerDimensions?: {
    width?: number;
    height?: number;
    maxWidth?: number;
    maxHeight?: number;
  };
}

export interface HostCapabilities {
  openLinks?: Record<string, unknown> | boolean;
  serverTools?: Record<string, unknown> | boolean;
  message?: Record<string, unknown> | boolean;
  updateModelContext?: Record<string, unknown> | boolean;
  [key: string]: unknown;
}

export interface PresentationCardBadge {
  label: string;
  tone?: 'cyan' | 'blue' | 'green' | 'amber' | 'red' | 'purple' | 'muted';
}

export interface PresentationCardMetric {
  label: string;
  value: string | number;
}

export interface PresentationCardHighlight {
  label: string;
  detail?: string;
  status?: string;
}

export interface PresentationCardStageCounts {
  total: number;
  planned: number;
  inProgress: number;
  completed: number;
  blocked: number;
  accepted: number;
}

export interface PresentationCardData {
  title: string;
  subtitle?: string;
  workspaceId?: string;
  workspaceLabel?: string;
  view?: string;
  section?: string;
  lifecycleStage?: string;
  status?: string;
  summary?: string;
  activePhase?: string;
  activeTask?: string;
  blockingOpenQuestions?: number;
  stageCounts?: PresentationCardStageCounts;
  badges?: PresentationCardBadge[];
  metrics?: PresentationCardMetric[];
  highlights?: PresentationCardHighlight[];
  url?: string;
  deliveryStatus?: string;
  deliveryReason?: string;
  updatedAt?: string;
  empty?: boolean;
}

export type PresentationAppPhase = 'connecting' | 'idle' | 'loading' | 'ready' | 'cancelled' | 'error' | 'torn-down';

export interface PresentationAppState {
  phase: PresentationAppPhase;
  toolInput: Record<string, unknown> | null;
  card: PresentationCardData | null;
  cancelReason: string | null;
  errorMessage: string | null;
  lastLinkStatus: string | null;
}

export interface DomStyleLike {
  setProperty(name: string, value: string): void;
  colorScheme?: string;
}

export interface DomElementLike {
  tagName?: string;
  className: string;
  textContent: string | null;
  disabled?: boolean;
  style?: DomStyleLike;
  setAttribute(name: string, value: string): void;
  getAttribute?(name: string): string | null;
  appendChild<T extends DomElementLike>(child: T): T;
  replaceChildren(...nodes: DomElementLike[]): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  getBoundingClientRect?: () => {width: number; height: number};
  scrollWidth?: number;
  scrollHeight?: number;
}

export interface DomDocumentLike {
  documentElement?: {
    setAttribute(name: string, value: string): void;
    style: DomStyleLike;
  };
  head?: DomElementLike | null;
  body?: DomElementLike | null;
  createElement(tagName: string): DomElementLike;
  getElementById?(id: string): DomElementLike | null;
}

export interface MessageEventLike {
  source: unknown;
  data: unknown;
  origin?: string;
}

export interface MessageTargetLike {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface ResizeObserverLike {
  observe(target: DomElementLike): void;
  disconnect(): void;
}

export interface PresentationAppEnv {
  parent: MessageTargetLike;
  document: DomDocumentLike;
  root: DomElementLike;
  addMessageListener(listener: (event: MessageEventLike) => void): void;
  removeMessageListener(listener: (event: MessageEventLike) => void): void;
  createResizeObserver?: (callback: () => void) => ResizeObserverLike;
  targetOrigin?: string;
}

export interface PresentationAppClient {
  start(): void;
  dispose(): void;
  openLink(url: string): boolean;
  reportSize(width?: number, height?: number): void;
  getState(): PresentationAppState;
  getHostContext(): HostContext;
  getHostCapabilities(): HostCapabilities;
  isInitialized(): boolean;
  isDisposed(): boolean;
}

export const PRESENTATION_CARD_STYLES = `
:root {
  color-scheme: light dark;
  --wb-bg: var(--color-background-primary, #0b1424);
  --wb-bg-secondary: var(--color-background-secondary, #111c31);
  --wb-bg-tertiary: var(--color-background-tertiary, #1e293b);
  --wb-text: var(--color-text-primary, #f8fafc);
  --wb-text-muted: var(--color-text-secondary, #94a3b8);
  --wb-border: var(--color-border-primary, #1e293b);
  --wb-accent: var(--color-text-info, #22d3ee);
  --wb-success: var(--color-text-success, #4ade80);
  --wb-warning: var(--color-text-warning, #fbbf24);
  --wb-danger: var(--color-text-danger, #f87171);
  --wb-font: var(--font-sans, system-ui, -apple-system, sans-serif);
}
:root[data-theme="light"] {
  color-scheme: light;
  --wb-bg: var(--color-background-primary, #ffffff);
  --wb-bg-secondary: var(--color-background-secondary, #f8fafc);
  --wb-bg-tertiary: var(--color-background-tertiary, #f1f5f9);
  --wb-text: var(--color-text-primary, #0f172a);
  --wb-text-muted: var(--color-text-secondary, #475569);
  --wb-border: var(--color-border-primary, #e2e8f0);
  --wb-accent: var(--color-text-info, #0e7490);
  --wb-success: var(--color-text-success, #15803d);
  --wb-warning: var(--color-text-warning, #b45309);
  --wb-danger: var(--color-text-danger, #b91c1c);
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding:
    var(--safe-area-inset-top, 12px)
    var(--safe-area-inset-right, 12px)
    var(--safe-area-inset-bottom, 12px)
    var(--safe-area-inset-left, 12px);
  background: var(--wb-bg);
  color: var(--wb-text);
  font-family: var(--wb-font);
  font-size: 13px;
  line-height: 1.45;
}
.wb-card {
  border: 1px solid var(--wb-border);
  border-radius: 10px;
  background: var(--wb-bg-secondary);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.wb-card-head { display: flex; flex-direction: column; gap: 4px; }
.wb-card-badges { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.wb-card-title { margin: 0; font-size: 15px; font-weight: 650; }
.wb-card-subtitle, .wb-card-summary, .wb-card-muted { margin: 0; color: var(--wb-text-muted); }
.wb-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--wb-border);
  background: var(--wb-bg-tertiary);
}
.wb-badge.tone-cyan, .wb-badge.tone-blue { color: var(--wb-accent); }
.wb-badge.tone-green { color: var(--wb-success); }
.wb-badge.tone-amber { color: var(--wb-warning); }
.wb-badge.tone-red { color: var(--wb-danger); }
.wb-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); gap: 8px; margin: 0; }
.wb-metric { background: var(--wb-bg); border: 1px solid var(--wb-border); border-radius: 8px; padding: 8px; }
.wb-metric dt { font-size: 11px; color: var(--wb-text-muted); }
.wb-metric dd { margin: 2px 0 0; font-size: 14px; font-weight: 650; font-variant-numeric: tabular-nums; }
.wb-highlights { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.wb-highlights li { background: var(--wb-bg); border: 1px solid var(--wb-border); border-radius: 8px; padding: 8px 10px; }
.wb-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.wb-open-link {
  appearance: none;
  border: 1px solid var(--wb-border);
  background: var(--wb-accent);
  color: #ffffff;
  font-weight: 600;
  font-size: 12px;
  padding: 7px 12px;
  border-radius: 6px;
  cursor: pointer;
}
.wb-open-link:disabled { opacity: 0.55; cursor: default; }
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Validate that a URL is strictly a loopback HTTP URL (http://127.0.0.1 or http://localhost) with no embedded credentials. */
export function isLoopbackHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return false;
  if (/[\u0000-\u001f\u007f]/.test(value) || value.trim() !== value) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  const host = parsed.hostname.toLowerCase();
  return host === '127.0.0.1' || host === 'localhost';
}

/** Validate a JSON-RPC 2.0 frame payload before dispatching. */
export function isValidJsonRpcMessage(payload: unknown): payload is JsonRpcMessage {
  if (!isRecord(payload) || payload.jsonrpc !== '2.0') return false;
  const hasId = typeof payload.id === 'string' || (typeof payload.id === 'number' && Number.isFinite(payload.id));
  if (typeof payload.method === 'string' && payload.method.length > 0) {
    if (payload.params !== undefined && !isRecord(payload.params)) return false;
    return true;
  }
  if (!hasId) return false;
  const hasResult = isRecord(payload.result);
  const hasError = isRecord(payload.error) && typeof payload.error.code === 'number' && typeof payload.error.message === 'string';
  return hasResult !== hasError;
}

function normalizeStageCounts(value: unknown): PresentationCardStageCounts | undefined {
  if (!isRecord(value)) return undefined;
  const total = asNumber(value.total);
  const planned = asNumber(value.planned);
  const inProgress = asNumber(value.inProgress);
  const completed = asNumber(value.completed);
  const blocked = asNumber(value.blocked);
  const accepted = asNumber(value.accepted);
  if (total === undefined) return undefined;
  return {
    total,
    planned: planned ?? 0,
    inProgress: inProgress ?? 0,
    completed: completed ?? 0,
    blocked: blocked ?? 0,
    accepted: accepted ?? 0,
  };
}

const ALLOWED_BADGE_TONES = new Set(['cyan', 'blue', 'green', 'amber', 'red', 'purple', 'muted']);

/** Extract a safe PresentationCardData payload from an MCP CallToolResult or notification params. */
export function extractPresentationCard(toolResult: unknown): PresentationCardData | null {
  if (!isRecord(toolResult)) return null;
  const structured = isRecord(toolResult.structuredContent) ? toolResult.structuredContent : toolResult;
  const rawCard = isRecord(structured.presentationCard)
    ? structured.presentationCard
    : isRecord(structured.data) && isRecord(structured.data.presentationCard)
      ? structured.data.presentationCard
      : null;

  const fallbackData = isRecord(structured.data) ? structured.data : null;
  const fallbackSelection = fallbackData && isRecord(fallbackData.selection) ? fallbackData.selection : null;
  const fallbackDelivery = fallbackData && isRecord(fallbackData.delivery) ? fallbackData.delivery : null;
  const candidateUrl =
    asString(rawCard?.url) ??
    asString(fallbackData?.url) ??
    asString(structured.url);
  const safeUrl = isLoopbackHttpUrl(candidateUrl) ? candidateUrl : undefined;

  if (!rawCard) {
    if (!fallbackData && !fallbackSelection) return null;
    const view = asString(fallbackSelection?.workspaceView) ?? asString(structured.view);
    const workspaceId = asString(fallbackSelection?.workspaceId) ?? asString(structured.workspaceId);
    return {
      title: view ? `WorkBundle ${view}` : 'WorkBundle Presentation',
      workspaceId,
      view,
      url: safeUrl,
      deliveryStatus: asString(fallbackDelivery?.status),
      deliveryReason: asString(fallbackDelivery?.reason),
    };
  }

  const badges: PresentationCardBadge[] = [];
  if (Array.isArray(rawCard.badges)) {
    for (const b of rawCard.badges) {
      if (!isRecord(b)) continue;
      const label = asString(b.label);
      if (!label) continue;
      const toneRaw = asString(b.tone);
      const tone: PresentationCardBadge['tone'] =
        toneRaw && ALLOWED_BADGE_TONES.has(toneRaw)
          ? (toneRaw as PresentationCardBadge['tone'])
          : 'muted';
      badges.push({label, tone});
    }
  }

  const metrics: PresentationCardMetric[] = [];
  if (Array.isArray(rawCard.metrics)) {
    for (const m of rawCard.metrics) {
      if (!isRecord(m)) continue;
      const label = asString(m.label);
      const value = typeof m.value === 'number' && Number.isFinite(m.value)
        ? m.value
        : asString(m.value);
      if (label && value !== undefined) {
        metrics.push({label, value});
      }
    }
  }

  const highlights: PresentationCardHighlight[] = [];
  if (Array.isArray(rawCard.highlights)) {
    for (const h of rawCard.highlights) {
      if (!isRecord(h)) continue;
      const label = asString(h.label);
      if (!label) continue;
      const entry: PresentationCardHighlight = {label};
      const detail = asString(h.detail);
      const status = asString(h.status);
      if (detail) entry.detail = detail;
      if (status) entry.status = status;
      highlights.push(entry);
    }
  }

  const title = asString(rawCard.title) ?? 'WorkBundle Presentation';
  return {
    title,
    subtitle: asString(rawCard.subtitle),
    workspaceId: asString(rawCard.workspaceId) ?? asString(fallbackSelection?.workspaceId),
    workspaceLabel: asString(rawCard.workspaceLabel),
    view: asString(rawCard.view) ?? asString(fallbackSelection?.workspaceView),
    section: asString(rawCard.section),
    lifecycleStage: asString(rawCard.lifecycleStage),
    status: asString(rawCard.status),
    summary: asString(rawCard.summary),
    activePhase: asString(rawCard.activePhase),
    activeTask: asString(rawCard.activeTask),
    blockingOpenQuestions: asNumber(rawCard.blockingOpenQuestions),
    stageCounts: normalizeStageCounts(rawCard.stageCounts),
    badges: badges.length > 0 ? badges : undefined,
    metrics: metrics.length > 0 ? metrics : undefined,
    highlights: highlights.length > 0 ? highlights : undefined,
    url: safeUrl,
    deliveryStatus: asString(rawCard.deliveryStatus) ?? asString(fallbackDelivery?.status),
    deliveryReason: asString(rawCard.deliveryReason) ?? asString(fallbackDelivery?.reason),
    updatedAt: asString(rawCard.updatedAt),
    empty: typeof rawCard.empty === 'boolean' ? rawCard.empty : undefined,
  };
}

const CSS_VAR_NAME_RE = /^--[a-zA-Z0-9_-]{1,64}$/;

/** Apply SEP-1865 hostContext theme, CSS variables, safeAreaInsets, and displayMode safely. */
export function applyHostContext(doc: DomDocumentLike, context: HostContext): void {
  const rootEl = doc.documentElement;
  if (!rootEl) return;

  if (context.theme === 'light' || context.theme === 'dark') {
    rootEl.setAttribute('data-theme', context.theme);
    rootEl.style.setProperty('color-scheme', context.theme);
  }
  if (typeof context.displayMode === 'string' && context.displayMode.trim()) {
    rootEl.setAttribute('data-display-mode', context.displayMode.trim());
  }
  if (context.styles?.variables && isRecord(context.styles.variables)) {
    for (const [name, value] of Object.entries(context.styles.variables)) {
      if (CSS_VAR_NAME_RE.test(name) && typeof value === 'string' && value.length <= 256 && !/[;{}]/.test(value)) {
        rootEl.style.setProperty(name, value);
      }
    }
  }
  if (context.safeAreaInsets && isRecord(context.safeAreaInsets)) {
    const sides = ['top', 'right', 'bottom', 'left'] as const;
    for (const side of sides) {
      const px = context.safeAreaInsets[side];
      if (typeof px === 'number' && Number.isFinite(px) && px >= 0 && px <= 256) {
        rootEl.style.setProperty(`--safe-area-inset-${side}`, `${px}px`);
      }
    }
  }
}

function createTextEl(doc: DomDocumentLike, tag: string, className: string, text: string): DomElementLike {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

/** Render the presentation card using safe DOM primitives only (textContent, never innerHTML). */
export function renderPresentationCard(
  doc: DomDocumentLike,
  root: DomElementLike,
  state: PresentationAppState,
  options?: {onOpenLink?: (url: string) => void},
): void {
  const card = doc.createElement('section');
  card.className = 'wb-card';
  card.setAttribute('data-phase', state.phase);

  if (state.phase === 'connecting') {
    card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'WorkBundle'));
    card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Connecting to host…'));
    root.replaceChildren(card);
    return;
  }

  if (state.phase === 'loading') {
    const view = asString(state.toolInput?.view);
    const workspaceId = asString(state.toolInput?.workspaceId);
    card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'Loading presentation…'));
    const detail = [workspaceId ? `Workspace: ${workspaceId}` : null, view ? `View: ${view}` : null]
      .filter(Boolean)
      .join(' · ');
    card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', detail || 'Waiting for WorkBundle tool result.'));
    root.replaceChildren(card);
    return;
  }

  if (state.phase === 'cancelled') {
    card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'Presentation cancelled'));
    card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', state.cancelReason ?? 'The active presentation request was cancelled.'));
    root.replaceChildren(card);
    return;
  }

  if (state.phase === 'error') {
    card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'Presentation unavailable'));
    card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', state.errorMessage ?? 'An error occurred while updating this view.'));
    root.replaceChildren(card);
    return;
  }

  if (state.phase === 'torn-down') {
    card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Presentation view closed.'));
    root.replaceChildren(card);
    return;
  }

  const data = state.card;
  if (!data) {
    card.appendChild(createTextEl(doc, 'h2', 'wb-card-title', 'WorkBundle'));
    card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Ready for orchestration presentation.'));
    root.replaceChildren(card);
    return;
  }

  const head = doc.createElement('header');
  head.className = 'wb-card-head';

  const badgesRow = doc.createElement('div');
  badgesRow.className = 'wb-card-badges';
  if (data.lifecycleStage) {
    badgesRow.appendChild(createTextEl(doc, 'span', 'wb-badge tone-cyan', data.lifecycleStage));
  }
  if (data.status && data.status !== data.lifecycleStage) {
    badgesRow.appendChild(createTextEl(doc, 'span', 'wb-badge tone-blue', data.status));
  }
  if (data.view) {
    badgesRow.appendChild(createTextEl(doc, 'span', 'wb-badge tone-muted', data.view));
  }
  if (data.section) {
    badgesRow.appendChild(createTextEl(doc, 'span', 'wb-badge tone-muted', `#${data.section}`));
  }
  if (typeof data.blockingOpenQuestions === 'number' && data.blockingOpenQuestions > 0) {
    badgesRow.appendChild(
      createTextEl(
        doc,
        'span',
        'wb-badge tone-red',
        `${data.blockingOpenQuestions} blocking question${data.blockingOpenQuestions === 1 ? '' : 's'}`,
      ),
    );
  }
  if (data.badges) {
    for (const badge of data.badges) {
      badgesRow.appendChild(createTextEl(doc, 'span', `wb-badge tone-${badge.tone ?? 'muted'}`, badge.label));
    }
  }
  if (badgesRow.className) {
    head.appendChild(badgesRow);
  }

  head.appendChild(createTextEl(doc, 'h2', 'wb-card-title', data.title));

  const subtitleParts = [
    data.subtitle,
    data.workspaceLabel ?? data.workspaceId,
  ].filter((part): part is string => Boolean(part));
  if (subtitleParts.length > 0) {
    head.appendChild(createTextEl(doc, 'p', 'wb-card-subtitle', subtitleParts.join(' · ')));
  }
  card.appendChild(head);

  if (data.summary) {
    card.appendChild(createTextEl(doc, 'p', 'wb-card-summary', data.summary));
  }

  if (data.activePhase || data.activeTask) {
    const focusParts = [
      data.activePhase ? `Phase: ${data.activePhase}` : null,
      data.activeTask ? `Task: ${data.activeTask}` : null,
    ].filter(Boolean);
    card.appendChild(createTextEl(doc, 'p', 'wb-card-muted', focusParts.join(' · ')));
  }

  const metricItems: PresentationCardMetric[] = [...(data.metrics ?? [])];
  if (data.stageCounts && data.stageCounts.total > 0) {
    metricItems.push(
      {label: 'Accepted', value: `${data.stageCounts.accepted}/${data.stageCounts.total}`},
      {label: 'In progress', value: data.stageCounts.inProgress},
      {label: 'Blocked', value: data.stageCounts.blocked},
    );
  }
  if (metricItems.length > 0) {
    const dl = doc.createElement('dl');
    dl.className = 'wb-metrics';
    for (const metric of metricItems) {
      const box = doc.createElement('div');
      box.className = 'wb-metric';
      box.appendChild(createTextEl(doc, 'dt', '', metric.label));
      box.appendChild(createTextEl(doc, 'dd', '', String(metric.value)));
      dl.appendChild(box);
    }
    card.appendChild(dl);
  }

  if (data.highlights && data.highlights.length > 0) {
    const list = doc.createElement('ul');
    list.className = 'wb-highlights';
    for (const item of data.highlights) {
      const li = doc.createElement('li');
      li.appendChild(createTextEl(doc, 'strong', '', item.label));
      if (item.status) {
        li.appendChild(createTextEl(doc, 'span', 'wb-badge tone-muted', item.status));
      }
      if (item.detail) {
        li.appendChild(createTextEl(doc, 'p', 'wb-card-muted', item.detail));
      }
      list.appendChild(li);
    }
    card.appendChild(list);
  }

  const actions = doc.createElement('div');
  actions.className = 'wb-actions';
  if (data.url && isLoopbackHttpUrl(data.url)) {
    const safeUrl = data.url;
    const button = createTextEl(doc, 'button', 'wb-open-link', 'Open in Full Browser');
    button.setAttribute('type', 'button');
    button.setAttribute('data-open-url', safeUrl);
    button.addEventListener('click', () => {
      options?.onOpenLink?.(safeUrl);
    });
    actions.appendChild(button);
  }
  if (data.deliveryStatus) {
    const deliveryText = data.deliveryReason
      ? `Delivery: ${data.deliveryStatus} (${data.deliveryReason})`
      : `Delivery: ${data.deliveryStatus}`;
    actions.appendChild(createTextEl(doc, 'span', 'wb-card-muted', deliveryText));
  }
  if (state.lastLinkStatus) {
    actions.appendChild(createTextEl(doc, 'span', 'wb-card-muted', state.lastLinkStatus));
  }
  card.appendChild(actions);

  root.replaceChildren(card);
}

/** Create a SEP-1865 (2026-01-26) MCP App postMessage protocol client bound strictly to env.parent. */
export function createPresentationAppClient(env: PresentationAppEnv): PresentationAppClient {
  const targetOrigin = env.targetOrigin ?? '*';
  let nextRequestId = 1;
  let initializeRequestId: JsonRpcId | null = null;
  let initialized = false;
  let disposed = false;
  let hostContext: HostContext = {};
  let hostCapabilities: HostCapabilities = {};
  let resizeObserver: ResizeObserverLike | null = null;
  let lastSize: {width: number; height: number} | null = null;
  const openLinkRequestIds = new Set<JsonRpcId>();

  const state: PresentationAppState = {
    phase: 'connecting',
    toolInput: null,
    card: null,
    cancelReason: null,
    errorMessage: null,
    lastLinkStatus: null,
  };

  function post(message: JsonRpcMessage): void {
    if (disposed) return;
    env.parent.postMessage(message, targetOrigin);
  }

  function measureAndReportSize(explicitWidth?: number, explicitHeight?: number): void {
    if (disposed || !initialized) return;
    let width = explicitWidth;
    let height = explicitHeight;
    if (width === undefined || height === undefined) {
      const rect = env.root.getBoundingClientRect?.();
      width = width ?? Math.ceil(rect?.width ?? env.root.scrollWidth ?? 0);
      height = height ?? Math.ceil(rect?.height ?? env.root.scrollHeight ?? 0);
    }
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) return;
    if (lastSize && lastSize.width === width && lastSize.height === height) return;
    lastSize = {width, height};
    post({
      jsonrpc: '2.0',
      method: 'ui/notifications/size-changed',
      params: {width, height},
    });
  }

  function render(): void {
    renderPresentationCard(env.document, env.root, state, {
      onOpenLink: url => {
        openLink(url);
      },
    });
    measureAndReportSize();
  }

  function mergeHostContext(patch: HostContext): void {
    hostContext = {
      ...hostContext,
      ...patch,
      safeAreaInsets: patch.safeAreaInsets
        ? {...hostContext.safeAreaInsets, ...patch.safeAreaInsets}
        : hostContext.safeAreaInsets,
      styles: patch.styles
        ? {
            variables: {
              ...hostContext.styles?.variables,
              ...patch.styles.variables,
            },
          }
        : hostContext.styles,
    };
    applyHostContext(env.document, hostContext);
  }

  function openLink(url: string): boolean {
    if (disposed || !initialized) return false;
    if (!isLoopbackHttpUrl(url)) {
      state.lastLinkStatus = 'Blocked non-loopback URL.';
      render();
      return false;
    }
    const id = nextRequestId++;
    openLinkRequestIds.add(id);
    post({
      jsonrpc: '2.0',
      id,
      method: 'ui/open-link',
      params: {url},
    });
    return true;
  }

  function cleanup(): void {
    if (disposed) return;
    disposed = true;
    env.removeMessageListener(onMessage);
    resizeObserver?.disconnect();
    resizeObserver = null;
    openLinkRequestIds.clear();
  }

  function handleIncomingRequest(message: JsonRpcRequest): void {
    if (message.method === 'ping') {
      post({jsonrpc: '2.0', id: message.id, result: {}});
      return;
    }
    if (message.method === 'ui/resource-teardown') {
      post({jsonrpc: '2.0', id: message.id, result: {}});
      state.phase = 'torn-down';
      renderPresentationCard(env.document, env.root, state);
      cleanup();
      return;
    }
    post({
      jsonrpc: '2.0',
      id: message.id,
      error: {code: -32601, message: `Method not found: ${message.method}`},
    });
  }

  function handleIncomingNotification(message: JsonRpcNotification): void {
    const params = message.params ?? {};
    switch (message.method) {
      case 'ui/notifications/tool-input': {
        state.toolInput = isRecord(params.arguments) ? params.arguments : params;
        state.cancelReason = null;
        state.errorMessage = null;
        if (!state.card) {
          state.phase = 'loading';
        }
        render();
        return;
      }
      case 'ui/notifications/tool-result': {
        const isError = params.isError === true;
        const card = extractPresentationCard(params);
        if (isError && !card) {
          state.phase = 'error';
          state.errorMessage = 'Tool reported an unavailable presentation state.';
          render();
          return;
        }
        state.card = card;
        state.phase = card ? 'ready' : 'idle';
        state.cancelReason = null;
        state.errorMessage = null;
        state.lastLinkStatus = null;
        render();
        return;
      }
      case 'ui/notifications/tool-cancelled': {
        state.phase = 'cancelled';
        state.cancelReason = asString(params.reason) ?? null;
        render();
        return;
      }
      case 'ui/notifications/host-context-changed': {
        mergeHostContext(params as HostContext);
        measureAndReportSize();
        return;
      }
      default:
        return;
    }
  }

  function handleIncomingResponse(message: JsonRpcSuccessResponse | JsonRpcErrorResponse): void {
    if (initializeRequestId !== null && message.id === initializeRequestId) {
      initializeRequestId = null;
      if ('error' in message) {
        state.phase = 'error';
        state.errorMessage = message.error.message || 'MCP App initialization failed.';
        render();
        return;
      }
      initialized = true;
      if (isRecord(message.result.hostCapabilities)) {
        hostCapabilities = message.result.hostCapabilities as HostCapabilities;
      }
      if (isRecord(message.result.hostContext)) {
        mergeHostContext(message.result.hostContext as HostContext);
      }
      post({
        jsonrpc: '2.0',
        method: 'ui/notifications/initialized',
        params: {},
      });
      if (state.phase === 'connecting') {
        state.phase = state.card ? 'ready' : 'idle';
      }
      render();
      return;
    }

    if (openLinkRequestIds.has(message.id)) {
      openLinkRequestIds.delete(message.id);
      if ('error' in message) {
        state.lastLinkStatus = 'Host declined opening link.';
        render();
      } else if (isRecord(message.result) && message.result.isError === true) {
        state.lastLinkStatus = 'Unable to open browser link.';
        render();
      }
    }
  }

  function onMessage(event: MessageEventLike): void {
    if (disposed) return;
    // Strict frame source validation: reject spoofed or foreign window messages.
    if (event.source !== env.parent) return;
    if (!isValidJsonRpcMessage(event.data)) return;

    const message = event.data;
    if ('method' in message) {
      if ('id' in message) {
        handleIncomingRequest(message);
      } else {
        handleIncomingNotification(message);
      }
    } else {
      handleIncomingResponse(message);
    }
  }

  function start(): void {
    if (disposed) return;
    env.addMessageListener(onMessage);
    if (env.createResizeObserver) {
      resizeObserver = env.createResizeObserver(() => {
        measureAndReportSize();
      });
      resizeObserver.observe(env.root);
    }
    render();
    initializeRequestId = nextRequestId++;
    post({
      jsonrpc: '2.0',
      id: initializeRequestId,
      method: 'ui/initialize',
      params: {
        protocolVersion: MCP_APP_PROTOCOL_VERSION,
        appInfo: MCP_APP_INFO,
        appCapabilities: {},
      },
    });
  }

  return {
    start,
    dispose: cleanup,
    openLink,
    reportSize: measureAndReportSize,
    getState: () => ({...state}),
    getHostContext: () => ({...hostContext}),
    getHostCapabilities: () => ({...hostCapabilities}),
    isInitialized: () => initialized,
    isDisposed: () => disposed,
  };
}

/** Browser entrypoint boot: attaches styles, mounts #wb-mcp-app-root, and starts SEP-1865 handshake. */
export function bootPresentationApp(): PresentationAppClient | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;

  if (document.head && !document.getElementById('wb-mcp-app-styles')) {
    const style = document.createElement('style');
    style.id = 'wb-mcp-app-styles';
    style.textContent = PRESENTATION_CARD_STYLES;
    document.head.appendChild(style);
  }

  let root = document.getElementById('wb-mcp-app-root');
  if (!root && document.body) {
    root = document.createElement('main');
    root.id = 'wb-mcp-app-root';
    document.body.appendChild(root);
  }
  if (!root) return null;

  const client = createPresentationAppClient({
    parent: window.parent,
    document: document as unknown as DomDocumentLike,
    root: root as unknown as DomElementLike,
    addMessageListener: listener => window.addEventListener('message', listener as unknown as EventListener),
    removeMessageListener: listener => window.removeEventListener('message', listener as unknown as EventListener),
    createResizeObserver:
      typeof ResizeObserver !== 'undefined'
        ? callback => {
            const observer = new ResizeObserver(() => callback());
            return {
              observe: target => observer.observe(target as unknown as Element),
              disconnect: () => observer.disconnect(),
            };
          }
        : undefined,
  });

  client.start();
  return client;
}

if (
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  typeof (globalThis as Record<string, unknown>).__WB_MCP_APP_NO_AUTOBOOT__ === 'undefined'
) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bootPresentationApp();
    });
  } else {
    bootPresentationApp();
  }
}
