import {useState} from 'react';
import {
  CheckCircle2,
  CheckSquare,
  FileText,
  HelpCircle,
  Layers,
  ListChecks,
  Network,
  Plug,
  Scale,
  ShieldAlert,
  Target,
} from 'lucide-react';
import type {NodeLinkSummary, SpecAttributeIndex} from '../../specFlowModel.ts';
import {StructuredValue, formatFieldLabel} from '../StructuredYamlView.tsx';
import {statusTone} from '../dashboard/display.ts';
import {Badge, Chip, type Tone} from '../viz/Badge.tsx';
import {Copyable} from '../viz/Copy.tsx';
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

function normalizeObligationKind(raw: unknown): 'requirement' | 'interface' | 'constraint' | 'acceptance' | 'other' {
  const k = (asText(raw) ?? 'requirement').toLowerCase();
  if (k.includes('interface')) return 'interface';
  if (k.includes('constraint')) return 'constraint';
  if (k.includes('accept')) return 'acceptance';
  if (k.includes('req')) return 'requirement';
  return 'other';
}

function obligationKindTone(kind: ReturnType<typeof normalizeObligationKind>): Tone {
  switch (kind) {
    case 'interface':
      return 'purple';
    case 'constraint':
      return 'amber';
    case 'acceptance':
      return 'green';
    case 'requirement':
      return 'blue';
    default:
      return 'muted';
  }
}

function obligationKindIcon(kind: ReturnType<typeof normalizeObligationKind>) {
  switch (kind) {
    case 'interface':
      return Plug;
    case 'constraint':
      return ShieldAlert;
    case 'acceptance':
      return CheckCircle2;
    default:
      return CheckSquare;
  }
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

export interface RequirementsTabViewProps {
  obligations: Array<Record<string, unknown>>;
  requirementBreakdown?: unknown;
  completionCriteria?: unknown;
  decisions: Array<Record<string, unknown>>;
  specIndex: SpecAttributeIndex | null;
  onOpenFlowNode: (nodeId: string, view: 'business' | 'implementation') => void;
}

/** Expressive graphic view for the Requirements tab (obligations, breakdown, completion criteria, settled decisions). */
export function RequirementsTabView({
  obligations,
  requirementBreakdown,
  completionCriteria,
  decisions,
  specIndex,
  onOpenFlowNode,
}: RequirementsTabViewProps) {
  const [kindFilter, setKindFilter] = useState<string>('all');

  const kindCounts = new Map<string, number>();
  let flowLinkedCount = 0;
  for (const item of obligations) {
    const rawKind = (asText(item.kind ?? item.type) ?? 'requirement').toLowerCase();
    kindCounts.set(rawKind, (kindCounts.get(rawKind) ?? 0) + 1);
    const id = asText(item.id);
    if (id && (specIndex?.nodeIdsByObligationId.get(id)?.length ?? 0) > 0) {
      flowLinkedCount += 1;
    }
  }

  const visibleObligations =
    kindFilter === 'all'
      ? obligations
      : obligations.filter(item => (asText(item.kind ?? item.type) ?? 'requirement').toLowerCase() === kindFilter);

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
              {[...kindCounts.entries()].map(([rawKind, count]) => (
                <button
                  key={rawKind}
                  type="button"
                  className={`spec-filter-pill${kindFilter === rawKind ? ' is-selected' : ''}`}
                  aria-pressed={kindFilter === rawKind}
                  onClick={() => setKindFilter(kindFilter === rawKind ? 'all' : rawKind)}
                >
                  <span>{formatFieldLabel(rawKind)}</span>
                  <span className="mono">{count}</span>
                </button>
              ))}
            </div>

            <div className="req-cards-stack">
              {visibleObligations.map((item, idx) => {
                const id = asText(item.id) ?? `REQ-${idx + 1}`;
                const rawKind = asText(item.kind ?? item.type) ?? 'requirement';
                const normKind = normalizeObligationKind(rawKind);
                const KindIcon = obligationKindIcon(normKind);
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
                  <article key={id + idx} className={`req-card kind-${normKind}`} data-obligation-id={id}>
                    <header className="req-card-head">
                      <span className={`req-kind-icon kind-${normKind}`} aria-hidden="true">
                        <KindIcon size={14} />
                      </span>
                      <Copyable value={id} className="mono" label={`Copy obligation ${id}`} />
                      <Badge tone={obligationKindTone(normKind)}>{rawKind}</Badge>
                      {statusVal && (
                        <Badge tone={statusTone(statusVal)} dot>
                          {statusVal}
                        </Badge>
                      )}
                      {severityVal && <Chip mono>{severityVal}</Chip>}
                      {titleVal && <strong className="req-card-title">{titleVal}</strong>}
                    </header>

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
                  </article>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="empty">No structured obligations declared on this artifact.</p>
        )}
      </HudPanel>

      {requirementBreakdown !== undefined && (
        <HudPanel id="spec-requirement-breakdown" title="Requirement breakdown" icon={Layers}>
          <div className="disclosure-body">
            <StructuredValue value={requirementBreakdown} fieldKey="requirement_breakdown" />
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
              <ul className="req-criteria-list">
                {criteriaItems.map((entry, idx) => (
                  <li key={idx} className="req-criteria-item">
                    <CheckCircle2 size={15} className="req-criteria-icon" aria-hidden="true" />
                    <div className="req-criteria-body">
                      {typeof entry === 'string' ? (
                        <span>{entry}</span>
                      ) : (
                        <StructuredValue value={entry} fieldKey="completion_criteria" />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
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
                  <header className="decision-card-head">
                    <span className="decision-icon" aria-hidden="true">
                      <Scale size={14} />
                    </span>
                    <Copyable value={id} className="mono" label={`Copy decision ${id}`} />
                    <strong className="decision-card-title">{title}</strong>
                  </header>
                  {rationale && <p className="decision-card-rationale">{rationale}</p>}
                  {(obligationIds.length > 0 || alternatives.length > 0) && (
                    <div className="decision-card-meta">
                      {obligationIds.length > 0 && (
                        <div className="structured-subblock">
                          <span className="structured-tile-label">Satisfies obligations</span>
                          <div className="structured-chip-list">
                            {obligationIds.map(obId => (
                              <Chip key={obId} mono>
                                {obId}
                              </Chip>
                            ))}
                          </div>
                        </div>
                      )}
                      {alternatives.length > 0 && (
                        <div className="structured-subblock">
                          <span className="structured-tile-label">Alternatives considered</span>
                          <StructuredValue value={alternatives} fieldKey="alternatives" />
                        </div>
                      )}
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
                </article>
              );
            })}
          </div>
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
  'blocking',
  'scope',
  'source',
  'required_resolution',
  'advised_options',
  'resolution',
]);

type QuestionBucket = 'blocking' | 'open' | 'resolved';

function classifyQuestion(q: Record<string, unknown>): QuestionBucket {
  const status = (asText(q.status) ?? '').toLowerCase();
  if (status === 'resolved' || status === 'answered' || status === 'closed' || q.resolved === true || asText(q.resolution)) {
    return 'resolved';
  }
  return q.blocking === true ? 'blocking' : 'open';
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

/** Expressive triage card view for the Open Questions tab (triage filters, option cards, rationale/alternatives). */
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

  const visibleQuestions =
    bucketFilter === 'all' ? classified : classified.filter(entry => entry.bucket === bucketFilter);

  return (
    <>
      <HudPanel
        id="spec-open-questions"
        title="Open questions"
        icon={HelpCircle}
        aside={
          effectiveBlocking > 0 ? (
            <Badge tone="red" dot>
              {effectiveBlocking} blocking
            </Badge>
          ) : (
            <Badge tone="green">{questions.length} recorded</Badge>
          )
        }
      >
        {questions.length > 0 ? (
          <div className="oq-tab-body">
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

            <div className="oq-cards-stack">
              {visibleQuestions.length === 0 ? (
                <p className="empty">No questions match this triage filter.</p>
              ) : (
                visibleQuestions.map(({row, bucket}, idx) => {
                  const id = asText(row.id) ?? `OQ-${idx + 1}`;
                  const prompt = asText(row.uncertainty) ?? asText(row.question) ?? id;
                  const scopeVal = asText(row.scope);
                  const sourceVal = asText(row.source);
                  const statusVal = asText(row.status);
                  const requiredResolution = asText(row.required_resolution);
                  const resolutionText = asText(row.resolution);
                  const options = Array.isArray(row.advised_options) ? row.advised_options : [];
                  const extras = Object.entries(row).filter(
                    ([k, v]) => !k.startsWith('__') && !QUESTION_CONSUMED_KEYS.has(k) && v !== undefined,
                  );
                  const linkedNodes = collectQuestionNodeLinks(specIndex, id);

                  return (
                    <article key={id + idx} className={`oq-card is-${bucket}`} data-question-id={id}>
                      <header className="oq-card-head">
                        <Copyable value={id} className="mono" label={`Copy question ${id}`} />
                        {bucket === 'blocking' ? (
                          <Badge tone="red" dot>
                            <ShieldAlert size={11} aria-hidden="true" />
                            Blocking
                          </Badge>
                        ) : bucket === 'resolved' ? (
                          <Badge tone="green" dot>
                            <CheckCircle2 size={11} aria-hidden="true" />
                            Resolved
                          </Badge>
                        ) : (
                          <Badge tone="amber" dot>
                            Non-blocking
                          </Badge>
                        )}
                        {statusVal && statusVal !== 'resolved' && statusVal !== 'open' && (
                          <Badge tone={statusTone(statusVal)}>{statusVal}</Badge>
                        )}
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
                          <div className="oq-options-grid">
                            {options.map((opt, optIdx) => {
                              const letter = String.fromCharCode(65 + (optIdx % 26));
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

                      {resolutionText && (
                        <div className="oq-resolved-banner">
                          <div className="oq-callout-eyebrow">
                            <CheckCircle2 size={13} aria-hidden="true" />
                            <span>Recorded resolution</span>
                          </div>
                          <p className="oq-callout-body">{resolutionText}</p>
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
                    </article>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <p className="empty">No open questions recorded.</p>
        )}
      </HudPanel>

      {contextObj && (contextObj.rationale !== undefined || contextObj.alternatives !== undefined) && (
        <HudPanel id="spec-context-rationale" title="Rationale & alternatives" icon={FileText}>
          <div className="oq-context-stack">
            {contextObj.rationale !== undefined && (
              <div className="oq-rationale-card">
                <div className="structured-field-eyebrow">Rationale</div>
                <div className="structured-field-body">
                  <StructuredValue value={contextObj.rationale} fieldKey="rationale" />
                </div>
              </div>
            )}
            {contextObj.alternatives !== undefined && (
              <div className="oq-rationale-card">
                <div className="structured-field-eyebrow">Alternatives considered</div>
                <div className="oq-field-alternatives">
                  <StructuredValue value={contextObj.alternatives} fieldKey="alternatives" />
                </div>
              </div>
            )}
          </div>
        </HudPanel>
      )}
    </>
  );
}
