import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  SKILL_HARNESS_IDS,
  type Diagnostic,
  type LiveSkillHarnessId,
  type Skill,
  type SkillHarnessId,
  type SkillHarnessScope,
  type SkillOrigin,
  type SkillsCollection,
  type SkillsSummary,
} from '../shared/contracts.ts';
import type { HarnessResolution } from './presentation.ts';
import {
  ContentStore,
  SafeReadError,
  readSkillFrontmatter,
  safeDirectory,
  type SkillAdmissionTarget,
} from './safe-read.ts';
import { defaultHostSkillAdapters } from './adapters/host-skills.ts';

export const MAX_SKILLS_PER_ROOT = 512;
export const MAX_SKILLS_TOTAL = 2000;

export type SkillHarnessContext = HarnessResolution;

export interface SkillRootSpec {
  baseDir: string;
  relPath: string;
  logicalPrefix: string;
  harness: SkillHarnessId;
  scope: SkillHarnessScope;
  origin: SkillOrigin;
  pluginName?: string;
  workspaceId?: string;
  priority: number;
  skipDirs?: readonly string[];
  allowScopedDirs?: boolean;
  rootDiagnostic?: Diagnostic;
}

export interface HostSkillAdapter {
  readonly id: SkillHarnessId;
  readonly label: string;
  resolveGlobalRoots(homeDir: string): Promise<{ roots: SkillRootSpec[]; diagnostics: Diagnostic[] }>;
  resolveWorkspaceRoots(workspaceId: string, workspaceRoot: string): Promise<{ roots: SkillRootSpec[]; diagnostics: Diagnostic[] }>;
}

export interface ScannedSkill {
  skill: Skill;
  target: SkillAdmissionTarget;
  realFile: string;
  priority: number;
  order: number;
}

export interface SkillsScanResult {
  entries: ScannedSkill[];
  diagnostics: Diagnostic[];
  available: boolean;
}

export function skillIdentityKey(skill: Pick<Skill, 'harness' | 'scope' | 'origin' | 'pluginName' | 'path' | 'workspaceId'>): string {
  return JSON.stringify([
    skill.harness,
    skill.scope,
    skill.origin,
    skill.pluginName ?? null,
    skill.path,
    skill.scope === 'workspace' ? skill.workspaceId ?? null : null,
  ]);
}

export function skillRecordKey(skill: Pick<Skill, 'harness' | 'scope' | 'origin' | 'pluginName' | 'path'>, workspaceId?: string): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'skill',
        skill.scope === 'workspace' ? workspaceId ?? null : null,
        skill.harness,
        skill.scope,
        skill.origin,
        skill.pluginName ?? null,
        skill.path,
      ]),
    )
    .digest('hex');
}

export function summarizeSkills(skills: readonly Skill[]): SkillsSummary {
  const byScope: Record<SkillHarnessScope, number> = { global: 0, workspace: 0 };
  const byHarness = Object.fromEntries(SKILL_HARNESS_IDS.map(id => [id, 0])) as Record<SkillHarnessId, number>;
  const byOrigin: Record<SkillOrigin, number> = { user: 0, 'built-in': 0 };
  for (const skill of skills) {
    byScope[skill.scope]++;
    byHarness[skill.harness]++;
    byOrigin[skill.origin]++;
  }
  return { total: skills.length, byScope, byHarness, byOrigin };
}

export function harnessCacheKey(resolution: SkillHarnessContext): string {
  if (!resolution.connected) return 'all';
  return resolution.harness ? `connected:${resolution.harness}` : 'undeclared';
}

function selectAdapters(adapters: readonly HostSkillAdapter[], resolution: SkillHarnessContext): HostSkillAdapter[] {
  if (resolution.connected && resolution.harness) {
    const active = resolution.harness;
    return adapters.filter(adapter =>
      active === 'antigravity' ? adapter.id === 'antigravity' || adapter.id === 'general' : adapter.id === active,
    );
  }
  return [...adapters];
}

function hasDirectSkillFile(dir: string): boolean {
  try {
    lstatSync(resolve(dir, 'SKILL.md'));
    return true;
  } catch {
    return false;
  }
}

function scanSingleSkillEntry(
  spec: SkillRootSpec,
  parentDir: string,
  entryName: string,
  logicalPath: string,
  fallbackName: string,
  order: number,
  diagnostics: Diagnostic[],
): ScannedSkill | undefined {
  let fm;
  try {
    fm = readSkillFrontmatter(parentDir, entryName, spec.baseDir);
  } catch (error) {
    if (error instanceof SafeReadError && error.code === 'SKILL_FILE_MISSING') return undefined;
    diagnostics.push({
      code: 'SKILL_ENTRY_EXCLUDED',
      message: `Excluded unsafe or unreadable skill entry ${logicalPath.replace(/\/SKILL\.md$/, '')}.`,
      source: spec.harness,
    });
    return undefined;
  }
  const rawName = typeof fm.data.name === 'string' && fm.data.name.trim() ? fm.data.name.trim() : fallbackName;
  const id = typeof fm.data.id === 'string' && fm.data.id.trim() ? fm.data.id.trim() : rawName;
  const description = typeof fm.data.description === 'string' ? fm.data.description.trim() : '';
  const hasMetadata = Object.keys(fm.data).length > 0;
  const skill: Skill = {
    id,
    name: rawName,
    description,
    harness: spec.harness,
    scope: spec.scope,
    origin: spec.origin,
    ...(spec.pluginName !== undefined ? { pluginName: spec.pluginName } : {}),
    ...(spec.workspaceId !== undefined ? { workspaceId: spec.workspaceId } : {}),
    path: logicalPath,
    ...(hasMetadata ? { metadata: fm.data } : {}),
    diagnostics: fm.error ? [fm.error] : [],
  };
  const target: SkillAdmissionTarget = {
    parentDir,
    entryName,
    displayPath: logicalPath,
    title: rawName,
    identityKey: skillIdentityKey(skill),
    rootDir: spec.baseDir,
    ...(description ? { description } : {}),
    ...(hasMetadata ? { metadata: fm.data } : {}),
  };
  return { skill, target, realFile: fm.realFile, priority: spec.priority, order };
}

async function scanRoot(spec: SkillRootSpec, counter: { next: number }): Promise<SkillsScanResult> {
  let rootReal: string;
  try {
    rootReal = safeDirectory(spec.baseDir, spec.relPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { entries: [], diagnostics: [], available: true };
    }
    return {
      entries: [],
      diagnostics: [
        {
          code: 'SKILL_ROOT_UNAVAILABLE',
          message: `Skill registry ${spec.logicalPrefix} is unavailable or excluded.`,
          source: spec.harness,
        },
      ],
      available: false,
    };
  }

  let dirents;
  try {
    dirents = (await readdir(rootReal, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { entries: [], diagnostics: [], available: true };
    }
    return {
      entries: [],
      diagnostics: [
        {
          code: 'SKILL_ROOT_UNAVAILABLE',
          message: `Skill registry ${spec.logicalPrefix} is unavailable or excluded.`,
          source: spec.harness,
        },
      ],
      available: false,
    };
  }

  const entries: ScannedSkill[] = [];
  const diagnostics: Diagnostic[] = [];
  const skip = new Set(spec.skipDirs ?? []);
  let truncated = false;

  for (const dirent of dirents) {
    if (entries.length >= MAX_SKILLS_PER_ROOT) {
      truncated = true;
      break;
    }
    if (skip.has(dirent.name)) continue;
    if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue;

    if (spec.allowScopedDirs && dirent.name.startsWith('@') && dirent.isDirectory() && !dirent.isSymbolicLink()) {
      const candidateDir = resolve(rootReal, dirent.name);
      if (!hasDirectSkillFile(candidateDir)) {
        let scopeReal: string;
        try {
          scopeReal = safeDirectory(spec.baseDir, `${spec.relPath}/${dirent.name}`);
        } catch {
          diagnostics.push({
            code: 'SKILL_ENTRY_EXCLUDED',
            message: `Excluded unsafe or unreadable skill entry ${spec.logicalPrefix}/${dirent.name}.`,
            source: spec.harness,
          });
          continue;
        }
        let scopedDirents;
        try {
          scopedDirents = (await readdir(scopeReal, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
        } catch {
          continue;
        }
        for (const child of scopedDirents) {
          if (entries.length >= MAX_SKILLS_PER_ROOT) {
            truncated = true;
            break;
          }
          if (!child.isDirectory() && !child.isSymbolicLink()) continue;
          const logicalPath = `${spec.logicalPrefix}/${dirent.name}/${child.name}/SKILL.md`;
          const scanned = scanSingleSkillEntry(
            spec,
            scopeReal,
            child.name,
            logicalPath,
            `${dirent.name}/${child.name}`,
            counter.next++,
            diagnostics,
          );
          if (scanned) entries.push(scanned);
        }
        continue;
      }
    }

    const logicalPath = `${spec.logicalPrefix}/${dirent.name}/SKILL.md`;
    const scanned = scanSingleSkillEntry(spec, rootReal, dirent.name, logicalPath, dirent.name, counter.next++, diagnostics);
    if (scanned) entries.push(scanned);
  }

  if (truncated) {
    diagnostics.push({
      code: 'SKILL_ROOT_TRUNCATED',
      message: `Skill registry ${spec.logicalPrefix} exceeds ${MAX_SKILLS_PER_ROOT} entries; remaining skills were omitted.`,
      source: spec.harness,
    });
  }
  if (spec.rootDiagnostic && entries.length > 0) {
    diagnostics.push(spec.rootDiagnostic);
  }
  return { entries, diagnostics, available: true };
}

export async function scanGlobalSkills(options: {
  homeDir: string;
  resolution: SkillHarnessContext;
  adapters?: readonly HostSkillAdapter[];
}): Promise<SkillsScanResult> {
  const adapters = selectAdapters(options.adapters ?? defaultHostSkillAdapters(), options.resolution);
  const counter = { next: 0 };
  const entries: ScannedSkill[] = [];
  const diagnostics: Diagnostic[] = [];
  let available = true;

  for (const adapter of adapters) {
    let resolved: { roots: SkillRootSpec[]; diagnostics: Diagnostic[] };
    try {
      resolved = await adapter.resolveGlobalRoots(options.homeDir);
    } catch {
      available = false;
      diagnostics.push({
        code: 'SKILL_ROOT_UNAVAILABLE',
        message: `Skill adapter ${adapter.id} failed to resolve global roots.`,
        source: adapter.id,
      });
      continue;
    }
    diagnostics.push(...resolved.diagnostics);
    if (resolved.diagnostics.some(d => d.code === 'SKILL_ROOT_UNAVAILABLE')) available = false;
    for (const root of resolved.roots) {
      const scan = await scanRoot(root, counter);
      entries.push(...scan.entries);
      diagnostics.push(...scan.diagnostics);
      if (!scan.available) available = false;
    }
  }

  return { entries, diagnostics, available };
}

export async function scanWorkspaceSkills(options: {
  workspaceId: string;
  workspaceRoot: string;
  resolution: SkillHarnessContext;
  adapters?: readonly HostSkillAdapter[];
}): Promise<SkillsScanResult> {
  const adapters = selectAdapters(options.adapters ?? defaultHostSkillAdapters(), options.resolution);
  const counter = { next: 0 };
  const entries: ScannedSkill[] = [];
  const diagnostics: Diagnostic[] = [];
  let available = true;

  for (const adapter of adapters) {
    let resolved: { roots: SkillRootSpec[]; diagnostics: Diagnostic[] };
    try {
      resolved = await adapter.resolveWorkspaceRoots(options.workspaceId, options.workspaceRoot);
    } catch {
      available = false;
      diagnostics.push({
        code: 'SKILL_ROOT_UNAVAILABLE',
        message: `Skill adapter ${adapter.id} failed to resolve workspace roots.`,
        source: adapter.id,
      });
      continue;
    }
    diagnostics.push(...resolved.diagnostics);
    if (resolved.diagnostics.some(d => d.code === 'SKILL_ROOT_UNAVAILABLE')) available = false;
    for (const root of resolved.roots) {
      const scan = await scanRoot(root, counter);
      entries.push(...scan.entries);
      diagnostics.push(...scan.diagnostics);
      if (!scan.available) available = false;
    }
  }

  return { entries, diagnostics, available };
}

function dedupeAndShadow(sorted: readonly ScannedSkill[]): Array<{ entry: ScannedSkill; shadowedBy?: string }> {
  const seenRealFiles = new Set<string>();
  const seenNames = new Map<string, string>();
  const out: Array<{ entry: ScannedSkill; shadowedBy?: string }> = [];
  for (const entry of sorted) {
    if (seenRealFiles.has(entry.realFile)) continue;
    seenRealFiles.add(entry.realFile);
    const key = entry.skill.name.trim().toLowerCase();
    const winner = seenNames.get(key);
    if (winner !== undefined) {
      out.push({ entry, shadowedBy: winner });
    } else {
      seenNames.set(key, entry.skill.path);
      out.push({ entry });
    }
  }
  return out;
}

function byPrecedence(a: ScannedSkill, b: ScannedSkill): number {
  return (a.priority - b.priority) || (a.order - b.order) || a.skill.path.localeCompare(b.skill.path);
}

export function assembleSkillsCollection(options: {
  workspaceEntries: readonly ScannedSkill[];
  globalEntries: readonly ScannedSkill[];
  resolution: SkillHarnessContext;
  store?: ContentStore;
  diagnostics?: readonly Diagnostic[];
  available?: boolean;
  isolateWorkspaces?: boolean;
}): SkillsCollection {
  const activeHarness: LiveSkillHarnessId | null = options.resolution.connected ? options.resolution.harness ?? null : null;
  const connectedUndeclared = options.resolution.connected && !options.resolution.harness;
  const mode: SkillsCollection['mode'] = activeHarness ? 'connected' : 'all';
  const harnessNotice = connectedUndeclared
    ? 'Connected agent did not declare a recognized host harness; showing all canonical registries.'
    : undefined;

  const rawDiagnostics: Diagnostic[] = [...(options.diagnostics ?? [])];
  if (connectedUndeclared) {
    rawDiagnostics.push({
      code: 'SKILL_HARNESS_UNDECLARED',
      message: 'Connected agent did not declare a recognized host harness; showing all canonical skill registries.',
    });
  }

  let selected: Array<{ entry: ScannedSkill; shadowedBy?: string }>;
  if (mode === 'connected') {
    if (options.isolateWorkspaces) {
      const byWorkspace = new Map<string, ScannedSkill[]>();
      for (const entry of options.workspaceEntries) {
        const wsId = entry.skill.workspaceId ?? '';
        const list = byWorkspace.get(wsId) ?? [];
        list.push(entry);
        byWorkspace.set(wsId, list);
      }
      const wsSelected = [...byWorkspace.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .flatMap(([, list]) => dedupeAndShadow([...list].sort(byPrecedence)));
      const globalSelected = dedupeAndShadow([...options.globalEntries].sort(byPrecedence));
      selected = [...wsSelected, ...globalSelected];
    } else {
      selected = dedupeAndShadow([...options.workspaceEntries, ...options.globalEntries].sort(byPrecedence));
    }
  } else {
    selected = [...options.workspaceEntries, ...options.globalEntries]
      .sort((a, b) => {
        if (a.skill.scope !== b.skill.scope) return a.skill.scope === 'workspace' ? -1 : 1;
        const wsCmp = (a.skill.workspaceId ?? '').localeCompare(b.skill.workspaceId ?? '');
        if (wsCmp !== 0) return wsCmp;
        return (a.order - b.order) || a.skill.path.localeCompare(b.skill.path);
      })
      .map(entry => ({ entry }));
  }

  if (selected.length > MAX_SKILLS_TOTAL) {
    selected = selected.slice(0, MAX_SKILLS_TOTAL);
    rawDiagnostics.push({
      code: 'SKILL_CATALOG_TRUNCATED',
      message: `Visible skills catalog exceeds ${MAX_SKILLS_TOTAL} entries; remaining skills were omitted.`,
    });
  }

  const skills: Skill[] = selected.map(({ entry, shadowedBy }) => {
    const contentRef = options.store ? options.store.declareSkill(entry.target) : entry.skill.contentRef;
    return {
      ...entry.skill,
      ...(shadowedBy !== undefined ? { shadowed: true, shadowedBy } : {}),
      ...(contentRef !== undefined ? { contentRef } : {}),
      diagnostics: [...entry.skill.diagnostics],
    };
  });

  const seenDiag = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  for (const diag of rawDiagnostics) {
    const key = `${diag.code}\0${diag.message}\0${diag.source ?? ''}`;
    if (seenDiag.has(key)) continue;
    seenDiag.add(key);
    diagnostics.push(diag);
  }

  return {
    mode,
    activeHarness,
    ...(connectedUndeclared ? { connectedUndeclared: true, harnessNotice } : {}),
    available: options.available ?? true,
    skills,
    diagnostics,
    summary: summarizeSkills(skills),
  };
}

export interface ReadVisibleSkillsOptions {
  homeDir: string;
  resolution: SkillHarnessContext;
  workspace?: { id: string; root: string };
  adapters?: readonly HostSkillAdapter[];
  store?: ContentStore;
}

export async function readVisibleSkills(options: ReadVisibleSkillsOptions): Promise<SkillsCollection> {
  const [globalScan, wsScan] = await Promise.all([
    scanGlobalSkills({ homeDir: options.homeDir, resolution: options.resolution, adapters: options.adapters }),
    options.workspace
      ? scanWorkspaceSkills({
          workspaceId: options.workspace.id,
          workspaceRoot: options.workspace.root,
          resolution: options.resolution,
          adapters: options.adapters,
        })
      : Promise.resolve<SkillsScanResult>({ entries: [], diagnostics: [], available: true }),
  ]);
  return assembleSkillsCollection({
    workspaceEntries: wsScan.entries,
    globalEntries: globalScan.entries,
    resolution: options.resolution,
    store: options.store,
    diagnostics: [...globalScan.diagnostics, ...wsScan.diagnostics],
    available: globalScan.available && wsScan.available,
  });
}
