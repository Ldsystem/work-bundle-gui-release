import {useState} from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Compass,
  FileText,
  HelpCircle,
  Layers,
  ListChecks,
  MinusCircle,
  Network,
  Plug,
  Scale,
  ShieldAlert,
  Target,
} from 'lucide-react';
import {isFlowAdvisedOptionObject} from '../../../shared/semantic-flows.ts';
import {
  OPTION_TENDENCY_META,
  isQuestionResolved,
  type NodeLinkSummary,
  type SpecAttributeIndex,
} from '../../specFlowModel.ts';
import {StructuredValue, formatFieldLabel} from '../StructuredYamlView.tsx';
import {statusTone} from '../dashboard/display.ts';
import {Badge, Chip, type Tone} from '../viz/Badge.tsx';
import {CopyButton} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asText(value: unknown): string | null {
  if (typeof value === 'string') {
    const t = value.trim();
    return t.length > 0 ? t : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

type ObligationCategory = 'requirement' | 'interface' | 'constraint' | 'acceptance' | 'validation' | 'other';

function normalizeObligationKind(raw: unknown): ObligationCategory {
  const k = (asText(raw) ?? 'requirement').toLowerCase();
  if (k.includes('interface')) return 'interface';
  if (k.includes('constraint')) return 'constraint';
  if (k.includes('accept')) return 'acceptance';
  if (k.includes('valid')) return 'validation';
  if (k.includes('req')) return 'requirement';
  return 'other';
}

function obligationKindTone(kind: ObligationCategory): Tone {
  switch (kind) {
    case 'interface':
      return 'purple';
    case 'constraint':
      return 'amber';
    case 'acceptance':
      return 'green';
    case 'validation':
      return 'cyan';
    case 'requirement':
      return 'blue';
    default:
      return 'muted';
  }
}

function obligationStageTitle(kind: ObligationCategory): string {
  switch (kind) {
    case 'requirement':
      return 'Requirements';
    case 'interface':
      return 'Interfaces & Contracts';
    case 'constraint':
      return 'Constraints & Guardrails';
    case 'acceptance':
      return 'Acceptance Criteria';
    case 'validation':
      return 'Validation';
    default:
      return 'Other Obligations';
  }
}

function obligationKindIcon(kind: ObligationCategory) {
  switch (kind) {
    case 'interface':
      return Plug;
    case 'constraint':
      return ShieldAlert;
    case 'acceptance':
      return CheckCircle2;
    case 'validation':
      return ListChecks;
    default:
      return CheckSquare;
  }
}

function parseBreakdownEntry(raw: string): {code: string | null; heading: string | null; body: string} {
  const trimmed = raw.trim();
  const idMatch = /^([A-Z][A-Z0-9]*-\d+)\s+(.*)$/s.exec(trimmed);
  if (idMatch) {
    const code = idMatch[1]!;
    let rest = idMatch[2]!.trim();
    if (rest.startsWith('(')) {
      let depth = 0;
      let closeIdx = -1;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '(') depth += 1;
        else if (rest[i] === ')') {
          depth -= 1;
          if (depth === 0) {
            closeIdx = i;
            break;
          }
        }
      }
      if (closeIdx > 0) {
        const heading = rest.slice(1, closeIdx).trim();
        const after = rest.slice(closeIdx + 1).replace(/^\s*[:—-]\s*/, '').trim();
        return {code, heading: heading || null, body: after || trimmed};
      }
    }
    const colonIdx = rest.search(/\s*[:—]\s*/);
    if (colonIdx >= 0) {
      const sepMatch = /^(.+?)\s*[:—]\s*(.+)$/s.exec(rest);
      if (sepMatch) {
        const first = sepMatch[1]!.trim();
        const body = sepMatch[2]!.trim();
        if (first.length <= 90) {
          return {code, heading: first, body};
        }
      }
    }
    rest = rest.replace(/^[:—-]\s*/, '').trim();
    return {code, heading: null, body: rest || trimmed};
  }
  const simpleMatch = /^([A-Z][A-Z0-9]*-\d+)\s*[:—-]\s*(.+)$/s.exec(trimmed);
  if (simpleMatch) {
    return {code: simpleMatch[1]!, heading: null, body: simpleMatch[2]!.trim()};
  }
  return {code: null, heading: null, body: trimmed};
}

const OBLIGATION_CONSUMED_KEYS = new Set([
  'id',
  'kind',
  'type',
  'title',
  'status',
  'severity',
  'statement',
  'text',
  'semantic',
  'summary',
  'description',
  'requirement',
]);

const OBLIGATION_CATEGORY_ORDER: readonly ObligationCategory[] = [
  'requirement',
  'interface',
  'constraint',
  'acceptance',
  'validation',
  'other',
];

export interface RequirementsTabViewProps {
  obligations: Array<Record<string, unknown>>;
  requirementBreakdown?: unknown;
  completionCriteria?: unknown;
  decisions: Array<Record<string, unknown>>;
  specIndex: SpecAttributeIndex | null;
  onOpenFlowNode: (nodeId: string, view: 'business' | 'implementation') => void;
}

/** Layered visual view for Requirements: category stage cards, parsed breakdown, criteria, and settled decisions. */
export function RequirementsTabView({
  obligations,
  requirementBreakdown,
  completionCriteria,
  decisions,
  specIndex,
  onOpenFlowNode,
}: RequirementsTabViewProps) {
  const [kindFilter, setKindFilter] = useState<'all' | ObligationCategory>('all');

  const kindCounts = new Map<ObligationCategory, number>();
  let flowLinkedCount = 0;
  for (const item of obligations) {
    const cat = normalizeObligationKind(item.kind ?? item.type);
    kindCounts.set(cat, (kindCounts.get(cat) ?? 0) + 1);
    const id = asText(item.id);
    if (id && (specIndex?.nodeIdsByObligationId.get(id)?.length ?? 0) > 0) {
      flowLinkedCount += 1;
    }
  }

  const visibleObligations =
    kindFilter === 'all'
      ? obligations
      : obligations.filter(item => normalizeObligationKind(item.kind ?? item.type) === kindFilter);

  const grouped = new Map<ObligationCategory, Array<{item: Record<string, unknown>; index: number}>>();
  visibleObligations.forEach((item, idx) => {
    const cat = normalizeObligationKind(item.kind ?? item.type);
    const list = grouped.get(cat) ?? [];
    list.push({item, index: idx});
    grouped.set(cat, list);
  });

  const breakdownItems = Array.isArray(requirementBreakdown) ? requirementBreakdown : null;
  const criteriaItems = Array.isArray(completionCriteria)
    ? completionCriteria
    : completionCriteria !== undefined
      ? [completionCriteria]
      : [];

  return (
    <>
      <HudPanel
        id="spec-obligations"
        title="Obligations & requirements"
        icon={ListChecks}
        aside={
          <div className="spec-panel-aside-badges">
            <Badge tone="cyan">{obligations.length} declared</Badge>
            {flowLinkedCount > 0 && <Chip mono>{flowLinkedCount} flow-linked</Chip>}
          </div>
        }
      >
        {obligations.length > 0 ? (
          <div className="req-tab-body">
            <div className="sv-ribbon">
              <div className="sv-ribbon-left">
                <Badge tone="blue" dot>
                  <ListChecks size={12} aria-hidden="true" />
                  <span>{visibleObligations.length} shown</span>
                </Badge>
                {decisions.length > 0 && <Chip mono>{decisions.length} decisions</Chip>}
              </div>
              <div className="spec-kpi-bar" role="group" aria-label="Filter obligations by kind">
                <button
                  type="button"
                  className={`spec-filter-pill${kindFilter === 'all' ? ' is-selected' : ''}`}
                  aria-pressed={kindFilter === 'all'}
                  onClick={() => setKindFilter('all')}
                >
                  <span>All</span>
                  <span className="mono">{obligations.length}</span>
                </button>
                {OBLIGATION_CATEGORY_ORDER.filter(cat => (kindCounts.get(cat) ?? 0) > 0).map(cat => {
                  const tone = obligationKindTone(cat);
                  const count = kindCounts.get(cat) ?? 0;
                  return (
                    <button
                      key={cat}
                      type="button"
                      className={`spec-filter-pill tone-${tone}${kindFilter === cat ? ' is-selected' : ''}`}
                      aria-pressed={kindFilter === cat}
                      onClick={() => setKindFilter(kindFilter === cat ? 'all' : cat)}
                    >
                      <i className="dot" aria-hidden="true" />
                      <span>{obligationStageTitle(cat)}</span>
                      <span className="mono">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="sv-groups-stack">
              {OBLIGATION_CATEGORY_ORDER.filter(cat => (grouped.get(cat)?.length ?? 0) > 0).map(cat => {
                const entries = grouped.get(cat)!;
                const tone = obligationKindTone(cat);
                const CatIcon = obligationKindIcon(cat);
                return (
                  <section
                    key={cat}
                    className={`sv-stage-card is-${tone}`}
                    aria-label={obligationStageTitle(cat)}
                  >
                    <header className="sv-stage-head">
                      <span className="sv-stage-title-group">
                        <span className={`sv-stage-icon is-${tone}`} aria-hidden="true">
                          <CatIcon size={14} />
                        </span>
                        <h5 className="sv-stage-title">{obligationStageTitle(cat)}</h5>
                      </span>
                      <Badge tone={tone}>{entries.length}</Badge>
                    </header>

                    <div className="req-cards-stack">
                      {entries.map(({item, index}) => {
                        const id = asText(item.id) ?? `REQ-${index + 1}`;
                        const rawKind = asText(item.kind ?? item.type) ?? cat;
                        const normKind = normalizeObligationKind(rawKind);
                        const titleVal = asText(item.title);
                        const statusVal = asText(item.status);
                        const severityVal = asText(item.severity);
                        const statement =
                          asText(item.statement) ??
                          asText(item.text) ??
                          asText(item.semantic) ??
                          asText(item.summary) ??
                          asText(item.description) ??
                          asText(item.requirement);
                        const extraEntries = Object.entries(item).filter(
                          ([k, v]) => !k.startsWith('__') && !OBLIGATION_CONSUMED_KEYS.has(k) && v !== undefined,
                        );
                        const linkedNodes = specIndex?.nodeIdsByObligationId.get(id) ?? [];

                        return (
                          <article key={id + index} className={`req-card kind-${normKind}`} data-obligation-id={id}>
                            <span className={`sv-id-pill is-${tone} mono`}>{id}</span>
                            <div className="req-card-body">
                              {(titleVal || statusVal || severityVal || rawKind !== cat || item.id !== undefined) && (
                                <header className="req-card-head">
                                  {titleVal && <strong className="req-card-title">{titleVal}</strong>}
                                  {statusVal && (
                                    <Badge tone={statusTone(statusVal)} dot>
                                      {statusVal}
                                    </Badge>
                                  )}
                                  {severityVal && <Chip mono>{severityVal}</Chip>}
                                  {rawKind.toLowerCase() !== cat && <Badge tone={tone}>{rawKind}</Badge>}
                                  <CopyButton value={id} label={`Copy obligation ${id}`} />
                                </header>
                              )}

                              {statement && <p className="req-card-statement">{statement}</p>}

                              {extraEntries.length > 0 && (
                                <div className="req-extra-fields">
                                  {extraEntries.map(([k, v]) => (
                                    <div key={k} className="structured-subblock" data-field-key={k}>
                                      <span className="structured-tile-label">{formatFieldLabel(k)}</span>
                                      <StructuredValue value={v} fieldKey={k} depth={1} ancestors={[item]} />
                                    </div>
                                  ))}
                                </div>
                              )}

                              {linkedNodes.length > 0 && (
                                <div className="req-inline-nodes">
                                  <span className="req-inline-nodes-label">
                                    <Network size={13} aria-hidden="true" />
                                    <span>Flowchart node attachments ({linkedNodes.length})</span>
                                  </span>
                                  <div className="flow-cross-links">
                                    {linkedNodes.map(n => (
                                      <button key={n.id} type="button" onClick={() => onOpenFlowNode(n.id, n.view)}>
                                        <span>{n.title}</span>
                                        <small className="mono">
                                          {n.view} · {n.id}
                                        </small>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="empty">No structured obligations declared on this artifact.</p>
        )}
      </HudPanel>

      {requirementBreakdown !== undefined && (
        <HudPanel
          id="spec-requirement-breakdown"
          title="Requirement breakdown"
          icon={Layers}
          aside={breakdownItems ? <Badge tone="cyan">{breakdownItems.length}</Badge> : undefined}
        >
          <div className="disclosure-body">
            {breakdownItems && breakdownItems.length > 0 ? (
              <section className="sv-stage-card is-cyan" aria-label="Requirement breakdown">
                <ol className="sv-numbered-list">
                  {breakdownItems.map((entry, idx) => {
                    if (typeof entry === 'string' && entry.trim()) {
                      const parsed = parseBreakdownEntry(entry);
                      const pill = parsed.code ?? String(idx + 1).padStart(2, '0');
                      return (
                        <li key={pill + idx} className="sv-numbered-card is-cyan">
                          <span className="sv-step-pill is-cyan mono">{pill}</span>
                          <div className="sv-card-body">
                            {parsed.heading && <strong className="req-breakdown-title">{parsed.heading}</strong>}
                            <p className="sv-card-text">{parsed.body}</p>
                          </div>
                        </li>
                      );
                    }
                    return (
                      <li key={idx} className="sv-numbered-card is-cyan">
                        <span className="sv-step-pill is-cyan mono" aria-hidden="true">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="sv-card-body">
                          <StructuredValue value={entry} fieldKey="requirement_breakdown" />
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ) : (
              <StructuredValue value={requirementBreakdown} fieldKey="requirement_breakdown" />
            )}
          </div>
        </HudPanel>
      )}

      {completionCriteria !== undefined && (
        <HudPanel
          id="spec-completion-criteria"
          title="Completion criteria"
          icon={CheckCircle2}
          aside={<Badge tone="green">{criteriaItems.length}</Badge>}
        >
          <div className="disclosure-body">
            {criteriaItems.length > 0 ? (
              <section className="sv-stage-card is-green" aria-label="Completion criteria">
                <ul className="req-criteria-list">
                  {criteriaItems.map((entry, idx) => (
                    <li key={idx} className="req-criteria-item">
                      <span className="sv-marker-badge is-green" aria-hidden="true">
                        <CheckCircle2 size={13} />
                      </span>
                      <div className="req-criteria-body">
                        {typeof entry === 'string' ? (
                          <p className="sv-card-text">{entry.trim()}</p>
                        ) : (
                          <StructuredValue value={entry} fieldKey="completion_criteria" />
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              <p className="empty">No completion criteria declared.</p>
            )}
          </div>
        </HudPanel>
      )}

      {decisions.length > 0 && (
        <HudPanel
          id="spec-decisions"
          title="Settled decisions"
          icon={Scale}
          aside={<Badge tone="blue">{decisions.length}</Badge>}
        >
          <section className="sv-stage-card is-blue" aria-label="Settled decisions">
            <div className="decision-cards-stack">
              {decisions.map((item, idx) => {
                const id = asText(item.id) ?? `dec-${idx + 1}`;
                const title = asText(item.title) ?? id;
                const rationale = asText(item.rationale);
                const alternatives = Array.isArray(item.alternatives) ? item.alternatives : [];
                const obligationIds = Array.isArray(item.obligation_ids)
                  ? item.obligation_ids.map(v => asText(v)).filter((v): v is string => Boolean(v))
                  : [];
                const linkedNodes = specIndex?.nodeIdsByDecisionId.get(id) ?? [];

                return (
                  <article key={id + idx} className="decision-card" data-decision-id={id}>
                    <span className="sv-id-pill is-cyan mono">{id}</span>
                    <div className="decision-card-body">
                      <header className="decision-card-head">
                        <strong className="decision-card-title">{title}</strong>
                        <CopyButton value={id} label={`Copy decision ${id}`} />
                        {obligationIds.length > 0 && (
                          <div className="decision-obligation-chips">
                            {obligationIds.map(obId => (
                              <Chip key={obId} mono>
                                {obId}
                              </Chip>
                            ))}
                          </div>
                        )}
                      </header>

                      {rationale && (
                        <div className="decision-rationale-box">
                          <div className="sv-eyebrow">
                            <Compass size={12} aria-hidden="true" />
                            <span>Rationale</span>
                          </div>
                          <p className="sv-card-text">{rationale}</p>
                        </div>
                      )}

                      {alternatives.length > 0 && (
                        <div className="structured-subblock">
                          <span className="structured-tile-label">Alternatives rejected</span>
                          <ul className="sv-marker-list">
                            {alternatives.map((alt, altIdx) => {
                              const altText = asText(alt);
                              return (
                                <li key={altIdx} className="sv-marker-card is-muted">
                                  <span className="sv-marker-badge is-muted" aria-hidden="true">
                                    <MinusCircle size={12} />
                                  </span>
                                  <div className="sv-card-body">
                                    {altText ? (
                                      <p className="sv-card-text">{altText}</p>
                                    ) : (
                                      <StructuredValue value={alt} fieldKey="alternatives" />
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}

                      {linkedNodes.length > 0 && (
                        <div className="req-inline-nodes">
                          <span className="req-inline-nodes-label">
                            <Network size={13} aria-hidden="true" />
                            <span>Decision node attachments ({linkedNodes.length})</span>
                          </span>
                          <div className="flow-cross-links">
                            {linkedNodes.map(n => (
                              <button key={n.id} type="button" onClick={() => onOpenFlowNode(n.id, n.view)}>
                                <span>{n.title}</span>
                                <small className="mono">
                                  {n.view} · {n.id}
                                </small>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </HudPanel>
      )}
    </>
  );
}

const QUESTION_CONSUMED_KEYS = new Set([
  'id',
  'question',
  'uncertainty',
  'status',
  'resolved',
  'blocking',
  'scope',
  'source',
  'required_resolution',
  'advised_options',
  'resolution',
  'decision_id',
]);

type QuestionBucket = 'blocking' | 'open' | 'resolved';

const QUESTION_BUCKET_META: Record<
  QuestionBucket,
  {title: string; tone: 'red' | 'amber' | 'green'; badgeText: string}
> = {
  blocking: {title: 'Blocking Questions', tone: 'red', badgeText: 'Blocking'},
  open: {title: 'Open Non-Blocking Questions', tone: 'amber', badgeText: 'Non-blocking'},
  resolved: {title: 'Resolved Questions', tone: 'green', badgeText: 'Resolved'},
};

const QUESTION_BUCKET_ORDER: readonly QuestionBucket[] = ['blocking', 'open', 'resolved'];

function classifyQuestion(q: Record<string, unknown>): QuestionBucket {
  if (isQuestionResolved(q)) return 'resolved';
  return q.blocking !== false ? 'blocking' : 'open';
}

function collectQuestionNodeLinks(specIndex: SpecAttributeIndex | null, qId: string): NodeLinkSummary[] {
  if (!specIndex || !qId) return [];
  const matches: NodeLinkSummary[] = [];
  for (const [nodeId, attrs] of specIndex.byNodeId.entries()) {
    if (attrs.questions.some(q => q.id === qId)) {
      const view = specIndex.nodeViewById.get(nodeId) ?? 'business';
      matches.push({id: nodeId, view, title: nodeId});
    }
  }
  return matches;
}

export interface OpenQuestionsTabViewProps {
  questions: Array<Record<string, unknown>>;
  blockingQuestionCount: number;
  contextObj: Record<string, unknown> | null;
  specIndex: SpecAttributeIndex | null;
  onOpenFlowNode: (nodeId: string, view: 'business' | 'implementation') => void;
}

/** Expressive triage stage view for Open Questions: priority stage cards, lettered options, and context rationale. */
export function OpenQuestionsTabView({
  questions,
  blockingQuestionCount,
  contextObj,
  specIndex,
  onOpenFlowNode,
}: OpenQuestionsTabViewProps) {
  const [bucketFilter, setBucketFilter] = useState<'all' | QuestionBucket>('all');

  const classified = questions.map(q => ({row: q, bucket: classifyQuestion(q)}));
  const blockingTotal = classified.filter(entry => entry.bucket === 'blocking').length;
  const openTotal = classified.filter(entry => entry.bucket === 'open').length;
  const resolvedTotal = classified.filter(entry => entry.bucket === 'resolved').length;
  const effectiveBlocking = Math.max(blockingQuestionCount, blockingTotal);

  const visibleEntries =
    bucketFilter === 'all' ? classified : classified.filter(entry => entry.bucket === bucketFilter);

  const grouped = new Map<QuestionBucket, Array<{row: Record<string, unknown>; bucket: QuestionBucket}>>();
  for (const entry of visibleEntries) {
    const list = grouped.get(entry.bucket) ?? [];
    list.push(entry);
    grouped.set(entry.bucket, list);
  }

  const altItems =
    contextObj && contextObj.alternatives !== undefined
      ? Array.isArray(contextObj.alternatives)
        ? contextObj.alternatives
        : [contextObj.alternatives]
      : [];

  return (
    <>
      <HudPanel
        id="spec-open-questions"
        title="Open questions"
        icon={HelpCircle}
        aside={
          effectiveBlocking > 0 ? (
            <Badge tone="red" dot>
              {effectiveBlocking} blocking{resolvedTotal > 0 ? ` · ${resolvedTotal} resolved` : ''}
            </Badge>
          ) : openTotal > 0 && resolvedTotal > 0 ? (
            <Badge tone="amber">
              {openTotal} open · {resolvedTotal} resolved
            </Badge>
          ) : openTotal > 0 ? (
            <Badge tone="amber">{openTotal} open</Badge>
          ) : resolvedTotal > 0 ? (
            <Badge tone="green">{resolvedTotal} resolved</Badge>
          ) : (
            <Badge tone="green">0 recorded</Badge>
          )
        }
      >
        {questions.length > 0 ? (
          <div className="oq-tab-body">
            <div className="sv-ribbon">
              <div className="sv-ribbon-left">
                {effectiveBlocking > 0 ? (
                  <Badge tone="red" dot>
                    <ShieldAlert size={12} aria-hidden="true" />
                    <span>{effectiveBlocking} blocking resolution required</span>
                  </Badge>
                ) : openTotal === 0 && resolvedTotal > 0 ? (
                  <Badge tone="green" dot>
                    <CheckCircle2 size={12} aria-hidden="true" />
                    <span>
                      All {resolvedTotal} question{resolvedTotal === 1 ? '' : 's'} resolved
                    </span>
                  </Badge>
                ) : (
                  <Badge tone="green" dot>
                    <CheckCircle2 size={12} aria-hidden="true" />
                    <span>No blocking uncertainties</span>
                  </Badge>
                )}
              </div>
              <div className="oq-triage-bar" role="group" aria-label="Filter open questions by state">
                <button
                  type="button"
                  className={`spec-filter-pill${bucketFilter === 'all' ? ' is-selected' : ''}`}
                  aria-pressed={bucketFilter === 'all'}
                  onClick={() => setBucketFilter('all')}
                >
                  <span>All</span>
                  <span className="mono">{questions.length}</span>
                </button>
                <button
                  type="button"
                  className={`spec-filter-pill tone-red${bucketFilter === 'blocking' ? ' is-selected' : ''}`}
                  aria-pressed={bucketFilter === 'blocking'}
                  onClick={() => setBucketFilter(bucketFilter === 'blocking' ? 'all' : 'blocking')}
                >
                  <i className="dot" aria-hidden="true" />
                  <span>Blocking</span>
                  <span className="mono">{blockingTotal}</span>
                </button>
                <button
                  type="button"
                  className={`spec-filter-pill tone-amber${bucketFilter === 'open' ? ' is-selected' : ''}`}
                  aria-pressed={bucketFilter === 'open'}
                  onClick={() => setBucketFilter(bucketFilter === 'open' ? 'all' : 'open')}
                >
                  <i className="dot" aria-hidden="true" />
                  <span>Open</span>
                  <span className="mono">{openTotal}</span>
                </button>
                <button
                  type="button"
                  className={`spec-filter-pill tone-green${bucketFilter === 'resolved' ? ' is-selected' : ''}`}
                  aria-pressed={bucketFilter === 'resolved'}
                  onClick={() => setBucketFilter(bucketFilter === 'resolved' ? 'all' : 'resolved')}
                >
                  <i className="dot" aria-hidden="true" />
                  <span>Resolved</span>
                  <span className="mono">{resolvedTotal}</span>
                </button>
              </div>
            </div>

            {visibleEntries.length === 0 ? (
              <p className="empty">No questions match this triage filter.</p>
            ) : (
              <div className="sv-groups-stack">
                {QUESTION_BUCKET_ORDER.filter(b => (grouped.get(b)?.length ?? 0) > 0).map(bucket => {
                  const entries = grouped.get(bucket)!;
                  const meta = QUESTION_BUCKET_META[bucket];
                  const BucketIcon =
                    bucket === 'blocking' ? ShieldAlert : bucket === 'resolved' ? CheckCircle2 : HelpCircle;
                  return (
                    <section key={bucket} className={`sv-stage-card is-${meta.tone}`} aria-label={meta.title}>
                      <header className="sv-stage-head">
                        <span className="sv-stage-title-group">
                          <span className={`sv-stage-icon is-${meta.tone}`} aria-hidden="true">
                            <BucketIcon size={14} />
                          </span>
                          <h5 className="sv-stage-title">{meta.title}</h5>
                        </span>
                        <Badge tone={meta.tone}>{entries.length}</Badge>
                      </header>

                      <div className="oq-cards-stack">
                        {entries.map(({row, bucket: entryBucket}, idx) => {
                          const id = asText(row.id) ?? `OQ-${idx + 1}`;
                          const prompt = asText(row.uncertainty) ?? asText(row.question) ?? id;
                          const scopeVal = asText(row.scope);
                          const sourceVal = asText(row.source);
                          const statusVal = asText(row.status);
                          const decisionId = asText(row.decision_id);
                          const requiredResolution = asText(row.required_resolution);
                          const resolutionText = asText(row.resolution);
                          const resolvedFallback =
                            entryBucket === 'resolved'
                              ? decisionId
                                ? `Resolved via ${decisionId}.`
                                : 'Marked as resolved.'
                              : null;
                          const displayedResolution = resolutionText ?? resolvedFallback;
                          const options = Array.isArray(row.advised_options) ? row.advised_options : [];
                          const hasLongOption = options.some(o => {
                            if (isFlowAdvisedOptionObject(o)) return true;
                            const txt = asText(o);
                            return txt !== null && txt.length > 75;
                          });
                          const extras = Object.entries(row).filter(
                            ([k, v]) => !k.startsWith('__') && !QUESTION_CONSUMED_KEYS.has(k) && v !== undefined,
                          );
                          const linkedNodes = collectQuestionNodeLinks(specIndex, id);

                          return (
                            <article key={id + idx} className={`oq-card is-${bucket}`} data-question-id={id}>
                              <span className={`sv-id-pill is-${meta.tone} mono`}>{id}</span>
                              <div className="oq-card-body">
                                <header className="oq-card-head">
                                  <Badge tone={meta.tone} dot>
                                    {meta.badgeText}
                                  </Badge>
                                  {statusVal && statusVal !== 'resolved' && statusVal !== 'open' && (
                                    <Badge tone={statusTone(statusVal)}>{statusVal}</Badge>
                                  )}
                                  <CopyButton value={id} label={`Copy question ${id}`} />
                                  {decisionId && <Chip mono>Decision: {decisionId}</Chip>}
                                  {scopeVal && <Chip mono>Scope: {scopeVal}</Chip>}
                                  {sourceVal && <Chip>Source: {sourceVal}</Chip>}
                                </header>

                                <p className="oq-question-text">{prompt}</p>

                                {requiredResolution && (
                                  <div className="oq-resolution-target">
                                    <div className="oq-callout-eyebrow">
                                      <Target size={13} aria-hidden="true" />
                                      <span>Required resolution</span>
                                    </div>
                                    <p className="oq-callout-body">{requiredResolution}</p>
                                  </div>
                                )}

                                {options.length > 0 && (
                                  <div className="oq-options-block">
                                    <span className="structured-tile-label">Advised options</span>
                                    <div className={hasLongOption ? 'oq-options-list' : 'oq-options-grid'}>
                                      {options.map((opt, optIdx) => {
                                        const letter = String.fromCharCode(65 + (optIdx % 26));
                                        if (isFlowAdvisedOptionObject(opt)) {
                                          const tendencyMeta = OPTION_TENDENCY_META[opt.tendency];
                                          return (
                                            <div
                                              key={opt.id ?? optIdx}
                                              className={`oq-option-card is-typed${opt.recommended ? ' is-recommended' : ''}`}
                                              data-option-tendency={opt.tendency}
                                              data-option-recommended={opt.recommended ? 'true' : undefined}
                                            >
                                              <span className="oq-option-letter mono" aria-hidden="true">
                                                {letter}
                                              </span>
                                              <div className="oq-option-body">
                                                <div className="oq-option-head">
                                                  {opt.id && opt.id.trim().toUpperCase() !== letter && <Chip mono>{opt.id}</Chip>}
                                                  <strong className="oq-option-label">{opt.label}</strong>
                                                  <Badge tone={tendencyMeta.tone} dot>
                                                    {tendencyMeta.label}
                                                  </Badge>
                                                  {opt.recommended && <Badge tone="cyan">Recommended</Badge>}
                                                </div>
                                                <p className="oq-option-summary">{opt.summary}</p>
                                                {opt.tradeoffs && (
                                                  <div className="oq-option-tradeoffs">
                                                    <span className="oq-option-tradeoffs-label">
                                                      Tradeoffs / remaining debt
                                                    </span>
                                                    <p className="oq-option-tradeoffs-body">{opt.tradeoffs}</p>
                                                  </div>
                                                )}
                                              </div>
                                            </div>
                                          );
                                        }
                                        const text = asText(opt);
                                        return (
                                          <div key={optIdx} className="oq-option-card">
                                            <span className="oq-option-letter mono" aria-hidden="true">
                                              {letter}
                                            </span>
                                            <div className="oq-option-body">
                                              {text ? (
                                                <span>{text}</span>
                                              ) : (
                                                <StructuredValue value={opt} depth={2} ancestors={[row]} />
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                {displayedResolution && (
                                  <div className="oq-resolved-banner">
                                    <div className="oq-callout-eyebrow">
                                      <CheckCircle2 size={13} aria-hidden="true" />
                                      <span>Recorded resolution</span>
                                    </div>
                                    <p className="oq-callout-body">{displayedResolution}</p>
                                  </div>
                                )}

                                {extras.length > 0 && (
                                  <div className="oq-extra-fields">
                                    {extras.map(([k, v]) => (
                                      <div key={k} className="structured-subblock" data-field-key={k}>
                                        <span className="structured-tile-label">{formatFieldLabel(k)}</span>
                                        <StructuredValue value={v} fieldKey={k} depth={1} ancestors={[row]} />
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {linkedNodes.length > 0 && (
                                  <div className="req-inline-nodes">
                                    <span className="req-inline-nodes-label">
                                      <Network size={13} aria-hidden="true" />
                                      <span>Flowchart node attachments ({linkedNodes.length})</span>
                                    </span>
                                    <div className="flow-cross-links">
                                      {linkedNodes.map(n => (
                                        <button key={n.id} type="button" onClick={() => onOpenFlowNode(n.id, n.view)}>
                                          <span>{n.id}</span>
                                          <small className="mono">{n.view}</small>
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <p className="empty">No open questions recorded.</p>
        )}
      </HudPanel>

      {contextObj && (contextObj.rationale !== undefined || contextObj.alternatives !== undefined) && (
        <HudPanel id="spec-context-rationale" title="Rationale & alternatives" icon={FileText}>
          <section className="sv-stage-card is-cyan" aria-label="Rationale and alternatives">
            {contextObj.rationale !== undefined && (
              <div className="sv-hero-banner">
                <div className="sv-eyebrow">
                  <Compass size={14} aria-hidden="true" />
                  <span>Rationale</span>
                </div>
                {typeof contextObj.rationale === 'string' ? (
                  <p className="sv-hero-text">{contextObj.rationale.trim()}</p>
                ) : (
                  <StructuredValue value={contextObj.rationale} fieldKey="rationale" />
                )}
              </div>
            )}
            {altItems.length > 0 && (
              <div className="structured-subblock">
                <span className="structured-tile-label">Alternatives considered</span>
                <ul className="sv-marker-list">
                  {altItems.map((alt, altIdx) => {
                    const text = asText(alt);
                    return (
                      <li key={altIdx} className="sv-marker-card is-muted">
                        <span className="sv-marker-badge is-muted" aria-hidden="true">
                          <MinusCircle size={12} />
                        </span>
                        <div className="sv-card-body">
                          {text ? (
                            <p className="sv-card-text">{text}</p>
                          ) : (
                            <StructuredValue value={alt} fieldKey="alternatives" />
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
        </HudPanel>
      )}
    </>
  );
}
