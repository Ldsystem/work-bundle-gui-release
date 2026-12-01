import {useId, type ReactNode} from 'react';
import {
  ArrowRight,
  BookOpen,
  Compass,
  Cpu,
  Eye,
  FileCode2,
  FileText,
  GitBranch,
  Layers,
  MinusCircle,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import {statusTone} from './dashboard/display.ts';
import {Badge, Chip, type Tone} from './viz/Badge.tsx';
import {CopyButton, Copyable} from './viz/Copy.tsx';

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

function hasValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.entries(value).some(([k, v]) => !k.startsWith('__') && v !== undefined);
  return true;
}

function normalizeList(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value.filter(v => v !== undefined && v !== null && !(typeof v === 'string' && !v.trim()));
  }
  if (hasValue(value)) return [value];
  return [];
}

function isFileLikePath(text: string): boolean {
  if (text.includes('\n') || text.length > 180) return false;
  if (/^\S+\/$/.test(text)) return true;
  if ((text.includes('/') || /\.[a-z0-9]{1,8}$/i.test(text)) && !/\s{2,}/.test(text) && text.split(/\s+/).length <= 3) {
    return true;
  }
  return false;
}

function dispositionTone(state: string | null): Tone {
  if (!state) return 'muted';
  const low = state.toLowerCase();
  if (low === 'required' || low === 'record' || low === 'recorded') return 'cyan';
  if (low === 'amended' || low === 'completed') return 'green';
  if (low === 'none' || low === 'not-needed' || low === 'skip' || low === 'deferred' || low === 'optional') return 'muted';
  return statusTone(state);
}

export interface PurposeOverviewVisualProps {
  purpose?: unknown;
  initialPurpose?: unknown;
  version?: unknown;
  tags?: unknown;
  executionWorkspace?: unknown;
  extraFields?: Array<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
}

/** Layered visual header & purpose flow for Overview (mirrors TruthBasisVisual surface hierarchy). */
export function PurposeOverviewVisual({
  purpose,
  initialPurpose,
  version,
  tags,
  executionWorkspace,
  extraFields = [],
  renderValue,
}: PurposeOverviewVisualProps) {
  const versionText = asText(version);
  const tagItems = normalizeList(tags)
    .map(t => asText(t))
    .filter((t): t is string => Boolean(t));

  const hasVersion = hasValue(version);
  const hasRibbon = hasVersion || tagItems.length > 0;

  const hasPurpose = hasValue(purpose);
  const hasInitial = hasValue(initialPurpose);
  const purposeStr = asText(purpose);
  const initialStr = asText(initialPurpose);

  const heroValue = hasPurpose ? purpose : hasInitial ? initialPurpose : undefined;
  const heroLabel = hasPurpose ? 'Purpose' : 'Initial User Purpose';
  const showSeparateInitial =
    hasPurpose && hasInitial && (!purposeStr || !initialStr || purposeStr !== initialStr);

  const wsEntries = isRecord(executionWorkspace)
    ? Object.entries(executionWorkspace).filter(([k, v]) => !k.startsWith('__') && v !== undefined)
    : [];

  return (
    <div className="sv-canvas" data-component="purpose-visual">
      {hasRibbon && (
        <div className="sv-ribbon">
          <div className="sv-ribbon-left">
            {hasVersion && (
              <Badge tone="cyan" dot>
                <Layers size={12} aria-hidden="true" />
                <span>{versionText ? `Spec v${versionText}` : 'Version declared'}</span>
              </Badge>
            )}
          </div>
          {tagItems.length > 0 && (
            <div className="sv-chip-cluster">
              <span className="sv-cluster-label">
                <Tag size={12} aria-hidden="true" />
                <span>Tags</span>
              </span>
              <div className="sv-chip-list">
                {tagItems.map((tag, idx) => (
                  <Chip key={`${tag}-${idx}`} mono>
                    {tag}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {heroValue !== undefined && (
        <div className="sv-hero-banner">
          <div className="sv-eyebrow">
            <Compass size={14} aria-hidden="true" />
            <span>{heroLabel}</span>
          </div>
          <div className="sv-hero-body">
            {typeof heroValue === 'string' ? (
              <p className="sv-hero-text">{heroValue.trim()}</p>
            ) : (
              renderValue(heroValue, 'purpose')
            )}
          </div>
        </div>
      )}

      {showSeparateInitial &&
        (typeof initialPurpose === 'string' && initialPurpose.trim().length > 260 ? (
          <details className="sv-disclosure">
            <summary>
              <span className="sv-disclosure-title">
                <FileText size={14} aria-hidden="true" />
                <span>Initial user request</span>
              </span>
              <span className="sv-disclosure-hint">Full request</span>
            </summary>
            <div className="sv-disclosure-body">
              <div className="sv-panel-card">
                <p className="sv-card-text">{initialPurpose.trim()}</p>
              </div>
            </div>
          </details>
        ) : (
          <section className="sv-stage-card is-blue" aria-label="Initial user request">
            <header className="sv-stage-head">
              <span className="sv-stage-title-group">
                <span className="sv-stage-icon is-blue" aria-hidden="true">
                  <FileText size={14} />
                </span>
                <h5 className="sv-stage-title">Initial user request</h5>
              </span>
            </header>
            <div className="sv-panel-card">
              {typeof initialPurpose === 'string' ? (
                <p className="sv-card-text">{initialPurpose.trim()}</p>
              ) : (
                renderValue(initialPurpose, 'initial_user_purpose')
              )}
            </div>
          </section>
        ))}

      {wsEntries.length > 0 && (
        <section
          className="sv-stage-card is-muted"
          aria-label="Execution workspace"
          data-component="execution-workspace-visual"
        >
          <header className="sv-stage-head">
            <span className="sv-stage-title-group">
              <span className="sv-stage-icon is-muted" aria-hidden="true">
                <Cpu size={14} />
              </span>
              <h5 className="sv-stage-title">Execution workspace</h5>
            </span>
            <Badge tone="muted">{wsEntries.length}</Badge>
          </header>
          <div className="structured-meta-tiles">
            {wsEntries.map(([key, val]) => (
              <div key={key} className="structured-meta-tile">
                <span className="structured-tile-label">{key.replaceAll('_', ' ')}</span>
                <div className="structured-tile-value">{renderValue(val, key)}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {extraFields.length > 0 && (
        <div className="sv-extras">
          {extraFields.map(field => (
            <div key={field.key} className="sv-extra-block" data-field-key={field.key}>
              <div className="sv-extra-label">{field.label}</div>
              <div className="sv-extra-value">{renderValue(field.value, field.key)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ScopePathList({
  items,
  tone,
  renderValue,
}: {
  items: unknown[];
  tone: 'read' | 'write' | 'forbidden';
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
}) {
  if (!items.length) return <p className="sv-muted-note">None declared.</p>;

  return (
    <ul className="scope-item-list">
      {items.map((item, idx) => {
        const text = asText(item);
        if (text && isFileLikePath(text)) {
          return (
            <li key={`${text}-${idx}`} className={`scope-path-item is-${tone}`}>
              <span className="scope-path-icon" aria-hidden="true">
                <FileCode2 size={13} />
              </span>
              <Copyable value={text} className="mono scope-path-copy" label={`Copy path ${text}`} />
            </li>
          );
        }
        return (
          <li key={idx} className={`scope-prose-item is-${tone}`}>
            {text ? <p className="sv-card-text">{text}</p> : renderValue(item)}
          </li>
        );
      })}
    </ul>
  );
}

export interface ScopeBoundariesVisualProps {
  scope: Record<string, unknown>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
  formatLabel: (key: string) => string;
}

/** Vertical graphic flow for Scope: Effects hero -> Read/Write Envelope SVG flow -> Forbidden & Non-Goals guardrails. */
export function ScopeBoundariesVisual({
  scope,
  renderValue,
  formatLabel,
}: ScopeBoundariesVisualProps) {
  const gradId = `scope-flow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const effectsVal = scope.effects;
  const effectsList = normalizeList(effectsVal);

  const readVal = scope.read ?? scope.in_scope;
  const readLabel = scope.read !== undefined ? 'Read Scope' : 'In Scope';
  const readItems = normalizeList(readVal);

  const writeVal = scope.write ?? scope.changes;
  const writeLabel = scope.write !== undefined ? 'Write Scope' : 'Changes';
  const writeItems = normalizeList(writeVal);

  const hasRead = readVal !== undefined;
  const hasWrite = writeVal !== undefined;
  const hasEnvelopePair = hasRead && hasWrite;

  const forbiddenVal = scope.forbidden;
  const forbiddenItems = normalizeList(forbiddenVal);

  const nonGoalsVal = scope.non_goals ?? scope.out_of_scope;
  const nonGoalsLabel = scope.non_goals !== undefined ? 'Non-Goals' : 'Out of Scope';
  const nonGoalsItems = normalizeList(nonGoalsVal);

  const knownKeys = new Set([
    'effects',
    'read',
    'in_scope',
    'write',
    'changes',
    'forbidden',
    'non_goals',
    'out_of_scope',
  ]);
  const extras = Object.entries(scope).filter(([k, v]) => !k.startsWith('__') && !knownKeys.has(k) && v !== undefined);

  return (
    <div className="scope-canvas" data-component="scope-visual">
      {effectsVal !== undefined && (
        <div className="scope-effects-banner">
          <div className="sv-eyebrow">
            <Sparkles size={14} aria-hidden="true" />
            <span>Effects</span>
          </div>
          {effectsList.length <= 1 ? (
            <div className="sv-hero-body">
              {effectsList.length === 1 && typeof effectsList[0] === 'string' ? (
                <p className="sv-hero-text">{effectsList[0].trim()}</p>
              ) : (
                renderValue(effectsVal, 'effects')
              )}
            </div>
          ) : (
            <ul className="sv-marker-list">
              {effectsList.map((item, idx) => (
                <li key={idx} className="sv-marker-card is-cyan">
                  <span className="sv-marker-badge is-cyan" aria-hidden="true">
                    <Sparkles size={12} />
                  </span>
                  <div className="sv-card-body">
                    {typeof item === 'string' ? <p className="sv-card-text">{item.trim()}</p> : renderValue(item, 'effects')}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {(hasRead || hasWrite) && (
        <div className="sv-vertical-flow">
          {hasRead && (
            <section className="sv-stage-card is-blue scope-box is-read" aria-label={readLabel}>
              <header className="sv-stage-head">
                <span className="sv-stage-title-group">
                  <span className="sv-stage-icon is-blue" aria-hidden="true">
                    <Eye size={14} />
                  </span>
                  <h5 className="sv-stage-title">{readLabel}</h5>
                </span>
                <Badge tone="blue">{readItems.length}</Badge>
              </header>
              <ScopePathList items={readItems} tone="read" renderValue={renderValue} />
            </section>
          )}

          {hasEnvelopePair && (
            <div className="scope-flow-connector">
              <svg
                className="scope-flow-svg"
                viewBox="0 0 120 76"
                width="120"
                height="76"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--blue)" />
                    <stop offset="100%" stopColor="var(--green)" />
                  </linearGradient>
                </defs>
                <circle cx="60" cy="6" r="3.5" fill="var(--blue)" />
                <line
                  x1="60"
                  y1="9"
                  x2="60"
                  y2="25"
                  stroke={`url(#${gradId})`}
                  strokeWidth="2"
                  strokeDasharray="3 2.5"
                />
                <line
                  x1="60"
                  y1="49"
                  x2="60"
                  y2="68"
                  stroke="var(--green)"
                  strokeWidth="2"
                />
                <polyline
                  points="53,58 60,65 67,58"
                  fill="none"
                  stroke="var(--green)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <polyline
                  points="53,65 60,72 67,65"
                  fill="none"
                  stroke="var(--green-fg)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="scope-flow-pill">
                <ArrowRight size={12} aria-hidden="true" />
                <span>Read to write boundary</span>
              </span>
            </div>
          )}

          {hasWrite && (
            <section className="sv-stage-card is-green scope-box is-write" aria-label={writeLabel}>
              <header className="sv-stage-head">
                <span className="sv-stage-title-group">
                  <span className="sv-stage-icon is-green" aria-hidden="true">
                    <FileCode2 size={14} />
                  </span>
                  <h5 className="sv-stage-title">{writeLabel}</h5>
                </span>
                <Badge tone="green">{writeItems.length}</Badge>
              </header>
              <ScopePathList items={writeItems} tone="write" renderValue={renderValue} />
            </section>
          )}
        </div>
      )}

      {(forbiddenVal !== undefined || nonGoalsVal !== undefined) && (
        <div className="sv-guardrails-stack">
          {forbiddenVal !== undefined && (
            <section className="sv-stage-card is-red scope-box is-forbidden" aria-label="Forbidden">
              <header className="sv-stage-head">
                <span className="sv-stage-title-group">
                  <span className="sv-stage-icon is-red" aria-hidden="true">
                    <ShieldAlert size={14} />
                  </span>
                  <h5 className="sv-stage-title">Forbidden</h5>
                </span>
                <Badge tone="red">{forbiddenItems.length}</Badge>
              </header>
              <ScopePathList items={forbiddenItems} tone="forbidden" renderValue={renderValue} />
            </section>
          )}

          {nonGoalsVal !== undefined && (
            <section className="sv-stage-card is-amber scope-box is-nongoals" aria-label={nonGoalsLabel}>
              <header className="sv-stage-head">
                <span className="sv-stage-title-group">
                  <span className="sv-stage-icon is-amber" aria-hidden="true">
                    <MinusCircle size={14} />
                  </span>
                  <h5 className="sv-stage-title">{nonGoalsLabel}</h5>
                </span>
                <Badge tone="amber">{nonGoalsItems.length}</Badge>
              </header>
              {nonGoalsItems.length > 0 ? (
                <ul className="sv-marker-list">
                  {nonGoalsItems.map((item, idx) => (
                    <li key={idx} className="sv-marker-card is-amber">
                      <span className="sv-marker-badge is-amber" aria-hidden="true">
                        <MinusCircle size={12} />
                      </span>
                      <div className="sv-card-body">
                        {typeof item === 'string' ? (
                          <p className="sv-card-text">{item.trim()}</p>
                        ) : (
                          renderValue(item, 'non_goals')
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="sv-muted-note">None declared.</p>
              )}
            </section>
          )}
        </div>
      )}

      {extras.length > 0 && (
        <div className="sv-extras">
          {extras.map(([k, v]) => (
            <div key={k} className="sv-extra-block" data-field-key={k}>
              <div className="sv-extra-label">{formatLabel(k)}</div>
              <div className="sv-extra-value">{renderValue(v, k)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface KnowledgeAuthorityVisualProps {
  disposition?: unknown;
  semanticDisposition?: unknown;
  sourceKnowledge?: unknown;
  relatedHandoffs?: unknown;
  extraFields?: Array<{key: string; label: string; value: unknown}>;
  renderValue: (value: unknown, fieldKey?: string) => ReactNode;
  formatLabel: (key: string) => string;
}

/** Layered visual presentation for Knowledge Disposition, Semantic Model Disposition, Decision Authority notes, and Related Handoffs. */
export function KnowledgeAuthorityVisual({
  disposition,
  semanticDisposition,
  sourceKnowledge,
  relatedHandoffs,
  extraFields = [],
  renderValue,
  formatLabel,
}: KnowledgeAuthorityVisualProps) {
  const dispRecord = isRecord(disposition) ? disposition : null;
  const dispState = dispRecord
    ? asText(dispRecord.disposition ?? dispRecord.status ?? dispRecord.action)
    : asText(disposition);
  const dispRationale = dispRecord ? asText(dispRecord.rationale ?? dispRecord.reason) : null;
  const dispExtras = dispRecord
    ? Object.entries(dispRecord).filter(
        ([k, v]) =>
          !k.startsWith('__') &&
          k !== 'disposition' &&
          k !== 'status' &&
          k !== 'action' &&
          k !== 'rationale' &&
          k !== 'reason' &&
          v !== undefined,
      )
    : [];

  const authItems = normalizeList(sourceKnowledge);
  const handoffItems = normalizeList(relatedHandoffs);
  const handoffDeclared = relatedHandoffs !== undefined;

  const semRecord = isRecord(semanticDisposition) ? semanticDisposition : null;
  const semState = semRecord
    ? asText(semRecord.disposition ?? semRecord.status ?? semRecord.action)
    : asText(semanticDisposition);
  const semRationale = semRecord ? asText(semRecord.rationale ?? semRecord.reason) : null;
  const semModelId = semRecord ? asText(semRecord.model_id) : null;
  const semAffectedNodes =
    semRecord && Array.isArray(semRecord.affected_node_ids)
      ? semRecord.affected_node_ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];

  return (
    <div className="sv-canvas" data-component="knowledge-visual">
      {(disposition !== undefined || semanticDisposition !== undefined || authItems.length > 0 || handoffDeclared) && (
        <div className="sv-ribbon">
          <div className="sv-ribbon-left">
            {disposition !== undefined && (
              <Badge tone={dispositionTone(dispState)} dot>
                <BookOpen size={12} aria-hidden="true" />
                <span>Knowledge disposition: {dispState ?? 'Not declared'}</span>
              </Badge>
            )}
            {semanticDisposition !== undefined && (
              <Badge tone={dispositionTone(semState)} dot>
                <span>Semantic model: {semState ?? 'Not declared'}</span>
              </Badge>
            )}
          </div>
          <div className="sv-chip-cluster">
            {semModelId && <Chip mono>{semModelId}</Chip>}
            <Chip mono>Authority notes: {authItems.length}</Chip>
            {handoffDeclared && <Chip mono>Handoffs: {handoffItems.length}</Chip>}
          </div>
        </div>
      )}

      {dispRationale && (
        <div className="sv-hero-banner">
          <div className="sv-eyebrow">
            <BookOpen size={14} aria-hidden="true" />
            <span>Disposition rationale</span>
          </div>
          <p className="sv-hero-text">{dispRationale}</p>
        </div>
      )}

      {(semRationale || semAffectedNodes.length > 0) && (
        <div className="sv-hero-banner" data-field-key="semantic_model_disposition">
          <div className="sv-eyebrow">
            <span>Semantic model disposition{semModelId ? ` · ${semModelId}` : ''}</span>
          </div>
          {semRationale && <p className="sv-hero-text">{semRationale}</p>}
          {semAffectedNodes.length > 0 && (
            <div className="sv-chip-cluster">
              {semAffectedNodes.map(nodeId => (
                <Chip key={nodeId} mono>{nodeId}</Chip>
              ))}
            </div>
          )}
        </div>
      )}

      {dispExtras.length > 0 && (
        <div className="sv-extras">
          {dispExtras.map(([k, v]) => (
            <div key={k} className="sv-extra-block" data-field-key={k}>
              <div className="sv-extra-label">{formatLabel(k)}</div>
              <div className="sv-extra-value">{renderValue(v, k)}</div>
            </div>
          ))}
        </div>
      )}

      {authItems.length > 0 && (
        <section className="sv-stage-card is-blue" aria-label="Source knowledge and authority">
          <header className="sv-stage-head">
            <span className="sv-stage-title-group">
              <span className="sv-stage-icon is-blue" aria-hidden="true">
                <ShieldCheck size={14} />
              </span>
              <h5 className="sv-stage-title">Source knowledge &amp; authority</h5>
            </span>
            <Badge tone="blue">{authItems.length}</Badge>
          </header>
          <ul className="ka-auth-list">
            {authItems.map((entry, idx) => {
              if (isRecord(entry)) {
                const id = asText(entry.id) ?? `AUTH-${String(idx + 1).padStart(2, '0')}`;
                const path = asText(entry.path);
                const constraint =
                  asText(entry.constraint) ??
                  asText(entry.summary) ??
                  asText(entry.statement) ??
                  asText(entry.text);
                const role = asText(entry.role ?? entry.kind);
                const status = asText(entry.status);
                const extras = Object.entries(entry).filter(
                  ([k, v]) =>
                    !k.startsWith('__') &&
                    k !== 'id' &&
                    k !== 'path' &&
                    k !== 'constraint' &&
                    k !== 'summary' &&
                    k !== 'statement' &&
                    k !== 'text' &&
                    k !== 'role' &&
                    k !== 'kind' &&
                    k !== 'status' &&
                    v !== undefined,
                );
                return (
                  <li key={id + idx} className="ka-auth-card" data-authority-id={id}>
                    <span className="sv-id-pill is-blue mono">{id}</span>
                    <div className="ka-auth-body">
                      <div className="ka-auth-meta">
                        <CopyButton value={id} label={`Copy authority ${id}`} />
                        {role && <Chip mono>{role}</Chip>}
                        {status && <Badge tone={statusTone(status)}>{status}</Badge>}
                        {path && (
                          <span className="ka-auth-path">
                            <FileText size={12} aria-hidden="true" />
                            <Copyable value={path} className="mono" label={`Copy note path ${path}`} />
                          </span>
                        )}
                      </div>
                      {constraint && <p className="sv-card-text">{constraint}</p>}
                      {extras.length > 0 && (
                        <div className="ka-auth-extras">
                          {extras.map(([k, v]) => (
                            <div key={k} className="sv-inline-extra">
                              <span className="structured-tile-label">{formatLabel(k)}</span>
                              <div className="sv-extra-value">{renderValue(v, k)}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </li>
                );
              }
              return (
                <li key={idx} className="sv-numbered-card is-blue">
                  <span className="sv-step-pill is-blue mono" aria-hidden="true">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="sv-card-body">
                    {typeof entry === 'string' ? <p className="sv-card-text">{entry.trim()}</p> : renderValue(entry)}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {handoffItems.length > 0 && (
        <section className="sv-stage-card is-cyan" aria-label="Related handoffs">
          <header className="sv-stage-head">
            <span className="sv-stage-title-group">
              <span className="sv-stage-icon is-cyan" aria-hidden="true">
                <GitBranch size={14} />
              </span>
              <h5 className="sv-stage-title">Related handoffs</h5>
            </span>
            <Badge tone="cyan">{handoffItems.length}</Badge>
          </header>
          <ul className="sv-marker-list">
            {handoffItems.map((item, idx) => (
              <li key={idx} className="sv-marker-card is-cyan">
                <span className="sv-marker-badge is-cyan" aria-hidden="true">
                  <GitBranch size={12} />
                </span>
                <div className="sv-card-body">{renderValue(item, 'related_handoffs')}</div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {extraFields.length > 0 && (
        <div className="sv-extras">
          {extraFields.map(field => (
            <div key={field.key} className="sv-extra-block" data-field-key={field.key}>
              <div className="sv-extra-label">{field.label}</div>
              <div className="sv-extra-value">{renderValue(field.value, field.key)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
