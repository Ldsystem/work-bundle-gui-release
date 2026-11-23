import {useId, type ReactNode} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Database,
  GitCompareArrows,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {Badge, Chip, type Tone} from './viz/Badge.tsx';

const STANDARD_TRUTH_BASIS_KEYS = new Set([
  'purpose',
  'as_is_evidence',
  'conflict_status',
  'decision_authority',
  'expected_delta',
]);

const OBJECT_TITLE_KEYS = ['title', 'name', 'label', 'id'] as const;
const OBJECT_BADGE_KEYS = ['status', 'verdict', 'result', 'kind', 'severity', 'role'] as const;
const OBJECT_PROSE_KEYS = [
  'text',
  'summary',
  'statement',
  'observation',
  'description',
  'rationale',
  'reason',
  'constraint',
  'requirement',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asNonEmptyText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return null;
}

function defaultFormatLabel(key: string): string {
  const parts = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .split(/[_-]+/)
    .filter(Boolean);
  if (!parts.length) return key;
  return parts
    .map((part, index) => {
      const lower = part.toLowerCase();
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
}

interface ConflictMeta {
  tone: Tone;
  label: string;
  variant: 'clear' | 'alert' | 'fallback';
}

function resolveConflictMeta(raw: unknown): ConflictMeta {
  const text = asNonEmptyText(raw);
  if (!text) {
    return {tone: 'muted', label: 'Not declared', variant: 'fallback'};
  }
  const normalized = text.toLowerCase();
  if (normalized === 'clear') {
    return {tone: 'green', label: text, variant: 'clear'};
  }
  if (/^(conflict|blocked|error|failed)$/.test(normalized)) {
    return {tone: 'red', label: text, variant: 'alert'};
  }
  if (/^(escalate|warning|pending|divergent|needs[-_ ]?resolution)$/.test(normalized)) {
    return {tone: 'amber', label: text, variant: 'alert'};
  }
  return {tone: 'amber', label: text, variant: 'fallback'};
}

function normalizeEntries(raw: unknown): unknown[] {
  if (Array.isArray(raw)) {
    return raw.filter(item => item !== undefined && item !== null && !(typeof item === 'string' && !item.trim()));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed ? [trimmed] : [];
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return [raw];
  }
  if (isRecord(raw)) {
    const hasFields = Object.entries(raw).some(([k, v]) => !k.startsWith('__') && v !== undefined);
    return hasFields ? [raw] : [];
  }
  return [];
}

function formatAuthorityChipText(
  item: unknown,
  formatLabel: (key: string) => string,
  ancestors: readonly unknown[],
): string | null {
  const scalar = asNonEmptyText(item);
  if (scalar) return scalar;
  if (ancestors.includes(item)) return 'Circular reference omitted';
  if (Array.isArray(item)) {
    const parts = item
      .map(entry => formatAuthorityChipText(entry, formatLabel, [...ancestors, item]))
      .filter((part): part is string => Boolean(part));
    return parts.length > 0 ? parts.join(', ') : null;
  }
  if (isRecord(item)) {
    const nextAncestors = [...ancestors, item];
    const idPart = asNonEmptyText(item.id);
    const labelPart =
      asNonEmptyText(item.title) ??
      asNonEmptyText(item.name) ??
      asNonEmptyText(item.constraint) ??
      asNonEmptyText(item.summary) ??
      asNonEmptyText(item.path);
    if (idPart && labelPart && idPart !== labelPart) {
      return `${idPart}: ${labelPart}`;
    }
    if (idPart) return idPart;
    if (labelPart) return labelPart;
    const pairs = Object.entries(item)
      .filter(([k, v]) => !k.startsWith('__') && v !== undefined)
      .map(([k, v]) => {
        const valText = formatAuthorityChipText(v, formatLabel, nextAncestors);
        return valText ? `${formatLabel(k)}: ${valText}` : null;
      })
      .filter((pair): pair is string => Boolean(pair));
    return pairs.length > 0 ? pairs.join(' · ') : null;
  }
  return null;
}

function renderTruthBasisValue(
  value: unknown,
  depth: number,
  ancestors: readonly unknown[],
  formatLabel: (key: string) => string,
): ReactNode {
  if (value === null || value === undefined) {
    return <span className="tb-muted-note">Not declared</span>;
  }
  if (typeof value === 'boolean') {
    return <Badge tone={value ? 'green' : 'muted'}>{value ? 'Yes' : 'No'}</Badge>;
  }
  if (typeof value === 'number') {
    return <span className="mono tb-scalar-number">{value}</span>;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return <span className="tb-muted-note">Empty</span>;
    }
    return <p className="tb-card-text">{trimmed}</p>;
  }
  if (ancestors.includes(value)) {
    return <span className="tb-muted-note">Circular reference omitted.</span>;
  }
  if (depth > 6) {
    return <span className="tb-muted-note">Nested content omitted at depth limit.</span>;
  }

  const nextAncestors = [...ancestors, value];

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="tb-muted-note">None</span>;
    }
    return (
      <ul className="tb-nested-list">
        {value.map((item, idx) => (
          <li key={idx}>{renderTruthBasisValue(item, depth + 1, nextAncestors, formatLabel)}</li>
        ))}
      </ul>
    );
  }

  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([k, v]) => !k.startsWith('__') && v !== undefined);
    if (entries.length === 0) {
      return <span className="tb-muted-note">None</span>;
    }

    const idVal = asNonEmptyText(value.id);
    const titleKey = OBJECT_TITLE_KEYS.find(k => k !== 'id' && asNonEmptyText(value[k]));
    const titleVal = titleKey ? asNonEmptyText(value[titleKey]) : null;
    const pathVal = asNonEmptyText(value.path);

    const badges: {key: string; val: string}[] = [];
    for (const key of OBJECT_BADGE_KEYS) {
      const val = asNonEmptyText(value[key]);
      if (val) badges.push({key, val});
    }

    const proseKey = OBJECT_PROSE_KEYS.find(k => asNonEmptyText(value[k]));
    const proseVal = proseKey ? asNonEmptyText(value[proseKey]) : null;

    const consumed = new Set<string>([
      ...(idVal ? ['id'] : []),
      ...(titleKey ? [titleKey] : []),
      ...(pathVal && !titleVal && !idVal ? ['path'] : []),
      ...badges.map(b => b.key),
      ...(proseKey ? [proseKey] : []),
    ]);
    const rest = entries.filter(([k]) => !consumed.has(k));
    const hasMetaHeader = Boolean(idVal || titleVal || badges.length > 0 || (pathVal && !titleVal && !idVal));

    return (
      <div className="tb-nested-record">
        {hasMetaHeader && (
          <div className="tb-item-meta">
            {idVal && <Chip mono>{idVal}</Chip>}
            {titleVal && <strong className="tb-item-title">{titleVal}</strong>}
            {!titleVal && !idVal && pathVal && <code className="mono tb-item-path">{pathVal}</code>}
            {badges.map(b => (
              <Badge key={b.key} tone="muted">
                {b.val}
              </Badge>
            ))}
          </div>
        )}
        {proseVal && <p className="tb-card-text">{proseVal}</p>}
        {rest.length > 0 && (
          <div className="tb-nested-fields">
            {rest.map(([k, v]) => (
              <div key={k} className="tb-nested-field">
                <span className="tb-nested-key">{formatLabel(k)}</span>
                <div className="tb-nested-val">
                  {renderTruthBasisValue(v, depth + 1, nextAncestors, formatLabel)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return <span className="tb-muted-note">Unsupported value</span>;
}

export interface TruthBasisVisualProps {
  data: Record<string, unknown>;
  formatLabel?: (key: string) => string;
}

/** Expressive, full-width graphic canvas for the five-field Truth Basis contract. */
export function TruthBasisVisual({
  data,
  formatLabel = defaultFormatLabel,
}: TruthBasisVisualProps) {
  const gradId = `tb-flow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const conflict = resolveConflictMeta(data.conflict_status);
  const ConflictIcon =
    conflict.variant === 'clear'
      ? CheckCircle2
      : conflict.variant === 'alert'
        ? AlertTriangle
        : ShieldAlert;

  const rawAuthorities = extractAuthorityItems(data.decision_authority, formatLabel, [data]);
  const purposeVal = data.purpose;
  const hasPurpose =
    purposeVal !== undefined &&
    purposeVal !== null &&
    !(typeof purposeVal === 'string' && !purposeVal.trim());

  const asIsItems = normalizeEntries(data.as_is_evidence);
  const deltaItems = normalizeEntries(data.expected_delta);

  const extraEntries = Object.entries(data).filter(
    ([k, v]) => !k.startsWith('__') && !STANDARD_TRUTH_BASIS_KEYS.has(k) && v !== undefined,
  );

  return (
    <div className="truth-basis-canvas" data-component="truth-basis-visual">
      <div className="tb-ribbon">
        <div className="tb-conflict-slot">
          <Badge tone={conflict.tone}>
            <ConflictIcon size={13} aria-hidden="true" />
            <span>Conflict status: {conflict.label}</span>
          </Badge>
        </div>
        <div className="tb-authority-cluster">
          <span className="tb-cluster-label">
            <ShieldCheck size={13} aria-hidden="true" />
            <span>Decision authority</span>
          </span>
          <div className="tb-authority-chips">
            {rawAuthorities.length > 0 ? (
              rawAuthorities.map((label, idx) => (
                <Chip key={idx} mono>
                  {label}
                </Chip>
              ))
            ) : (
              <span className="tb-muted-note">
                {data.decision_authority === undefined ? 'Not declared' : 'None declared'}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="tb-purpose-banner">
        <div className="tb-eyebrow">
          <Compass size={14} aria-hidden="true" />
          <span>Purpose</span>
        </div>
        <div className="tb-purpose-body">
          {hasPurpose ? (
            typeof purposeVal === 'string' ? (
              <p className="tb-purpose-text">{purposeVal.trim()}</p>
            ) : (
              renderTruthBasisValue(purposeVal, 0, [data], formatLabel)
            )
          ) : (
            <p className="tb-purpose-text is-empty">Not declared</p>
          )}
        </div>
      </div>

      <div className="tb-transform-flow">
        <section className="tb-stage-card is-as-is" aria-label="As-Is Evidence">
          <header className="tb-stage-head">
            <span className="tb-stage-title-group">
              <span className="tb-stage-icon is-as-is" aria-hidden="true">
                <Database size={14} />
              </span>
              <h5 className="tb-stage-title">As-Is Evidence</h5>
            </span>
            <Badge tone="blue">{asIsItems.length}</Badge>
          </header>
          {asIsItems.length > 0 ? (
            <ol className="tb-evidence-list">
              {asIsItems.map((item, idx) => (
                <li key={idx} className="tb-evidence-card">
                  <span className="tb-step-pill mono" aria-hidden="true">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="tb-card-body">
                    {renderTruthBasisValue(item, 0, [data], formatLabel)}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="tb-stage-empty">No as-is evidence recorded.</p>
          )}
        </section>

        <div className="tb-flow-connector">
          <svg
            className="tb-flow-svg"
            viewBox="0 0 120 76"
            width="120"
            height="76"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--blue)" />
                <stop offset="100%" stopColor="var(--cyan)" />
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
              stroke="var(--cyan)"
              strokeWidth="2"
            />
            <polyline
              points="53,58 60,65 67,58"
              fill="none"
              stroke="var(--cyan)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points="53,65 60,72 67,65"
              fill="none"
              stroke="var(--cyan-fg)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="tb-flow-pill">
            <GitCompareArrows size={12} aria-hidden="true" />
            <span>Transformation · Delta</span>
          </span>
        </div>

        <section className="tb-stage-card is-delta" aria-label="Expected Delta">
          <header className="tb-stage-head">
            <span className="tb-stage-title-group">
              <span className="tb-stage-icon is-delta" aria-hidden="true">
                <Sparkles size={14} />
              </span>
              <h5 className="tb-stage-title">Expected Delta</h5>
            </span>
            <Badge tone="cyan">{deltaItems.length}</Badge>
          </header>
          {deltaItems.length > 0 ? (
            <ul className="tb-delta-list">
              {deltaItems.map((item, idx) => (
                <li key={idx} className="tb-delta-card">
                  <span className="tb-delta-plus mono" aria-hidden="true">
                    +
                  </span>
                  <div className="tb-card-body">
                    {renderTruthBasisValue(item, 0, [data], formatLabel)}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="tb-stage-empty">No expected delta recorded.</p>
          )}
        </section>
      </div>

      {extraEntries.length > 0 && (
        <div className="tb-extras">
          {extraEntries.map(([key, val]) => (
            <div key={key} className="tb-extra-block" data-extra-key={key}>
              <div className="tb-extra-label">{formatLabel(key)}</div>
              <div className="tb-extra-value">
                {renderTruthBasisValue(val, 0, [data], formatLabel)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function extractAuthorityItems(
  raw: unknown,
  formatLabel: (key: string) => string,
  ancestors: readonly unknown[],
): string[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw
      .map(item => formatAuthorityChipText(item, formatLabel, [...ancestors, raw]))
      .filter((text): text is string => Boolean(text));
  }
  const single = formatAuthorityChipText(raw, formatLabel, ancestors);
  return single ? [single] : [];
}

export default TruthBasisVisual;
