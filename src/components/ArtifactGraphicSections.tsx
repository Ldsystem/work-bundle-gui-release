import type {ReactNode} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  ListChecks,
  Network,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {statusTone} from './dashboard/display.ts';
import {Badge, Chip, type Tone} from './viz/Badge.tsx';
import {Copyable} from './viz/Copy.tsx';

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

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(v => asText(v))
    .filter((v): v is string => Boolean(v));
}

function ownEntries(rec: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(rec).filter(([k, v]) => !k.startsWith('__') && v !== undefined);
}

function firstText(rec: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const k of keys) {
    const t = asText(rec[k]);
    if (t) return t;
  }
  return null;
}

function hasContent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return ownEntries(value).length > 0;
  return true;
}

const NON_METRIC_KEYS = new Set([
  'schema_version',
  'version',
  'order',
  'port',
  'timeout',
  'timeout_ms',
  'line',
  'column',
  'width',
  'height',
  'x',
  'y',
]);

const STATUS_FIELD_RE = /^(?:status|state|verdict|result|result_state|severity|level|kind|disposition|action)$/;
const COPYABLE_CELL_RE = /^(?:id|path|sha256|target_sha256|product_sha256|specification_id|plan_id|phase_id|task_id|commit|ref|[a-z_]+_id|[a-z_]+_path)$/;

/** Detect small non-negative numeric summary maps suitable for a proportional gauge strip. */
export function isMetricCountRecord(record: Record<string, unknown>): Array<[string, number]> | null {
  const entries = ownEntries(record);
  if (entries.length < 2 || entries.length > 6) return null;
  const nums: Array<[string, number]> = [];
  for (const [k, v] of entries) {
    if (NON_METRIC_KEYS.has(k)) return null;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
    nums.push([k, v]);
  }
  return nums;
}

const METRIC_TONE_CYCLE: readonly Tone[] = ['cyan', 'blue', 'purple', 'green', 'amber'];

function metricEntryTone(key: string, idx: number): Tone {
  const low = key.toLowerCase();
  if (/pass|covered|complete|done|success|accept|ok|satisfied/.test(low)) return 'green';
  if (/fail|error|block|reject|critical|miss|unresolved/.test(low)) return 'red';
  if (/skip|warn|pend|open|partial|remain|defer/.test(low)) return 'amber';
  if (/total|count|all/.test(low)) return 'cyan';
  return METRIC_TONE_CYCLE[idx % METRIC_TONE_CYCLE.length]!;
}

/** Proportional segmented visual gauge + numeric readout for metric summary records. */
export function MetricGaugeVisual({
  record,
  formatLabel,
}: {
  record: Record<string, unknown>;
  formatLabel: (key: string) => string;
}) {
  const pairs = isMetricCountRecord(record);
  if (!pairs) return null;

  // Prefer explicit breakdown keys when a total key sits alongside parts, otherwise sum parts.
  const totalEntry = pairs.find(([k]) => /_total$|^total$/.test(k.toLowerCase()));
  const partEntries = totalEntry ? pairs.filter(([k]) => k !== totalEntry[0]) : pairs;
  const denominator = totalEntry && totalEntry[1] > 0
    ? totalEntry[1]
    : partEntries.reduce((acc, [, n]) => acc + n, 0);

  return (
    <div className="ag-metric-gauge" data-graphic="metric-gauge">
      {denominator > 0 && partEntries.length > 0 && (
        <div className="track ag-gauge-track" aria-hidden="true">
          {partEntries.map(([k, val], i) => {
            if (val <= 0) return null;
            const pct = Math.max(4, Math.min(100, (val / denominator) * 100));
            return (
              <span
                key={k}
                className={`seg tone-${metricEntryTone(k, i)}`}
                style={{width: `${pct.toFixed(1)}%`}}
              />
            );
          })}
        </div>
      )}
      <div className="ag-metric-tiles">
        {pairs.map(([k, val], i) => (
          <div key={k} className={`ag-metric-tile tone-${metricEntryTone(k, i)}`}>
            <span className="ag-metric-label">{formatLabel(k)}</span>
            <strong className="ag-metric-num mono">{val}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Detect homogeneous arrays of flat records suitable for semantic tabular display. */
export function detectHomogeneousTable(items: readonly unknown[]): {columns: string[]; rows: Record<string, unknown>[]} | null {
  if (items.length < 2 || items.length > 80) return null;
  const rows: Record<string, unknown>[] = [];
  const columns: string[] = [];
  const colSet = new Set<string>();

  for (const item of items) {
    if (!isRecord(item)) return null;
    const entries = ownEntries(item);
    if (!entries.length) return null;
    rows.push(item);
    for (const [k, v] of entries) {
      if (isRecord(v)) return null;
      if (Array.isArray(v)) {
        if (v.length > 4) return null;
        for (const sub of v) {
          if (sub !== null && sub !== undefined && typeof sub === 'object') return null;
          if (typeof sub === 'string' && (sub.includes('\n') || sub.length > 40)) return null;
        }
      } else if (typeof v === 'string' && (v.includes('\n') || v.length > 120)) {
        return null;
      }
      if (!colSet.has(k)) {
        colSet.add(k);
        columns.push(k);
        if (columns.length > 6) return null;
      }
    }
  }

  if (columns.length < 2) return null;
  return {columns, rows};
}

/** Clean tabular data grid for homogeneous arrays of structured YAML/JSON records. */
export function SmartDataGridVisual({
  items,
  formatLabel,
  caption = 'Structured records',
}: {
  items: readonly unknown[];
  formatLabel: (key: string) => string;
  caption?: string;
}) {
  const table = detectHomogeneousTable(items);
  if (!table) return null;

  return (
    <div className="ag-data-table-wrap" data-graphic="smart-data-grid">
      <table className="ag-data-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {table.columns.map(col => (
              <th key={col} scope="col">{formatLabel(col)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIdx) => (
            <tr key={asText(row.id) ?? String(rowIdx)}>
              {table.columns.map(col => {
                const val = row[col];
                return (
                  <td key={col}>
                    {val === undefined || val === null ? (
                      <span className="muted">-</span>
                    ) : typeof val === 'boolean' ? (
                      <Badge tone={val ? 'green' : 'muted'}>{val ? 'Yes' : 'No'}</Badge>
                    ) : typeof val === 'number' ? (
                      <span className="mono">{val}</span>
                    ) : Array.isArray(val) ? (
                      val.length === 0 ? (
                        <span className="muted">None</span>
                      ) : (
                        <div className="structured-chip-list">
                          {val.map((sub, j) => (
                            <Chip key={j} mono>{String(sub)}</Chip>
                          ))}
                        </div>
                      )
                    ) : typeof val === 'string' && STATUS_FIELD_RE.test(col) ? (
                      <Badge tone={statusTone(val)} dot>{val}</Badge>
                    ) : typeof val === 'string' && COPYABLE_CELL_RE.test(col) && val.trim().length > 0 ? (
                      <Copyable value={val.trim()} className="mono" label={`Copy ${formatLabel(col)}`} />
                    ) : (
                      <span>{String(val)}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Architectural header lineage trail + section map strip. */
export function ArtifactLineageRibbon({
  parentRefs,
  repositoryIds,
  sections,
}: {
  parentRefs: ReadonlyArray<{label: string; value: string}>;
  repositoryIds: readonly string[];
  sections: ReadonlyArray<{id: string; title: string; count: number}>;
}) {
  if (parentRefs.length === 0 && repositoryIds.length === 0 && sections.length < 2) {
    return null;
  }

  return (
    <div className="ag-lineage-ribbon" data-graphic="artifact-lineage-ribbon">
      {(parentRefs.length > 0 || repositoryIds.length > 0) && (
        <div className="ag-lineage-chain" aria-label="Artifact hierarchy and scope">
          {parentRefs.map((ref, idx) => (
            <div key={`${ref.label}-${ref.value}`} className="ag-lineage-step">
              {idx > 0 && <ArrowRight size={13} className="ag-lineage-arrow" aria-hidden="true" />}
              <span className="ag-lineage-node">
                <span className="ag-lineage-label">{ref.label}</span>
                <Copyable value={ref.value} className="mono" label={`Copy ${ref.label}`} />
              </span>
            </div>
          ))}
          {repositoryIds.length > 0 && (
            <div className="ag-lineage-step">
              {parentRefs.length > 0 && <ArrowRight size={13} className="ag-lineage-arrow" aria-hidden="true" />}
              <span className="ag-lineage-node">
                <GitBranch size={12} aria-hidden="true" />
                <span className="ag-lineage-label">Repos</span>
                <span className="ag-repo-inline">
                  {repositoryIds.map(repo => (
                    <Chip key={repo} mono>{repo}</Chip>
                  ))}
                </span>
              </span>
            </div>
          )}
        </div>
      )}
      {sections.length >= 2 && (
        <nav className="ag-section-map" aria-label="Artifact sections summary">
          {sections.map(sec => (
            <span key={sec.id} className="ag-section-pill">
              <span>{sec.title}</span>
              {sec.count > 0 && <b className="mono">{sec.count}</b>}
            </span>
          ))}
        </nav>
      )}
    </div>
  );
}

/** Connected stage / phase / task / step progression graphic. */
export function GraphicPipelineVisual({
  kind,
  items,
  summaryFields = [],
  extraFields = [],
  renderValue,
  formatLabel,
}: {
  kind: 'stage' | 'phase' | 'task' | 'step';
  items: readonly unknown[];
  summaryFields?: ReadonlyArray<{key: string; label: string; value: unknown}>;
  extraFields?: ReadonlyArray<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
  formatLabel: (key: string) => string;
}) {
  const kindLabel =
    kind === 'stage' ? 'Stage' : kind === 'phase' ? 'Phase' : kind === 'task' ? 'Task' : 'Step';

  return (
    <div className="ag-pipeline-wrap" data-graphic="pipeline" data-pipeline-kind={kind}>
      {summaryFields.length > 0 && (
        <div className="ag-context-strip">
          {summaryFields.map(field => (
            <div key={field.key} className="ag-context-block" data-field-key={field.key}>
              <div className="ag-sub-label">{field.label}</div>
              <div>{renderValue(field.value, field.key)}</div>
            </div>
          ))}
        </div>
      )}

      {items.length > 0 && (
        <ol className="ag-pipeline">
          {items.map((raw, idx) => {
            const isObj = isRecord(raw);
            const idVal = isObj ? firstText(raw, ['id', 'step_id', 'phase_id', 'task_id']) : null;
            const orderVal = isObj && typeof raw.order === 'number' ? raw.order : idx + 1;
            const statusVal = isObj ? firstText(raw, ['status', 'result_state', 'state', 'verdict']) : null;
            const titleVal = isObj
              ? firstText(raw, ['title', 'name', 'summary', 'goal', 'text', 'description']) ?? idVal ?? `${kindLabel} ${orderVal}`
              : asText(raw) ?? `${kindLabel} ${idx + 1}`;
            const summaryVal =
              isObj && firstText(raw, ['title', 'name'])
                ? firstText(raw, ['summary', 'description', 'goal', 'purpose', 'rationale'])
                : null;
            const deps = isObj ? asStringList(raw.depends_on) : [];
            const srcIds = isObj ? asStringList(raw.source_ids) : [];
            const specId = isObj ? firstText(raw, ['specification_id', 'plan_id']) : null;
            const taskPlanId = isObj ? firstText(raw, ['task_plan_id']) : null;

            const consumed = new Set([
              'id', 'step_id', 'phase_id', 'task_id', 'order', 'status', 'result_state', 'state', 'verdict',
              'title', 'name', 'summary', 'description', 'goal', 'purpose', 'rationale', 'text',
              'depends_on', 'source_ids', 'specification_id', 'plan_id', 'task_plan_id',
            ]);
            const remaining = isObj ? ownEntries(raw).filter(([k]) => !consumed.has(k)) : [];
            const tone = statusVal ? statusTone(statusVal) : 'cyan';

            return (
              <li key={idVal ?? String(idx)} className="ag-pipeline-item">
                {idx > 0 && (
                  <span className="ag-pipeline-connector" aria-hidden="true">
                    <ArrowRight size={14} />
                  </span>
                )}
                <div className={`ag-pipeline-node tone-${tone}`}>
                  <div className="ag-pipeline-head">
                    <span className="ag-order-badge mono">{orderVal}</span>
                    {idVal && <Copyable value={idVal} className="mono ag-node-id" label={`Copy ${kindLabel} ID`} />}
                    {statusVal && (
                      <Badge tone={tone} dot>
                        {statusVal}
                      </Badge>
                    )}
                  </div>
                  <strong className="ag-pipeline-title">{titleVal}</strong>
                  {summaryVal && <p className="ag-pipeline-summary">{summaryVal}</p>}
                  {(deps.length > 0 || srcIds.length > 0 || specId || taskPlanId) && (
                    <div className="ag-pipeline-links">
                      {specId && <Copyable value={specId} className="mono" label="Copy specification ID" />}
                      {taskPlanId && <Copyable value={taskPlanId} className="mono" label="Copy task plan ID" />}
                      {deps.map(dep => (
                        <Chip key={`dep-${dep}`} mono>after {dep}</Chip>
                      ))}
                      {srcIds.map(sid => (
                        <Chip key={`src-${sid}`} mono>{sid}</Chip>
                      ))}
                    </div>
                  )}
                  {remaining.length > 0 && (
                    <div className="ag-node-extras">
                      {remaining.map(([k, v]) => (
                        <div key={k} className="ag-node-extra-row">
                          <span className="ag-mini-label">{formatLabel(k)}</span>
                          <div>{renderValue(v, k)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {extraFields.length > 0 && (
        <div className="ag-extra-blocks">
          {extraFields.map(field => (
            <div key={field.key} className="ag-context-block" data-field-key={field.key}>
              <div className="ag-sub-label">{field.label}</div>
              <div>{renderValue(field.value, field.key)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Expressive inline diagram for business_flow and implementation_flow YAML objects. */
export function GraphicInlineFlowVisual({
  flow,
  renderValue,
}: {
  flow: Record<string, unknown>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
}) {
  const nodes = Array.isArray(flow.nodes) ? flow.nodes.filter(isRecord) : [];
  const relations = Array.isArray(flow.relations) ? flow.relations.filter(isRecord) : [];
  const gaps = Array.isArray(flow.gaps) ? flow.gaps.filter(isRecord) : [];
  const observations = Array.isArray(flow.observations) ? flow.observations.filter(isRecord) : [];

  const titleById = new Map<string, string>();
  for (const n of nodes) {
    const id = asText(n.id);
    const title = asText(n.title) ?? id;
    if (id && title) titleById.set(id, title);
  }

  return (
    <div className="ag-inline-flow" data-graphic="inline-flow">
      <div className="structured-flow-counts">
        <Badge tone="cyan"><Network size={12} aria-hidden="true" /> {nodes.length} node{nodes.length === 1 ? '' : 's'}</Badge>
        <Chip>{relations.length} relation{relations.length === 1 ? '' : 's'}</Chip>
        {gaps.length > 0 && <Badge tone="amber">{gaps.length} gap{gaps.length === 1 ? '' : 's'}</Badge>}
        {observations.length > 0 && <Chip>{observations.length} observation{observations.length === 1 ? '' : 's'}</Chip>}
      </div>

      {nodes.length > 0 && (
        <div className="ag-flow-nodes-grid">
          {nodes.map((node, idx) => {
            const id = asText(node.id);
            const title = asText(node.title) ?? id ?? `Node ${idx + 1}`;
            const summary = asText(node.summary);
            const kind = asText(node.kind);
            const semState = asText(node.semantic_state);
            const repos = asStringList(node.repository_ids);
            const oblIds = asStringList(node.obligation_ids);
            const targetIds = asStringList(node.business_target_ids);
            const tone: Tone = semState === 'proposed' ? 'amber' : kind === 'capability' || kind === 'behavior' ? 'blue' : kind === 'component' ? 'purple' : 'cyan';

            return (
              <div key={id ?? String(idx)} className={`ag-flow-node-card tone-${tone}`}>
                <div className="ag-flow-node-head">
                  {kind && <Badge tone={tone}>{kind}</Badge>}
                  {id && <Copyable value={id} className="mono" label="Copy node ID" />}
                </div>
                <strong className="ag-flow-node-title">{title}</strong>
                {summary && <p className="ag-flow-node-summary">{summary}</p>}
                {(repos.length > 0 || oblIds.length > 0 || targetIds.length > 0) && (
                  <div className="ag-flow-node-tags">
                    {repos.map(r => <Chip key={`r-${r}`} mono>{r}</Chip>)}
                    {oblIds.map(o => <Badge key={`o-${o}`} tone="blue">{o}</Badge>)}
                    {targetIds.map(t => <Badge key={`t-${t}`} tone="green">{t}</Badge>)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {relations.length > 0 && (
        <div className="ag-relation-diagram" aria-label="Directed flow relations">
          <div className="ag-sub-label">Directed relations</div>
          <ul className="ag-relation-list">
            {relations.map((rel, idx) => {
              const srcId = asText(rel.source_id) ?? '?';
              const dstId = asText(rel.target_id) ?? '?';
              const srcTitle = titleById.get(srcId) ?? srcId;
              const dstTitle = titleById.get(dstId) ?? dstId;
              const relLabel = asText(rel.label) ?? asText(rel.kind) ?? 'relates to';
              const cond = asText(rel.condition);
              return (
                <li key={asText(rel.id) ?? String(idx)} className="ag-relation-row">
                  <span className="ag-relation-endpoint">{srcTitle}</span>
                  <span className="ag-relation-edge" aria-hidden="true">
                    <span className="ag-relation-pill">
                      {relLabel}
                      {cond ? ` · ${cond}` : ''}
                    </span>
                    <ArrowRight size={13} />
                  </span>
                  <span className="ag-relation-endpoint">{dstTitle}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {gaps.length > 0 && (
        <details className="structured-disclosure" open>
          <summary>Gaps ({gaps.length})</summary>
          <ul className="structured-card-list">
            {gaps.map((gap, index) => (
              <li key={asText(gap.id) ?? String(index)}>{renderValue(gap, 'gaps')}</li>
            ))}
          </ul>
        </details>
      )}

      {observations.length > 0 && (
        <details className="structured-disclosure">
          <summary>Observations ({observations.length})</summary>
          <ul className="structured-card-list">
            {observations.map((obs, index) => (
              <li key={asText(obs.id) ?? String(index)}>{renderValue(obs, 'observations')}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** 3-column dataflow diagram for interfaces, source files, target files, and symbols. */
export function InterfaceDataflowVisual({
  fields,
  renderValue,
}: {
  fields: ReadonlyArray<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
}) {
  const byKey = new Map(fields.map(f => [f.key, f.value]));
  const sourceFiles = byKey.get('source_files');
  const targetFiles = byKey.get('target_files');
  const targetSymbols = byKey.get('target_symbols');
  const interfacesVal = byKey.get('interfaces');
  const ifaceRec = isRecord(interfacesVal) ? interfacesVal : null;
  const consumes = ifaceRec?.consumes;
  const produces = ifaceRec?.produces;
  const extraIfaceEntries = ifaceRec
    ? ownEntries(ifaceRec).filter(([k]) => k !== 'consumes' && k !== 'produces')
    : [];
  const unhandled = fields.filter(
    f => !['source_files', 'target_files', 'target_symbols', 'interfaces'].includes(f.key),
  );

  return (
    <div className="ag-dataflow-wrap" data-graphic="interface-dataflow">
      <div className="ag-dataflow-grid">
        <div className="ag-dataflow-col tone-blue">
          <div className="ag-dataflow-col-head">Inputs &amp; Sources</div>
          {hasContent(consumes) && (
            <div className="ag-dataflow-group">
              <span className="ag-mini-label">Consumes</span>
              {renderValue(consumes, 'consumes')}
            </div>
          )}
          {hasContent(sourceFiles) && (
            <div className="ag-dataflow-group">
              <span className="ag-mini-label">Source files</span>
              {renderValue(sourceFiles, 'source_files')}
            </div>
          )}
          {!hasContent(consumes) && !hasContent(sourceFiles) && <span className="muted">None declared</span>}
        </div>

        <span className="ag-dataflow-arrow" aria-hidden="true">
          <ArrowRight size={16} />
        </span>

        <div className="ag-dataflow-col tone-cyan">
          <div className="ag-dataflow-col-head">Modified Scope &amp; Symbols</div>
          {hasContent(targetFiles) && (
            <div className="ag-dataflow-group">
              <span className="ag-mini-label">Target files</span>
              {renderValue(targetFiles, 'target_files')}
            </div>
          )}
          {hasContent(targetSymbols) && (
            <div className="ag-dataflow-group">
              <span className="ag-mini-label">Target symbols</span>
              {renderValue(targetSymbols, 'target_symbols')}
            </div>
          )}
          {!hasContent(targetFiles) && !hasContent(targetSymbols) && <span className="muted">None declared</span>}
        </div>

        <span className="ag-dataflow-arrow" aria-hidden="true">
          <ArrowRight size={16} />
        </span>

        <div className="ag-dataflow-col tone-green">
          <div className="ag-dataflow-col-head">Produces &amp; Contracts</div>
          {hasContent(produces) && (
            <div className="ag-dataflow-group">
              <span className="ag-mini-label">Produces</span>
              {renderValue(produces, 'produces')}
            </div>
          )}
          {extraIfaceEntries.map(([k, v]) => (
            <div key={k} className="ag-dataflow-group">
              <span className="ag-mini-label">{k.replaceAll('_', ' ')}</span>
              {renderValue(v, k)}
            </div>
          ))}
          {interfacesVal !== undefined && !ifaceRec && renderValue(interfacesVal, 'interfaces')}
          {!hasContent(produces) && extraIfaceEntries.length === 0 && (!interfacesVal || ifaceRec) && (
            <span className="muted">None declared</span>
          )}
        </div>
      </div>

      {unhandled.length > 0 && (
        <div className="ag-extra-blocks">
          {unhandled.map(field => (
            <div key={field.key} className="ag-context-block" data-field-key={field.key}>
              <div className="ag-sub-label">{field.label}</div>
              <div>{renderValue(field.value, field.key)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Verdict scorecard, coverage bar, and finding/test breakdown for review artifacts. */
export function ReviewScorecardVisual({
  mode,
  verdict,
  fields,
  renderValue,
  formatLabel,
}: {
  mode: 'implementation' | 'final';
  verdict?: string | null;
  fields: ReadonlyArray<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
  formatLabel: (key: string) => string;
}) {
  const byKey = new Map(fields.map(f => [f.key, f.value]));
  const archiveReady = byKey.get('archive_ready');
  const reasons = asStringList(byKey.get('reasons'));
  const findings = Array.isArray(byKey.get('findings')) ? (byKey.get('findings') as unknown[]) : null;
  const coverage = isRecord(byKey.get('coverage')) ? (byKey.get('coverage') as Record<string, unknown>) : null;
  const testOutcomes = byKey.get('test_outcomes');
  const reviewedObls = byKey.get('reviewed_obligations');
  const focusedObs = byKey.get('focused_observations');
  const acceptedResults = byKey.get('accepted_results');
  const acceptedReviews = byKey.get('accepted_reviews');

  const consumed = new Set([
    'archive_ready', 'reasons', 'findings', 'coverage', 'test_outcomes',
    'reviewed_obligations', 'focused_observations', 'accepted_results', 'accepted_reviews',
  ]);
  const extras = fields.filter(f => !consumed.has(f.key));

  const gateTone: Tone =
    verdict ? statusTone(verdict) : archiveReady === true ? 'green' : archiveReady === false ? 'amber' : 'cyan';

  return (
    <div className="ag-scorecard" data-graphic="review-scorecard" data-review-mode={mode}>
      {(verdict || typeof archiveReady === 'boolean' || reasons.length > 0) && (
        <div className={`ag-verdict-banner tone-${gateTone}`}>
          <div className="ag-verdict-head">
            <ShieldCheck size={16} aria-hidden="true" />
            {verdict && (
              <Badge tone={statusTone(verdict)} dot>
                Verdict: {verdict}
              </Badge>
            )}
            {typeof archiveReady === 'boolean' && (
              <Badge tone={archiveReady ? 'green' : 'amber'} dot>
                Archive ready: {archiveReady ? 'Yes' : 'No'}
              </Badge>
            )}
          </div>
          {reasons.length > 0 && (
            <ul className="ag-verdict-reasons">
              {reasons.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          )}
        </div>
      )}

      {coverage && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Coverage</div>
          {isMetricCountRecord(coverage) ? (
            <MetricGaugeVisual record={coverage} formatLabel={formatLabel} />
          ) : (
            renderValue(coverage, 'coverage')
          )}
        </div>
      )}

      {findings !== null && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Findings ({findings.length})</div>
          {findings.length === 0 ? (
            <p className="ag-pass-line"><CheckCircle2 size={14} aria-hidden="true" /> Zero findings reported.</p>
          ) : (
            <div className="ag-findings-stack">
              {findings.map((f, idx) => {
                const rec = isRecord(f) ? f : null;
                const sev = rec ? firstText(rec, ['severity', 'level', 'status']) : null;
                const tone: Tone = sev ? statusTone(sev) : 'amber';
                return (
                  <div key={(rec && asText(rec.id)) ?? String(idx)} className={`ag-finding-card tone-${tone}`}>
                    {renderValue(f, 'findings')}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {testOutcomes !== undefined && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Test outcomes</div>
          {renderValue(testOutcomes, 'test_outcomes')}
        </div>
      )}

      {reviewedObls !== undefined && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Reviewed obligations</div>
          {renderValue(reviewedObls, 'reviewed_obligations')}
        </div>
      )}

      {focusedObs !== undefined && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Focused observations</div>
          {renderValue(focusedObs, 'focused_observations')}
        </div>
      )}

      {(acceptedResults !== undefined || acceptedReviews !== undefined) && (
        <div className="ag-split-grid">
          {acceptedResults !== undefined && (
            <div className="ag-context-block">
              <div className="ag-sub-label">Accepted results</div>
              {renderValue(acceptedResults, 'accepted_results')}
            </div>
          )}
          {acceptedReviews !== undefined && (
            <div className="ag-context-block">
              <div className="ag-sub-label">Accepted reviews</div>
              {renderValue(acceptedReviews, 'accepted_reviews')}
            </div>
          )}
        </div>
      )}

      {extras.length > 0 && (
        <div className="ag-extra-blocks">
          {extras.map(field => (
            <div key={field.key} className="ag-context-block" data-field-key={field.key}>
              <div className="ag-sub-label">{field.label}</div>
              <div>{renderValue(field.value, field.key)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Graphic lineage & evidence view for executor results, accepted results, and task-plan outcomes. */
export function ExecutionOutcomeVisual({
  mode,
  fields,
  renderValue,
}: {
  mode: 'executor' | 'accepted' | 'outcome';
  fields: ReadonlyArray<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
}) {
  const byKey = new Map(fields.map(f => [f.key, f.value]));
  const summaryVal = asText(byKey.get('summary'));
  const execRes = byKey.get('executor_result');
  const implRev = byKey.get('implementation_review');
  const productIdentity = byKey.get('product_identity');
  const productIdentitySha = isRecord(productIdentity) ? asText(productIdentity.sha256) : null;
  const productSha = productIdentitySha ?? asText(byKey.get('product_sha256'));
  const knowDisp = byKey.get('knowledge_disposition');
  const knowAction = byKey.get('knowledge_action');

  const hasLineageChain =
    mode === 'accepted' && (execRes !== undefined || implRev !== undefined || productSha !== null);

  return (
    <div className="ag-execution-outcome" data-graphic="execution-outcome" data-outcome-mode={mode}>
      {summaryVal && (
        <div className="ag-outcome-spotlight">
          <Sparkles size={15} aria-hidden="true" />
          <p>{summaryVal}</p>
        </div>
      )}

      {hasLineageChain && (
        <div className="ag-lineage-pipeline" aria-label="Acceptance verification lineage">
          {isRecord(execRes) && (
            <div className="ag-lineage-card tone-blue">
              <div className="ag-sub-label">Executor result</div>
              {renderValue(execRes, 'executor_result')}
            </div>
          )}
          {isRecord(execRes) && isRecord(implRev) && (
            <span className="ag-pipeline-connector" aria-hidden="true"><ArrowRight size={14} /></span>
          )}
          {isRecord(implRev) && (
            <div className="ag-lineage-card tone-purple">
              <div className="ag-sub-label">Implementation review</div>
              {renderValue(implRev, 'implementation_review')}
            </div>
          )}
          {(isRecord(execRes) || isRecord(implRev)) && productSha && (
            <span className="ag-pipeline-connector" aria-hidden="true"><ArrowRight size={14} /></span>
          )}
          {productSha && (
            <div className="ag-lineage-card tone-green">
              <div className="ag-sub-label"><GitCommitHorizontal size={12} aria-hidden="true" /> Product SHA-256</div>
              <Copyable value={productSha} className="mono" label="Copy product SHA-256" />
            </div>
          )}
        </div>
      )}

      <div className="ag-extra-blocks">
        {fields.map(field => {
          if (field.key === 'summary' && summaryVal) return null;
          if (
            hasLineageChain &&
            (field.key === 'executor_result' ||
              field.key === 'implementation_review' ||
              field.key === 'product_sha256' ||
              (field.key === 'product_identity' && productIdentitySha !== null))
          ) {
            return null;
          }
          if (mode === 'accepted' && field.key === 'knowledge_action' && knowDisp !== undefined) {
            return null;
          }
          if (field.key === 'knowledge_disposition' && mode === 'accepted' && knowAction !== undefined) {
            return (
              <div key={field.key} className="ag-context-block" data-field-key="knowledge_disposition">
                <div className="ag-sub-label">Knowledge disposition &amp; action</div>
                <div className="ag-split-inline">
                  <div>{renderValue(knowDisp, 'knowledge_disposition')}</div>
                  <div>{renderValue(knowAction, 'knowledge_action')}</div>
                </div>
              </div>
            );
          }
          if (field.key === 'changes' && Array.isArray(field.value) && field.value.length > 0) {
            return (
              <div key={field.key} className="ag-context-block" data-field-key="changes">
                <div className="ag-sub-label"><FileCode2 size={13} aria-hidden="true" /> Changed files ({field.value.length})</div>
                {renderValue(field.value, field.key)}
              </div>
            );
          }
          return (
            <div key={field.key} className="ag-context-block" data-field-key={field.key}>
              <div className="ag-sub-label">{field.label}</div>
              <div>{renderValue(field.value, field.key)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Two-column visual checks vs stopping-conditions & risk gate. */
export function VerificationGuardrailsVisual({
  fields,
  renderValue,
}: {
  fields: ReadonlyArray<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
}) {
  const positiveKeys = new Set([
    'essential_checks',
    'optional_diagnostics',
    'validation_strategy',
    'completion_criteria',
    'validation',
  ]);
  const warningKeys = new Set(['stopping_conditions', 'risks', 'barriers']);

  const positives = fields.filter(f => positiveKeys.has(f.key));
  const warnings = fields.filter(f => warningKeys.has(f.key));
  const extras = fields.filter(f => !positiveKeys.has(f.key) && !warningKeys.has(f.key));

  return (
    <div className="ag-guardrail-wrap" data-graphic="verification-guardrails">
      <div className="ag-guardrail-grid">
        {positives.length > 0 && (
          <div className="ag-guardrail-col is-checks">
            <div className="ag-guardrail-head">
              <ListChecks size={14} aria-hidden="true" />
              <span>Checks &amp; Completion Gates</span>
            </div>
            {positives.map(field => (
              <div key={field.key} className="ag-guardrail-block" data-field-key={field.key}>
                <div className="ag-sub-label">{field.label}</div>
                {renderValue(field.value, field.key)}
              </div>
            ))}
          </div>
        )}
        {warnings.length > 0 && (
          <div className="ag-guardrail-col is-guards">
            <div className="ag-guardrail-head">
              <ShieldAlert size={14} aria-hidden="true" />
              <span>Stopping Conditions &amp; Risks</span>
            </div>
            {warnings.map(field => (
              <div key={field.key} className="ag-guardrail-block" data-field-key={field.key}>
                <div className="ag-sub-label">{field.label}</div>
                {renderValue(field.value, field.key)}
              </div>
            ))}
          </div>
        )}
      </div>
      {extras.length > 0 && (
        <div className="ag-extra-blocks">
          {extras.map(field => (
            <div key={field.key} className="ag-context-block" data-field-key={field.key}>
              <div className="ag-sub-label">{field.label}</div>
              {renderValue(field.value, field.key)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Visual summary cards and tables for semantic-model and semantic-partition artifacts. */
export function SemanticModelSummaryVisual({
  sectionId,
  fields,
  renderValue,
  formatLabel,
}: {
  sectionId: string;
  fields: ReadonlyArray<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
  formatLabel: (key: string) => string;
}) {
  const byKey = new Map(fields.map(f => [f.key, f.value]));
  const summaryText = asText(byKey.get('summary'));
  const scopeVal = byKey.get('scope');
  const relationsPresent = byKey.get('relations_present');
  const basis = isRecord(byKey.get('basis')) ? (byKey.get('basis') as Record<string, unknown>) : null;
  const group = isRecord(byKey.get('group')) ? (byKey.get('group') as Record<string, unknown>) : null;
  const modelId = asText(byKey.get('model_id'));
  const partitions = Array.isArray(byKey.get('partitions'))
    ? (byKey.get('partitions') as unknown[]).filter(isRecord)
    : null;
  const nodes = Array.isArray(byKey.get('nodes')) ? (byKey.get('nodes') as unknown[]) : null;
  const relations = Array.isArray(byKey.get('relations')) ? (byKey.get('relations') as unknown[]) : null;

  const consumed = new Set([
    'summary',
    'scope',
    'relations_present',
    'basis',
    'group',
    'model_id',
    'partitions',
    'nodes',
    'relations',
  ]);
  const extras = fields.filter(f => !consumed.has(f.key));

  const basisRepos = basis ? asStringList(basis.repository_ids) : [];
  const basisRefs = basis && Array.isArray(basis.references) ? basis.references.filter(isRecord) : [];
  const totalPartitionNodes = partitions
    ? partitions.reduce((acc, p) => acc + (typeof p.node_count === 'number' ? p.node_count : 0), 0)
    : 0;
  const totalPartitionRelations = partitions
    ? partitions.reduce((acc, p) => acc + (typeof p.relation_count === 'number' ? p.relation_count : 0), 0)
    : 0;
  const uniquePartitionRepos = partitions
    ? Array.from(
        new Set(
          partitions.flatMap(p => (isRecord(p.group) ? asStringList(p.group.repository_ids) : [])),
        ),
      )
    : [];

  return (
    <div className="ag-semantic-model-visual" data-graphic="semantic-model" data-section={sectionId}>
      {summaryText && (
        <div className="ag-semantic-summary-banner">
          <Network size={16} aria-hidden="true" />
          <p>{summaryText}</p>
        </div>
      )}

      {(modelId || group || typeof relationsPresent === 'boolean' || scopeVal !== undefined) && (
        <div className="ag-semantic-meta-strip">
          {modelId && <Badge tone="blue">Model: <Copyable value={modelId} /></Badge>}
          {group && asStringList(group.repository_ids).map(repo => (
            <Badge key={repo} tone="cyan">Repo: {repo}</Badge>
          ))}
          {group && asText(group.capability_id) && (
            <Badge tone="purple">Capability: <Copyable value={asText(group.capability_id)!} /></Badge>
          )}
          {group && asText(group.node_id) && (
            <Badge tone="green">Node: <Copyable value={asText(group.node_id)!} /></Badge>
          )}
          {typeof relationsPresent === 'boolean' && (
            <Badge tone={relationsPresent ? 'green' : 'muted'} dot>
              Relations: {relationsPresent ? 'Present' : 'Empty'}
            </Badge>
          )}
          {scopeVal !== undefined && asText(scopeVal) && (
            <Badge tone="muted">Scope: {asText(scopeVal)}</Badge>
          )}
        </div>
      )}

      {partitions && (
        <>
          <div className="ag-metric-tiles">
            <div className="ag-metric-tile tone-cyan">
              <span className="ag-metric-label">Partitions</span>
              <strong className="ag-metric-num tabular-nums">{partitions.length}</strong>
            </div>
            <div className="ag-metric-tile tone-blue">
              <span className="ag-metric-label">Nodes</span>
              <strong className="ag-metric-num tabular-nums">{totalPartitionNodes}</strong>
            </div>
            <div className="ag-metric-tile tone-purple">
              <span className="ag-metric-label">Relations</span>
              <strong className="ag-metric-num tabular-nums">{totalPartitionRelations}</strong>
            </div>
            <div className="ag-metric-tile tone-green">
              <span className="ag-metric-label">Repositories</span>
              <strong className="ag-metric-num tabular-nums">{uniquePartitionRepos.length}</strong>
            </div>
          </div>
          {partitions.length > 0 && (
            <div className="ag-data-table-wrap">
              <table className="ag-data-table">
                <thead>
                  <tr>
                    <th>Repositories</th>
                    <th>Scope group</th>
                    <th>Nodes</th>
                    <th>Relations</th>
                    <th>Partition file</th>
                  </tr>
                </thead>
                <tbody>
                  {partitions.map((part, idx) => {
                    const grp = isRecord(part.group) ? part.group : null;
                    const repos = grp ? asStringList(grp.repository_ids) : [];
                    const capId = grp ? asText(grp.capability_id) : null;
                    const nodeId = grp ? asText(grp.node_id) : null;
                    const filePath = asText(part.path);
                    const fileName = filePath ? filePath.split('/').slice(-1)[0] : `partition-${idx + 1}`;
                    return (
                      <tr key={asText(part.digest) ?? filePath ?? String(idx)}>
                        <td>
                          {repos.length > 0 ? repos.join(', ') : <span className="muted">workspace</span>}
                        </td>
                        <td>
                          {nodeId ?? capId ?? <span className="muted">root</span>}
                        </td>
                        <td className="tabular-nums">{typeof part.node_count === 'number' ? part.node_count : 0}</td>
                        <td className="tabular-nums">{typeof part.relation_count === 'number' ? part.relation_count : 0}</td>
                        <td>{filePath ? <Copyable value={filePath} label={fileName} /> : fileName}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {basis && (
        <div className="ag-semantic-basis-card">
          <div className="ag-semantic-basis-head">
            <div className="ag-guardrail-head">
              <Sparkles size={14} aria-hidden="true" />
              <span>Evidence &amp; Model Basis</span>
            </div>
            <div className="ag-semantic-meta-strip">
              {asText(basis.kind) && <Badge tone="blue">{asText(basis.kind)}</Badge>}
              {asText(basis.availability) && (
                <Badge tone={statusTone(asText(basis.availability)!)} dot>
                  {asText(basis.availability)}
                </Badge>
              )}
            </div>
          </div>
          {asText(basis.summary) && <p className="ag-semantic-basis-summary">{asText(basis.summary)}</p>}
          {basisRepos.length > 0 && (
            <div className="ag-semantic-meta-strip">
              {basisRepos.map(repo => (
                <Badge key={repo} tone="cyan">Repo: {repo}</Badge>
              ))}
            </div>
          )}
          {asText(basis.revision) && (
            <div className="ag-context-block">
              <div className="ag-sub-label">Revision</div>
              <span className="mono">{asText(basis.revision)}</span>
            </div>
          )}
          {isRecord(basis.repository_revisions) && Object.keys(basis.repository_revisions).length > 0 && (
            <div className="ag-context-block" data-field-key="repository_revisions">
              <div className="ag-sub-label">Repository revisions</div>
              <div className="ag-semantic-meta-strip">
                {Object.entries(basis.repository_revisions).map(([repoId, rev]) => (
                  <Chip key={repoId} mono>{repoId}: {String(rev).slice(0, 12)}</Chip>
                ))}
              </div>
            </div>
          )}
          {basisRefs.length > 0 && (
            <div className="ag-context-block">
              <div className="ag-sub-label">Observed references ({basisRefs.length})</div>
              <div className="ag-data-table-wrap">
                <table className="ag-data-table">
                  <thead>
                    <tr>
                      <th>Path</th>
                      <th>Relation</th>
                      <th>Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {basisRefs.map((ref, idx) => (
                      <tr key={(asText(ref.path) ?? '') + String(idx)}>
                        <td>{asText(ref.path) ? <Copyable value={asText(ref.path)!} /> : '—'}</td>
                        <td>{asText(ref.relation) ?? '—'}</td>
                        <td>{asText(ref.type) ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {nodes !== null && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Nodes ({nodes.length})</div>
          {nodes.length === 0 ? (
            <p className="muted">No nodes in this partition slice (relations-only partition).</p>
          ) : (
            renderValue(nodes, 'nodes')
          )}
        </div>
      )}

      {relations !== null && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Relations ({relations.length})</div>
          {relations.length === 0 ? (
            <p className="muted">No relations recorded in this scope.</p>
          ) : (
            <div className="ag-relation-list">
              {relations.map((rel, idx) => {
                if (!isRecord(rel)) return <div key={idx}>{renderValue(rel, 'relations')}</div>;
                const src = asText(rel.source_id) ?? '—';
                const tgt = asText(rel.target_id) ?? '—';
                const label = asText(rel.label) ?? asText(rel.id) ?? 'links';
                const kind = asText(rel.kind);
                return (
                  <div key={asText(rel.id) ?? String(idx)} className="ag-relation-row">
                    <span className="mono"><Copyable value={src} /></span>
                    <ArrowRight size={14} aria-hidden="true" className="ag-dataflow-arrow" />
                    <span className="ag-relation-badge">{label}</span>
                    <ArrowRight size={14} aria-hidden="true" className="ag-dataflow-arrow" />
                    <span className="mono"><Copyable value={tgt} /></span>
                    {kind && <Badge tone="muted">{kind}</Badge>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {extras.length > 0 && (
        <div className="ag-extra-blocks">
          {extras.map(field => (
            <div key={field.key} className="ag-context-block" data-field-key={field.key}>
              <div className="ag-sub-label">{formatLabel(field.key)}</div>
              {renderValue(field.value, field.key)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Expressive summary card for agenda and sprint planning records. */
export function PlanningRecordVisual({
  family,
  status,
  fields,
  renderValue,
  formatLabel,
}: {
  family: 'agenda' | 'sprint';
  status?: string | null;
  fields: ReadonlyArray<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
  formatLabel: (key: string) => string;
}) {
  const byKey = new Map(fields.map(f => [f.key, f.value]));
  const kind = asText(byKey.get('kind'));
  const sprintId = asText(byKey.get('sprint_id'));
  const description = asText(byKey.get('description'));
  const tags = asStringList(byKey.get('tags'));
  const resolution = isRecord(byKey.get('resolution')) ? (byKey.get('resolution') as Record<string, unknown>) : null;
  const links = byKey.get('links');
  const entries = Array.isArray(byKey.get('entries')) ? (byKey.get('entries') as unknown[]) : null;
  const policy = byKey.get('policy');

  const consumed = new Set(['kind', 'sprint_id', 'description', 'tags', 'resolution', 'links', 'entries', 'policy']);
  const extras = fields.filter(f => !consumed.has(f.key));

  return (
    <div className="ag-planning-record-visual" data-graphic="planning-record" data-family={family}>
      {(kind || status || sprintId || tags.length > 0) && (
        <div className="ag-semantic-meta-strip">
          {status && (
            <Badge tone={statusTone(status)} dot>
              {status}
            </Badge>
          )}
          {kind && <Badge tone="blue">Kind: {kind}</Badge>}
          {sprintId && <Badge tone="purple">Sprint: <Copyable value={sprintId} /></Badge>}
          {tags.map(tag => (
            <Chip key={tag}>{tag}</Chip>
          ))}
        </div>
      )}

      {description && (
        <div className="ag-planning-description">
          {renderValue(description, 'description')}
        </div>
      )}

      {resolution && (
        <div className="ag-outcome-spotlight">
          <CheckCircle2 size={16} aria-hidden="true" />
          <div className="ag-planning-resolution-body">
            <div className="ag-sub-label">
              Resolution
              {asText(resolution.closed_at) ? ` · Closed ${asText(resolution.closed_at)}` : ''}
            </div>
            {asText(resolution.summary) ? (
              <p>{asText(resolution.summary)}</p>
            ) : (
              renderValue(resolution, 'resolution')
            )}
          </div>
        </div>
      )}

      {policy !== undefined && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Policy</div>
          {renderValue(policy, 'policy')}
        </div>
      )}

      {entries !== null && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Entries ({entries.length})</div>
          {renderValue(entries, 'entries')}
        </div>
      )}

      {hasContent(links) && (
        <div className="ag-context-block">
          <div className="ag-sub-label">Linked Artifacts</div>
          {renderValue(links, 'links')}
        </div>
      )}

      {extras.length > 0 && (
        <div className="ag-extra-blocks">
          {extras.map(field => (
            <div key={field.key} className="ag-context-block" data-field-key={field.key}>
              <div className="ag-sub-label">{formatLabel(field.key)}</div>
              {renderValue(field.value, field.key)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Concise alert notice if a guard finds an unsupported structure. */
export function GraphicNotice({message}: {message: string}) {
  return (
    <div className="ag-notice">
      <AlertTriangle size={14} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
