import {X} from 'lucide-react';
import {isFlowAdvisedOptionObject, type FlowProjection, type FlowReference, type FlowView} from '../../../shared/semantic-flows.ts';
import {
  OPTION_TENDENCY_META,
  isQuestionResolved,
  resolveProjectionNodeAttributes,
  type ResolvedNodeAttributes,
  type ResolvedObligation,
} from '../../specFlowModel.ts';
import {AdmittedMarkdown} from '../ReadOnlyViewer.tsx';
import {StructuredValue} from '../StructuredYamlView.tsx';
import {Badge, Chip} from '../viz/Badge.tsx';
import {Copyable} from '../viz/Copy.tsx';

interface Props {
  projection: FlowProjection;
  references: FlowReference[];
  attributes?: ResolvedNodeAttributes;
  canBrowseChildren?: boolean;
  taskPage?: FlowProjection | null;
  taskBusy?: boolean;
  taskError?: string;
  onTasks: (mode: 'direct' | 'descendant', more?: boolean) => void;
  onTask: (id: string) => void;
  busy?: boolean;
  highlight?: {nodeId: string; outputId: string};
  onFollow: (id: string) => void;
  onBrowse: (id: string) => void;
  onSelect: (id: string) => void;
  onView: (view: FlowView, nodeId: string) => void;
  onEntity: (modelId: string, nodeId: string) => void;
  onOpenSpecNode?: (nodeId: string) => void;
  onOpenSpecification?: (specId: string) => void;
  onOpenTaskPlan?: (taskPlanId: string) => void;
  onOpenOutlineStage?: (stageId: string) => void;
  onClose?: () => void;
}

const markdown = (text: string) => <AdmittedMarkdown content={{title: 'Context', kind: 'artifact', text}} />;

const OBLIGATION_KIND_ORDER = ['requirement', 'constraint', 'interface', 'acceptance', 'validation', 'decision', 'guideline'] as const;

const OBLIGATION_KIND_LABELS: Record<string, string> = {
  requirement: 'Requirements',
  constraint: 'Constraints',
  interface: 'Interfaces',
  acceptance: 'Acceptance criteria',
  validation: 'Validation',
  decision: 'Policy decisions',
  guideline: 'Guidelines',
};

function groupObligations(obligations: readonly ResolvedObligation[]): Array<{kind: string; label: string; items: ResolvedObligation[]}> {
  const buckets = new Map<string, ResolvedObligation[]>();
  for (const item of obligations) {
    const kind = item.kind || 'requirement';
    const list = buckets.get(kind) ?? [];
    list.push(item);
    buckets.set(kind, list);
  }
  const ordered: Array<{kind: string; label: string; items: ResolvedObligation[]}> = [];
  for (const kind of OBLIGATION_KIND_ORDER) {
    const items = buckets.get(kind);
    if (items?.length) {
      ordered.push({kind, label: OBLIGATION_KIND_LABELS[kind] ?? kind, items});
      buckets.delete(kind);
    }
  }
  for (const [kind, items] of buckets.entries()) {
    ordered.push({
      kind,
      label: OBLIGATION_KIND_LABELS[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1),
      items,
    });
  }
  return ordered;
}

export function SemanticFlowDetail({
  projection: p,
  references,
  attributes,
  canBrowseChildren = true,
  taskPage,
  taskBusy,
  taskError,
  onTasks,
  onTask,
  busy,
  highlight,
  onFollow,
  onBrowse,
  onSelect,
  onView,
  onEntity,
  onOpenSpecNode,
  onOpenSpecification,
  onOpenTaskPlan,
  onOpenOutlineStage,
  onClose,
}: Props) {
  const node = p.selected_detail;
  if (!node) return null;

  const attrs = attributes ?? resolveProjectionNodeAttributes(p);
  const planMeta = attrs?.planMeta;
  const outlineMeta = attrs?.outlineMeta;
  const label =
    planMeta?.kind === 'goal'
      ? 'Lightweight plan · Goal'
      : planMeta?.kind === 'step'
        ? `Lightweight plan · Step ${planMeta.stepOrder}`
        : planMeta?.kind === 'outcome'
          ? 'Lightweight plan · Verification'
          : outlineMeta?.kind === 'stage'
            ? `Outline stage · ${outlineMeta.disposition}`
            : outlineMeta?.kind === 'module'
              ? 'Outline module'
              : outlineMeta?.kind === 'flow'
                ? `Business flow · ${outlineMeta.flowKind}`
                : outlineMeta?.kind === 'flow-step'
                  ? `${outlineMeta.flowId} · Step ${outlineMeta.stepOrder}`
                  : p.scope.view === 'model'
                    ? 'Authored responsibility'
                    : p.scope.view === 'business'
                      ? 'Expected behavior'
                      : 'Proposed approach';

  const parentTitle = node.parent_id ? (p.nodes.find(n => n.id === node.parent_id)?.title ?? node.parent_id) : '';
  const follow = (reference: unknown) => {
    const found = references.find(r => JSON.stringify(r.reference) === JSON.stringify(reference));
    return found ? (
      <button type="button" disabled={busy} onClick={() => onFollow(found.id)}>
        Open reference
      </button>
    ) : null;
  };

  const obligations = attrs?.obligations ?? [];
  const obligationGroups = groupObligations(obligations);
  const authority = attrs?.authority ?? [];
  const knowledge = attrs?.knowledge ?? [];
  const decisions = attrs?.decisions ?? [];
  const evidence = attrs?.evidence ?? [];
  const questions = attrs?.questions ?? [];
  const observations = attrs?.observations ?? p.observations ?? [];
  const gaps = attrs?.gaps ?? p.gaps ?? [];
  const contextRefs = attrs?.references ?? [];
  const unresolvedIds = attrs?.unresolvedIds ?? [];
  const specNodeLinks = attrs?.specNodeLinks ?? [];
  const isTaskPlan = p.generation === 'task-plan' || Boolean(planMeta);
  const isOutline = p.generation.startsWith('outline:') || Boolean(outlineMeta);
  const showFallbackGlobal = obligations.length === 0 && authority.length === 0 && (p.global_authority?.length ?? 0) > 0;

  return (
    <section className="flow-detail hud-panel" aria-label={'Details for ' + node.title} aria-busy={busy}>
      <header className="flow-detail-head">
        <div>
          <span className="muted">{label}</span>
          <h2>{node.title}</h2>
          <Copyable value={planMeta?.kind === 'step' ? planMeta.stepId : node.id} className="record-id" label="Copy node ID" />
        </div>
        <div className="flow-detail-actions">
          {canBrowseChildren && !isTaskPlan && !isOutline && (
            <button type="button" onClick={() => onBrowse(node.id)}>
              Browse children
            </button>
          )}
          {onClose && (
            <button type="button" className="icon-button" aria-label="Close node details" title="Close details" onClick={onClose}>
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <div className="flow-detail-body">
        <p>{node.summary}</p>
        {node.semantic_state === 'proposed' && <span className="badge tone-amber">Proposed</span>}
        {!!node.repository_ids.length && (
          <div className="flow-repositories" aria-label="Involved repositories">
            {node.repository_ids.map(id => (
              <Copyable key={id} value={id} className="chip mono" label="Copy repository ID" />
            ))}
          </div>
        )}
        {node.parent_id && (
          <p className="flow-parent">
            Within{' '}
            <button type="button" className="link-button" onClick={() => onSelect(node.parent_id!)}>
              {parentTitle}
            </button>
          </p>
        )}
        {node.entity_ref && (
          <button type="button" className="link-button" onClick={() => onEntity(node.entity_ref!.model_id, node.entity_ref!.node_id)}>
            View authored component
          </button>
        )}

        {(obligationGroups.length > 0 || unresolvedIds.length > 0) && (
          <section className="flow-attr-section" aria-label="Requirements and obligations">
            <h3>
              Requirements &amp; Obligations <span className="mono muted">({obligations.length})</span>
            </h3>
            {obligationGroups.map(group => (
              <div className="flow-attr-group" key={group.kind}>
                <h4 className="flow-attr-group-title">{group.label}</h4>
                <div className="flow-attr-cards">
                  {group.items.map(item => (
                    <article className="flow-attr-card" key={item.id}>
                      <div className="flow-attr-card-head">
                        <Copyable value={item.id} className="mono" />
                        <Chip mono>{item.kind}</Chip>
                      </div>
                      <p>{item.text}</p>
                    </article>
                  ))}
                </div>
              </div>
            ))}
            {unresolvedIds.length > 0 && (
              <div className="flow-attr-group">
                <h4 className="flow-attr-group-title muted">Referenced IDs</h4>
                <div className="flow-repositories">
                  {unresolvedIds.map(id => (
                    <Copyable key={id} value={id} className="chip mono" />
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {decisions.length > 0 && (
          <section className="flow-attr-section" aria-label="Decisions">
            <h3>
              Decisions <span className="mono muted">({decisions.length})</span>
            </h3>
            <div className="flow-attr-cards">
              {decisions.map(d => (
                <article className="flow-attr-card" key={d.id}>
                  <div className="flow-attr-card-head">
                    <Copyable value={d.id} className="mono" />
                    <Badge tone={d.scope === 'node' ? 'purple' : 'blue'}>
                      {d.scope === 'node' ? 'Node decision' : 'Linked decision'}
                    </Badge>
                  </div>
                  <h4>{d.title}</h4>
                  {d.rationale && markdown(d.rationale)}
                  {d.alternatives?.length ? (
                    <details>
                      <summary>Alternatives ({d.alternatives.length})</summary>
                      <ul>
                        {d.alternatives.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  {d.references?.map((ref, i) => (
                    <div key={i}>{follow(ref)}</div>
                  ))}
                </article>
              ))}
            </div>
          </section>
        )}

        {(authority.length > 0 || knowledge.length > 0) && (
          <section className="flow-attr-section" aria-label="Authority and knowledge">
            <h3>
              Authority &amp; Knowledge <span className="mono muted">({authority.length + knowledge.length})</span>
            </h3>
            <div className="flow-attr-cards">
              {authority.map(a => (
                <article className="flow-attr-card is-authority" key={a.id}>
                  <div className="flow-attr-card-head">
                    <Copyable value={a.id} className="mono" />
                    <Badge tone="cyan">authority</Badge>
                  </div>
                  <p>{a.constraint}</p>
                  {a.path && (
                    <small className="file-path">
                      <Copyable value={a.path} />
                    </small>
                  )}
                  {a.path && follow({type: 'source_note', path: a.path, relation: 'confirms'})}
                </article>
              ))}
              {knowledge.map((k, i) => (
                <article className="flow-context" key={i}>
                  <div className="flow-attr-card-head">
                    <span className="chip">{k.classification}</span>
                    <span className="chip">{k.role}</span>
                    {k.obligation_id && <Copyable value={k.obligation_id} className="mono" />}
                  </div>
                  {k.summary && markdown(k.summary)}
                  {follow(k.reference)}
                </article>
              ))}
            </div>
          </section>
        )}

        {questions.length > 0 && (
          <section className="flow-attr-section" aria-label="Open questions">
            <h3>Open questions</h3>
            <div className="flow-attr-cards">
              {questions.map((q, i) => {
                const resolved = isQuestionResolved(q);
                const blocking = q.blocking !== false && !resolved;
                return (
                  <article className="flow-attr-card" key={q.id ?? i}>
                    <div className="flow-attr-card-head">
                      {q.id && <Copyable value={q.id} className="mono" />}
                      {resolved ? (
                        <Badge tone="green">Resolved</Badge>
                      ) : blocking ? (
                        <Badge tone="red">Blocking</Badge>
                      ) : null}
                      {q.decision_id && <Chip mono>Decision: {q.decision_id}</Chip>}
                      {q.scope && <Chip>{q.scope}</Chip>}
                    </div>
                    <h4>{q.uncertainty}</h4>
                    {q.required_resolution && <p>{q.required_resolution}</p>}
                    {q.resolution && (
                      <p>
                        <strong>Resolution:</strong> {q.resolution}
                      </p>
                    )}
                    {!!q.advised_options?.length && (
                      <div className="flow-question-options">
                        {q.advised_options.map((o, idx) => {
                          const letter = String.fromCharCode(65 + (idx % 26));
                          if (isFlowAdvisedOptionObject(o)) {
                            const tendencyMeta = OPTION_TENDENCY_META[o.tendency];
                            return (
                              <div
                                key={o.id ?? idx}
                                className={`oq-option-card is-typed is-compact${o.recommended ? ' is-recommended' : ''}`}
                                data-option-tendency={o.tendency}
                                data-option-recommended={o.recommended ? 'true' : undefined}
                              >
                                <span className="oq-option-letter mono" aria-hidden="true">
                                  {letter}
                                </span>
                                <div className="oq-option-body">
                                  <div className="oq-option-head">
                                    {o.id && o.id.trim().toUpperCase() !== letter && <Chip mono>{o.id}</Chip>}
                                    <strong className="oq-option-label">{o.label}</strong>
                                    <Badge tone={tendencyMeta.tone} dot>
                                      {tendencyMeta.label}
                                    </Badge>
                                    {o.recommended && <Badge tone="cyan">Recommended</Badge>}
                                  </div>
                                  <p className="oq-option-summary">{o.summary}</p>
                                  {o.tradeoffs && (
                                    <div className="oq-option-tradeoffs">
                                      <span className="oq-option-tradeoffs-label">Tradeoffs / remaining debt</span>
                                      <p className="oq-option-tradeoffs-body">{o.tradeoffs}</p>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div key={idx} className="oq-option-card is-compact">
                              <span className="oq-option-letter mono" aria-hidden="true">
                                {letter}
                              </span>
                              <div className="oq-option-body">
                                <span>{o}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {specNodeLinks.length > 0 && (
          <section className="flow-attr-section" aria-label="Linked specification nodes">
            <h3>Linked specification nodes</h3>
            <div className="flow-cross-links">
              {specNodeLinks.map(id => (
                <button
                  key={id}
                  type="button"
                  onClick={() => (onOpenSpecNode ? onOpenSpecNode(id) : onSelect(id))}
                >
                  <span className="mono">{id}</span>
                  <small>Open in spec flowchart</small>
                </button>
              ))}
            </div>
          </section>
        )}

        {(node.inputs?.length || node.outputs?.length) ? (
          <section className="flow-attr-section" aria-label="Interface contracts">
            <h3>I/O Contracts</h3>
            <div className="flow-io-graphic">
              <section className="flow-io-lane is-input">
                <div className="flow-io-lane-head">Inputs</div>
                {node.inputs?.length ? (
                  <ul>
                    {node.inputs.map((input, i) => (
                      <li key={i}>
                        <p>{input.description}</p>
                        {input.from && (
                          <button
                            type="button"
                            className="link-button mono"
                            disabled={busy || !references.some(r => r.output?.node_id === input.from!.node_id && r.output.output_id === input.from!.output_id)}
                            onClick={() => {
                              const ref = references.find(r => r.output?.node_id === input.from!.node_id && r.output.output_id === input.from!.output_id);
                              if (ref) onFollow(ref.id);
                            }}
                          >
                            ← {input.from.node_id} / {input.from.output_id}
                          </button>
                        )}
                        {!!input.obligation_ids?.length && <small>{input.obligation_ids.join(', ')}</small>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">Entry node</p>
                )}
              </section>
              <div className="flow-io-hub" aria-hidden="true">
                <span className="flow-io-arrow">→</span>
                <span className="flow-io-self">{node.title}</span>
                <span className="flow-io-arrow">→</span>
              </div>
              <section className="flow-io-lane is-output">
                <div className="flow-io-lane-head">Expected outputs</div>
                {node.outputs?.length ? (
                  <ul>
                    {node.outputs.map(output => (
                      <li className={highlight?.nodeId === node.id && highlight.outputId === output.id ? 'is-highlighted' : undefined} key={output.id}>
                        <Copyable value={output.id} className="mono" />
                        <p>{output.description}</p>
                        {!!output.obligation_ids?.length && <small>{output.obligation_ids.join(', ')}</small>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">Terminal sink</p>
                )}
              </section>
            </div>
          </section>
        ) : null}

        {!!observations.length && (
          <section>
            <h3>Observed behavior</h3>
            {observations.map(o => (
              <article className="flow-observation" key={o.id}>
                <p>{o.statement}</p>
                <p className="muted">{o.basis.summary}</p>
                <small>
                  {o.basis.kind} · {o.basis.availability}
                  {o.basis.revision ? ' · ' + o.basis.revision : ''}
                </small>
                {o.basis.references?.map((ref, i) => (
                  <div key={i}>{follow(ref)}</div>
                ))}
              </article>
            ))}
          </section>
        )}
        {!isTaskPlan && !isOutline && p.coverage.observations !== 'complete' && (
          <p className="flow-coverage muted">Observations: {p.coverage.observations}</p>
        )}

        {!!gaps.length && (
          <section>
            <h3>Assessed gaps</h3>
            {gaps.map(g => (
              <article className="flow-gap" key={g.id}>
                <span className="badge tone-amber">{g.kind.replaceAll('-', ' ')}</span>
                <p>{g.summary}</p>
                <small>{g.targets.map(t => t.kind + ': ' + t.ids.join(', ')).join('; ')}</small>
              </article>
            ))}
          </section>
        )}

        {!!p.cross_view_links?.length && (
          <section>
            <h3>{p.scope.view === 'business' ? 'Related approach' : 'Business targets'}</h3>
            <div className="flow-cross-links">
              {p.cross_view_links
                .filter(
                  l =>
                    (l.source_view === p.scope.view && l.source_node_id === node.id) ||
                    (l.target_view === p.scope.view && l.target_node_id === node.id),
                )
                .map((link, i) => {
                  const fromSource = link.source_view === p.scope.view && link.source_node_id === node.id;
                  const destView = fromSource ? link.target_view : link.source_view;
                  const destNodeId = fromSource ? link.target_node_id : link.source_node_id;
                  return (
                    <button type="button" key={i} onClick={() => onView(destView, destNodeId)}>
                      {destNodeId}
                      {link.gap_id && <small>{link.gap_id}</small>}
                    </button>
                  );
                })}
            </div>
          </section>
        )}

        {attrs?.rationale && (
          <section>
            <h3>Rationale</h3>
            {markdown(attrs.rationale)}
          </section>
        )}
        {!!attrs?.alternatives?.length && (
          <section>
            <h3>Alternatives considered</h3>
            <ul>
              {attrs.alternatives.map((alternative, i) => (
                <li key={i}>{alternative}</li>
              ))}
            </ul>
          </section>
        )}
        {!!contextRefs.length && (
          <section>
            <h3>Context references</h3>
            {contextRefs.map((ref, i) => (
              <div className="flow-context" key={i}>
                <span>
                  {ref.type}: {ref.id ?? ref.path}
                </span>
                {follow(ref)}
              </div>
            ))}
          </section>
        )}
        {!!evidence.length && (
          <section>
            <h3>Evidence</h3>
            {evidence.map((e, i) => (
              <article className="flow-context" key={i}>
                <span className="chip">{e.role}</span>
                {e.summary && markdown(e.summary)}
                {follow(e.reference)}
              </article>
            ))}
          </section>
        )}

        {!!node.source_refs?.length && (
          <section>
            <h3>Captured source</h3>
            {node.source_refs.map((ref, i) => (
              <div className="flow-context" key={i}>
                <Copyable value={ref.source_node_id} className="mono" />
                <small>{ref.repository_id} · CodeGraph</small>
                {follow(ref.reference)}
              </div>
            ))}
          </section>
        )}

        {planMeta?.kind === 'goal' && (
          <section className="flow-attr-section" aria-label="Plan scope and methodology">
            <h3>Truth Basis, Methodology &amp; Scope</h3>
            <dl className="structured-kv is-nested">
              <div className="structured-kv-row">
                <dt>Source spec</dt>
                <dd>{planMeta.sourceSpecId ? <Copyable value={planMeta.sourceSpecId} className="mono" /> : 'Standalone'}</dd>
              </div>
              {planMeta.truthBasis && (
                <div className="structured-kv-row">
                  <dt>Truth basis</dt>
                  <dd>
                    <StructuredValue value={planMeta.truthBasis} fieldKey="truth_basis" />
                  </dd>
                </div>
              )}
              {planMeta.methodology && (
                <div className="structured-kv-row">
                  <dt>Methodology</dt>
                  <dd>
                    <StructuredValue value={planMeta.methodology} fieldKey="methodology" />
                  </dd>
                </div>
              )}
              {planMeta.scope && (
                <div className="structured-kv-row">
                  <dt>Scope</dt>
                  <dd>
                    <StructuredValue value={planMeta.scope} fieldKey="scope" />
                  </dd>
                </div>
              )}
              {planMeta.interfaces !== undefined && (
                <div className="structured-kv-row">
                  <dt>Interfaces</dt>
                  <dd>
                    <StructuredValue value={planMeta.interfaces} fieldKey="interfaces" />
                  </dd>
                </div>
              )}
              {planMeta.relatedArtifacts !== undefined && (
                <div className="structured-kv-row">
                  <dt>Related artifacts</dt>
                  <dd>
                    <StructuredValue value={planMeta.relatedArtifacts} fieldKey="related_artifacts" />
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {planMeta?.kind === 'outcome' && (
          <section className="flow-attr-section" aria-label="Verification and outcome">
            <h3>Checks, Guardrails &amp; Outcome</h3>
            <dl className="structured-kv is-nested">
              {planMeta.essentialChecks.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Essential checks</dt>
                  <dd>
                    <StructuredValue value={planMeta.essentialChecks} fieldKey="essential_checks" />
                  </dd>
                </div>
              )}
              {planMeta.optionalDiagnostics.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Diagnostics</dt>
                  <dd>
                    <StructuredValue value={planMeta.optionalDiagnostics} fieldKey="optional_diagnostics" />
                  </dd>
                </div>
              )}
              {planMeta.stoppingConditions.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Stopping conditions</dt>
                  <dd>
                    <StructuredValue value={planMeta.stoppingConditions} fieldKey="stopping_conditions" />
                  </dd>
                </div>
              )}
              {planMeta.outcome && (
                <div className="structured-kv-row">
                  <dt>Retained outcome</dt>
                  <dd>
                    <StructuredValue value={planMeta.outcome} fieldKey="outcome" />
                  </dd>
                </div>
              )}
              {planMeta.products !== undefined && (
                <div className="structured-kv-row">
                  <dt>Products</dt>
                  <dd>
                    <StructuredValue value={planMeta.products} fieldKey="products" />
                  </dd>
                </div>
              )}
              {planMeta.knowledgeDisposition && (
                <div className="structured-kv-row">
                  <dt>Knowledge disposition</dt>
                  <dd>
                    <StructuredValue value={planMeta.knowledgeDisposition} fieldKey="knowledge_disposition" />
                  </dd>
                </div>
              )}
              {planMeta.semanticModelDisposition && (
                <div className="structured-kv-row">
                  <dt>Semantic model disposition</dt>
                  <dd>
                    <StructuredValue value={planMeta.semanticModelDisposition} fieldKey="semantic_model_disposition" />
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {outlineMeta?.kind === 'stage' && (
          <section className="flow-attr-section" aria-label="Outline stage details">
            <h3>Stage Governance</h3>
            <dl className="structured-kv is-nested">
              <div className="structured-kv-row">
                <dt>Disposition</dt>
                <dd>
                  <Badge
                    tone={
                      outlineMeta.disposition === 'accepted'
                        ? 'green'
                        : outlineMeta.disposition === 'selected'
                          ? 'blue'
                          : outlineMeta.disposition === 'omitted'
                            ? 'muted'
                            : 'amber'
                    }
                    dot
                  >
                    {outlineMeta.disposition}
                  </Badge>
                </dd>
              </div>
              {outlineMeta.executionPath && (
                <div className="structured-kv-row">
                  <dt>Execution path</dt>
                  <dd>
                    <Chip mono>{outlineMeta.executionPath}</Chip>
                  </dd>
                </div>
              )}
              {outlineMeta.specificationId && (
                <div className="structured-kv-row">
                  <dt>Linked specification</dt>
                  <dd>
                    {onOpenSpecification ? (
                      <button
                        type="button"
                        className="link-button mono"
                        onClick={() => onOpenSpecification(outlineMeta.specificationId!)}
                      >
                        {outlineMeta.specificationId}
                      </button>
                    ) : (
                      <Copyable value={outlineMeta.specificationId} className="mono" />
                    )}
                  </dd>
                </div>
              )}
              {outlineMeta.taskPlanId && (
                <div className="structured-kv-row">
                  <dt>Linked task plan</dt>
                  <dd>
                    {onOpenTaskPlan ? (
                      <button
                        type="button"
                        className="link-button mono"
                        onClick={() => onOpenTaskPlan(outlineMeta.taskPlanId!)}
                      >
                        {outlineMeta.taskPlanId}
                      </button>
                    ) : (
                      <Copyable value={outlineMeta.taskPlanId} className="mono" />
                    )}
                  </dd>
                </div>
              )}
              {outlineMeta.reason && (
                <div className="structured-kv-row">
                  <dt>Reason</dt>
                  <dd>{outlineMeta.reason}</dd>
                </div>
              )}
              {outlineMeta.allocatedRules.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Allocated rules</dt>
                  <dd>
                    <div className="flow-repositories">
                      {outlineMeta.allocatedRules.map(rule => (
                        <Chip key={rule} mono>
                          {rule}
                        </Chip>
                      ))}
                    </div>
                  </dd>
                </div>
              )}
              {outlineMeta.allocatedSkills.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Allocated skills</dt>
                  <dd>
                    <div className="flow-repositories">
                      {outlineMeta.allocatedSkills.map(skill => (
                        <Chip key={skill} mono>
                          {skill}
                        </Chip>
                      ))}
                    </div>
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {outlineMeta?.kind === 'module' && (
          <section className="flow-attr-section" aria-label="Module boundary">
            <h3>Module Boundary</h3>
            <dl className="structured-kv is-nested">
              {outlineMeta.owns.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Owns</dt>
                  <dd>
                    <StructuredValue value={outlineMeta.owns} fieldKey="owns" />
                  </dd>
                </div>
              )}
              {outlineMeta.excludes.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Excludes</dt>
                  <dd>
                    <StructuredValue value={outlineMeta.excludes} fieldKey="excludes" />
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {(outlineMeta?.kind === 'flow' || outlineMeta?.kind === 'flow-step') && (
          <section className="flow-attr-section" aria-label="Outline business flow details">
            <h3>Business Flow Context</h3>
            <dl className="structured-kv is-nested">
              <div className="structured-kv-row">
                <dt>Flow kind</dt>
                <dd>
                  <Badge
                    tone={
                      outlineMeta.flowKind === 'failure'
                        ? 'red'
                        : outlineMeta.flowKind === 'concurrency'
                          ? 'purple'
                          : outlineMeta.flowKind === 'alternative'
                            ? 'cyan'
                            : 'blue'
                    }
                    dot
                  >
                    {outlineMeta.flowKind}
                  </Badge>
                </dd>
              </div>
              {outlineMeta.kind === 'flow' && outlineMeta.steps.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Steps</dt>
                  <dd>
                    <ol>
                      {outlineMeta.steps.map((stepText, idx) => (
                        <li key={idx}>{stepText}</li>
                      ))}
                    </ol>
                  </dd>
                </div>
              )}
              {outlineMeta.stageIds.length > 0 && (
                <div className="structured-kv-row">
                  <dt>Stages traversed</dt>
                  <dd>
                    <div className="flow-cross-links">
                      {outlineMeta.stageIds.map(stageId => (
                        <button
                          key={stageId}
                          type="button"
                          onClick={() => (onOpenOutlineStage ? onOpenOutlineStage(stageId) : onSelect(stageId))}
                        >
                          <span className="mono">{stageId}</span>
                          <small>Open in Stages &amp; Contracts</small>
                        </button>
                      ))}
                    </div>
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {p.scope.source_kind === 'specification' && !isTaskPlan && !isOutline && (
          <section className="flow-related-work" aria-busy={taskBusy}>
            <h3>Related work</h3>
            <div className="segmented" aria-label="Task link scope">
              {(['direct', 'descendant'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  disabled={taskBusy}
                  aria-pressed={taskPage?.task_links?.mode === mode}
                  onClick={() => onTasks(mode)}
                >
                  {mode === 'direct' ? 'Direct links' : 'Descendant links'}
                </button>
              ))}
            </div>
            <div
              className={'flow-error-slot flow-task-error-slot' + (taskError ? ' is-active' : '')}
              aria-live="assertive"
              aria-atomic="true"
            >
              {taskError && (
                <p className="flow-message warning" role="alert">
                  {taskError}
                </p>
              )}
            </div>
            <small>Task links: {taskBusy ? 'loading' : (taskPage?.coverage.tasks ?? 'unloaded')}</small>
            {taskPage?.task_links?.entries.length ? (
              <ul>
                {taskPage.task_links.entries.map(link => (
                  <li key={link.link_id}>
                    <button type="button" className="link-button" disabled={busy || taskBusy} onClick={() => onTask(link.link_id)}>
                      {link.reference.artifact.id}
                      {link.reference.step_id ? ' / ' + link.reference.step_id : ''}
                    </button>
                    {taskPage.task_links!.mode === 'descendant' && <small>{link.node_id}</small>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                {taskPage?.coverage.tasks === 'complete'
                  ? 'No task links are declared in this scope.'
                  : taskPage?.coverage.tasks === 'unavailable'
                    ? 'Task links are unavailable.'
                    : 'Select a link scope to load related work.'}
              </p>
            )}
            {taskPage?.next_cursor && (
              <button type="button" disabled={taskBusy} onClick={() => onTasks(taskPage.task_links!.mode, true)}>
                Load more task links
              </button>
            )}
          </section>
        )}

        {showFallbackGlobal && (
          <details className="flow-authority">
            <summary>Applicable obligations</summary>
            {!!node.obligation_ids?.length && <p className="mono">{node.obligation_ids.join(', ')}</p>}
            {p.global_authority!.map(a => (
              <article key={a.id}>
                <Copyable value={a.id} className="mono" />
                <p>{a.text ?? a.constraint}</p>
              </article>
            ))}
          </details>
        )}
      </div>
    </section>
  );
}
