import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Content, Skill, SkillsCollection, Snapshot, Workspace} from '../shared/contracts.ts';
import {SkillCatalog, SkillPanel, type SkillFilters} from '../src/components/dashboard/SkillPanel.tsx';
import {RulePanel} from '../src/components/dashboard/RulePanel.tsx';
import {DefectPanel} from '../src/components/dashboard/DefectPanel.tsx';
import Dashboard from '../src/components/dashboard/Dashboard.tsx';
import {SkillsView} from '../src/components/workspace/SkillsView.tsx';
import {Overview} from '../src/components/workspace/Overview.tsx';
import {WorkspaceConsole} from '../src/components/workspace/WorkspaceConsole.tsx';
import {AdmittedMarkdown, type ViewerTarget} from '../src/components/ReadOnlyViewer.tsx';
import {Copyable} from '../src/components/viz/Copy.tsx';
import {DOCUMENT_REF_HEADER, api} from '../src/api.ts';
import {resolvePresentation} from '../src/presentation.ts';
import {connectionBindingKey, ScopedPresentationBadge} from '../src/App.tsx';
import {skillDistribution, skillsIncomplete} from '../src/dashboard.ts';
import {initialSelection} from '../src/state.ts';

type ElementNode = {type: unknown; props: Record<string, any>};
function nodes(tree: unknown): ElementNode[] {
  const result: ElementNode[] = [];
  function walk(value: unknown): void {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!value || typeof value !== 'object' || !('props' in value)) return;
    const node = value as ElementNode;
    result.push(node);
    walk(node.props.children);
    walk(node.props.aside);
  }
  walk(tree);
  return result;
}

function makeSkill(patch: Partial<Skill> & Pick<Skill, 'id' | 'name' | 'harness' | 'scope' | 'origin' | 'path'>): Skill {
  return {
    description: `${patch.name} description`,
    diagnostics: [],
    ...patch,
  };
}

function makeCollection(skills: Skill[], patch: Partial<SkillsCollection> = {}): SkillsCollection {
  const d = skillDistribution(skills);
  return {
    mode: 'all',
    activeHarness: null,
    available: true,
    skills,
    diagnostics: [],
    summary: {
      total: skills.length,
      byScope: {
        global: d.scopes.find(s => s.scope === 'global')?.counts.total ?? 0,
        workspace: d.scopes.find(s => s.scope === 'workspace')?.counts.total ?? 0,
      },
      byHarness: {
        antigravity: skills.filter(s => s.harness === 'antigravity').length,
        codex: skills.filter(s => s.harness === 'codex').length,
        claude: skills.filter(s => s.harness === 'claude').length,
        cursor: skills.filter(s => s.harness === 'cursor').length,
        'gemini-cli': skills.filter(s => s.harness === 'gemini-cli').length,
        general: skills.filter(s => s.harness === 'general').length,
      },
      byOrigin: {user: d.origins.user, 'built-in': d.origins['built-in']},
    },
    ...patch,
  };
}

const sampleWorkspaces = [
  {id: 'wb-alpha', slug: 'alpha', metadata: {workspace: {name: 'Alpha workspace'}}},
  {id: 'wb-beta', slug: 'beta', metadata: {}},
] as Workspace[];

const sampleSkills: Skill[] = [
  makeSkill({
    id: 'deploy-check',
    name: 'deploy-check',
    description: 'Verify deployment readiness before release.',
    harness: 'antigravity',
    scope: 'global',
    origin: 'user',
    pluginName: 'ops-kit',
    path: '~/.gemini/config/plugins/ops-kit/skills/deploy-check/SKILL.md',
    contentRef: '1'.repeat(32),
    metadata: {owner_team: 'release', tags: ['ops', 'release'], __internal: 'internal-secret-value'},
  }),
  makeSkill({
    id: 'builtin-guide',
    name: 'builtin-guide',
    description: 'Built-in guide skill.',
    harness: 'antigravity',
    scope: 'global',
    origin: 'built-in',
    path: '~/.gemini/antigravity/builtin/skills/builtin-guide/SKILL.md',
    contentRef: '2'.repeat(32),
  }),
  makeSkill({
    id: 'codex-lint',
    name: 'codex-lint',
    description: 'Workspace lint helper.',
    harness: 'codex',
    scope: 'workspace',
    origin: 'user',
    workspaceId: 'wb-alpha',
    path: '.codex/skills/codex-lint/SKILL.md',
    contentRef: '3'.repeat(32),
    shadowed: true,
    shadowedBy: '.agents/skills/codex-lint/SKILL.md',
    diagnostics: ['Shadowed by higher-precedence skill'],
  }),
];

test('SkillPanel renders without a host selector, shows mode/origin/scope/harness/plugin/shadowed metadata, and tucks redacted path and structured metadata in collapsed details', () => {
  const connected = makeCollection(sampleSkills.slice(0, 2), {
    mode: 'connected',
    activeHarness: 'antigravity',
    diagnostics: [
      {code: 'SKILL_BUILTIN_MOUNT_UNVERIFIED', message: 'Built-in mount state could not be verified from disk.'},
      {code: 'SKILL_EXTERNAL_CONFIG_EXCLUDED', message: 'External skills.json paths were not scanned.'},
    ],
  });
  const html = renderToStaticMarkup(createElement(SkillPanel, {collection: connected, workspaces: sampleWorkspaces, onRead: () => {}}));
  assert.doesNotMatch(html, /<select\b/i, 'SkillPanel must not render a manual host/harness switcher dropdown');
  assert.match(html, /Connected: antigravity/);
  assert.match(html, /Global skills by origin: User 1, Built-in 1/);
  assert.match(html, /ops-kit/);
  assert.match(html, /Verify deployment readiness before release\./);
  assert.match(html, /SKILL_BUILTIN_MOUNT_UNVERIFIED/);
  assert.match(html, /SKILL_EXTERNAL_CONFIG_EXCLUDED/);
  assert.match(html, /Owner team/);
  assert.doesNotMatch(html, /<pre\b/i, 'SkillPanel must not emit raw JSON <pre> dumps');
  assert.doesNotMatch(html, /\{&quot;|{"|__internal|internal-secret-value/);

  const mainEnd = html.indexOf('</div><div class="catalog-facts">');
  const detailStart = html.indexOf('<details class="catalog-detail">');
  const pathPos = html.indexOf('data-copy-value="~/.gemini/config/plugins/ops-kit/skills/deploy-check/SKILL.md"');
  assert.ok(mainEnd >= 0 && detailStart > mainEnd && pathPos > detailStart, 'redacted path must be tucked inside collapsed catalog-detail');
  assert.doesNotMatch(html, /<details class="catalog-detail" open/);

  // Disconnected and connected-undeclared modes show honest badges and harnessNotice.
  const disconnectedHtml = renderToStaticMarkup(
    createElement(SkillPanel, {collection: makeCollection(sampleSkills), workspaces: sampleWorkspaces, onRead: () => {}}),
  );
  assert.match(disconnectedHtml, /All canonical registries/);
  assert.match(disconnectedHtml, /Shadowed/);
  assert.match(disconnectedHtml, /\.agents\/skills\/codex-lint\/SKILL\.md/);
  assert.match(disconnectedHtml, /Alpha workspace/);
  assert.doesNotMatch(disconnectedHtml, />wb-alpha</);

  const undeclaredHtml = renderToStaticMarkup(
    createElement(SkillPanel, {
      collection: makeCollection(sampleSkills, {
        mode: 'all',
        activeHarness: null,
        connectedUndeclared: true,
        harnessNotice: 'Connected client did not declare a harness; showing all canonical registries.',
        diagnostics: [
          {code: 'SKILL_HARNESS_UNDECLARED', message: 'Connected client did not declare a harness; showing all canonical skill registries.'},
          {code: 'SKILL_BUILTIN_MOUNT_UNVERIFIED', message: 'Built-in mount state could not be verified from disk.'},
        ],
      }),
      workspaces: sampleWorkspaces,
      onRead: () => {},
    }),
  );
  assert.match(undeclaredHtml, /All canonical registries/);
  assert.match(undeclaredHtml, /Connected client did not declare a harness; showing all canonical registries\./);
  assert.doesNotMatch(undeclaredHtml, /SKILL_HARNESS_UNDECLARED/);
  assert.match(undeclaredHtml, /SKILL_BUILTIN_MOUNT_UNVERIFIED/);

  // Without harnessNotice, SKILL_HARNESS_UNDECLARED still surfaces in the diagnostics list.
  const undeclaredNoNoticeHtml = renderToStaticMarkup(
    createElement(SkillPanel, {
      collection: makeCollection(sampleSkills, {
        mode: 'all',
        activeHarness: null,
        connectedUndeclared: true,
        diagnostics: [{code: 'SKILL_HARNESS_UNDECLARED', message: 'Connected client did not declare a harness.'}],
      }),
      workspaces: sampleWorkspaces,
      onRead: () => {},
    }),
  );
  assert.match(undeclaredNoNoticeHtml, /SKILL_HARNESS_UNDECLARED/);

  // Unavailable / missing collection reports honestly.
  assert.equal(skillsIncomplete(undefined), true);
  assert.equal(skillsIncomplete(makeCollection([], {available: false})), true);
  const unavailableHtml = renderToStaticMarkup(createElement(SkillPanel, {collection: undefined, onRead: () => {}}));
  assert.match(unavailableHtml, /Unavailable/);
  assert.match(unavailableHtml, /Skill records unavailable\./);
});

test('SkillCatalog chip filters intersect harness, scope, origin, and workspace, toggle/clear individually, and forward Read to ReadOnlyViewer', () => {
  const collection = makeCollection(sampleSkills);
  let filters: SkillFilters = {};
  const reads: ViewerTarget[] = [];
  const render = () =>
    SkillCatalog({
      collection,
      workspaces: sampleWorkspaces,
      onRead: target => reads.push(target),
      filters,
      onFiltersChange: next => {
        filters = next;
      },
    });
  const click = (label: string) => {
    const button = nodes(render()).find(n => n.type === 'button' && (n.props['aria-label'] === label || n.props.children === label));
    assert.ok(button, 'Missing button ' + label);
    button.props.onClick();
  };
  const rowNames = () =>
    nodes(render())
      .filter(n => n.props.className === 'catalog-row')
      .map(row => nodes(row).find(n => n.type === Copyable)!.props.value);

  assert.deepEqual(rowNames(), ['deploy-check', 'builtin-guide', 'codex-lint']);
  click('Filter harness: Antigravity');
  assert.deepEqual(rowNames(), ['deploy-check', 'builtin-guide']);
  click('Filter origin: Built-in');
  assert.deepEqual(rowNames(), ['builtin-guide']);
  click('Clear origin filter: Built-in');
  assert.deepEqual(rowNames(), ['deploy-check', 'builtin-guide']);
  click('Filter harness: Antigravity'); // toggles off
  assert.deepEqual(rowNames(), ['deploy-check', 'builtin-guide', 'codex-lint']);
  click('Filter scope: Workspace');
  assert.deepEqual(rowNames(), ['codex-lint']);
  click('Filter workspace: Alpha workspace');
  assert.deepEqual(rowNames(), ['codex-lint']);
  click('Read');
  assert.deepEqual(reads, [
    {ref: '3'.repeat(32), label: 'codex-lint', type: 'skill', scope: 'workspace', workspaceId: 'wb-alpha'},
  ]);

  // Incompatible intersection shows empty state with a working Clear filters button.
  filters = {scope: 'global', workspaceId: 'wb-alpha'};
  assert.deepEqual(rowNames(), []);
  assert.match(renderToStaticMarkup(render()), /No skills match these filters\./);
  click('Clear filters');
  assert.deepEqual(filters, {});

  // Copy controls never nest inside buttons.
  for (const button of nodes(render()).filter(n => n.type === 'button')) {
    assert.equal(nodes(button).some(n => n.type === Copyable), false, 'Copyable must never nest inside a button');
  }
});

test('Dashboard pairs RulePanel and SkillPanel inside .dash-pair above DefectPanel; SkillsView, Overview, and WorkspaceConsole expose Visible Skills', () => {
  const collection = makeCollection(sampleSkills.slice(0, 2), {mode: 'connected', activeHarness: 'antigravity'});
  const workspace = {
    id: 'wb-alpha',
    slug: 'alpha',
    available: true,
    projection: 'overview',
    metadata: {},
    repositories: [],
    specifications: [],
    artifacts: [],
    relationships: [],
    unresolved: [],
    timelines: [],
    notes: [],
    rules: [],
    skills: collection,
    counts: {specifications: 0, notes: 0, rules: 0, skills: 2},
    specificationCounts: {active: 0, archived: 0, superseded: 0, total: 0},
    latestSpec: null,
    latestCommit: null,
    activity: [],
    diagnostics: [],
  } as Workspace;
  const snapshot = {
    capturedAt: '2026-12-17T04:00:00Z',
    workspaces: [workspace],
    rules: [],
    skills: collection,
    defects: [],
    contracts: {catalog: 'test', families: []},
    diagnostics: [],
  } as unknown as Snapshot;

  const dashTree = Dashboard({snapshot, navigate: () => {}, onRead: () => {}});
  const allNodes = nodes(dashTree);
  const dashPair = allNodes.find(n => n.type === 'div' && n.props.className === 'dash-pair');
  assert.ok(dashPair, 'Dashboard must render .dash-pair');
  const pairChildren = nodes(dashPair).map(n => n.type);
  assert.ok(pairChildren.includes(RulePanel), '.dash-pair must include RulePanel');
  assert.ok(pairChildren.includes(SkillPanel), '.dash-pair must include SkillPanel');
  assert.equal(pairChildren.includes(DefectPanel), false, 'DefectPanel must sit outside .dash-pair');
  const dashChildren = (dashTree.props.children as unknown[]).flat();
  const pairIdx = dashChildren.findIndex((c: any) => c?.props?.className === 'dash-pair');
  const defectIdx = dashChildren.findIndex((c: any) => c?.type === DefectPanel);
  assert.ok(pairIdx >= 0 && defectIdx > pairIdx, 'DefectPanel must follow .dash-pair');

  const viewHtml = renderToStaticMarkup(createElement(SkillsView, {workspace, onRead: () => {}}));
  assert.match(viewHtml, /<h1>Skills<\/h1>/);
  assert.match(viewHtml, /Visible skills/);
  assert.match(viewHtml, /Connected: antigravity/);
  assert.doesNotMatch(viewHtml, /<select\b/i);

  const overviewHtml = renderToStaticMarkup(createElement(Overview, {workspace, navigate: () => {}}));
  assert.match(overviewHtml, /Visible skills/);
  assert.match(overviewHtml, /Connected: antigravity · 2 global · 0 workspace/);

  const railHtml = renderToStaticMarkup(
    createElement(WorkspaceConsole, {
      workspaces: [workspace],
      workspace,
      selection: {...initialSelection, view: 'workspace', workspaceId: 'wb-alpha', operation: 'skills'},
      collapsed: false,
      navigate: () => {},
      scopedPresentation: true,
      scopedWorkspaceId: 'wb-alpha',
    }),
  );
  assert.match(railHtml, /data-operation="skills"/);
  assert.match(railHtml, /Visible Skills/);
  assert.doesNotMatch(railHtml, /data-operation="skills"[^>]*data-requires-full-auth="true"/);

  const badgeHtml = renderToStaticMarkup(createElement(ScopedPresentationBadge, {onSignIn: () => {}}));
  assert.match(badgeHtml, /all workspaces, Repository, Remote, and Storage/);
});

test('AdmittedMarkdown renders full SKILL.md body even when content.description is present, while keeping description body for planning artifacts', () => {
  const skillContent: Content = {
    title: 'deploy-check',
    kind: 'skill',
    path: '~/.gemini/config/skills/deploy-check/SKILL.md',
    description: 'Short frontmatter summary',
    text: '---\nname: deploy-check\ndescription: Short frontmatter summary\n---\n\n# Deployment Checklist\n\nRun smoke verification.',
  };
  const skillHtml = renderToStaticMarkup(createElement(AdmittedMarkdown, {content: skillContent}));
  assert.match(skillHtml, /Deployment Checklist/);
  assert.match(skillHtml, /Run smoke verification\./);

  const planningContent: Content = {
    title: 'Sprint entry',
    kind: 'artifact',
    path: '.work-bundle/orchestration/agenda/active/entry.yaml',
    description: 'Rendered planning markdown body',
    metadata: {id: 'entry-1'},
    text: 'id: entry-1\nbody: raw yaml\n',
  };
  const planHtml = renderToStaticMarkup(createElement(AdmittedMarkdown, {content: planningContent}));
  assert.match(planHtml, /Rendered planning markdown body/);
});

test('api forwards X-WB-Document-Ref when provided, preserves credentials same-origin, and resolvePresentation auto-opens skills contentRef', async () => {
  const calls: Array<{url: string; init: RequestInit | undefined}> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({url: String(input), init});
    return new Response(JSON.stringify({}), {status: 200, headers: {'Content-Type': 'application/json'}});
  }) as typeof fetch;
  try {
    const signal = new AbortController().signal;
    const docRef = 'a'.repeat(32);
    await api.snapshot(signal, {view: 'dashboard'}, docRef);
    await api.record('wb-alpha', 'b'.repeat(64), signal, docRef);
    await api.content('c'.repeat(32), signal, 'wb-alpha', docRef);
    await api.snapshot(signal, {view: 'dashboard'});

    assert.equal(calls.length, 4);
    for (const call of calls) {
      assert.equal(call.init?.credentials, 'same-origin');
    }
    assert.deepEqual(calls[0].init?.headers, {[DOCUMENT_REF_HEADER]: docRef});
    assert.deepEqual(calls[1].init?.headers, {[DOCUMENT_REF_HEADER]: docRef});
    assert.deepEqual(calls[2].init?.headers, {[DOCUMENT_REF_HEADER]: docRef});
    assert.equal(calls[3].init?.headers, undefined);
    assert.equal(calls[0].url, '/api/snapshot?view=dashboard');
  } finally {
    globalThis.fetch = originalFetch;
  }

  const recordKey = 'd'.repeat(64);
  const contentRef = 'e'.repeat(32);
  const snapshot = {
    workspaces: [{id: 'wb-alpha', available: true, artifacts: [], specifications: [], notes: [], rules: [], timelines: [], relationships: []}],
  } as unknown as Snapshot;
  const resolved = await resolvePresentation(
    {workspaceId: 'wb-alpha', recordKey},
    snapshot,
    {
      record: async () => ({
        state: 'available',
        provenance: {},
        data: {
          record: {
            recordKey,
            workspaceId: 'wb-alpha',
            collection: 'skills',
            id: 'deploy-check',
            title: 'deploy-check',
            path: '~/.gemini/config/skills/deploy-check/SKILL.md',
            sourceScope: 'global',
            contentRef,
          },
          relationships: {items: [], nextCursor: null},
          unresolved: {items: [], nextCursor: null},
          detail: null,
        },
      }),
      content: async () => ({
        title: 'deploy-check',
        kind: 'skill',
        path: '~/.gemini/config/skills/deploy-check/SKILL.md',
        text: '# deploy-check',
      }),
    },
    new AbortController().signal,
  );
  assert.equal(resolved.selection.operation, 'skills');
  assert.equal(resolved.viewer?.ref, contentRef);
  assert.equal(resolved.viewer?.scope, 'global');
});

test('App connectionBindingKey tracks live connect, disconnect, harness, channel, and documentRef transitions', () => {
  assert.equal(connectionBindingKey({status: 'available', documentRef: 'a'.repeat(32)}), '');
  assert.equal(connectionBindingKey({status: 'disconnected'}), '');
  const undeclared = connectionBindingKey({status: 'controlled', documentRef: 'a'.repeat(32)});
  const antigravity = connectionBindingKey({status: 'controlled', harness: 'antigravity', documentRef: 'a'.repeat(32)});
  const codex = connectionBindingKey({status: 'controlled', harness: 'codex', documentRef: 'a'.repeat(32)});
  const reconnected = connectionBindingKey({status: 'controlled', harness: 'antigravity', documentRef: 'b'.repeat(32)});
  const channel = connectionBindingKey({status: 'controlled', harness: 'antigravity', channelId: 'c'.repeat(32), documentRef: 'b'.repeat(32)});
  assert.equal(new Set(['', undeclared, antigravity, codex, reconnected, channel]).size, 6);

  const appSrc = readFileSync(resolve('src/App.tsx'), 'utf8');
  assert.match(appSrc, /connectionBinding=connectionBindingKey\(interactionState\)/);
  assert.match(appSrc, /queryKey,connectionBinding,resetToRootRoute/);
  assert.match(appSrc, /documentRef=\{interactionState\.documentRef\}/);
  assert.match(appSrc, /readersForDocument\(/);
  assert.match(appSrc, /consumeLocationChange\(lastObservedLocation/);
  assert.match(appSrc, /<div className="badge-details">\s*<div>\s*<button type="button" className="live-toggle"/);
});
