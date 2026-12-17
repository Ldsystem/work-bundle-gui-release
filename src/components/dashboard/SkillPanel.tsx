import {useState} from 'react';
import {Sparkles, X} from 'lucide-react';
import type {SkillHarnessId, SkillHarnessScope, SkillOrigin, SkillsCollection, Workspace} from '../../../shared/contracts.ts';
import {keyed, skillDistribution, skillsIncomplete} from '../../dashboard.ts';
import type {ViewerTarget} from '../ReadOnlyViewer.tsx';
import {StructuredValue, formatFieldLabel} from '../StructuredYamlView.tsx';
import {Badge, Chip, LegendItem, type Tone} from '../viz/Badge.tsx';
import {Clip} from '../viz/Clip.tsx';
import {Copyable} from '../viz/Copy.tsx';
import {HudPanel} from '../viz/HudPanel.tsx';
import {StackedBar} from '../viz/StackedBar.tsx';
import {formatCount} from './display.ts';

const harnessLabel: Record<SkillHarnessId, string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  claude: 'Claude',
  cursor: 'Cursor',
  'gemini-cli': 'Gemini CLI',
  general: 'General',
};
const harnessTone: Record<SkillHarnessId, Tone> = {
  antigravity: 'cyan',
  codex: 'blue',
  claude: 'purple',
  cursor: 'green',
  'gemini-cli': 'amber',
  general: 'muted',
};
const scopeLabel: Record<SkillHarnessScope, string> = {global: 'Global', workspace: 'Workspace'};
const originLabel: Record<SkillOrigin, string> = {user: 'User', 'built-in': 'Built-in'};
const originTone: Record<SkillOrigin, Tone> = {user: 'cyan', 'built-in': 'muted'};

export interface SkillFilters {
  harness?: SkillHarnessId;
  scope?: SkillHarnessScope;
  origin?: SkillOrigin;
  workspaceId?: string;
}

interface SkillPanelProps {
  collection?: SkillsCollection;
  workspaces?: Pick<Workspace, 'id' | 'slug' | 'metadata'>[];
  onRead: (target: ViewerTarget) => void;
  title?: string;
  className?: string;
  incomplete?: boolean;
}

/** Local chip filters are shared by the Dashboard and workspace Skills catalog; host selection is driven by live connection state. */
export function SkillPanel(props: SkillPanelProps) {
  const [filters, setFilters] = useState<SkillFilters>({});
  return <SkillCatalog {...props} filters={filters} onFiltersChange={setFilters} />;
}

export function SkillCatalog({
  collection,
  workspaces = [],
  onRead,
  title = 'Indexed skills',
  className,
  incomplete = false,
  filters,
  onFiltersChange,
}: SkillPanelProps & {filters: SkillFilters; onFiltersChange: (filters: SkillFilters) => void}) {
  const workspaceLabel = (id: string) => {
    const workspace = workspaces.find(w => w.id === id);
    const metadata = workspace?.metadata.workspace;
    const name = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>).name : undefined;
    return typeof name === 'string' && name.trim() ? name : workspace?.slug || id;
  };
  const skills = collection?.skills ?? [];
  const isIncomplete = incomplete || skillsIncomplete(collection);
  const filtered = skills.filter(
    skill =>
      (filters.harness === undefined || skill.harness === filters.harness) &&
      (filters.scope === undefined || skill.scope === filters.scope) &&
      (filters.origin === undefined || skill.origin === filters.origin) &&
      (filters.workspaceId === undefined || skill.workspaceId === filters.workspaceId),
  );
  const active =
    filters.harness !== undefined ||
    filters.scope !== undefined ||
    filters.origin !== undefined ||
    filters.workspaceId !== undefined;
  const d = skillDistribution(filtered);
  const scale = Math.max(1, ...d.scopes.map(s => s.counts.total));
  const modeBadge = !collection ? null : collection.mode === 'connected' && collection.activeHarness ? (
    <Badge tone="green" dot>
      Connected: {collection.activeHarness}
    </Badge>
  ) : (
    <Badge tone={collection.connectedUndeclared ? 'amber' : 'muted'} dot={Boolean(collection.connectedUndeclared)}>
      All canonical registries
    </Badge>
  );
  const harnessNotice = collection?.connectedUndeclared && collection.harnessNotice ? collection.harnessNotice : '';
  const diagnostics = (collection?.diagnostics ?? []).filter(diag => !(harnessNotice && diag.code === 'SKILL_HARNESS_UNDECLARED' && diag.message === harnessNotice));

  return (
    <HudPanel
      id="skills"
      title={title}
      icon={Sparkles}
      className={'catalog-panel' + (className ? ' ' + className : '')}
      aside={
        <div className="rule-filter-bar">
          {filters.harness !== undefined && (
            <button
              type="button"
              className="rule-filter-chip"
              aria-label={'Clear harness filter: ' + harnessLabel[filters.harness]}
              onClick={() => onFiltersChange({...filters, harness: undefined})}
            >
              {harnessLabel[filters.harness]}
              <X size={12} aria-hidden="true" />
            </button>
          )}
          {filters.scope !== undefined && (
            <button
              type="button"
              className="rule-filter-chip"
              aria-label={'Clear scope filter: ' + scopeLabel[filters.scope]}
              onClick={() => onFiltersChange({...filters, scope: undefined})}
            >
              {scopeLabel[filters.scope]}
              <X size={12} aria-hidden="true" />
            </button>
          )}
          {filters.origin !== undefined && (
            <button
              type="button"
              className="rule-filter-chip"
              aria-label={'Clear origin filter: ' + originLabel[filters.origin]}
              onClick={() => onFiltersChange({...filters, origin: undefined})}
            >
              {originLabel[filters.origin]}
              <X size={12} aria-hidden="true" />
            </button>
          )}
          {filters.workspaceId !== undefined && (
            <button
              type="button"
              className="rule-filter-chip"
              aria-label={'Clear workspace filter: ' + workspaceLabel(filters.workspaceId)}
              onClick={() => onFiltersChange({...filters, workspaceId: undefined})}
            >
              <Clip text={workspaceLabel(filters.workspaceId)} focusable={false} />
              <X size={12} aria-hidden="true" />
            </button>
          )}
          {modeBadge}
          <Badge tone={isIncomplete ? 'muted' : 'cyan'}>
            {isIncomplete && !skills.length
              ? 'Unavailable'
              : formatCount(d.total) + (isIncomplete ? ' returned' : d.total === 1 ? ' skill' : ' skills')}
          </Badge>
        </div>
      }
    >
      {(!isIncomplete || skills.length > 0) && (
        <div className="distribution">
          {d.scopes.map(({scope, counts}) => (
            <div className="dist-row" key={scope}>
              <span className="dist-label">{scopeLabel[scope]}</span>
              <StackedBar
                label={scopeLabel[scope] + ' skills by origin'}
                scale={scale}
                segments={(['user', 'built-in'] as const).map(origin => ({
                  key: origin,
                  label: originLabel[origin],
                  value: counts[origin],
                  tone: originTone[origin],
                }))}
              />
              <b className="mono">{counts.total}</b>
            </div>
          ))}
          <p className="legend" aria-hidden="true">
            <LegendItem tone="cyan" label="User" value={d.origins.user} />
            <LegendItem tone="muted" label="Built-in" value={d.origins['built-in']} />
            {d.origins.shadowed > 0 && <LegendItem tone="amber" label="Shadowed" value={d.origins.shadowed} />}
          </p>
        </div>
      )}
      <div className="bounded-list skills-list catalog-list" data-testid="skills-list">
        {!filtered.length ? (
          <div className="empty">
            <p>
              {active
                ? 'No skills match these filters.'
                : isIncomplete
                  ? 'Skill records unavailable.'
                  : 'No skills are discovered in the enabled registries.'}
            </p>
            {active && (
              <button type="button" onClick={() => onFiltersChange({})}>
                Clear filters
              </button>
            )}
          </div>
        ) : (
          keyed(filtered, s => [s.harness, s.scope, s.origin, s.pluginName ?? '', s.workspaceId ?? '', s.id, s.path].join('\u0000')).map(
            ({key, item: skill}) => {
              const metadataEntries = Object.entries(skill.metadata ?? {}).filter(([k, v]) => !k.startsWith('__') && v !== undefined);
              return (
                <div className="catalog-row" key={key}>
                  <div className="catalog-main">
                    <Copyable value={skill.name} className="catalog-title" textClassName="mono" label={'Copy skill name: ' + skill.name} />
                    {skill.description && <Clip text={skill.description} className="catalog-text" />}
                  </div>
                  <div className="catalog-facts">
                    <button
                      type="button"
                      className={'rule-filter-label skill-harness-label tone-' + harnessTone[skill.harness]}
                      aria-label={'Filter harness: ' + harnessLabel[skill.harness]}
                      aria-pressed={filters.harness === skill.harness}
                      onClick={() => onFiltersChange({...filters, harness: filters.harness === skill.harness ? undefined : skill.harness})}
                    >
                      <span className="sr-only">Harness: </span>
                      {harnessLabel[skill.harness]}
                    </button>
                    <button
                      type="button"
                      className="rule-filter-label"
                      aria-label={'Filter scope: ' + scopeLabel[skill.scope]}
                      aria-pressed={filters.scope === skill.scope}
                      onClick={() => onFiltersChange({...filters, scope: filters.scope === skill.scope ? undefined : skill.scope})}
                    >
                      {scopeLabel[skill.scope]}
                    </button>
                    {skill.workspaceId && (
                      <button
                        type="button"
                        className="rule-filter-label rule-workspace-label"
                        aria-label={'Filter workspace: ' + workspaceLabel(skill.workspaceId)}
                        aria-pressed={filters.workspaceId === skill.workspaceId}
                        onClick={() =>
                          onFiltersChange({...filters, workspaceId: filters.workspaceId === skill.workspaceId ? undefined : skill.workspaceId})
                        }
                      >
                        <Clip text={workspaceLabel(skill.workspaceId)} focusable={false} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="rule-filter-label"
                      aria-label={'Filter origin: ' + originLabel[skill.origin]}
                      aria-pressed={filters.origin === skill.origin}
                      onClick={() => onFiltersChange({...filters, origin: filters.origin === skill.origin ? undefined : skill.origin})}
                    >
                      {originLabel[skill.origin]}
                    </button>
                    {skill.pluginName && (
                      <Chip mono>
                        <span className="sr-only">Plugin: </span>
                        {skill.pluginName}
                      </Chip>
                    )}
                    {skill.shadowed && (
                      <Badge tone="amber" dot>
                        Shadowed
                      </Badge>
                    )}
                  </div>
                  <div className="catalog-action">
                    {skill.contentRef && (
                      <button
                        type="button"
                        onClick={() =>
                          onRead({
                            ref: skill.contentRef!,
                            label: skill.name,
                            type: 'skill',
                            scope: skill.scope,
                            workspaceId: skill.workspaceId,
                          })
                        }
                      >
                        Read
                      </button>
                    )}
                  </div>
                  {skill.shadowed && skill.shadowedBy && (
                    <p className="catalog-text skill-shadowed-note">
                      Shadowed by <Copyable value={skill.shadowedBy} className="file-path" label={'Copy winning skill path: ' + skill.shadowedBy} />
                    </p>
                  )}
                  <details className="catalog-detail">
                    <summary>Source path and metadata</summary>
                    <div className="rule-detail-body">
                      <div className="rule-detail-group">
                        <span className="structured-tile-label">Source path</span>
                        <Copyable value={skill.path} className="file-path" label={'Copy skill path: ' + skill.path} />
                      </div>
                      {skill.id !== skill.name && (
                        <div className="rule-detail-group">
                          <span className="structured-tile-label">Skill ID</span>
                          <Copyable value={skill.id} className="file-path" label={'Copy skill ID: ' + skill.id} />
                        </div>
                      )}
                      {metadataEntries.length > 0 && (
                        <div className="rule-detail-group">
                          <span className="structured-tile-label">Metadata</span>
                          <div className="structured-inline-tiles">
                            {metadataEntries.map(([k, v]) => (
                              <div key={k} className="structured-meta-tile" data-field-key={k}>
                                <span className="structured-tile-label">{formatFieldLabel(k)}</span>
                                <div className="structured-tile-value">
                                  <StructuredValue value={v} fieldKey={k} />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </details>
                  {skill.diagnostics.map((m, i) => (
                    <p className="warning catalog-warning" key={i}>
                      {m}
                    </p>
                  ))}
                </div>
              );
            },
          )
        )}
      </div>
      {isIncomplete && (
        <p className="panel-foot">
          {skills.length
            ? 'Partial coverage: counts describe returned skills only; one or more skill roots are unavailable.'
            : 'Skill registry unavailable. No skill count can be established.'}
        </p>
      )}
      {harnessNotice && (
        <p className="panel-foot warning" role="note">
          {harnessNotice}
        </p>
      )}
      {diagnostics.length > 0 && (
        <div className="panel-foot" role="note">
          <ul className="skill-diagnostics">
            {keyed(diagnostics, diag => diag.code + '\u0000' + diag.message + '\u0000' + (diag.source ?? '')).map(({key, item: diag}) => (
              <li key={key} className="warning">
                <strong className="mono">{diag.code}</strong>: {diag.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </HudPanel>
  );
}
