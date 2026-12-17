import { readdir } from 'node:fs/promises';
import { safeDirectory, safeRead, validateComponents } from '../safe-read.ts';
import type { Diagnostic } from '../../shared/contracts.ts';
import type { HostSkillAdapter, SkillRootSpec } from '../skills.ts';

const MAX_CONFIG_BYTES = 256 * 1024;
const MAX_PLUGINS = 128;

const PRIORITY = {
  workspace: 10,
  workspaceAlias: 20,
  globalUser: 30,
  globalShared: 40,
  globalPlugin: 50,
  globalBuiltin: 60,
} as const;

type JsonReadResult =
  | { status: 'missing' }
  | { status: 'invalid' }
  | { status: 'ok'; value: unknown };

async function readBoundedJson(baseDir: string, relPath: string): Promise<JsonReadResult> {
  let text: string;
  try {
    text = await safeRead(baseDir, relPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { status: 'missing' };
    return { status: 'invalid' };
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) return { status: 'invalid' };
  try {
    return { status: 'ok', value: JSON.parse(text) };
  } catch {
    return { status: 'invalid' };
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const EXTERNAL_CONFIG_METADATA_KEYS = new Set([
  '$schema',
  'schema',
  'schema_version',
  'schemaVersion',
  'version',
  'enabled',
  'name',
  'description',
]);

function hasNonEmptyEntries(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (!isPlainObject(value)) return false;
  return Object.entries(value).some(([key, entry]) => {
    if (EXTERNAL_CONFIG_METADATA_KEYS.has(key)) return false;
    if (Array.isArray(entry)) return entry.length > 0;
    if (isPlainObject(entry)) return hasNonEmptyEntries(entry);
    return typeof entry === 'string' && entry.trim().length > 0;
  });
}

function isSafePluginDirName(name: string): boolean {
  try {
    validateComponents(name);
    return !name.includes('/');
  } catch {
    return false;
  }
}

/**
 * Extract only the `plugins.<name>.enabled` boolean map from Antigravity `config.json`.
 * Never retain `userSettings`, tokens, or any other config fields.
 */
function extractPluginEnablement(raw: unknown): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (!isPlainObject(raw) || !isPlainObject(raw.plugins)) return result;
  for (const [name, entry] of Object.entries(raw.plugins)) {
    if (isPlainObject(entry) && typeof entry.enabled === 'boolean') {
      result.set(name, entry.enabled);
    }
  }
  return result;
}

const generalAdapter: HostSkillAdapter = {
  id: 'general',
  label: 'Shared Agent Skills',
  async resolveGlobalRoots(homeDir) {
    return {
      roots: [
        {
          baseDir: homeDir,
          relPath: '.agents/skills',
          logicalPrefix: '~/.agents/skills',
          harness: 'general',
          scope: 'global',
          origin: 'user',
          priority: PRIORITY.globalShared,
        },
      ],
      diagnostics: [],
    };
  },
  async resolveWorkspaceRoots(workspaceId, workspaceRoot) {
    return {
      roots: [
        {
          baseDir: workspaceRoot,
          relPath: '.agents/skills',
          logicalPrefix: '.agents/skills',
          harness: 'general',
          scope: 'workspace',
          origin: 'user',
          workspaceId,
          priority: PRIORITY.workspace,
        },
      ],
      diagnostics: [],
    };
  },
};

const antigravityAdapter: HostSkillAdapter = {
  id: 'antigravity',
  label: 'Antigravity',
  async resolveGlobalRoots(homeDir) {
    const diagnostics: Diagnostic[] = [];
    const roots: SkillRootSpec[] = [
      {
        baseDir: homeDir,
        relPath: '.gemini/config/skills',
        logicalPrefix: '~/.gemini/config/skills',
        harness: 'antigravity',
        scope: 'global',
        origin: 'user',
        priority: PRIORITY.globalUser,
      },
    ];

    const configRead = await readBoundedJson(homeDir, '.gemini/config/config.json');
    let pluginEnablement = new Map<string, boolean>();
    if (configRead.status === 'ok') {
      pluginEnablement = extractPluginEnablement(configRead.value);
    } else if (configRead.status === 'invalid') {
      diagnostics.push({
        code: 'SKILL_PLUGIN_CONFIG_UNAVAILABLE',
        message: 'Antigravity ~/.gemini/config/config.json is unavailable or malformed; plugins default to enabled unless disabled in plugin.json.',
        source: 'antigravity',
      });
    }

    for (const fileName of ['skills.json', 'plugins.json'] as const) {
      const extRead = await readBoundedJson(homeDir, `.gemini/config/${fileName}`);
      if (extRead.status === 'ok' && hasNonEmptyEntries(extRead.value)) {
        diagnostics.push({
          code: 'SKILL_EXTERNAL_CONFIG_EXCLUDED',
          message: `External paths declared in ~/.gemini/config/${fileName} are excluded in v1.`,
          source: 'antigravity',
        });
      }
    }

    let pluginsDir: string | undefined;
    try {
      pluginsDir = safeDirectory(homeDir, '.gemini/config/plugins');
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        diagnostics.push({
          code: 'SKILL_ROOT_UNAVAILABLE',
          message: 'Skill registry ~/.gemini/config/plugins is unavailable or excluded.',
          source: 'antigravity',
        });
      }
      pluginsDir = undefined;
    }
    if (pluginsDir) {
      try {
        const entries = (await readdir(pluginsDir, { withFileTypes: true }))
          .filter(d => d.isDirectory() && !d.isSymbolicLink() && isSafePluginDirName(d.name))
          .sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries.slice(0, MAX_PLUGINS)) {
          const pluginName = entry.name;
          if (pluginEnablement.get(pluginName) === false) continue;
          const manifestRead = await readBoundedJson(homeDir, `.gemini/config/plugins/${pluginName}/plugin.json`);
          if (manifestRead.status === 'ok' && isPlainObject(manifestRead.value) && manifestRead.value.disabled === true) {
            continue;
          }
          roots.push({
            baseDir: homeDir,
            relPath: `.gemini/config/plugins/${pluginName}/skills`,
            logicalPrefix: `~/.gemini/config/plugins/${pluginName}/skills`,
            harness: 'antigravity',
            scope: 'global',
            origin: 'user',
            pluginName,
            priority: PRIORITY.globalPlugin,
          });
        }
        if (entries.length > MAX_PLUGINS) {
          diagnostics.push({
            code: 'SKILL_ROOT_TRUNCATED',
            message: `Antigravity plugins directory exceeds ${MAX_PLUGINS} entries; remaining plugins were omitted.`,
            source: 'antigravity',
          });
        }
      } catch {
        diagnostics.push({
          code: 'SKILL_ROOT_UNAVAILABLE',
          message: 'Skill registry ~/.gemini/config/plugins is unavailable or excluded.',
          source: 'antigravity',
        });
      }
    }

    roots.push({
      baseDir: homeDir,
      relPath: '.gemini/antigravity/builtin/skills',
      logicalPrefix: '~/.gemini/antigravity/builtin/skills',
      harness: 'antigravity',
      scope: 'global',
      origin: 'built-in',
      priority: PRIORITY.globalBuiltin,
      rootDiagnostic: {
        code: 'SKILL_BUILTIN_MOUNT_UNVERIFIED',
        message: 'Antigravity built-in skills are scanned from ~/.gemini/antigravity/builtin/skills; runtime mount state is not verified.',
        source: 'antigravity',
      },
    });

    return { roots, diagnostics };
  },
  async resolveWorkspaceRoots(workspaceId, workspaceRoot) {
    const aliases = ['.agent/skills', '_agents/skills', '_agent/skills'] as const;
    return {
      roots: aliases.map((relPath, index) => ({
        baseDir: workspaceRoot,
        relPath,
        logicalPrefix: relPath,
        harness: 'antigravity' as const,
        scope: 'workspace' as const,
        origin: 'user' as const,
        workspaceId,
        priority: PRIORITY.workspaceAlias + index,
      })),
      diagnostics: [],
    };
  },
};

const codexAdapter: HostSkillAdapter = {
  id: 'codex',
  label: 'Codex',
  async resolveGlobalRoots(homeDir) {
    return {
      roots: [
        {
          baseDir: homeDir,
          relPath: '.codex/skills',
          logicalPrefix: '~/.codex/skills',
          harness: 'codex',
          scope: 'global',
          origin: 'user',
          priority: PRIORITY.globalUser,
          skipDirs: ['.system'],
          allowScopedDirs: true,
        },
        {
          baseDir: homeDir,
          relPath: '.codex/skills/.system',
          logicalPrefix: '~/.codex/skills/.system',
          harness: 'codex',
          scope: 'global',
          origin: 'built-in',
          priority: PRIORITY.globalBuiltin,
        },
      ],
      diagnostics: [],
    };
  },
  async resolveWorkspaceRoots(workspaceId, workspaceRoot) {
    return {
      roots: [
        {
          baseDir: workspaceRoot,
          relPath: '.codex/skills',
          logicalPrefix: '.codex/skills',
          harness: 'codex',
          scope: 'workspace',
          origin: 'user',
          workspaceId,
          priority: PRIORITY.workspace,
        },
      ],
      diagnostics: [],
    };
  },
};

function simpleAdapter(id: 'claude' | 'cursor' | 'gemini-cli', label: string, dirName: string): HostSkillAdapter {
  return {
    id,
    label,
    async resolveGlobalRoots(homeDir) {
      return {
        roots: [
          {
            baseDir: homeDir,
            relPath: `${dirName}/skills`,
            logicalPrefix: `~/${dirName}/skills`,
            harness: id,
            scope: 'global',
            origin: 'user',
            priority: PRIORITY.globalUser,
          },
        ],
        diagnostics: [],
      };
    },
    async resolveWorkspaceRoots(workspaceId, workspaceRoot) {
      return {
        roots: [
          {
            baseDir: workspaceRoot,
            relPath: `${dirName}/skills`,
            logicalPrefix: `${dirName}/skills`,
            harness: id,
            scope: 'workspace',
            origin: 'user',
            workspaceId,
            priority: PRIORITY.workspace,
          },
        ],
        diagnostics: [],
      };
    },
  };
}

export function defaultHostSkillAdapters(): HostSkillAdapter[] {
  return [
    generalAdapter,
    antigravityAdapter,
    codexAdapter,
    simpleAdapter('claude', 'Claude', '.claude'),
    simpleAdapter('cursor', 'Cursor', '.cursor'),
    simpleAdapter('gemini-cli', 'Gemini CLI', '.gemini'),
  ];
}
