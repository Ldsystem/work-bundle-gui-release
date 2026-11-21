import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync, watch, type FSWatcher } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { WorkspaceInvalidationEvent } from '../shared/contracts.ts';

const BLOCKED_COMPONENT = /^(?:credentials?|\.git|\.local|node_modules|\.env(?:\..*)?|.*\.(?:pem|key|p12|sqlite3?|db))$/i;
const RUNTIME_INDEX_FILE = /\.(?:json|jsonl|ya?ml)$/i;
const MAX_FALLBACK_SUBDIRS = 64;
const MAX_FALLBACK_DEPTH = 4;

export interface WorkspaceWatcherOptions {
  debounceMs?: number;
  onInvalidate: (event: WorkspaceInvalidationEvent, subscriberIds: readonly string[]) => void;
}

interface WatchEntry {
  workspaceId: string;
  baseRoot: string;
  subscribers: Set<string>;
  watchers: Map<string, FSWatcher>;
  timer?: ReturnType<typeof setTimeout>;
  seq: number;
  pendingKeys: Set<string>;
}

function safeContainedDir(baseRoot: string, relativeParts: readonly string[]): string | null {
  try {
    let current = baseRoot;
    const baseStat = lstatSync(current);
    if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) return null;
    for (const part of relativeParts) {
      if (!part || part === '.' || part === '..' || BLOCKED_COMPONENT.test(part)) return null;
      current = resolve(current, part);
      const stat = lstatSync(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
      const actual = realpathSync(current);
      const rel = relative(baseRoot, actual);
      if (actual !== current || !rel || rel.startsWith('..') || isAbsolute(rel)) return null;
    }
    return current;
  } catch {
    return null;
  }
}

function resolveAdmittedRoot(workspaceRoot: string): string | null {
  if (!workspaceRoot || !isAbsolute(workspaceRoot)) return null;
  try {
    const stat = lstatSync(workspaceRoot);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
    const base = realpathSync(workspaceRoot);
    if (base.split(sep).some(part => BLOCKED_COMPONENT.test(part))) return null;
    return base;
  } catch {
    return null;
  }
}

function normalizeFilename(filename: string | Buffer | null | undefined): string | null {
  if (filename === null || filename === undefined) return null;
  const text = typeof filename === 'string' ? filename : filename.toString('utf8');
  return text.replaceAll('\\', '/').replace(/^\.\//, '');
}

function filenameHasBlockedComponent(relPath: string): boolean {
  return relPath.split('/').some(part => part === '..' || BLOCKED_COMPONENT.test(part));
}

function listNonSymlinkSubdirs(dir: string, baseRoot: string, depth: number, out: string[]): void {
  if (depth <= 0 || out.length >= MAX_FALLBACK_SUBDIRS) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= MAX_FALLBACK_SUBDIRS) return;
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    if (BLOCKED_COMPONENT.test(entry.name)) continue;
    const child = resolve(dir, entry.name);
    try {
      const actual = realpathSync(child);
      const rel = relative(baseRoot, actual);
      if (actual !== child || rel.startsWith('..') || isAbsolute(rel)) continue;
      out.push(child);
      listNonSymlinkSubdirs(child, baseRoot, depth - 1, out);
    } catch {
      // Ignore vanished or inaccessible directories
    }
  }
}

export class WorkspaceWatcher {
  private readonly debounceMs: number;
  private readonly onInvalidate: WorkspaceWatcherOptions['onInvalidate'];
  private readonly entries = new Map<string, WatchEntry>();
  private readonly clientWorkspaces = new Map<string, Set<string>>();
  private closed = false;

  constructor(options: WorkspaceWatcherOptions) {
    this.debounceMs = Math.max(10, Math.min(5000, options.debounceMs ?? 250));
    this.onInvalidate = options.onInvalidate;
  }

  subscribe(clientId: string, workspaceId: string, workspaceRoot: string): boolean {
    if (this.closed || !clientId || !workspaceId) return false;
    const baseRoot = resolveAdmittedRoot(workspaceRoot);
    if (!baseRoot) return false;
    // Require .work-bundle directory to exist and be non-symlink before attaching watchers
    if (!safeContainedDir(baseRoot, ['.work-bundle'])) return false;

    let entry = this.entries.get(workspaceId);
    if (entry && entry.baseRoot !== baseRoot) {
      this.closeWatchers(entry);
      entry.baseRoot = baseRoot;
      this.attachWatchers(entry);
    } else if (!entry) {
      entry = {
        workspaceId,
        baseRoot,
        subscribers: new Set(),
        watchers: new Map(),
        seq: 0,
        pendingKeys: new Set(),
      };
      this.entries.set(workspaceId, entry);
      this.attachWatchers(entry);
    }

    entry.subscribers.add(clientId);
    let watched = this.clientWorkspaces.get(clientId);
    if (!watched) {
      watched = new Set();
      this.clientWorkspaces.set(clientId, watched);
    }
    watched.add(workspaceId);
    return true;
  }

  unsubscribe(clientId: string, workspaceId: string): void {
    const watched = this.clientWorkspaces.get(clientId);
    if (watched) {
      watched.delete(workspaceId);
      if (watched.size === 0) this.clientWorkspaces.delete(clientId);
    }
    const entry = this.entries.get(workspaceId);
    if (!entry) return;
    entry.subscribers.delete(clientId);
    if (entry.subscribers.size === 0) {
      this.disposeEntry(entry);
      this.entries.delete(workspaceId);
    }
  }

  unsubscribeClient(clientId: string): void {
    const watched = this.clientWorkspaces.get(clientId);
    if (!watched) return;
    for (const workspaceId of [...watched]) {
      this.unsubscribe(clientId, workspaceId);
    }
  }

  setClientWorkspaces(
    clientId: string,
    targets: ReadonlyArray<{ workspaceId: string; workspaceRoot: string }>,
  ): void {
    if (this.closed) return;
    const desired = new Map<string, string>();
    for (const target of targets) {
      if (target.workspaceId && target.workspaceRoot) {
        desired.set(target.workspaceId, target.workspaceRoot);
      }
    }
    const current = this.clientWorkspaces.get(clientId);
    if (current) {
      for (const workspaceId of [...current]) {
        if (!desired.has(workspaceId)) this.unsubscribe(clientId, workspaceId);
      }
    }
    for (const [workspaceId, workspaceRoot] of desired) {
      this.subscribe(clientId, workspaceId, workspaceRoot);
    }
  }

  subscribersFor(workspaceId: string): string[] {
    const entry = this.entries.get(workspaceId);
    return entry ? [...entry.subscribers] : [];
  }

  watchedWorkspaceIds(): string[] {
    return [...this.entries.keys()];
  }

  activeWatcherCount(): number {
    let count = 0;
    for (const entry of this.entries.values()) count += entry.watchers.size;
    return count;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.entries.values()) this.disposeEntry(entry);
    this.entries.clear();
    this.clientWorkspaces.clear();
  }

  private attachWatchers(entry: WatchEntry): void {
    // 1. .work-bundle root (non-recursive): watches project.yaml and detects creation of orchestration/runtime dirs
    this.watchTarget(entry, ['.work-bundle'], false, filename => {
      if (filename === null) return true;
      if (filenameHasBlockedComponent(filename)) return false;
      if (filename === 'project.yaml') return true;
      if (filename === 'orchestration' || filename === 'runtime') {
        this.refreshOptionalSubtreeWatchers(entry);
        return true;
      }
      return false;
    });

    // 2. .work-bundle/orchestration (recursive with bounded fallback)
    this.watchTree(entry, ['.work-bundle', 'orchestration']);

    // 3. .work-bundle/runtime (non-recursive: runtime index files + creation of execution/completion-provenance)
    this.watchTarget(entry, ['.work-bundle', 'runtime'], false, filename => {
      if (filename === null) return true;
      if (filenameHasBlockedComponent(filename)) return false;
      if (filename === 'execution' || filename === 'completion-provenance') {
        this.refreshOptionalSubtreeWatchers(entry);
        return true;
      }
      return RUNTIME_INDEX_FILE.test(filename);
    });

    // 4. .work-bundle/runtime/execution & completion-provenance (recursive with bounded fallback)
    this.watchTree(entry, ['.work-bundle', 'runtime', 'execution']);
    this.watchTree(entry, ['.work-bundle', 'runtime', 'completion-provenance']);
  }

  private refreshOptionalSubtreeWatchers(entry: WatchEntry): void {
    if (this.closed || !this.entries.has(entry.workspaceId)) return;
    this.watchTree(entry, ['.work-bundle', 'orchestration']);
    this.watchTarget(entry, ['.work-bundle', 'runtime'], false, filename => {
      if (filename === null) return true;
      if (filenameHasBlockedComponent(filename)) return false;
      if (filename === 'execution' || filename === 'completion-provenance') {
        this.refreshOptionalSubtreeWatchers(entry);
        return true;
      }
      return RUNTIME_INDEX_FILE.test(filename);
    });
    this.watchTree(entry, ['.work-bundle', 'runtime', 'execution']);
    this.watchTree(entry, ['.work-bundle', 'runtime', 'completion-provenance']);
  }

  private watchTree(entry: WatchEntry, relativeParts: readonly string[]): void {
    const dir = safeContainedDir(entry.baseRoot, relativeParts);
    if (!dir) return;
    const key = relativeParts.join('/');
    if (entry.watchers.has(key)) return;

    const filter = (filename: string | null) => {
      if (filename === null) return true;
      return !filenameHasBlockedComponent(filename);
    };

    try {
      const watcher = watch(dir, { persistent: false, recursive: true }, (_eventType, rawName) => {
        const name = normalizeFilename(rawName);
        if (!filter(name)) return;
        this.schedule(entry, `${key}:${name ?? '*'}`);
      });
      watcher.on('error', () => {
        this.removeWatcher(entry, key);
      });
      entry.watchers.set(key, watcher);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM') return;
    }

    // Fallback on platforms without recursive fs.watch: watch bounded non-symlink subdirectories
    const dirs = [dir];
    listNonSymlinkSubdirs(dir, entry.baseRoot, MAX_FALLBACK_DEPTH, dirs);
    for (const subdir of dirs) {
      const relKey = relative(entry.baseRoot, subdir).split(sep).join('/');
      if (entry.watchers.has(relKey)) continue;
      try {
        const watcher = watch(subdir, { persistent: false }, (_eventType, rawName) => {
          const name = normalizeFilename(rawName);
          if (!filter(name)) return;
          this.schedule(entry, `${relKey}:${name ?? '*'}`);
        });
        watcher.on('error', () => {
          this.removeWatcher(entry, relKey);
        });
        entry.watchers.set(relKey, watcher);
      } catch {
        // Ignore individual subdir watch errors
      }
    }
  }

  private watchTarget(
    entry: WatchEntry,
    relativeParts: readonly string[],
    recursive: boolean,
    accept: (filename: string | null) => boolean,
  ): void {
    const dir = safeContainedDir(entry.baseRoot, relativeParts);
    if (!dir) return;
    const key = relativeParts.join('/');
    if (entry.watchers.has(key)) return;
    try {
      const watcher = watch(dir, { persistent: false, recursive }, (_eventType, rawName) => {
        const name = normalizeFilename(rawName);
        if (!accept(name)) return;
        this.schedule(entry, `${key}:${name ?? '*'}`);
      });
      watcher.on('error', () => {
        this.removeWatcher(entry, key);
      });
      entry.watchers.set(key, watcher);
    } catch {
      // Directory vanished or watch unavailable; never throw
    }
  }

  private removeWatcher(entry: WatchEntry, key: string): void {
    const watcher = entry.watchers.get(key);
    if (!watcher) return;
    entry.watchers.delete(key);
    try {
      watcher.close();
    } catch {
      // Ignore close errors
    }
  }

  private schedule(entry: WatchEntry, changeKey: string): void {
    if (this.closed || entry.subscribers.size === 0) return;
    entry.pendingKeys.add(changeKey);
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (this.closed || entry.subscribers.size === 0) return;
      entry.seq++;
      const keys = [...entry.pendingKeys].sort();
      entry.pendingKeys.clear();
      const revision = createHash('sha256')
        .update(JSON.stringify([entry.workspaceId, entry.seq, Date.now(), keys]))
        .digest('hex')
        .slice(0, 24);
      this.onInvalidate(
        { workspaceId: entry.workspaceId, revision },
        [...entry.subscribers],
      );
    }, this.debounceMs);
    entry.timer.unref?.();
  }

  private closeWatchers(entry: WatchEntry): void {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    entry.pendingKeys.clear();
    for (const watcher of entry.watchers.values()) {
      try {
        watcher.close();
      } catch {
        // Ignore close errors
      }
    }
    entry.watchers.clear();
  }

  private disposeEntry(entry: WatchEntry): void {
    this.closeWatchers(entry);
    entry.subscribers.clear();
  }
}
