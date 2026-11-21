import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { McpServer } from '@modelcontextprotocol/server';
import type { Observation } from '../shared/contracts.ts';
import type { PresentationData, PresentationDelivery, PresentationInput } from '../shared/presentation.ts';
import {
  isLoopbackHttpUrl,
  PRESENTATION_CARD_STYLES,
  type PresentationCardBadge,
  type PresentationCardData,
  type PresentationCardHighlight,
  type PresentationCardMetric,
  type PresentationCardStageCounts,
} from '../src/mcp-app/presentation-card.ts';

export const PRESENTATION_APP_URI = 'ui://work-bundle-gui/presentation' as const;
export const PRESENTATION_APP_MIME_TYPE = 'text/html;profile=mcp-app' as const;
export const PRESENTATION_APP_RESOURCE_META = {
  ui: { prefersBorder: false },
} as const;
export const PRESENTATION_TOOL_META = {
  ui: { resourceUri: PRESENTATION_APP_URI },
} as const;
export const PRESENTATION_PANE_META = {
  ui: { resourceUri: PRESENTATION_APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'WorkBundle' },
      { type: 'global', title: 'WorkBundle' },
    ],
  },
} as const;

const MAX_APP_HTML_BYTES = 2 * 1024 * 1024;
const SECRET_PATTERNS = [
  /wb_session\s*=\s*[^\s;,'"]+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /credentials\.ya?ml/gi,
];

function sanitizeText(value: unknown, maxLength = 240): string | undefined {
  if (typeof value !== 'string') return undefined;
  let text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!text) return undefined;
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, '[REDACTED]');
  }
  if (text.length > maxLength) {
    text = `${text.slice(0, Math.max(0, maxLength - 1))}…`;
  }
  return text;
}

function escapeStyleContent(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function escapeScriptContent(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}

/** Build a self-contained single-file HTML document for the SEP-1865 MCP App iframe. */
export function buildPresentationAppDocument(scriptText: string, stylesText = PRESENTATION_CARD_STYLES): string {
  const safeCss = escapeStyleContent(stylesText);
  const safeJs = escapeScriptContent(scriptText);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>WorkBundle Presentation</title>',
    `<style id="wb-mcp-app-styles">${safeCss}</style>`,
    '</head>',
    '<body>',
    '<main id="wb-mcp-app-root" aria-live="polite"></main>',
    safeJs ? `<script>${safeJs}</script>` : '',
    '</body>',
    '</html>',
  ].filter(Boolean).join('\n');
}

async function safeReadHtml(filePath: string): Promise<string | null> {
  try {
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_APP_HTML_BYTES) return null;
    const fd = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const opened = await fd.stat();
      if (!opened.isFile() || opened.size > MAX_APP_HTML_BYTES || opened.ino !== stat.ino || opened.dev !== stat.dev) {
        return null;
      }
      return await fd.readFile('utf8');
    } finally {
      await fd.close();
    }
  } catch {
    return null;
  }
}

/**
 * Resolve and read the self-contained lib/server/mcp-app-presentation.html asset.
 * Prefers the compiled sibling asset in lib/server/ and falls back cleanly in dev/source runs.
 */
export async function renderPresentationCardHtml(options: { htmlPath?: string } = {}): Promise<string> {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = options.htmlPath
    ? [options.htmlPath]
    : [
        join(here, 'mcp-app-presentation.html'),
        resolve(here, '..', 'lib', 'server', 'mcp-app-presentation.html'),
      ];
  for (const candidate of candidates) {
    const html = await safeReadHtml(candidate);
    if (html !== null) return html;
  }
  return buildPresentationAppDocument('');
}

export interface BuildPresentationCardInput {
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
  delivery?: PresentationDelivery;
  updatedAt?: string;
  empty?: boolean;
}

/** Build a strictly non-secret, bounded PresentationCardData payload for MCP App structuredContent. */
export function buildPresentationCard(input: BuildPresentationCardInput): PresentationCardData {
  const safeUrl = isLoopbackHttpUrl(input.url) ? input.url : undefined;
  const badges = input.badges
    ?.slice(0, 8)
    .map(badge => {
      const label = sanitizeText(badge.label, 48);
      return label ? { label, ...(badge.tone ? { tone: badge.tone } : {}) } : null;
    })
    .filter((item): item is PresentationCardBadge => item !== null);
  const metrics = input.metrics
    ?.slice(0, 8)
    .map(metric => {
      const label = sanitizeText(metric.label, 40);
      const value = typeof metric.value === 'number' && Number.isFinite(metric.value)
        ? metric.value
        : sanitizeText(metric.value, 64);
      return label && value !== undefined ? { label, value } : null;
    })
    .filter((item): item is PresentationCardMetric => item !== null);
  const highlights = input.highlights
    ?.slice(0, 8)
    .map(item => {
      const label = sanitizeText(item.label, 96);
      if (!label) return null;
      const detail = sanitizeText(item.detail, 160);
      const status = sanitizeText(item.status, 32);
      return {
        label,
        ...(detail ? { detail } : {}),
        ...(status ? { status } : {}),
      };
    })
    .filter((item): item is PresentationCardHighlight => item !== null);

  const card: PresentationCardData = {
    title: sanitizeText(input.title, 120) ?? 'WorkBundle Presentation',
  };
  const subtitle = sanitizeText(input.subtitle, 160);
  if (subtitle) card.subtitle = subtitle;
  const workspaceId = sanitizeText(input.workspaceId, 128);
  if (workspaceId) card.workspaceId = workspaceId;
  const workspaceLabel = sanitizeText(input.workspaceLabel, 128);
  if (workspaceLabel) card.workspaceLabel = workspaceLabel;
  const view = sanitizeText(input.view, 48);
  if (view) card.view = view;
  const section = sanitizeText(input.section, 48);
  if (section) card.section = section;
  const lifecycleStage = sanitizeText(input.lifecycleStage, 48);
  if (lifecycleStage) card.lifecycleStage = lifecycleStage;
  const status = sanitizeText(input.status, 48);
  if (status) card.status = status;
  const summary = sanitizeText(input.summary, 280);
  if (summary) card.summary = summary;
  const activePhase = sanitizeText(input.activePhase, 96);
  if (activePhase) card.activePhase = activePhase;
  const activeTask = sanitizeText(input.activeTask, 96);
  if (activeTask) card.activeTask = activeTask;
  if (typeof input.blockingOpenQuestions === 'number' && Number.isFinite(input.blockingOpenQuestions) && input.blockingOpenQuestions >= 0) {
    card.blockingOpenQuestions = Math.floor(input.blockingOpenQuestions);
  }
  if (input.stageCounts && Number.isFinite(input.stageCounts.total)) {
    card.stageCounts = {
      total: Math.max(0, Math.floor(input.stageCounts.total)),
      planned: Math.max(0, Math.floor(input.stageCounts.planned)),
      inProgress: Math.max(0, Math.floor(input.stageCounts.inProgress)),
      completed: Math.max(0, Math.floor(input.stageCounts.completed)),
      blocked: Math.max(0, Math.floor(input.stageCounts.blocked)),
      accepted: Math.max(0, Math.floor(input.stageCounts.accepted)),
    };
  }
  if (badges && badges.length > 0) card.badges = badges;
  if (metrics && metrics.length > 0) card.metrics = metrics;
  if (highlights && highlights.length > 0) card.highlights = highlights;
  if (safeUrl) card.url = safeUrl;
  const deliveryStatus = sanitizeText(input.delivery?.status, 32);
  if (deliveryStatus) card.deliveryStatus = deliveryStatus;
  const deliveryReason = sanitizeText(input.delivery?.reason, 128);
  if (deliveryReason) card.deliveryReason = deliveryReason;
  const updatedAt = sanitizeText(input.updatedAt, 64);
  if (updatedAt) card.updatedAt = updatedAt;
  if (typeof input.empty === 'boolean') card.empty = input.empty;
  return card;
}

const VIEW_TITLES: Record<string, string> = {
  overview: 'Workspace Overview',
  specifications: 'Specification & Plan',
  flows: 'Business & Implementation Flows',
  knowledge: 'Knowledge Base',
  agenda: 'Agenda & Sprints',
  rules: 'Visible Rules',
  credentials: 'Credential Metadata',
  repository: 'Repository Explorer',
};

/** Build a compact non-secret presentation card from an admitted wb_gui_present outcome. */
export function buildPresentationCardFromResult(
  input: PresentationInput,
  result: Observation<PresentationData>,
): PresentationCardData {
  const viewTitle = VIEW_TITLES[input.view] ?? `WorkBundle ${input.view}`;
  const delivery = result.data.delivery;
  const summary =
    delivery.status === 'applied'
      ? 'Presented in connected WorkBundle browser view.'
      : delivery.reason === 'CHANNEL_NOT_OPEN'
        ? 'Dedicated presentation channel ready. Open in Full Browser to auto-connect.'
        : delivery.reason === 'CHANNEL_REVOKED'
          ? 'Presentation channel was disconnected. Open a fresh channel or use Full Browser.'
          : 'Open in Full Browser to inspect the admitted destination.';
  return buildPresentationCard({
    title: viewTitle,
    workspaceId: input.workspaceId,
    view: input.view,
    section: input.section,
    status: delivery.status,
    summary,
    url: result.data.url,
    delivery,
  });
}

/** Register the SEP-1865 MCP App UI resource ui://work-bundle-gui/presentation on an McpServer. */
export function registerPresentationAppResource(
  server: McpServer,
  options: { htmlPath?: string } = {},
): void {
  server.registerResource(
    'work-bundle-gui-presentation',
    PRESENTATION_APP_URI,
    {
      title: 'WorkBundle Presentation',
      description: 'Read-only WorkBundle orchestration presentation card for Antigravity aux_pane and inline rendering.',
      mimeType: PRESENTATION_APP_MIME_TYPE,
      _meta: PRESENTATION_APP_RESOURCE_META,
    },
    async (uri) => {
      const html = await renderPresentationCardHtml(options);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: PRESENTATION_APP_MIME_TYPE,
            text: html,
            _meta: PRESENTATION_APP_RESOURCE_META,
          },
        ],
      };
    },
  );
}
