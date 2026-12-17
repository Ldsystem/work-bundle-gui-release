import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { link, mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { stringify } from 'yaml';
import { io } from 'socket.io-client';
import { ContentStore, safeRead } from '../server/safe-read.ts';
import { readVisibleSkills, type HostSkillAdapter } from '../server/skills.ts';
import { defaultHostSkillAdapters } from '../server/adapters/host-skills.ts';
import { SnapshotReader } from '../server/registry.ts';
import { ObservationFacade } from '../server/facade.ts';
import { createApp } from '../server/index.ts';
import { DOCUMENT_REF_HEADER, createInteractionClient } from '../server/presentation.ts';
import { BrowserToolDispatcher } from '../libraries/browser-tool-dispatcher.ts';
import { SocketMcpTransport } from '../libraries/socket-transport.ts';
import { privateFixtureDirectory } from './windows-private-fixtures.ts';
import type { LiveSkillHarnessId, Skill } from '../shared/contracts.ts';

async function writeText(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, 'utf8');
}

async function writeSkill(dir: string, name: string, description: string, body = `# ${name}\n`) {
  await writeText(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n${body}`,
  );
}

async function makeWorkspaceFixture(workspaceIds: readonly string[] = ['wb-a']) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'wb-skills-')));
  const home = join(root, 'home');
  const config = join(root, 'config');
  await mkdir(home, { recursive: true });
  await mkdir(config, { recursive: true });
  const workspaces = new Map<string, string>();
  const bindings: Record<string, { workspace_root: string }> = {};
  for (const id of workspaceIds) {
    const ws = join(root, id);
    await writeText(
      join(ws, '.work-bundle/project.yaml'),
      stringify({
        metadata_version: 4,
        workspace: { id, slug: id, mode: 'single-repository' },
        source_repositories: [],
      }),
    );
    workspaces.set(id, ws);
    bindings[id] = { workspace_root: ws };
  }
  await writeText(
    join(config, 'bootstrap.yaml'),
    stringify({
      work_bundle_root: process.env.WB_GUI_TEST_TOOLKIT_ROOT ?? resolve('../work-bundle-main'),
      project_registry: '$work_bundle_config_root/registry/projects.yaml',
    }),
  );
  await writeText(join(config, 'registry/projects.yaml'), stringify({ projects: [], device_bindings: bindings }));
  return { root, home, config, workspaces, clean: () => rm(root, { recursive: true, force: true }) };
}

test('ContentStore skill admission allows single top-level dir symlink, blocks .ssh/.gnupg/wrong-uid/hardlink/SKILL.md symlink, and re-validates on TOCTOU flip', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'wb-skill-safe-')));
  try {
    const home = join(root, 'home');
    const registry = join(home, '.gemini/config/skills');
    const external = join(root, 'external-skill-target');
    const sshTarget = join(home, '.ssh/stolen-skill');
    const gnupgTarget = join(home, '.gnupg/stolen-skill');
    const credTarget = join(home, 'credentials/stolen-skill');
    await mkdir(registry, { recursive: true });
    await writeSkill(join(registry, 'direct'), 'direct', 'Direct skill');
    await writeSkill(external, 'linked', 'Linked skill', '# Linked body\n');
    await writeSkill(sshTarget, 'ssh', 'SSH secret');
    await writeSkill(gnupgTarget, 'gnupg', 'GPG secret');
    await writeSkill(credTarget, 'cred', 'Cred secret');
    await symlink(external, join(registry, 'linked'));
    await symlink(sshTarget, join(registry, 'to-ssh'));
    await symlink(gnupgTarget, join(registry, 'to-gnupg'));
    await symlink(credTarget, join(registry, 'to-cred'));

    // Symlinked SKILL.md inside real dir
    await mkdir(join(registry, 'symlink-file'), { recursive: true });
    await symlink(join(external, 'SKILL.md'), join(registry, 'symlink-file/SKILL.md'));

    // Hardlinked SKILL.md
    await mkdir(join(registry, 'hardlink-file'), { recursive: true });
    await writeSkill(join(root, 'hardlink-src'), 'hl', 'Hardlink');
    await link(join(root, 'hardlink-src/SKILL.md'), join(registry, 'hardlink-file/SKILL.md'));

    // Existing safeRead keeps strict zero-symlink semantics
    await assert.rejects(() => safeRead(registry, 'linked/SKILL.md'));

    const store = new ContentStore();
    const linkedRef = store.registerSkill({
      rootDir: home,
      parentDir: registry,
      entryName: 'linked',
      displayPath: '~/.gemini/config/skills/linked/SKILL.md',
      title: 'linked',
      identityKey: 'k-linked',
    });
    assert.ok(linkedRef && /^[a-f0-9]{32}$/.test(linkedRef));
    const loaded = await store.get(linkedRef);
    assert.equal(loaded.kind, 'skill');
    assert.equal(loaded.path, '~/.gemini/config/skills/linked/SKILL.md');
    assert.match(loaded.text, /Linked body/);
    assert.ok(!JSON.stringify(loaded).includes(home));
    assert.ok(!JSON.stringify(loaded).includes(external));
    assert.throws(() => store.project(linkedRef));

    // Blocked targets, symlinked SKILL.md, and hardlinked SKILL.md are rejected without opening blocked SKILL.md
    const origOpen = fs.openSync;
    const origLstat = fs.lstatSync;
    const forbiddenTouches: string[] = [];
    const checkTouch = (p: unknown) => {
      const s = String(p);
      if (s.endsWith('/.ssh/stolen-skill/SKILL.md') || s.endsWith('/.gnupg/stolen-skill/SKILL.md') || s.endsWith('/credentials/stolen-skill/SKILL.md')) {
        forbiddenTouches.push(s);
      }
    };
    fs.openSync = ((...args: any[]) => { checkTouch(args[0]); return (origOpen as any)(...args); }) as typeof fs.openSync;
    (fs as any).lstatSync = ((...args: any[]) => { checkTouch(args[0]); return (origLstat as any)(...args); }) as typeof fs.lstatSync;
    syncBuiltinESMExports();
    try {
      for (const bad of ['to-ssh', 'to-gnupg', 'to-cred', 'symlink-file', 'hardlink-file']) {
        assert.equal(
          store.registerSkill({
            rootDir: home,
            parentDir: registry,
            entryName: bad,
            displayPath: `~/.gemini/config/skills/${bad}/SKILL.md`,
            title: bad,
            identityKey: `k-${bad}`,
          }),
          undefined,
          `${bad} must not register`,
        );
      }
      assert.deepEqual(forbiddenTouches, [], 'blocked symlink targets must not have SKILL.md lstat/opened');
    } finally {
      fs.openSync = origOpen;
      (fs as any).lstatSync = origLstat;
      syncBuiltinESMExports();
    }

    // Wrong POSIX uid rejected
    if (typeof process.getuid === 'function') {
      const origUid = process.getuid;
      process.getuid = () => origUid() + 1;
      try {
        await assert.rejects(() => store.get(linkedRef));
      } finally {
        process.getuid = origUid;
      }
    }

    // TOCTOU flip: swap top-level symlink to .ssh dir after admission -> fresh store.get rejects
    await unlink(join(registry, 'linked'));
    await symlink(sshTarget, join(registry, 'linked'));
    await assert.rejects(() => store.get(linkedRef));

    // TOCTOU flip: swap direct SKILL.md to a symlink -> fresh store.get rejects
    const directRef = store.declareSkill({
      rootDir: home,
      parentDir: registry,
      entryName: 'direct',
      displayPath: '~/.gemini/config/skills/direct/SKILL.md',
      title: 'direct',
      identityKey: 'k-direct',
    });
    assert.ok(directRef);
    await unlink(join(registry, 'direct/SKILL.md'));
    await symlink(join(external, 'SKILL.md'), join(registry, 'direct/SKILL.md'));
    await assert.rejects(() => store.get(directRef));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Antigravity connected mode enforces precedence, realpath dedup, shadowing, default-enabled plugins, built-in notice, and zero leakage', async () => {
  const f = await makeWorkspaceFixture(['wb-a']);
  const ws = f.workspaces.get('wb-a')!;
  try {
    // Workspace .agents/skills (highest) + .agent/_agents/_agent aliases
    await writeSkill(join(ws, '.agents/skills/alpha'), 'alpha', 'Workspace alpha');
    await writeSkill(join(ws, '.agent/skills/alias-one'), 'alias-one', 'Alias one');
    await writeSkill(join(ws, '_agents/skills/alias-two'), 'alias-two', 'Alias two');
    await writeSkill(join(ws, '_agent/skills/alias-three'), 'alias-three', 'Alias three');

    // Shared ~/.agents/skills
    await writeSkill(join(f.home, '.agents/skills/alpha'), 'alpha', 'Shared alpha (shadowed)');
    await writeSkill(join(f.home, '.agents/skills/shared-linked'), 'shared-linked', 'Shared linked');
    await writeSkill(join(f.home, '.agents/skills/shared-only'), 'shared-only', 'Shared only');
    await writeSkill(join(f.home, '.agents/skills/beta'), 'beta', 'Shared beta');

    // Global ~/.gemini/config/skills (symlink to ~/.agents/skills/shared-linked + distinct alpha)
    await writeSkill(join(f.home, '.gemini/config/skills/alpha'), 'alpha', 'Agy alpha (shadowed)');
    await symlink('../../../.agents/skills/shared-linked', join(f.home, '.gemini/config/skills/shared-linked'));

    // Plugins: implicit-on (absent from config.json), omitted-flag (in config without enabled), explicit-off, manifest-disabled
    await writeSkill(join(f.home, '.gemini/config/plugins/implicit-on/skills/beta'), 'beta', 'Plugin beta (shadowed by shared)');
    await writeSkill(join(f.home, '.gemini/config/plugins/omitted-flag/skills/gamma'), 'gamma', 'Plugin gamma');
    await writeSkill(join(f.home, '.gemini/config/plugins/explicit-off/skills/hidden-cfg'), 'hidden-cfg', 'Off by config');
    await writeSkill(join(f.home, '.gemini/config/plugins/manifest-off/skills/hidden-man'), 'hidden-man', 'Off by manifest');
    await writeText(join(f.home, '.gemini/config/plugins/manifest-off/plugin.json'), JSON.stringify({ name: 'manifest-off', disabled: true }));
    await writeText(
      join(f.home, '.gemini/config/config.json'),
      JSON.stringify({
        userSettings: { apiKey: 'SYNTHETIC_USER_TOKEN_SECRET' },
        tokens: { access: 'SYNTHETIC_OAUTH_SECRET' },
        plugins: {
          'omitted-flag': { version: '1.0.0' },
          'explicit-off': { enabled: false },
        },
      }),
    );

    // Built-in
    await writeSkill(join(f.home, '.gemini/antigravity/builtin/skills/builtin-one'), 'builtin-one', 'Built-in skill');
    await writeSkill(join(f.home, '.gemini/antigravity/builtin/skills/gamma'), 'gamma', 'Built-in gamma (shadowed by plugin)');

    // External skills.json (non-empty) and empty plugins.json + forbidden files that must never be read
    const externalForbidden = join(f.root, 'external-dir/SKILL.md');
    await writeText(externalForbidden, '# NEVER_READ_EXTERNAL');
    await writeText(join(f.home, '.gemini/config/skills.json'), JSON.stringify({ paths: [join(f.root, 'external-dir')] }));
    await writeText(join(f.home, '.gemini/config/plugins.json'), JSON.stringify({}));
    const forbiddenRegistry = join(f.home, '.work-bundle/registry/skill-registry.yaml');
    const forbiddenMcp = join(f.home, '.gemini/config/mcp_config.json');
    await writeText(forbiddenRegistry, 'skills: []\n');
    await writeText(forbiddenMcp, '{"mcpServers":{}}');

    // Other harness skill must be absent in connected Antigravity mode
    await writeSkill(join(f.home, '.claude/skills/claude-only'), 'claude-only', 'Claude only');

    const origOpen = fs.openSync;
    const forbiddenOpened: string[] = [];
    fs.openSync = ((...args: any[]) => {
      const s = String(args[0]);
      if (s === externalForbidden || s === forbiddenRegistry || s === forbiddenMcp) forbiddenOpened.push(s);
      return (origOpen as any)(...args);
    }) as typeof fs.openSync;
    syncBuiltinESMExports();
    let result;
    try {
      result = await readVisibleSkills({
        homeDir: f.home,
        workspace: { id: 'wb-a', root: ws },
        resolution: { connected: true, harness: 'antigravity' },
        store: new ContentStore(),
      });
    } finally {
      fs.openSync = origOpen;
      syncBuiltinESMExports();
    }

    assert.deepEqual(forbiddenOpened, [], 'must never open skills.json targets, skill-registry.yaml, or mcp_config.json');
    const serialized = JSON.stringify(result);
    assert.ok(!serialized.includes(f.home));
    assert.ok(!serialized.includes(ws));
    assert.ok(!serialized.includes('SYNTHETIC_USER_TOKEN_SECRET'));
    assert.ok(!serialized.includes('SYNTHETIC_OAUTH_SECRET'));

    assert.equal(result.mode, 'connected');
    assert.equal(result.activeHarness, 'antigravity');
    assert.equal(result.connectedUndeclared, undefined);
    assert.equal(result.available, true);

    // shared-linked deduplicated to highest-precedence antigravity root
    const linked = result.skills.filter(s => s.name === 'shared-linked');
    assert.equal(linked.length, 1);
    assert.equal(linked[0].harness, 'antigravity');
    assert.equal(linked[0].path, '~/.gemini/config/skills/shared-linked/SKILL.md');

    // shared-only included under general/global/user
    const sharedOnly = result.skills.find(s => s.name === 'shared-only');
    assert.equal(sharedOnly?.harness, 'general');
    assert.equal(sharedOnly?.scope, 'global');
    assert.equal(sharedOnly?.origin, 'user');

    // alpha: workspace .agents/skills wins; agy & shared shadowed
    const alphas = result.skills.filter(s => s.name === 'alpha');
    assert.equal(alphas.length, 3);
    assert.equal(alphas[0].path, '.agents/skills/alpha/SKILL.md');
    assert.equal(alphas[0].harness, 'general');
    assert.equal(alphas[0].shadowed, undefined);
    assert.equal(alphas[1].path, '~/.gemini/config/skills/alpha/SKILL.md');
    assert.equal(alphas[1].shadowed, true);
    assert.equal(alphas[1].shadowedBy, '.agents/skills/alpha/SKILL.md');
    assert.equal(alphas[2].path, '~/.agents/skills/alpha/SKILL.md');
    assert.equal(alphas[2].shadowed, true);
    assert.equal(alphas[2].shadowedBy, '.agents/skills/alpha/SKILL.md');

    // Workspace aliases included under antigravity
    for (const alias of ['alias-one', 'alias-two', 'alias-three']) {
      const hit: Skill | undefined = result.skills.find(s => s.name === alias);
      assert.equal(hit?.harness, 'antigravity');
      assert.equal(hit?.scope, 'workspace');
    }

    // beta: global shared ~/.agents/skills beats plugin
    const betas = result.skills.filter(s => s.name === 'beta');
    assert.equal(betas.length, 2);
    assert.equal(betas[0].path, '~/.agents/skills/beta/SKILL.md');
    assert.equal(betas[0].shadowed, undefined);
    assert.equal(betas[1].pluginName, 'implicit-on');
    assert.equal(betas[1].shadowed, true);
    assert.equal(betas[1].shadowedBy, '~/.agents/skills/beta/SKILL.md');

    // gamma: plugin beats built-in
    const gammas = result.skills.filter(s => s.name === 'gamma');
    assert.equal(gammas.length, 2);
    assert.equal(gammas[0].pluginName, 'omitted-flag');
    assert.equal(gammas[0].shadowed, undefined);
    assert.equal(gammas[1].origin, 'built-in');
    assert.equal(gammas[1].shadowed, true);
    assert.equal(gammas[1].shadowedBy, '~/.gemini/config/plugins/omitted-flag/skills/gamma/SKILL.md');

    // Disabled plugins and other harnesses excluded
    assert.equal(result.skills.find(s => s.name === 'hidden-cfg'), undefined);
    assert.equal(result.skills.find(s => s.name === 'hidden-man'), undefined);
    assert.equal(result.skills.find(s => s.name === 'claude-only'), undefined);

    // Built-in mount-state-unverified + non-empty skills.json diagnostic (not empty plugins.json)
    assert.ok(result.diagnostics.some(d => d.code === 'SKILL_BUILTIN_MOUNT_UNVERIFIED'));
    const extDiags = result.diagnostics.filter(d => d.code === 'SKILL_EXTERNAL_CONFIG_EXCLUDED');
    assert.equal(extDiags.length, 1);
    assert.match(extDiags[0].message, /skills\.json/);

    // Summary consistency
    assert.equal(result.summary.total, result.skills.length);
    assert.equal(result.summary.byScope.global + result.summary.byScope.workspace, result.skills.length);
    assert.equal(result.summary.byOrigin.user + result.summary.byOrigin['built-in'], result.skills.length);
    assert.equal(result.summary.byOrigin['built-in'], 2);
  } finally {
    await f.clean();
  }
});

test('Codex .system built-ins, @scope depth-2 rule, other connected harnesses, disconnected all-registries, and connectedUndeclared', async () => {
  const f = await makeWorkspaceFixture(['wb-a']);
  const ws = f.workspaces.get('wb-a')!;
  try {
    await writeSkill(join(f.home, '.codex/skills/plain'), 'plain', 'Plain codex');
    await writeSkill(join(f.home, '.codex/skills/.system/sys-one'), 'sys-one', 'System codex');
    await writeSkill(join(f.home, '.codex/skills/@acme/tool'), 'acme-tool', 'Scoped codex');
    await writeSkill(join(f.home, '.codex/skills/@direct'), 'at-direct', 'Direct @ skill');
    await writeSkill(join(f.home, '.codex/skills/@direct/nested'), 'should-not-descend', 'Must not appear');
    // Symlinked @scope without SKILL.md must NOT descend
    const symScopeTarget = join(f.root, 'sym-scope');
    await writeSkill(join(symScopeTarget, 'child'), 'sym-child', 'Must not descend');
    await symlink(symScopeTarget, join(f.home, '.codex/skills/@sym'));
    await writeSkill(join(ws, '.codex/skills/ws-codex'), 'ws-codex', 'Workspace codex');

    await writeSkill(join(f.home, '.agents/skills/shared'), 'shared', 'Shared');
    await mkdir(join(f.home, '.gemini/config/skills'), { recursive: true });
    await symlink('../../../.agents/skills/shared', join(f.home, '.gemini/config/skills/shared'));
    await writeSkill(join(ws, '.agents/skills/ws-shared'), 'ws-shared', 'Workspace shared');
    await writeSkill(join(f.home, '.claude/skills/c1'), 'c1', 'Claude');
    await writeSkill(join(f.home, '.cursor/skills/cu1'), 'cu1', 'Cursor');
    await writeSkill(join(f.home, '.gemini/skills/g1'), 'g1', 'Gemini CLI');

    const codex = await readVisibleSkills({
      homeDir: f.home,
      workspace: { id: 'wb-a', root: ws },
      resolution: { connected: true, harness: 'codex' },
      store: new ContentStore(),
    });
    assert.deepEqual(
      codex.skills.map(s => [s.name, s.harness, s.scope, s.origin, s.path]).sort((a, b) => a[0].localeCompare(b[0])),
      [
        ['acme-tool', 'codex', 'global', 'user', '~/.codex/skills/@acme/tool/SKILL.md'],
        ['at-direct', 'codex', 'global', 'user', '~/.codex/skills/@direct/SKILL.md'],
        ['plain', 'codex', 'global', 'user', '~/.codex/skills/plain/SKILL.md'],
        ['sys-one', 'codex', 'global', 'built-in', '~/.codex/skills/.system/sys-one/SKILL.md'],
        ['ws-codex', 'codex', 'workspace', 'user', '.codex/skills/ws-codex/SKILL.md'],
      ],
    );

    const claude = await readVisibleSkills({
      homeDir: f.home,
      workspace: { id: 'wb-a', root: ws },
      resolution: { connected: true, harness: 'claude' },
      store: new ContentStore(),
    });
    assert.deepEqual(claude.skills.map(s => s.name), ['c1']);

    const gemini = await readVisibleSkills({
      homeDir: f.home,
      workspace: { id: 'wb-a', root: ws },
      resolution: { connected: true, harness: 'gemini-cli' },
      store: new ContentStore(),
    });
    assert.deepEqual(gemini.skills.map(s => s.name), ['g1']);

    // Disconnected retains per-registry entries (shared shown under both antigravity and general)
    const all = await readVisibleSkills({
      homeDir: f.home,
      workspace: { id: 'wb-a', root: ws },
      resolution: { connected: false },
      store: new ContentStore(),
    });
    assert.equal(all.mode, 'all');
    assert.equal(all.activeHarness, null);
    assert.equal(all.connectedUndeclared, undefined);
    const sharedEntries = all.skills.filter(s => s.name === 'shared').map(s => s.harness).sort();
    assert.deepEqual(sharedEntries, ['antigravity', 'general']);
    // Workspace .agents/skills emitted once under general
    const wsShared = all.skills.filter(s => s.name === 'ws-shared');
    assert.equal(wsShared.length, 1);
    assert.equal(wsShared[0].harness, 'general');

    // Connected undeclared surfaces all registries + diagnostic + notice
    const undeclared = await readVisibleSkills({
      homeDir: f.home,
      workspace: { id: 'wb-a', root: ws },
      resolution: { connected: true },
      store: new ContentStore(),
    });
    assert.equal(undeclared.mode, 'all');
    assert.equal(undeclared.activeHarness, null);
    assert.equal(undeclared.connectedUndeclared, true);
    assert.ok(undeclared.harnessNotice);
    assert.ok(undeclared.diagnostics.some(d => d.code === 'SKILL_HARNESS_UNDECLARED'));
    assert.equal(undeclared.skills.length, all.skills.length);
  } finally {
    await f.clean();
  }
});

test('SnapshotReader skips skills on registry/unrelated views, scans global once per snapshot, and partitions scoped/warm-detail/unscoped caches and pending by harness', async () => {
  const f = await makeWorkspaceFixture(['wb-a', 'wb-b']);
  try {
    await writeSkill(join(f.home, '.codex/skills/cx'), 'cx', 'Codex');
    await writeSkill(join(f.home, '.claude/skills/cl'), 'cl', 'Claude');

    let globalCalls = 0;
    let wsCalls = 0;
    let releaseGate: (() => void) | undefined;
    let gateArmed = false;
    const baseAdapters = defaultHostSkillAdapters();
    const countingAdapters: HostSkillAdapter[] = baseAdapters.map(adapter => ({
      id: adapter.id,
      label: adapter.label,
      async resolveGlobalRoots(homeDir) {
        if (adapter.id === 'codex' || adapter.id === 'claude') globalCalls++;
        if (gateArmed && adapter.id === 'codex') {
          gateArmed = false;
          await new Promise<void>(r => { releaseGate = r; });
        }
        return adapter.resolveGlobalRoots(homeDir);
      },
      async resolveWorkspaceRoots(workspaceId, workspaceRoot) {
        wsCalls++;
        return adapter.resolveWorkspaceRoots(workspaceId, workspaceRoot);
      },
    }));

    const reader = new SnapshotReader({ configRoot: f.config, homeDir: f.home, skillAdapters: countingAdapters, ttlMs: 30000 });

    // Skipped on registry and non-summary/overview/skills/detail views
    await reader.snapshot('wb-a', 'registry');
    for (const op of ['rules', 'knowledge', 'specifications', 'agenda', 'flows', 'remote', 'repository'] as const) {
      const snap = await reader.snapshot(undefined, { view: 'workspace', workspaceId: 'wb-a', operation: op });
      assert.equal(snap.skills, undefined, op);
      assert.equal(snap.workspaces.find(w => w.id === 'wb-a')?.counts.skills, null, op);
    }
    assert.equal(globalCalls, 0);
    assert.equal(wsCalls, 0);

    // Dashboard scans global roots ONCE across 2 workspaces (not twice)
    const dash = await reader.snapshot(undefined, { view: 'dashboard' });
    assert.equal(globalCalls, 2, 'one global resolve per tracked adapter across both workspaces');
    assert.equal(dash.skills?.summary.total, 2);

    // Scoped cache + warm-detail reuse isolate by harness
    const detCodex = await reader.snapshot(undefined, { view: 'workspace', workspaceId: 'wb-a', operation: 'specifications', detail: true }, { harness: { connected: true, harness: 'codex' } });
    const detClaude = await reader.snapshot(undefined, { view: 'workspace', workspaceId: 'wb-a', operation: 'specifications', detail: true }, { harness: { connected: true, harness: 'claude' } });
    const detUndeclared = await reader.snapshot(undefined, { view: 'workspace', workspaceId: 'wb-a', operation: 'specifications', detail: true }, { harness: { connected: true } });
    assert.notEqual(detCodex, detClaude);
    assert.notEqual(detCodex, detUndeclared);
    assert.deepEqual(detCodex.skills?.skills.map(s => s.name), ['cx']);
    assert.deepEqual(detClaude.skills?.skills.map(s => s.name), ['cl']);
    assert.equal(detUndeclared.skills?.connectedUndeclared, true);

    // Warm-detail reuse returns matching harness only
    const reuseCodex = await reader.snapshot('wb-a', undefined, { useScopedCache: true, harness: { connected: true, harness: 'codex' } });
    const reuseClaude = await reader.snapshot('wb-a', undefined, { useScopedCache: true, harness: { connected: true, harness: 'claude' } });
    assert.equal(reuseCodex, detCodex);
    assert.equal(reuseClaude, detClaude);

    // Unscoped cache AND pending do NOT coalesce distinct harnesses and preserve distinct ContentStores
    gateArmed = true;
    const pCodex = reader.snapshot(undefined, undefined, { harness: { connected: true, harness: 'codex' } });
    const pCodex2 = reader.snapshot(undefined, undefined, { harness: { connected: true, harness: 'codex' } });
    await new Promise(r => setTimeout(r, 15));
    const pClaude = reader.snapshot(undefined, undefined, { harness: { connected: true, harness: 'claude' } });
    const pAll = reader.snapshot(undefined, undefined, { harness: { connected: false } });
    const [uClaude, uAll] = await Promise.all([pClaude, pAll]);
    releaseGate?.();
    const [uCodex, uCodex2] = await Promise.all([pCodex, pCodex2]);
    assert.equal(uCodex, uCodex2, 'same harness coalesces in-flight unscoped read');
    assert.notEqual(uCodex, uClaude);
    assert.notEqual(uCodex, uAll);
    assert.deepEqual(uCodex.skills?.skills.map(s => s.name), ['cx']);
    assert.deepEqual(uClaude.skills?.skills.map(s => s.name), ['cl']);
    assert.equal(uAll.skills?.skills.length, 2);
    // Stores remain intact across concurrent harness reads
    const cxRef = uCodex.skills!.skills[0].contentRef!;
    const clRef = uClaude.skills!.skills[0].contentRef!;
    assert.match((await reader.storeFor(uCodex).get(cxRef)).text, /Codex/);
    assert.match((await reader.storeFor(uClaude).get(clRef)).text, /Claude/);
  } finally {
    await f.clean();
  }
});

test('ObservationFacade keeps recordKey/contentRef invariant across activeHarness, isolates workspaces, reads global skills with omitted workspaceId (0 workspaces), and honors lazy getHarness', async () => {
  const f = await makeWorkspaceFixture(['wb-a', 'wb-b']);
  const wsA = f.workspaces.get('wb-a')!;
  const wsB = f.workspaces.get('wb-b')!;
  try {
    await writeSkill(join(f.home, '.agents/skills/shared'), 'shared', 'Shared global');
    await writeSkill(join(f.home, '.codex/skills/codex-only'), 'codex-only', 'Codex global');
    await writeSkill(join(wsA, '.agents/skills/local'), 'local', 'Local A');
    await writeSkill(join(wsB, '.agents/skills/local'), 'local', 'Local B');

    let currentHarness: LiveSkillHarnessId | undefined;
    const facade = new ObservationFacade({ configRoot: f.config, homeDir: f.home, ttlMs: 0, getHarness: () => currentHarness });

    const allRows = (await facade.listRecords('wb-a', 'skills')).data.items;
    currentHarness = 'antigravity';
    const agyRows = (await facade.listRecords('wb-a', 'skills')).data.items;

    const allShared = allRows.find(r => r.path === '~/.agents/skills/shared/SKILL.md')!;
    const agyShared = agyRows.find(r => r.path === '~/.agents/skills/shared/SKILL.md')!;
    assert.equal(allShared.recordKey, agyShared.recordKey);
    assert.equal(allShared.contentRef, agyShared.contentRef);

    const allLocal = allRows.find(r => r.path === '.agents/skills/local/SKILL.md')!;
    const agyLocal = agyRows.find(r => r.path === '.agents/skills/local/SKILL.md')!;
    assert.equal(allLocal.recordKey, agyLocal.recordKey);
    assert.equal(allLocal.contentRef, agyLocal.contentRef);

    // Cross-workspace isolation for workspace-scoped skill
    const bLocal = (await facade.listRecords('wb-b', 'skills')).data.items.find(r => r.path === '.agents/skills/local/SKILL.md')!;
    assert.notEqual(allLocal.recordKey, bLocal.recordKey);
    assert.notEqual(allLocal.contentRef, bLocal.contentRef);
    await assert.rejects(() => facade.getRecord('wb-b', allLocal.recordKey), /RECORD_UNAVAILABLE/);
    await assert.rejects(() => facade.browserContent(allLocal.contentRef!, 'wb-b'), /CONTENT_UNAVAILABLE/);

    // Harness switch via lazy getHarness restricts visibility
    currentHarness = 'codex';
    const codexRows = (await facade.listRecords('wb-a', 'skills')).data.items;
    assert.deepEqual(codexRows.map(r => r.title), ['codex-only']);
    await assert.rejects(() => facade.browserContent(allShared.contentRef!, 'wb-a'), /CONTENT_UNAVAILABLE/);

    // Same logical path under distinct plugins/harnesses stays disambiguated in rows() and admitted()
    await writeSkill(join(f.home, '.gemini/config/plugins/p1/skills/dup'), 'dup', 'Plugin 1', '# From P1\n');
    await writeSkill(join(f.home, '.gemini/config/plugins/p2/skills/dup'), 'dup', 'Plugin 2', '# From P2\n');
    await writeText(join(f.home, '.gemini/config/skills/bad-fm/SKILL.md'), '---\nname: [unclosed\n---\n# Bad FM\n');
    currentHarness = 'antigravity';
    const dupRows = (await facade.listRecords('wb-a', 'skills')).data.items.filter(r => r.title === 'dup');
    assert.equal(dupRows.length, 2);
    assert.notEqual(dupRows[0].recordKey, dupRows[1].recordKey);
    assert.notEqual(dupRows[0].contentRef, dupRows[1].contentRef);
    const dupTexts = (await Promise.all(dupRows.map(r => facade.browserContent(r.contentRef!, 'wb-a')))).map(c => c.text.trim()).sort();
    assert.ok(dupTexts.some(t => t.includes('From P1')) && dupTexts.some(t => t.includes('From P2')));
    const badFmSnap = await facade.observe({ view: 'workspace', workspaceId: 'wb-a', operation: 'skills' });
    const badFm = badFmSnap.skills!.skills.find(s => s.path === '~/.gemini/config/skills/bad-fm/SKILL.md');
    assert.equal(badFm?.name, 'bad-fm');
    assert.ok(badFm?.diagnostics.length === 1);

    // Dashboard omitted workspaceId opens global skill even when 0 workspaces are registered
    const empty = await makeWorkspaceFixture([]);
    try {
      await writeSkill(join(empty.home, '.codex/skills/cx'), 'cx', 'Zero-ws codex');
      const dashFacade = new ObservationFacade({ configRoot: empty.config, homeDir: empty.home, ttlMs: 0 });
      const dash = await dashFacade.observe({ view: 'dashboard' });
      const ref = dash.skills!.skills[0].contentRef!;
      const content = await dashFacade.browserContent(ref);
      assert.equal(content.kind, 'skill');
      assert.equal(content.path, '~/.codex/skills/cx/SKILL.md');
      assert.deepEqual(content.links, []);
      assert.match(content.text, /Zero-ws codex/);
      // Refused when connected to a different harness
      await assert.rejects(() => dashFacade.browserContent(ref, undefined, { harness: { connected: true, harness: 'claude' } }), /CONTENT_UNAVAILABLE/);
    } finally {
      await empty.clean();
    }
  } finally {
    await f.clean();
  }
});

test('HTTP routes resolve tab harness via X-WB-Document-Ref for wb_session and pin wb_present_session ignoring headers', async () => {
  const f = await makeWorkspaceFixture(['wb-a']);
  const privRoot = privateFixtureDirectory('wb-skills-http-');
  const stateRoot = join(privRoot, 'private');
  await writeSkill(join(f.home, '.codex/skills/cx'), 'cx', 'Codex skill');
  await writeSkill(join(f.home, '.claude/skills/cl'), 'cl', 'Claude skill');

  const app = createApp({
    configRoot: f.config,
    homeDir: f.home,
    statePath: join(privRoot, 'gui.sqlite'),
    presentationStateRoot: stateRoot,
    runtimeInstanceId: 'inst-skills',
    reloadGraceMs: 40,
    ttlMs: 30000,
  });
  const sockets: Array<ReturnType<typeof io>> = [];
  const dispatchers: BrowserToolDispatcher[] = [];
  let codexClient: ReturnType<typeof createInteractionClient> | undefined;
  let claudeClient: ReturnType<typeof createInteractionClient> | undefined;
  try {
    await new Promise<void>(r => app.server.listen(0, '127.0.0.1', r));
    const port = (app.server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    app.auth.create('alice', 'synthetic-long-password');
    const tokenA = app.auth.login('alice', 'synthetic-long-password')!;
    const tokenB = app.auth.login('alice', 'synthetic-long-password')!;

    codexClient = createInteractionClient(stateRoot, origin, 'inst-skills', { getHarness: () => 'codex' });
    claudeClient = createInteractionClient(stateRoot, origin, 'inst-skills', { getHarness: () => 'claude' });
    const chCodex = await codexClient.createChannel('wb-a');
    const chClaude = await claudeClient.createChannel('wb-a');
    const bootCodex = app.presentation.issueChannelBootProof(chCodex.channelId)!;

    const sock = io(origin, { transports: ['websocket'], autoConnect: false, reconnection: false, extraHeaders: { Origin: origin, Cookie: `wb_session=${tokenA}` } });
    sockets.push(sock);
    const disp = new BrowserToolDispatcher({ name: 'page', version: '1' });
    await disp.connect(new SocketMcpTransport(sock));
    dispatchers.push(disp);
    const docP = new Promise<any>(r => sock.once('interaction:document', r));
    const controlledP = new Promise<any>(r => {
      const onState = (s: any) => { if (s.status === 'controlled') { sock.off('interaction:state', onState); r(s); } };
      sock.on('interaction:state', onState);
    });
    sock.on('connect', () => sock.emit('presentation:state', { workspaceId: 'wb-a', workspaceView: 'skills' }));
    sock.connect();
    const doc = await docP;
    const ack = await sock.timeout(2000).emitWithAck('interaction:attach-channel', { context: doc.context, channelId: chCodex.channelId, routePath: `/p/${chCodex.channelId}`, bootProof: bootCodex });
    const controlled = ack.status === 'controlled' ? ack : await Promise.race([controlledP, new Promise((_, rej) => setTimeout(() => rej(new Error('CONTROLLED_TIMEOUT')), 1500))]);
    assert.equal(controlled.harness, 'codex');

    // Full session with owned X-WB-Document-Ref sees codex only
    const snapCodex = await (await fetch(`${origin}/api/snapshot?view=workspace&workspaceId=wb-a&operation=skills`, {
      headers: { Cookie: `wb_session=${tokenA}`, [DOCUMENT_REF_HEADER]: doc.documentRef },
    })).json();
    assert.equal(snapCodex.skills.mode, 'connected');
    assert.equal(snapCodex.skills.activeHarness, 'codex');
    assert.deepEqual(snapCodex.skills.skills.map((s: any) => s.name), ['cx']);
    const cxRef = snapCodex.skills.skills[0].contentRef;

    // Foreign session token cannot spoof tokenA's documentRef -> sees disconnected all
    const snapForeign = await (await fetch(`${origin}/api/snapshot?view=workspace&workspaceId=wb-a&operation=skills`, {
      headers: { Cookie: `wb_session=${tokenB}`, [DOCUMENT_REF_HEADER]: doc.documentRef },
    })).json();
    assert.equal(snapForeign.skills.mode, 'all');
    assert.equal(snapForeign.skills.skills.length, 2);
    const clRef = snapForeign.skills.skills.find((s: any) => s.name === 'cl').contentRef;

    // /api/content and /api/record honor resolved harness (codex tab can read cx, not cl)
    assert.equal((await fetch(`${origin}/api/content/${cxRef}?workspaceId=wb-a`, { headers: { Cookie: `wb_session=${tokenA}`, [DOCUMENT_REF_HEADER]: doc.documentRef } })).status, 200);
    assert.equal((await fetch(`${origin}/api/content/${clRef}?workspaceId=wb-a`, { headers: { Cookie: `wb_session=${tokenA}`, [DOCUMENT_REF_HEADER]: doc.documentRef } })).status, 404);
    const cxRecordKey = (await app.facade.listRecords('wb-a', 'skills', {}, { harness: { connected: true, harness: 'codex' } })).data.items[0].recordKey;
    const clRecordKey = (await app.facade.listRecords('wb-a', 'skills', {}, { harness: { connected: true, harness: 'claude' } })).data.items[0].recordKey;
    assert.equal((await fetch(`${origin}/api/record/wb-a/${cxRecordKey}`, { headers: { Cookie: `wb_session=${tokenA}`, [DOCUMENT_REF_HEADER]: doc.documentRef } })).status, 200);
    assert.equal((await fetch(`${origin}/api/record/wb-a/${clRecordKey}`, { headers: { Cookie: `wb_session=${tokenA}`, [DOCUMENT_REF_HEADER]: doc.documentRef } })).status, 404);

    // Scoped wb_present_session pinned to chClaude ignores X-WB-Document-Ref pointing to codex
    const ticket = app.auth.mintPresentationTicket({ channelId: chClaude.channelId, workspaceId: 'wb-a', instanceId: 'inst-skills' });
    const redeemed = app.auth.redeemPresentationTicket(ticket, chClaude.channelId, 'inst-skills')!;
    const snapScoped = await (await fetch(`${origin}/api/snapshot?view=workspace&workspaceId=wb-a&operation=skills`, {
      headers: { Cookie: `wb_present_session=${redeemed.token}`, [DOCUMENT_REF_HEADER]: doc.documentRef },
    })).json();
    assert.equal(snapScoped.workspaces[0].skills.mode, 'connected');
    assert.equal(snapScoped.workspaces[0].skills.activeHarness, 'claude');
    assert.deepEqual(snapScoped.workspaces[0].skills.skills.map((s: any) => s.name), ['cl']);
    assert.equal((await fetch(`${origin}/api/content/${clRef}?workspaceId=wb-a`, { headers: { Cookie: `wb_present_session=${redeemed.token}`, [DOCUMENT_REF_HEADER]: doc.documentRef } })).status, 200);
    assert.equal((await fetch(`${origin}/api/content/${cxRef}?workspaceId=wb-a`, { headers: { Cookie: `wb_present_session=${redeemed.token}`, [DOCUMENT_REF_HEADER]: doc.documentRef } })).status, 404);
  } finally {
    await codexClient?.close();
    await claudeClient?.close();
    for (const s of sockets) s.disconnect();
    for (const d of dispatchers) await d.dispose().catch(() => {});
    await app.close();
    rmSync(privRoot, { recursive: true, force: true });
    await f.clean();
  }
});

test('un-realpath homeDir with symlinked ancestor works while symlinked root/intermediate segments are rejected; plugin discovery ignores blocked cwd and metadata-only skills.json', async () => {
  const realBase = await realpath(await mkdtemp(join(tmpdir(), 'wb-skills-reg-')));
  const origCwd = process.cwd();
  try {
    const container = join(realBase, 'container');
    const realHome = join(container, 'home');
    const aliasPrefix = join(realBase, 'alias-prefix');
    const aliasedHome = join(aliasPrefix, 'home');
    const symHome = join(realBase, 'sym-home');
    await mkdir(realHome, { recursive: true });
    await symlink(container, aliasPrefix);
    await symlink(realHome, symHome);

    // F-T7-01: un-realpath'd homeDir under a symlinked ancestor prefix admits skills
    await writeSkill(join(realHome, '.codex/skills/hello'), 'hello', 'Hello skill', '# Hello body\n');
    const store = new ContentStore();
    const res = await readVisibleSkills({
      homeDir: aliasedHome,
      resolution: { connected: true, harness: 'codex' },
      store,
    });
    assert.deepEqual(res.diagnostics, []);
    assert.deepEqual(res.skills.map(s => s.name), ['hello']);
    const loaded = await store.get(res.skills[0].contentRef!);
    assert.equal(loaded.path, '~/.codex/skills/hello/SKILL.md');
    assert.match(loaded.text, /Hello body/);

    // Symlinked rootDir itself is still rejected
    const symRes = await readVisibleSkills({
      homeDir: symHome,
      resolution: { connected: true, harness: 'codex' },
      store: new ContentStore(),
    });
    assert.deepEqual(symRes.skills, []);
    assert.ok(symRes.diagnostics.some(d => d.code === 'SKILL_ROOT_UNAVAILABLE'));

    // Intermediate symlink inside rootDir pointing back inside rootDir is still rejected
    await writeSkill(join(realHome, '.gemini/real-cfg/skills/sneaky'), 'sneaky', 'Sneaky');
    await symlink(join(realHome, '.gemini/real-cfg'), join(realHome, '.gemini/config'));
    const interRes = await readVisibleSkills({
      homeDir: aliasedHome,
      resolution: { connected: true, harness: 'antigravity' },
      store: new ContentStore(),
    });
    assert.deepEqual(interRes.skills.filter(s => s.name === 'sneaky'), []);
    assert.ok(interRes.diagnostics.some(d => d.code === 'SKILL_ROOT_UNAVAILABLE'));
    assert.equal(
      store.registerSkill({
        rootDir: aliasedHome,
        parentDir: join(aliasedHome, '.gemini/config/skills'),
        entryName: 'sneaky',
        displayPath: '~/.gemini/config/skills/sneaky/SKILL.md',
        title: 'sneaky',
        identityKey: 'k-sneaky',
      }),
      undefined,
    );
    // Clean up symlinked .gemini/config before testing plugins
    await unlink(join(realHome, '.gemini/config'));

    // TOCTOU swap of parentDir to symlink rejects fresh store.get
    const codexAlt = join(realBase, 'codex-alt');
    await writeSkill(join(codexAlt, 'hello'), 'hello', 'Swapped');
    await rm(join(realHome, '.codex/skills'), { recursive: true, force: true });
    await symlink(codexAlt, join(realHome, '.codex/skills'));
    await assert.rejects(() => store.get(res.skills[0].contentRef!));

    // F-T7-02: plugin discovery stays independent of process.cwd() containing a blocked segment
    await writeSkill(join(realHome, '.gemini/config/plugins/my-plugin/skills/p1'), 'p1', 'Plugin skill');
    await writeSkill(join(realHome, '.gemini/config/plugins/credentials/skills/nope'), 'nope', 'Blocked plugin name');
    // F-T7-03: metadata-only skills.json / plugins.json with empty arrays/objects do not trigger SKILL_EXTERNAL_CONFIG_EXCLUDED
    await writeText(
      join(realHome, '.gemini/config/skills.json'),
      JSON.stringify({ $schema: 'https://example.invalid/skills.json', version: 1, enabled: true, paths: [], inherits: [] }),
    );
    await writeText(
      join(realHome, '.gemini/config/plugins.json'),
      JSON.stringify({ schemaVersion: 1, plugins: {} }),
    );

    const blockedCwd = join(realBase, 'runtime');
    await mkdir(blockedCwd, { recursive: true });
    process.chdir(blockedCwd);
    const agyRes = await readVisibleSkills({
      homeDir: realHome,
      resolution: { connected: true, harness: 'antigravity' },
    });
    assert.deepEqual(agyRes.skills.map(s => [s.name, s.pluginName]), [['p1', 'my-plugin']]);
    assert.deepEqual(
      agyRes.diagnostics.filter(d => d.code === 'SKILL_EXTERNAL_CONFIG_EXCLUDED'),
      [],
    );
  } finally {
    process.chdir(origCwd);
    await rm(realBase, { recursive: true, force: true });
  }
});
