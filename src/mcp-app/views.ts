/**
 * Pure-DOM stage-aware views for the WorkBundle SEP-1865 MCP App.
 * Zero innerHTML: constructs every element via document.createElement and textContent.
 */

import { renderFlowchartView } from './flowchart.ts';
import type {
  DomDocumentLike,
  DomElementLike,
  HostCapabilities,
} from './presentation-card.ts';
import type {
  ArtifactDetailData,
  AttentionItemSummary,
  FlowGraphData,
  GlobalLifecycleState,
  LifecycleStage,
  ObligationItem,
  OpenQuestionItem,
  PresentationCardData,
  PresentationCardMetric,
  PresentationCardStageCounts,
  PresentationCardTab,
  TimelinePhaseData,
  TimelineTaskData,
} from './types.ts';

export interface PresentationUiState {
  activeTab: PresentationCardTab;
  selectedFlowMode: FlowGraphData['mode'];
  selectedFlowNodeId: string | null;
  flowZoom: number;
  obligationKindFilter: 'all' | ObligationItem['kind'];
  questionBucketFilter: 'all' | 'blocking' | 'open' | 'resolved';
  timelineStatusFilter: 'all' | 'planned' | 'in_progress' | 'completed' | 'blocked' | 'accepted';
  activitySubView: 'summary' | 'agenda' | 'knowledge' | 'repositories';
  queryLoading: boolean;
  queryError: string | null;
}

export interface PresentationViewCallbacks {
  isLoopbackHttpUrl: (url: unknown) => url is string;
  onOpenLink: (url: string) => void;
  onTabChange: (tab: PresentationCardTab) => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onRefresh: () => void;
  onSelectArtifact: (target: {
    recordKey?: string;
    planId?: string | null;
    taskId?: string | null;
    section?: string;
  }) => void;
  onSelectActivitySubView: (category: PresentationUiState['activitySubView']) => void;
  onFilterObligations: (kind: PresentationUiState['obligationKindFilter']) => void;
  onFilterQuestions: (bucket: PresentationUiState['questionBucketFilter']) => void;
  onFilterTimeline: (status: PresentationUiState['timelineStatusFilter']) => void;
  onFlowModeChange: (mode: FlowGraphData['mode']) => void;
  onSelectFlowNode: (nodeId: string) => void;
  onDrillDownFlow: (parentId: string | undefined) => void;
  onFlowZoomChange: (zoom: number) => void;
  onJumpToFlowNode: (nodeId: string) => void;
  onDiscussQuestion: (question: OpenQuestionItem) => void;
}

const PROGRESSION_STAGES: ReadonlyArray<{ stage: LifecycleStage; label: string }> = [
  { stage: 'drafting', label: 'Drafting' },
  { stage: 'settled', label: 'Settled' },
  { stage: 'executing', label: 'Executing' },
  { stage: 'reviewing', label: 'Reviewing' },
  { stage: 'accepted', label: 'Accepted' },
];

const TAB_DEFS: ReadonlyArray<{ id: PresentationCardTab; label: string }> = [
  { id: 'activity', label: 'Activity' },
  { id: 'overview', label: 'Overview & Scope' },
  { id: 'flows', label: 'Flowchart' },
  { id: 'questions', label: 'Open Questions' },
  { id: 'timeline', label: 'Plans & Timeline' },
];

const OBLIGATION_KINDS: ReadonlyArray<{ kind: ObligationItem['kind']; label: string }> = [
  { kind: 'requirement', label: 'Requirements' },
  { kind: 'interface', label: 'Interfaces' },
  { kind: 'constraint', label: 'Constraints' },
  { kind: 'acceptance', label: 'Acceptance' },
  { kind: 'validation', label: 'Validation' },
  { kind: 'other', label: 'Other' },
];

function createTextEl(doc: DomDocumentLike, tag: string, className: string, text: string): DomElementLike {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

function stageTone(stage: string | undefined | null): string {
  switch ((stage ?? '').toLowerCase()) {
    case 'drafting':
      return 'blue';
    case 'settled':
    case 'executing':
    case 'in_progress':
    case 'active':
      return 'cyan';
    case 'reviewing':
    case 'proposed':
    case 'pending':
      return 'amber';
    case 'accepted':
    case 'completed':
    case 'done':
    case 'resolved':
    case 'available':
      return 'green';
    case 'blocked':
    case 'rejected':
    case 'failed':
      return 'red';
    case 'archived':
      return 'purple';
    default:
      return 'muted';
  }
}

function normalizeTaskStatus(status: string | null | undefined, acceptanceStatus?: string): PresentationUiState['timelineStatusFilter'] {
  if ((acceptanceStatus ?? '').toLowerCase() === 'accepted') return 'accepted';
  const s = (status ?? '').toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'in_progress' || s === 'running' || s === 'active') return 'in_progress';
  if (s === 'completed' || s === 'done') return 'completed';
  if (s === 'blocked') return 'blocked';
  if (s === 'accepted') return 'accepted';
  return 'planned';
}

function resolveFlowMode(card: PresentationCardData | null | undefined): FlowGraphData['mode'] {
  const art = card?.artifact;
  if (card?.focusedNodeId) {
    if (art?.businessFlow?.nodes.some(n => n.id === card.focusedNodeId)) return 'business';
    if (art?.implementationFlow?.nodes.some(n => n.id === card.focusedNodeId)) return 'implementation';
    if (art?.stepFlow?.nodes.some(n => n.id === card.focusedNodeId)) return 'steps';
    if (card.semanticFlow?.nodes.some(n => n.id === card.focusedNodeId)) return 'model';
  }
  if (art?.businessFlow && art.businessFlow.nodes.length > 0) return 'business';
  if (art?.implementationFlow && art.implementationFlow.nodes.length > 0) return 'implementation';
  if (art?.stepFlow && art.stepFlow.nodes.length > 0) return 'steps';
  if (card?.semanticFlow && card.semanticFlow.nodes.length > 0) return 'model';
  return 'business';
}

export function createDefaultPresentationUiState(card?: PresentationCardData | null): PresentationUiState {
  return {
    activeTab: card?.initialTab ?? 'activity',
    selectedFlowMode: resolveFlowMode(card),
    selectedFlowNodeId: card?.focusedNodeId ?? null,
    flowZoom: 1,
    obligationKindFilter: 'all',
    questionBucketFilter: 'all',
    timelineStatusFilter: 'all',
    activitySubView: 'summary',
    queryLoading: false,
    queryError: null,
  };
}

export function isHydratedCard(card: PresentationCardData): boolean {
  return Boolean(
    card.globalLifecycle ||
      card.artifact ||
      card.semanticFlow ||
      card.workspaceContext ||
      card.capabilities?.interactiveQueries,
  );
}

/** Legacy compact card renderer preserved for unhydrated flat presentation cards. */
export function renderLegacyFlatCard(
  doc: DomDocumentLike,
  root: DomElementLike,
  data: PresentationCardData,
  lastLinkStatus: string | null,
  isLoopbackHttpUrl: (url: unknown) => url is string,
  onOpenLink?: (url: string) => void,
): void {
  const card = doc.createElement('section');
  card.className = 'wb-card';
  card.setAttribute('data-phase', 'ready');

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
  head.appendChild(badgesRow);
  head.appendChild(createTextEl(doc, 'h2', 'wb-card-title', data.title));

  const subtitleParts = [data.subtitle, data.workspaceLabel ?? data.workspaceId].filter(
    (part): part is string => Boolean(part),
  );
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
      { label: 'Accepted', value: `${data.stageCounts.accepted}/${data.stageCounts.total}` },
      { label: 'In progress', value: data.stageCounts.inProgress },
      { label: 'Blocked', value: data.stageCounts.blocked },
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
    button.addEventListener('click', () => onOpenLink?.(safeUrl));
    actions.appendChild(button);
  }
  if (data.deliveryStatus) {
    const deliveryText = data.deliveryReason
      ? `Delivery: ${data.deliveryStatus} (${data.deliveryReason})`
      : `Delivery: ${data.deliveryStatus}`;
    actions.appendChild(createTextEl(doc, 'span', 'wb-card-muted', deliveryText));
  }
  if (lastLinkStatus) {
    actions.appendChild(createTextEl(doc, 'span', 'wb-card-muted', lastLinkStatus));
  }
  card.appendChild(actions);

  root.replaceChildren(card);
}

function buildStackedBar(doc: DomDocumentLike, counts: PresentationCardStageCounts, labelPrefix?: string): DomElementLike {
  const wrap = doc.createElement('div');
  wrap.className = 'wb-stacked-wrap';
  const bar = doc.createElement('div');
  bar.className = 'wb-stacked-bar';
  bar.setAttribute('role', 'img');
  bar.setAttribute(
    'aria-label',
    `Task counts: ${counts.accepted} accepted, ${counts.completed} completed, ${counts.inProgress} in progress, ${counts.blocked} blocked, ${counts.planned} planned out of ${counts.total}`,
  );

  const total = Math.max(1, counts.total);
  const segs: Array<{ count: number; tone: string }> = [
    { count: counts.accepted, tone: 'green' },
    { count: counts.completed, tone: 'blue' },
    { count: counts.inProgress, tone: 'cyan' },
    { count: counts.blocked, tone: 'red' },
    { count: counts.planned, tone: 'muted' },
  ];
  for (const seg of segs) {
    if (seg.count <= 0) continue;
    const el = doc.createElement('span');
    el.className = `wb-stacked-seg tone-${seg.tone}`;
    const pct = ((seg.count / total) * 100).toFixed(1);
    el.style?.setProperty('width', `${pct}%`);
    bar.appendChild(el);
  }
  wrap.appendChild(bar);
  const caption = labelPrefix
    ? `${labelPrefix} ${counts.accepted}/${counts.total}`
    : `${counts.accepted}/${counts.total} accepted`;
  wrap.appendChild(createTextEl(doc, 'span', 'wb-stacked-caption wb-mono', caption));
  return wrap;
}

function renderGlobalHeader(
  doc: DomDocumentLike,
  card: PresentationCardData,
  uiState: PresentationUiState,
  lastLinkStatus: string | null,
  callbacks: PresentationViewCallbacks,
): DomElementLike | null {
  const gl: GlobalLifecycleState | undefined = card.globalLifecycle;
  const stage = (gl?.stage ?? card.lifecycleStage) as LifecycleStage | undefined;
  const counts = gl?.stageCounts ?? card.stageCounts;

  if (!gl && !stage && !counts) return null;

  const header = doc.createElement('header');
  header.className = 'wb-global-header';
  header.setAttribute('aria-label', 'Global orchestration lifecycle header');

  // Compact sticky strip
  const bar = doc.createElement('div');
  bar.className = 'wb-header-bar';

  const identity = doc.createElement('div');
  identity.className = 'wb-header-identity';

  const activeWsId = gl?.workspaceId ?? card.workspaceId ?? '';
  const workspaces = gl?.workspaces ?? [];
  if (workspaces.length > 0 || activeWsId) {
    const select = doc.createElement('select');
    select.className = 'wb-workspace-select';
    select.setAttribute('aria-label', 'Switch workspace');
    const optionsList =
      workspaces.length > 0
        ? workspaces
        : [{ workspaceId: activeWsId, slug: card.workspaceLabel ?? activeWsId, state: 'available' as const }];

    for (const ws of optionsList) {
      const opt = createTextEl(doc, 'option', '', ws.slug || ws.workspaceId);
      opt.setAttribute('value', ws.workspaceId);
      if (ws.workspaceId === activeWsId) {
        opt.setAttribute('selected', 'selected');
        opt.selected = true;
      }
      if (ws.state === 'unavailable') {
        opt.disabled = true;
      }
      select.appendChild(opt);
    }
    select.value = activeWsId;
    select.addEventListener('change', (ev: unknown) => {
      const targetVal =
        typeof ev === 'object' && ev !== null && 'target' in ev
          ? (ev as { target?: { value?: string } }).target?.value
          : undefined;
      const nextWs = targetVal ?? select.value;
      if (nextWs && nextWs !== activeWsId) {
        callbacks.onSelectWorkspace(nextWs);
      }
    });
    identity.appendChild(select);
  }

  const specTitle = gl?.primarySpecTitle ?? card.artifact?.title ?? card.title;
  if (specTitle) {
    const chip = doc.createElement('span');
    chip.className = 'wb-spec-chip';
    chip.appendChild(createTextEl(doc, 'span', 'wb-spec-chip-title', specTitle));
    if (stage) {
      chip.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(stage)}`, stage));
    }
    identity.appendChild(chip);
  }
  bar.appendChild(identity);

  const actions = doc.createElement('div');
  actions.className = 'wb-header-actions';

  const refreshBtn = createTextEl(
    doc,
    'button',
    'wb-btn',
    uiState.queryLoading ? 'Syncing…' : 'Refresh',
  );
  refreshBtn.setAttribute('type', 'button');
  refreshBtn.setAttribute('aria-label', 'Refresh workspace data');
  if (uiState.queryLoading) refreshBtn.disabled = true;
  refreshBtn.addEventListener('click', () => callbacks.onRefresh());
  actions.appendChild(refreshBtn);

  const fullBrowserCandidate = card.capabilities?.fullBrowserUrl ?? card.url;
  if (fullBrowserCandidate && callbacks.isLoopbackHttpUrl(fullBrowserCandidate)) {
    const safeUrl = fullBrowserCandidate;
    const openBtn = createTextEl(doc, 'button', 'wb-open-link', 'Open in Full Browser');
    openBtn.setAttribute('type', 'button');
    openBtn.setAttribute('data-open-url', safeUrl);
    openBtn.addEventListener('click', () => callbacks.onOpenLink(safeUrl));
    actions.appendChild(openBtn);
  }

  bar.appendChild(actions);
  header.appendChild(bar);

  // Secondary compact meta strip: 7-state Lifecycle Rail + counts + jump pills
  const metaStrip = doc.createElement('div');
  metaStrip.className = 'wb-header-meta-strip';

  if (stage) {
    const rail = doc.createElement('ol');
    rail.className = 'wb-lifecycle-rail';
    rail.setAttribute('aria-label', 'Lifecycle progression');

    const activeIdx = (() => {
      if (stage === 'archived') return PROGRESSION_STAGES.length;
      if (stage === 'blocked') {
        if (counts && (counts.inProgress > 0 || counts.blocked > 0 || counts.completed > 0 || counts.accepted > 0)) {
          return 2; // executing
        }
        return gl?.planId ? 1 : 0;
      }
      const idx = PROGRESSION_STAGES.findIndex(p => p.stage === stage);
      return idx >= 0 ? idx : 0;
    })();

    PROGRESSION_STAGES.forEach((step, idx) => {
      const li = doc.createElement('li');
      let stepState = 'upcoming';
      if (stage === 'archived' || idx < activeIdx) {
        stepState = 'done';
      } else if (stage === 'blocked' && idx === activeIdx) {
        stepState = 'blocked';
      } else if (idx === activeIdx) {
        stepState = 'current';
      }
      li.className = `wb-rail-step is-${stepState}`;
      if (stepState === 'current' || stepState === 'blocked') {
        li.setAttribute('aria-current', 'step');
      }
      const dot = doc.createElement('span');
      dot.className = 'wb-rail-dot';
      dot.setAttribute('aria-hidden', 'true');
      li.appendChild(dot);
      li.appendChild(createTextEl(doc, 'span', '', step.label));
      rail.appendChild(li);
    });

    if (stage === 'archived') {
      const archLi = doc.createElement('li');
      archLi.className = 'wb-rail-step is-current';
      archLi.setAttribute('aria-current', 'step');
      const dot = doc.createElement('span');
      dot.className = 'wb-rail-dot';
      dot.setAttribute('aria-hidden', 'true');
      archLi.appendChild(dot);
      archLi.appendChild(createTextEl(doc, 'span', '', 'Archived'));
      rail.appendChild(archLi);
    }

    metaStrip.appendChild(rail);
  }

  if (counts && counts.total > 0) {
    metaStrip.appendChild(buildStackedBar(doc, counts));
  }

  const signals = doc.createElement('div');
  signals.className = 'wb-header-signals';
  const blockingQ = gl?.blockingOpenQuestions ?? card.blockingOpenQuestions ?? 0;
  if (blockingQ > 0) {
    const qBtn = createTextEl(
      doc,
      'button',
      'wb-jump-pill tone-red wb-num',
      `${blockingQ} blocking question${blockingQ === 1 ? '' : 's'}`,
    );
    qBtn.setAttribute('type', 'button');
    qBtn.addEventListener('click', () => {
      callbacks.onFilterQuestions('blocking');
      callbacks.onTabChange('questions');
    });
    signals.appendChild(qBtn);
  }
  if (gl?.amendmentDivergence === true) {
    signals.appendChild(createTextEl(doc, 'span', 'wb-badge tone-amber', 'Amendment divergence'));
  }
  if (stage === 'blocked') {
    signals.appendChild(createTextEl(doc, 'span', 'wb-badge tone-red', 'Blocked'));
  }
  const activePhase = gl?.activePhaseTitle ?? gl?.activePhaseId ?? card.activePhase;
  if (activePhase) {
    const phasePill = createTextEl(doc, 'button', 'wb-jump-pill', `Phase: ${activePhase}`);
    phasePill.setAttribute('type', 'button');
    phasePill.addEventListener('click', () => callbacks.onTabChange('timeline'));
    signals.appendChild(phasePill);
  }
  const activeTask = gl?.activeTaskTitle ?? gl?.activeTaskId ?? card.activeTask;
  if (activeTask) {
    const taskPill = createTextEl(doc, 'button', 'wb-jump-pill', `Task: ${activeTask}`);
    taskPill.setAttribute('type', 'button');
    taskPill.addEventListener('click', () => callbacks.onTabChange('timeline'));
    signals.appendChild(taskPill);
  }
  if (lastLinkStatus) {
    signals.appendChild(createTextEl(doc, 'span', 'wb-card-muted', lastLinkStatus));
  }

  if (signals.className) {
    // Only attach if any signal children exist; check via known booleans
    if (blockingQ > 0 || gl?.amendmentDivergence === true || stage === 'blocked' || activePhase || activeTask || lastLinkStatus) {
      metaStrip.appendChild(signals);
    }
  }

  header.appendChild(metaStrip);
  return header;
}

function renderActivityPanel(
  doc: DomDocumentLike,
  card: PresentationCardData,
  uiState: PresentationUiState,
  callbacks: PresentationViewCallbacks,
): DomElementLike {
  const inner = doc.createElement('div');
  inner.className = 'wb-tabpanel-inner';

  const gl = card.globalLifecycle;
  const kpis: Array<{ label: string; value: string | number }> = gl
    ? [
        { label: 'In-Flight', value: gl.inFlightCount },
        { label: 'Blocking Qs', value: gl.blockingOpenQuestions },
        { label: 'Blocked Tasks', value: gl.blockedTasksCount },
        { label: 'Reviewing', value: gl.reviewingCount },
        { label: 'Task Plans', value: gl.activeTaskPlansCount },
      ]
    : (card.metrics ?? []).map(m => ({ label: m.label, value: m.value }));

  if (kpis.length > 0) {
    const dl = doc.createElement('dl');
    dl.className = 'wb-kpi-grid';
    for (const kpi of kpis) {
      const box = doc.createElement('div');
      box.className = 'wb-kpi-card';
      box.appendChild(createTextEl(doc, 'dt', '', kpi.label));
      box.appendChild(createTextEl(doc, 'dd', 'wb-num', String(kpi.value)));
      dl.appendChild(box);
    }
    inner.appendChild(dl);
  }

  const split = doc.createElement('div');
  split.className = 'wb-activity-split';

  // In-Flight & Needs-Attention
  const attentionPanel = doc.createElement('section');
  attentionPanel.className = 'wb-panel';
  attentionPanel.setAttribute('aria-label', 'In-flight and needs attention');
  const attHead = doc.createElement('div');
  attHead.className = 'wb-panel-head';
  attHead.appendChild(createTextEl(doc, 'h3', 'wb-section-title', 'In-Flight & Needs Attention'));
  const attItems = gl?.attentionItems ?? [];
  attHead.appendChild(createTextEl(doc, 'span', 'wb-badge tone-cyan wb-num', String(attItems.length)));
  attentionPanel.appendChild(attHead);

  if (attItems.length > 0) {
    const list = doc.createElement('ul');
    list.className = 'wb-list';
    for (const item of attItems) {
      const li = doc.createElement('li');
      const btn = doc.createElement('button');
      btn.className = 'wb-row-btn';
      btn.setAttribute('type', 'button');
      if (item.recordKey) btn.setAttribute('data-record-key', item.recordKey);

      const top = doc.createElement('div');
      top.className = 'wb-row-top';
      top.appendChild(createTextEl(doc, 'span', 'wb-row-title', item.title));
      const badges = doc.createElement('span');
      badges.className = 'wb-chip-row';
      badges.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(item.stage)}`, item.stage));
      if (item.blockingOpenQuestions > 0) {
        badges.appendChild(createTextEl(doc, 'span', 'wb-badge tone-red wb-num', `${item.blockingOpenQuestions} blk`));
      }
      top.appendChild(badges);
      btn.appendChild(top);

      if (item.reason) {
        btn.appendChild(createTextEl(doc, 'p', 'wb-row-detail', item.reason));
      }
      if (item.stageCounts.total > 0) {
        btn.appendChild(
          createTextEl(
            doc,
            'span',
            'wb-card-muted wb-mono',
            `${item.family} · ${item.stageCounts.accepted}/${item.stageCounts.total} accepted`,
          ),
        );
      }

      btn.addEventListener('click', () => {
        callbacks.onSelectArtifact({
          recordKey: item.recordKey,
          planId: item.planId,
          taskId: item.activeTaskId,
        });
      });
      li.appendChild(btn);
      list.appendChild(li);
    }
    attentionPanel.appendChild(list);
  } else {
    attentionPanel.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No in-flight or attention items reported.'));
  }
  split.appendChild(attentionPanel);

  // Recent Outcomes
  const outcomesPanel = doc.createElement('section');
  outcomesPanel.className = 'wb-panel';
  outcomesPanel.setAttribute('aria-label', 'Recent outcomes');
  const outHead = doc.createElement('div');
  outHead.className = 'wb-panel-head';
  outHead.appendChild(createTextEl(doc, 'h3', 'wb-section-title', 'Recent Outcomes'));
  const outcomes = gl?.recentOutcomes ?? [];
  outHead.appendChild(createTextEl(doc, 'span', 'wb-badge tone-muted wb-num', String(outcomes.length)));
  outcomesPanel.appendChild(outHead);

  if (outcomes.length > 0) {
    const list = doc.createElement('ul');
    list.className = 'wb-list';
    for (const outcome of outcomes) {
      const li = doc.createElement('li');
      const row = doc.createElement(outcome.recordKey ? 'button' : 'div');
      row.className = outcome.recordKey ? 'wb-row-btn' : 'wb-item-card';
      if (outcome.recordKey) {
        row.setAttribute('type', 'button');
        row.addEventListener('click', () => {
          callbacks.onSelectArtifact({ recordKey: outcome.recordKey, planId: outcome.planId, taskId: outcome.taskId });
        });
      }
      const top = doc.createElement('div');
      top.className = 'wb-row-top';
      top.appendChild(createTextEl(doc, 'span', 'wb-row-title', outcome.title));
      if (outcome.verdictOrStatus) {
        top.appendChild(
          createTextEl(doc, 'span', `wb-badge tone-${stageTone(outcome.verdictOrStatus)}`, outcome.verdictOrStatus),
        );
      }
      row.appendChild(top);
      const sub = [outcome.family, outcome.recordedAt].filter(Boolean).join(' · ');
      if (sub) {
        row.appendChild(createTextEl(doc, 'span', 'wb-card-muted wb-mono', sub));
      }
      li.appendChild(row);
      list.appendChild(li);
    }
    outcomesPanel.appendChild(list);
  } else {
    outcomesPanel.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No recent outcomes recorded yet.'));
  }
  split.appendChild(outcomesPanel);
  inner.appendChild(split);

  // Lazy-loaded Workspace Context sub-views
  const ctxPanel = doc.createElement('section');
  ctxPanel.className = 'wb-panel';
  ctxPanel.setAttribute('aria-label', 'Workspace context explorer');

  const ctxHead = doc.createElement('div');
  ctxHead.className = 'wb-panel-head';
  ctxHead.appendChild(createTextEl(doc, 'h3', 'wb-section-title', 'Workspace Context'));

  const subNav = doc.createElement('div');
  subNav.className = 'wb-filter-row';
  subNav.setAttribute('role', 'group');
  subNav.setAttribute('aria-label', 'Workspace context categories');

  const categories: Array<{ id: PresentationUiState['activitySubView']; label: string }> = [
    { id: 'summary', label: 'Summary' },
    { id: 'agenda', label: 'Agenda & Sprints' },
    { id: 'knowledge', label: 'Knowledge Notes' },
    { id: 'repositories', label: 'Repositories' },
  ];
  for (const cat of categories) {
    const btn = createTextEl(
      doc,
      'button',
      `wb-filter-pill${uiState.activitySubView === cat.id ? ' is-selected' : ''}`,
      cat.label,
    );
    btn.setAttribute('type', 'button');
    btn.setAttribute('aria-pressed', uiState.activitySubView === cat.id ? 'true' : 'false');
    btn.addEventListener('click', () => callbacks.onSelectActivitySubView(cat.id));
    subNav.appendChild(btn);
  }
  ctxHead.appendChild(subNav);
  ctxPanel.appendChild(ctxHead);

  const wc = card.workspaceContext;
  if (uiState.activitySubView === 'summary') {
    const summaryText =
      card.summary ??
      (wc
        ? `${wc.agendas.length} agendas · ${wc.sprints.length} sprints · ${wc.notes.length} notes · ${wc.repositories.length} repositories`
        : 'Select Agenda & Sprints, Knowledge Notes, or Repositories to inspect workspace context.');
    ctxPanel.appendChild(createTextEl(doc, 'p', 'wb-card-muted', summaryText));
  } else if (!wc) {
    ctxPanel.appendChild(
      createTextEl(
        doc,
        'p',
        'wb-card-muted',
        uiState.queryLoading ? 'Loading workspace context…' : 'Workspace context unavailable.',
      ),
    );
  } else if (uiState.activitySubView === 'agenda') {
    const combined = [
      ...wc.agendas.map(a => ({ ...a, kind: 'Agenda' })),
      ...wc.sprints.map(s => ({ ...s, kind: 'Sprint' })),
    ];
    if (combined.length === 0) {
      ctxPanel.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No agendas or sprints in this workspace.'));
    } else {
      const list = doc.createElement('ul');
      list.className = 'wb-list';
      for (const entry of combined) {
        const li = doc.createElement('li');
        li.className = 'wb-item-card';
        const head = doc.createElement('div');
        head.className = 'wb-item-head';
        head.appendChild(createTextEl(doc, 'span', 'wb-badge tone-cyan', entry.kind));
        head.appendChild(createTextEl(doc, 'strong', '', entry.title));
        if (entry.status) {
          head.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(entry.status)}`, entry.status));
        }
        li.appendChild(head);
        if (entry.goal) li.appendChild(createTextEl(doc, 'p', 'wb-row-detail', entry.goal));
        list.appendChild(li);
      }
      ctxPanel.appendChild(list);
    }
  } else if (uiState.activitySubView === 'knowledge') {
    if (wc.notes.length === 0) {
      ctxPanel.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No durable knowledge notes in this workspace.'));
    } else {
      const list = doc.createElement('ul');
      list.className = 'wb-list';
      for (const note of wc.notes) {
        const li = doc.createElement('li');
        li.className = 'wb-item-card';
        const head = doc.createElement('div');
        head.className = 'wb-item-head';
        head.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', note.id));
        head.appendChild(createTextEl(doc, 'strong', '', note.title));
        if (note.status) {
          head.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(note.status)}`, note.status));
        }
        li.appendChild(head);
        if (note.summary) li.appendChild(createTextEl(doc, 'p', 'wb-row-detail', note.summary));
        if (note.tags.length > 0) {
          const tagsRow = doc.createElement('div');
          tagsRow.className = 'wb-chip-row';
          for (const tag of note.tags.slice(0, 8)) {
            tagsRow.appendChild(createTextEl(doc, 'span', 'wb-chip', tag));
          }
          li.appendChild(tagsRow);
        }
        list.appendChild(li);
      }
      ctxPanel.appendChild(list);
    }
  } else if (uiState.activitySubView === 'repositories') {
    if (wc.repositories.length === 0) {
      ctxPanel.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No repositories registered for this workspace.'));
    } else {
      const list = doc.createElement('ul');
      list.className = 'wb-list';
      for (const repo of wc.repositories) {
        const li = doc.createElement('li');
        li.className = 'wb-item-card';
        const head = doc.createElement('div');
        head.className = 'wb-item-head';
        head.appendChild(createTextEl(doc, 'strong', 'wb-mono', repo.id));
        head.appendChild(
          createTextEl(doc, 'span', `wb-badge tone-${repo.available ? 'green' : 'red'}`, repo.available ? 'available' : 'unavailable'),
        );
        if (repo.branch) head.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', repo.branch));
        if (repo.dirty) head.appendChild(createTextEl(doc, 'span', 'wb-badge tone-amber', 'dirty'));
        li.appendChild(head);
        if (repo.latestCommitSubject) {
          li.appendChild(createTextEl(doc, 'p', 'wb-row-detail', repo.latestCommitSubject));
        }
        if (repo.reason) {
          li.appendChild(createTextEl(doc, 'p', 'wb-row-detail', repo.reason));
        }
        list.appendChild(li);
      }
      ctxPanel.appendChild(list);
    }
  }

  inner.appendChild(ctxPanel);
  return inner;
}

function renderOverviewPanel(
  doc: DomDocumentLike,
  artifact: ArtifactDetailData | undefined,
  uiState: PresentationUiState,
  callbacks: PresentationViewCallbacks,
): DomElementLike {
  const inner = doc.createElement('div');
  inner.className = 'wb-tabpanel-inner';

  if (!artifact) {
    const empty = doc.createElement('div');
    empty.className = 'wb-panel';
    empty.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'Select an artifact in the Activity tab to inspect its purpose, obligations, and decisions.'));
    inner.appendChild(empty);
    return inner;
  }

  // Purpose hero
  const hero = doc.createElement('section');
  hero.className = 'wb-purpose-hero';
  hero.setAttribute('aria-label', 'Artifact purpose and metadata');

  const heroBadges = doc.createElement('div');
  heroBadges.className = 'wb-item-head';
  heroBadges.appendChild(createTextEl(doc, 'span', 'wb-badge tone-cyan', artifact.family));
  heroBadges.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(artifact.lifecycle)}`, artifact.lifecycle));
  if (artifact.status && artifact.status !== artifact.lifecycle) {
    heroBadges.appendChild(createTextEl(doc, 'span', 'wb-badge tone-blue', artifact.status));
  }
  heroBadges.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', artifact.id));
  hero.appendChild(heroBadges);

  hero.appendChild(createTextEl(doc, 'h2', 'wb-card-title', artifact.title));
  if (artifact.purpose) {
    hero.appendChild(createTextEl(doc, 'p', 'wb-purpose-text', artifact.purpose));
  }
  if (artifact.initialUserPurpose && artifact.initialUserPurpose !== artifact.purpose) {
    hero.appendChild(createTextEl(doc, 'p', 'wb-card-muted', `Initial request: ${artifact.initialUserPurpose}`));
  }

  const metaRow = doc.createElement('div');
  metaRow.className = 'wb-chip-row';
  if (artifact.path) metaRow.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', artifact.path));
  for (const repo of artifact.repositoryIds ?? []) {
    metaRow.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', `repo:${repo}`));
  }
  for (const tag of artifact.tags ?? []) {
    metaRow.appendChild(createTextEl(doc, 'span', 'wb-chip', `#${tag}`));
  }
  if (artifact.path || (artifact.repositoryIds?.length ?? 0) > 0 || (artifact.tags?.length ?? 0) > 0) {
    hero.appendChild(metaRow);
  }
  inner.appendChild(hero);

  // Categorized Obligations
  const obligations = artifact.obligations ?? [];
  if (obligations.length > 0) {
    const obPanel = doc.createElement('section');
    obPanel.className = 'wb-panel';
    obPanel.setAttribute('aria-label', 'Categorized obligations');

    const head = doc.createElement('div');
    head.className = 'wb-panel-head';
    head.appendChild(createTextEl(doc, 'h3', 'wb-section-title', 'Obligations & Scope'));
    head.appendChild(createTextEl(doc, 'span', 'wb-badge tone-cyan wb-num', `${obligations.length} declared`));
    obPanel.appendChild(head);

    const filterRow = doc.createElement('div');
    filterRow.className = 'wb-filter-row';
    filterRow.setAttribute('role', 'group');
    filterRow.setAttribute('aria-label', 'Filter obligations by kind');

    const allBtn = createTextEl(
      doc,
      'button',
      `wb-filter-pill${uiState.obligationKindFilter === 'all' ? ' is-selected' : ''}`,
      `All (${obligations.length})`,
    );
    allBtn.setAttribute('type', 'button');
    allBtn.setAttribute('aria-pressed', uiState.obligationKindFilter === 'all' ? 'true' : 'false');
    allBtn.addEventListener('click', () => callbacks.onFilterObligations('all'));
    filterRow.appendChild(allBtn);

    for (const def of OBLIGATION_KINDS) {
      const count = obligations.filter(o => o.kind === def.kind).length;
      if (count === 0) continue;
      const selected = uiState.obligationKindFilter === def.kind;
      const pill = createTextEl(
        doc,
        'button',
        `wb-filter-pill${selected ? ' is-selected' : ''}`,
        `${def.label} (${count})`,
      );
      pill.setAttribute('type', 'button');
      pill.setAttribute('aria-pressed', selected ? 'true' : 'false');
      pill.addEventListener('click', () => callbacks.onFilterObligations(selected ? 'all' : def.kind));
      filterRow.appendChild(pill);
    }
    obPanel.appendChild(filterRow);

    const visible =
      uiState.obligationKindFilter === 'all'
        ? obligations
        : obligations.filter(o => o.kind === uiState.obligationKindFilter);

    const list = doc.createElement('div');
    list.className = 'wb-list';
    for (const ob of visible) {
      const card = doc.createElement('article');
      card.className = 'wb-item-card';
      card.setAttribute('data-obligation-id', ob.id);

      const cardHead = doc.createElement('div');
      cardHead.className = 'wb-item-head';
      cardHead.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', ob.id));
      cardHead.appendChild(createTextEl(doc, 'span', 'wb-badge tone-blue', ob.rawKind ?? ob.kind));
      if (ob.title) cardHead.appendChild(createTextEl(doc, 'strong', '', ob.title));
      if (ob.status) cardHead.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(ob.status)}`, ob.status));
      if (ob.severity) cardHead.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', ob.severity));
      card.appendChild(cardHead);

      card.appendChild(createTextEl(doc, 'p', 'wb-item-body', ob.text));

      if (ob.linkedNodeIds && ob.linkedNodeIds.length > 0) {
        const jumps = doc.createElement('div');
        jumps.className = 'wb-chip-row';
        for (const nodeId of ob.linkedNodeIds) {
          const jBtn = createTextEl(doc, 'button', 'wb-jump-pill wb-mono', `Node: ${nodeId}`);
          jBtn.setAttribute('type', 'button');
          jBtn.addEventListener('click', () => callbacks.onJumpToFlowNode(nodeId));
          jumps.appendChild(jBtn);
        }
        card.appendChild(jumps);
      }
      list.appendChild(card);
    }
    obPanel.appendChild(list);
    inner.appendChild(obPanel);
  }

  // Settled Decisions (native <details>/<summary>, never headings inside <summary>)
  const decisions = artifact.decisions ?? [];
  if (decisions.length > 0) {
    const decPanel = doc.createElement('section');
    decPanel.className = 'wb-panel';
    decPanel.setAttribute('aria-label', 'Settled decisions');
    const head = doc.createElement('div');
    head.className = 'wb-panel-head';
    head.appendChild(createTextEl(doc, 'h3', 'wb-section-title', 'Settled Decisions'));
    head.appendChild(createTextEl(doc, 'span', 'wb-badge tone-blue wb-num', String(decisions.length)));
    decPanel.appendChild(head);

    const list = doc.createElement('div');
    list.className = 'wb-list';
    for (const dec of decisions) {
      const details = doc.createElement('details');
      details.className = 'wb-accordion';
      details.setAttribute('data-decision-id', dec.id);

      const summary = doc.createElement('summary');
      const sumMain = doc.createElement('span');
      sumMain.className = 'wb-accordion-summary-main';
      sumMain.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', dec.id));
      sumMain.appendChild(createTextEl(doc, 'span', '', dec.title));
      summary.appendChild(sumMain);
      details.appendChild(summary);

      const body = doc.createElement('div');
      body.className = 'wb-accordion-body';
      if (dec.rationale) {
        body.appendChild(createTextEl(doc, 'p', 'wb-item-body', dec.rationale));
      }
      if (dec.alternatives && dec.alternatives.length > 0) {
        body.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Alternatives rejected'));
        const altList = doc.createElement('ul');
        altList.className = 'wb-list';
        for (const alt of dec.alternatives) {
          altList.appendChild(createTextEl(doc, 'li', 'wb-card-muted', alt));
        }
        body.appendChild(altList);
      }
      if (dec.obligationIds && dec.obligationIds.length > 0) {
        const chips = doc.createElement('div');
        chips.className = 'wb-chip-row';
        for (const obId of dec.obligationIds) {
          chips.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', obId));
        }
        body.appendChild(chips);
      }
      if (dec.linkedNodeIds && dec.linkedNodeIds.length > 0) {
        const jumps = doc.createElement('div');
        jumps.className = 'wb-chip-row';
        for (const nodeId of dec.linkedNodeIds) {
          const jBtn = createTextEl(doc, 'button', 'wb-jump-pill wb-mono', `Node: ${nodeId}`);
          jBtn.setAttribute('type', 'button');
          jBtn.addEventListener('click', () => callbacks.onJumpToFlowNode(nodeId));
          jumps.appendChild(jBtn);
        }
        body.appendChild(jumps);
      }

      details.appendChild(body);
      list.appendChild(details);
    }
    decPanel.appendChild(list);
    inner.appendChild(decPanel);
  }

  // Lightweight task-plan Goal + Steps + Retained Outcome
  if (artifact.taskPlanGoal || (artifact.taskPlanSteps && artifact.taskPlanSteps.length > 0) || artifact.taskPlanOutcomeSummary) {
    const tpPanel = doc.createElement('section');
    tpPanel.className = 'wb-panel';
    tpPanel.setAttribute('aria-label', 'Task plan summary');
    tpPanel.appendChild(createTextEl(doc, 'h3', 'wb-section-title', 'Task Plan Goal & Steps'));

    if (artifact.taskPlanGoal) {
      const goalBox = doc.createElement('div');
      goalBox.className = 'wb-meta-box';
      goalBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Goal'));
      goalBox.appendChild(createTextEl(doc, 'p', 'wb-item-body', artifact.taskPlanGoal));
      tpPanel.appendChild(goalBox);
    }

    if (artifact.taskPlanSteps && artifact.taskPlanSteps.length > 0) {
      const ol = doc.createElement('ol');
      ol.className = 'wb-list';
      artifact.taskPlanSteps.forEach((step, idx) => {
        const li = doc.createElement('li');
        li.className = 'wb-item-card';
        const row = doc.createElement('div');
        row.className = 'wb-item-head';
        row.appendChild(createTextEl(doc, 'span', 'wb-badge tone-purple wb-mono', `Step ${idx + 1}`));
        row.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', step.id));
        li.appendChild(row);
        li.appendChild(createTextEl(doc, 'p', 'wb-item-body', step.summary));
        if (step.sourceNodeIds && step.sourceNodeIds.length > 0) {
          const jumps = doc.createElement('div');
          jumps.className = 'wb-chip-row';
          for (const nodeId of step.sourceNodeIds) {
            const jBtn = createTextEl(doc, 'button', 'wb-jump-pill wb-mono', `Node: ${nodeId}`);
            jBtn.setAttribute('type', 'button');
            jBtn.addEventListener('click', () => callbacks.onJumpToFlowNode(nodeId));
            jumps.appendChild(jBtn);
          }
          li.appendChild(jumps);
        }
        ol.appendChild(li);
      });
      tpPanel.appendChild(ol);
    }

    if (artifact.taskPlanOutcomeSummary) {
      const outBox = doc.createElement('div');
      outBox.className = 'wb-meta-box';
      outBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Retained Outcome'));
      outBox.appendChild(createTextEl(doc, 'p', 'wb-item-body', artifact.taskPlanOutcomeSummary));
      tpPanel.appendChild(outBox);
    }
    inner.appendChild(tpPanel);
  }

  return inner;
}

function renderQuestionsPanel(
  doc: DomDocumentLike,
  artifact: ArtifactDetailData | undefined,
  uiState: PresentationUiState,
  hostCapabilities: HostCapabilities,
  callbacks: PresentationViewCallbacks,
): DomElementLike {
  const inner = doc.createElement('div');
  inner.className = 'wb-tabpanel-inner';

  const questions = artifact?.openQuestions ?? [];
  if (questions.length === 0) {
    const empty = doc.createElement('div');
    empty.className = 'wb-panel';
    empty.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No open questions recorded for the selected artifact.'));
    inner.appendChild(empty);
    return inner;
  }

  const blockingCount = questions.filter(q => q.bucket === 'blocking').length;
  const openCount = questions.filter(q => q.bucket === 'open').length;
  const resolvedCount = questions.filter(q => q.bucket === 'resolved').length;

  const panel = doc.createElement('section');
  panel.className = 'wb-panel';
  panel.setAttribute('aria-label', 'Open questions triage');

  const head = doc.createElement('div');
  head.className = 'wb-panel-head';
  head.appendChild(createTextEl(doc, 'h3', 'wb-section-title', 'Open Questions'));
  head.appendChild(
    createTextEl(
      doc,
      'span',
      `wb-badge tone-${blockingCount > 0 ? 'red' : 'green'} wb-num`,
      blockingCount > 0 ? `${blockingCount} blocking` : `${questions.length} recorded`,
    ),
  );
  panel.appendChild(head);

  const triage = doc.createElement('div');
  triage.className = 'wb-filter-row';
  triage.setAttribute('role', 'group');
  triage.setAttribute('aria-label', 'Filter questions by bucket');

  const buckets: Array<{ id: PresentationUiState['questionBucketFilter']; label: string; count: number }> = [
    { id: 'all', label: 'All', count: questions.length },
    { id: 'blocking', label: 'Blocking', count: blockingCount },
    { id: 'open', label: 'Open', count: openCount },
    { id: 'resolved', label: 'Resolved', count: resolvedCount },
  ];
  for (const b of buckets) {
    const selected = uiState.questionBucketFilter === b.id;
    const btn = createTextEl(
      doc,
      'button',
      `wb-filter-pill${selected ? ' is-selected' : ''}`,
      `${b.label} (${b.count})`,
    );
    btn.setAttribute('type', 'button');
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    btn.addEventListener('click', () => callbacks.onFilterQuestions(b.id));
    triage.appendChild(btn);
  }
  panel.appendChild(triage);

  const visible =
    uiState.questionBucketFilter === 'all'
      ? questions
      : questions.filter(q => q.bucket === uiState.questionBucketFilter);

  if (visible.length === 0) {
    panel.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No questions match this triage filter.'));
    inner.appendChild(panel);
    return inner;
  }

  const canMessage = Boolean(hostCapabilities.message);
  const list = doc.createElement('div');
  list.className = 'wb-list';

  for (const q of visible) {
    const card = doc.createElement('article');
    card.className = `wb-oq-card is-${q.bucket}`;
    card.setAttribute('data-question-id', q.id);

    const cardHead = doc.createElement('div');
    cardHead.className = 'wb-item-head';
    cardHead.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', q.id));
    const bucketTone = q.bucket === 'blocking' ? 'red' : q.bucket === 'resolved' ? 'green' : 'amber';
    cardHead.appendChild(createTextEl(doc, 'span', `wb-badge tone-${bucketTone}`, q.bucket));
    if (q.status) cardHead.appendChild(createTextEl(doc, 'span', 'wb-chip', q.status));
    if (q.scope) cardHead.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', `Scope: ${q.scope}`));
    if (q.source) cardHead.appendChild(createTextEl(doc, 'span', 'wb-chip', `Source: ${q.source}`));
    card.appendChild(cardHead);

    card.appendChild(createTextEl(doc, 'p', 'wb-item-body', q.prompt));

    if (q.requiredResolution) {
      const callout = doc.createElement('div');
      callout.className = 'wb-oq-callout';
      callout.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Required Resolution'));
      callout.appendChild(createTextEl(doc, 'p', 'wb-item-body', q.requiredResolution));
      card.appendChild(callout);
    }

    if (q.advisedOptions && q.advisedOptions.length > 0) {
      const optList = doc.createElement('ol');
      optList.className = 'wb-oq-options';
      q.advisedOptions.forEach((optText, idx) => {
        const li = doc.createElement('li');
        li.className = 'wb-oq-option';
        const letter = String.fromCharCode(65 + (idx % 26));
        li.appendChild(createTextEl(doc, 'span', 'wb-oq-letter wb-mono', letter));
        li.appendChild(createTextEl(doc, 'span', '', optText));
        optList.appendChild(li);
      });
      card.appendChild(optList);
    }

    if (q.resolution) {
      const resBox = doc.createElement('div');
      resBox.className = 'wb-meta-box';
      resBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Recorded Resolution'));
      resBox.appendChild(createTextEl(doc, 'p', 'wb-item-body', q.resolution));
      card.appendChild(resBox);
    }

    const actions = doc.createElement('div');
    actions.className = 'wb-chip-row';
    for (const nodeId of q.linkedNodeIds ?? []) {
      const jump = createTextEl(doc, 'button', 'wb-jump-pill wb-mono', `Node: ${nodeId}`);
      jump.setAttribute('type', 'button');
      jump.addEventListener('click', () => callbacks.onJumpToFlowNode(nodeId));
      actions.appendChild(jump);
    }
    if (canMessage) {
      const discussBtn = createTextEl(doc, 'button', 'wb-btn wb-btn-primary', 'Discuss in Chat');
      discussBtn.setAttribute('type', 'button');
      discussBtn.setAttribute('data-discuss-question', q.id);
      discussBtn.addEventListener('click', () => callbacks.onDiscussQuestion(q));
      actions.appendChild(discussBtn);
    }
    if ((q.linkedNodeIds?.length ?? 0) > 0 || canMessage) {
      card.appendChild(actions);
    }

    list.appendChild(card);
  }

  panel.appendChild(list);
  inner.appendChild(panel);
  return inner;
}

function renderTaskDetailsCard(doc: DomDocumentLike, task: TimelineTaskData): DomElementLike {
  const details = doc.createElement('details');
  details.className = 'wb-accordion';
  details.setAttribute('data-task-id', task.id);

  // IMPORTANT: never put heading tags (h1..h6) inside <summary>
  const summary = doc.createElement('summary');
  const sumMain = doc.createElement('span');
  sumMain.className = 'wb-accordion-summary-main';
  sumMain.appendChild(createTextEl(doc, 'span', '', task.title));
  sumMain.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', task.id));
  if (task.status) {
    sumMain.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(task.status)}`, task.status));
  }
  if (task.acceptanceStatus && task.acceptanceStatus !== task.status) {
    sumMain.appendChild(
      createTextEl(doc, 'span', `wb-badge tone-${stageTone(task.acceptanceStatus)}`, task.acceptanceStatus),
    );
  }
  if (task.elapsedLabel) {
    sumMain.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', task.elapsedLabel));
  }
  summary.appendChild(sumMain);
  details.appendChild(summary);

  const body = doc.createElement('div');
  body.className = 'wb-accordion-body';

  if (task.objective) {
    const box = doc.createElement('div');
    box.className = 'wb-meta-box';
    box.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Objective'));
    box.appendChild(createTextEl(doc, 'p', 'wb-item-body', task.objective));
    body.appendChild(box);
  }

  if (task.steps && task.steps.length > 0) {
    const box = doc.createElement('div');
    box.className = 'wb-meta-box';
    box.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Steps'));
    const ol = doc.createElement('ol');
    ol.className = 'wb-list';
    for (const step of task.steps) {
      ol.appendChild(createTextEl(doc, 'li', 'wb-card-muted', step));
    }
    box.appendChild(ol);
    body.appendChild(box);
  }

  const metaGrid = doc.createElement('div');
  metaGrid.className = 'wb-task-meta-grid';

  if (task.dependsOn && task.dependsOn.length > 0) {
    const depBox = doc.createElement('div');
    depBox.className = 'wb-meta-box';
    depBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Dependencies'));
    const row = doc.createElement('div');
    row.className = 'wb-chip-row';
    for (const dep of task.dependsOn) {
      row.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', dep));
    }
    depBox.appendChild(row);
    metaGrid.appendChild(depBox);
  }

  if (task.bindingSummary || task.elapsedLabel) {
    const bindBox = doc.createElement('div');
    bindBox.className = 'wb-meta-box';
    bindBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Execution & Timing'));
    if (task.bindingSummary) bindBox.appendChild(createTextEl(doc, 'span', 'wb-card-muted', task.bindingSummary));
    if (task.elapsedLabel) bindBox.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', task.elapsedLabel));
    metaGrid.appendChild(bindBox);
  }

  if (task.targetFiles && task.targetFiles.length > 0) {
    const filesBox = doc.createElement('div');
    filesBox.className = 'wb-meta-box';
    filesBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Target Files'));
    const row = doc.createElement('div');
    row.className = 'wb-chip-row';
    for (const f of task.targetFiles) {
      row.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', f));
    }
    filesBox.appendChild(row);
    metaGrid.appendChild(filesBox);
  }

  if (task.sourceFiles && task.sourceFiles.length > 0) {
    const srcBox = doc.createElement('div');
    srcBox.className = 'wb-meta-box';
    srcBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Source Files'));
    const row = doc.createElement('div');
    row.className = 'wb-chip-row';
    for (const f of task.sourceFiles) {
      row.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', f));
    }
    srcBox.appendChild(row);
    metaGrid.appendChild(srcBox);
  }

  if (
    (task.dependsOn?.length ?? 0) > 0 ||
    task.bindingSummary ||
    task.elapsedLabel ||
    (task.targetFiles?.length ?? 0) > 0 ||
    (task.sourceFiles?.length ?? 0) > 0
  ) {
    body.appendChild(metaGrid);
  }

  if (task.validationSummary && task.validationSummary.length > 0) {
    const valBox = doc.createElement('div');
    valBox.className = 'wb-meta-box';
    valBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Validation'));
    const ul = doc.createElement('ul');
    ul.className = 'wb-list';
    for (const v of task.validationSummary) {
      ul.appendChild(createTextEl(doc, 'li', 'wb-card-muted', v));
    }
    valBox.appendChild(ul);
    body.appendChild(valBox);
  }

  if (task.reviewVerdict || task.reviewSummary || task.acceptedAt) {
    const revBox = doc.createElement('div');
    revBox.className = 'wb-meta-box';
    revBox.appendChild(createTextEl(doc, 'span', 'wb-meta-label', 'Review & Acceptance'));
    const row = doc.createElement('div');
    row.className = 'wb-chip-row';
    if (task.reviewVerdict) {
      row.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(task.reviewVerdict)}`, task.reviewVerdict));
    }
    if (task.acceptedAt) {
      row.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', `Accepted: ${task.acceptedAt}`));
    }
    revBox.appendChild(row);
    if (task.reviewSummary) {
      revBox.appendChild(createTextEl(doc, 'p', 'wb-item-body', task.reviewSummary));
    }
    body.appendChild(revBox);
  }

  details.appendChild(body);
  return details;
}

function renderTimelinePanel(
  doc: DomDocumentLike,
  artifact: ArtifactDetailData | undefined,
  uiState: PresentationUiState,
  callbacks: PresentationViewCallbacks,
): DomElementLike {
  const inner = doc.createElement('div');
  inner.className = 'wb-tabpanel-inner';

  const timelines = artifact?.timelines ?? [];
  if (timelines.length === 0) {
    const empty = doc.createElement('div');
    empty.className = 'wb-panel';
    empty.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No implementation plans or phase timelines recorded for this artifact.'));
    inner.appendChild(empty);
    return inner;
  }

  const allTasks = timelines.flatMap(p => p.phases.flatMap(ph => ph.tasks));
  const filterDefs: Array<{ id: PresentationUiState['timelineStatusFilter']; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'planned', label: 'Planned' },
    { id: 'in_progress', label: 'In Progress' },
    { id: 'completed', label: 'Completed' },
    { id: 'blocked', label: 'Blocked' },
    { id: 'accepted', label: 'Accepted' },
  ];

  const filterBar = doc.createElement('div');
  filterBar.className = 'wb-filter-row';
  filterBar.setAttribute('role', 'group');
  filterBar.setAttribute('aria-label', 'Filter timeline tasks by status');

  for (const f of filterDefs) {
    const count =
      f.id === 'all'
        ? allTasks.length
        : allTasks.filter(t => normalizeTaskStatus(t.status, t.acceptanceStatus) === f.id).length;
    const selected = uiState.timelineStatusFilter === f.id;
    const btn = createTextEl(
      doc,
      'button',
      `wb-filter-pill${selected ? ' is-selected' : ''}`,
      `${f.label} (${count})`,
    );
    btn.setAttribute('type', 'button');
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    btn.addEventListener('click', () => callbacks.onFilterTimeline(f.id));
    filterBar.appendChild(btn);
  }
  inner.appendChild(filterBar);

  for (const plan of timelines) {
    const planPanel = doc.createElement('section');
    planPanel.className = 'wb-panel';
    planPanel.setAttribute('aria-label', plan.title);

    const pHead = doc.createElement('div');
    pHead.className = 'wb-panel-head';
    pHead.appendChild(createTextEl(doc, 'h3', 'wb-section-title', plan.title));
    const pBadges = doc.createElement('div');
    pBadges.className = 'wb-chip-row';
    pBadges.appendChild(createTextEl(doc, 'span', 'wb-chip wb-mono', plan.id));
    if (plan.status) {
      pBadges.appendChild(createTextEl(doc, 'span', `wb-badge tone-${stageTone(plan.status)}`, plan.status));
    }
    pHead.appendChild(pBadges);
    planPanel.appendChild(pHead);

    if (plan.stageCounts && plan.stageCounts.total > 0) {
      planPanel.appendChild(buildStackedBar(doc, plan.stageCounts, 'Plan progress'));
    }

    const sortedPhases = [...plan.phases].sort((a, b) => a.order - b.order);
    for (const phase of sortedPhases) {
      const lane = doc.createElement('section');
      const tone = stageTone(phase.status);
      lane.className = `wb-phase-lane tone-${tone}`;
      lane.setAttribute('aria-label', phase.title);

      const laneHead = doc.createElement('div');
      laneHead.className = 'wb-panel-head';
      const laneTitle = doc.createElement('div');
      laneTitle.className = 'wb-item-head';
      laneTitle.appendChild(createTextEl(doc, 'span', 'wb-badge tone-cyan wb-mono', `P${phase.order + 1}`));
      laneTitle.appendChild(createTextEl(doc, 'h4', 'wb-section-title', phase.title));
      if (phase.status) {
        laneTitle.appendChild(createTextEl(doc, 'span', `wb-badge tone-${tone}`, phase.status));
      }
      laneHead.appendChild(laneTitle);

      lane.appendChild(laneHead);

      if (phase.stageCounts && phase.stageCounts.total > 0) {
        lane.appendChild(buildStackedBar(doc, phase.stageCounts));
      }

      const sortedTasks = [...phase.tasks].sort((a, b) => a.order - b.order);
      const visibleTasks =
        uiState.timelineStatusFilter === 'all'
          ? sortedTasks
          : sortedTasks.filter(t => normalizeTaskStatus(t.status, t.acceptanceStatus) === uiState.timelineStatusFilter);

      if (visibleTasks.length === 0) {
        lane.appendChild(createTextEl(doc, 'p', 'wb-card-muted', 'No tasks match the active filter in this phase.'));
      } else {
        const taskList = doc.createElement('div');
        taskList.className = 'wb-list';
        for (const task of visibleTasks) {
          taskList.appendChild(renderTaskDetailsCard(doc, task));
        }
        lane.appendChild(taskList);
      }

      planPanel.appendChild(lane);
    }

    inner.appendChild(planPanel);
  }

  return inner;
}

function renderFlowsPanel(
  doc: DomDocumentLike,
  card: PresentationCardData,
  uiState: PresentationUiState,
  callbacks: PresentationViewCallbacks,
): DomElementLike {
  const art = card.artifact;
  const availableModes: Array<{ mode: FlowGraphData['mode']; label: string; count?: number; available: boolean }> = [
    {
      mode: 'business',
      label: 'Business Flow',
      count: art?.businessFlow?.nodes.length,
      available: Boolean(art?.businessFlow && art.businessFlow.nodes.length > 0),
    },
    {
      mode: 'implementation',
      label: 'Implementation Flow',
      count: art?.implementationFlow?.nodes.length,
      available: Boolean(art?.implementationFlow && art.implementationFlow.nodes.length > 0),
    },
    {
      mode: 'steps',
      label: 'Task-Plan Steps',
      count: art?.stepFlow?.nodes.length,
      available: Boolean(art?.stepFlow && art.stepFlow.nodes.length > 0),
    },
    {
      mode: 'model',
      label: 'Workspace Semantic Model',
      count: card.semanticFlow?.nodes.length,
      available: Boolean(card.semanticFlow || card.capabilities?.interactiveQueries || card.workspaceId || card.globalLifecycle?.workspaceId),
    },
  ];

  const getGraphForMode = (mode: FlowGraphData['mode']): FlowGraphData | null => {
    if (mode === 'business') return art?.businessFlow ?? null;
    if (mode === 'implementation') return art?.implementationFlow ?? null;
    if (mode === 'steps') return art?.stepFlow ?? null;
    return card.semanticFlow ?? null;
  };

  let activeMode = uiState.selectedFlowMode;
  let graph = getGraphForMode(activeMode);
  if (!graph && activeMode !== 'model') {
    const fallback = availableModes.find(m => m.available);
    if (fallback) {
      activeMode = fallback.mode;
      graph = getGraphForMode(activeMode);
    }
  }

  const container = doc.createElement('div');
  renderFlowchartView(doc, container, {
    mode: activeMode,
    availableModes,
    graph,
    artifact: art,
    selectedNodeId: uiState.selectedFlowNodeId,
    zoom: uiState.flowZoom,
    loading: uiState.queryLoading,
    onModeChange: callbacks.onFlowModeChange,
    onSelectNode: callbacks.onSelectFlowNode,
    onDrillDown: callbacks.onDrillDownFlow,
    onZoomChange: callbacks.onFlowZoomChange,
    onJumpToSection: (tab, focusId) => {
      if (tab === 'questions' && focusId) {
        callbacks.onFilterQuestions('all');
      }
      callbacks.onTabChange(tab);
    },
  });

  // Extract rendered wrapper cleanly inside panel container
  return container;
}

/** Render the full stage-aware WorkBundle MCP App shell. */
export function renderHydratedApp(
  doc: DomDocumentLike,
  root: DomElementLike,
  card: PresentationCardData,
  uiState: PresentationUiState,
  hostCapabilities: HostCapabilities,
  lastLinkStatus: string | null,
  callbacks: PresentationViewCallbacks,
): void {
  const shell = doc.createElement('div');
  shell.className = 'wb-app-shell';
  shell.setAttribute('data-active-tab', uiState.activeTab);

  const header = renderGlobalHeader(doc, card, uiState, lastLinkStatus, callbacks);
  if (header) {
    shell.appendChild(header);
  }

  if (uiState.queryError) {
    shell.appendChild(createTextEl(doc, 'div', 'wb-error-banner', uiState.queryError));
  }

  const tabsRoot = doc.createElement('div');
  tabsRoot.className = 'wb-tabs-root';

  const tablist = doc.createElement('div');
  tablist.className = 'wb-tablist';
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', 'WorkBundle presentation sections');

  const questionCount = card.artifact?.openQuestions?.length ?? 0;
  const blockingQuestions =
    card.globalLifecycle?.blockingOpenQuestions ??
    card.blockingOpenQuestions ??
    (card.artifact?.openQuestions?.filter(q => q.bucket === 'blocking').length ?? 0);
  const timelineTaskCount = (card.artifact?.timelines ?? []).reduce(
    (sum, p) => sum + p.phases.reduce((ps, ph) => ps + ph.tasks.length, 0),
    0,
  );

  const tabButtons: DomElementLike[] = [];
  TAB_DEFS.forEach((def, idx) => {
    const isSelected = uiState.activeTab === def.id;
    const btn = doc.createElement('button');
    btn.className = 'wb-tab';
    btn.id = `wb-tab-${def.id}`;
    btn.setAttribute('id', `wb-tab-${def.id}`);
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    btn.setAttribute('tabindex', isSelected ? '0' : '-1');
    btn.tabIndex = isSelected ? 0 : -1;

    btn.appendChild(createTextEl(doc, 'span', '', def.label));
    if (def.id === 'questions' && (questionCount > 0 || blockingQuestions > 0)) {
      btn.appendChild(
        createTextEl(
          doc,
          'span',
          `wb-tab-count wb-num${blockingQuestions > 0 ? ' is-danger' : ''}`,
          String(blockingQuestions > 0 ? blockingQuestions : questionCount),
        ),
      );
    } else if (def.id === 'timeline' && timelineTaskCount > 0) {
      btn.appendChild(createTextEl(doc, 'span', 'wb-tab-count wb-num', String(timelineTaskCount)));
    }

    btn.addEventListener('click', () => {
      callbacks.onTabChange(def.id);
    });
    btn.addEventListener('keydown', (event: unknown) => {
      if (typeof event !== 'object' || event === null) return;
      const ev = event as { key?: string; preventDefault?: () => void };
      let nextIdx = -1;
      if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_DEFS.length;
      else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_DEFS.length) % TAB_DEFS.length;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = TAB_DEFS.length - 1;
      if (nextIdx < 0) return;
      ev.preventDefault?.();
      const targetTab = TAB_DEFS[nextIdx]!;
      tabButtons[nextIdx]?.focus?.();
      callbacks.onTabChange(targetTab.id);
    });

    tabButtons.push(btn);
    tablist.appendChild(btn);
  });
  tabsRoot.appendChild(tablist);

  const panelsGrid = doc.createElement('div');
  panelsGrid.className = 'wb-tabs-panels';

  for (const def of TAB_DEFS) {
    const isActive = uiState.activeTab === def.id;
    const panel = doc.createElement('div');
    panel.id = `wb-panel-${def.id}`;
    panel.setAttribute('id', `wb-panel-${def.id}`);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `wb-tab-${def.id}`);

    if (isActive) {
      panel.removeAttribute?.('hidden');
      panel.hidden = false;
      panel.setAttribute('tabindex', '0');
    } else {
      panel.setAttribute('hidden', 'until-found');
      panel.hidden = 'until-found';
      panel.removeAttribute?.('tabindex');
    }

    panel.addEventListener('beforematch', () => {
      callbacks.onTabChange(def.id);
    });

    let content: DomElementLike;
    if (def.id === 'activity') {
      content = renderActivityPanel(doc, card, uiState, callbacks);
    } else if (def.id === 'overview') {
      content = renderOverviewPanel(doc, card.artifact, uiState, callbacks);
    } else if (def.id === 'flows') {
      content = renderFlowsPanel(doc, card, uiState, callbacks);
    } else if (def.id === 'questions') {
      content = renderQuestionsPanel(doc, card.artifact, uiState, hostCapabilities, callbacks);
    } else {
      content = renderTimelinePanel(doc, card.artifact, uiState, callbacks);
    }
    panel.appendChild(content);
    panelsGrid.appendChild(panel);
  }

  tabsRoot.appendChild(panelsGrid);
  shell.appendChild(tabsRoot);
  root.replaceChildren(shell);
}
