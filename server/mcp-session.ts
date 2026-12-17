import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { userDataRoot } from './state-paths.ts';
import { LIVE_SKILL_HARNESS_IDS, type LiveSkillHarnessId } from '../shared/contracts.ts';

export interface McpSessionGrants {
  read: boolean;
  start: boolean;
  present: boolean;
  autoPresent: boolean;
}

export interface McpSessionOptions {
  grants: McpSessionGrants;
  harness?: LiveSkillHarnessId;
  pid?: number;
  hostPid?: number;
  sessionsRoot?: string;
}

const SESSION_FILE_PATTERN = /^\d+\.json$/;
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const LIVE_HOSTS = new Set<string>(LIVE_SKILL_HARNESS_IDS);

/**
 * Resolve the non-secret per-host MCP capability lease directory, kept outside
 * `runtime/` so Windows `windowsPrivateState` whitelisting remains untouched.
 */
export function defaultMcpSessionsRoot(): string {
  const override = process.env.WB_GUI_MCP_SESSIONS_DIR?.trim();
  if (override) {
    return resolve(override);
  }
  if (process.env.WB_GUI_ISOLATED_TEST === '1' && process.env.WB_GUI_TEST_RUNTIME_ROOT) {
    return join(process.env.WB_GUI_TEST_RUNTIME_ROOT, 'mcp-sessions');
  }
  return join(userDataRoot(), 'mcp-sessions');
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code !== 'ESRCH';
  }
}

function ensureSafeDirectory(root: string): void {
  try {
    const existing = lstatSync(root);
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new Error('UNSAFE_MCP_SESSION_DIR');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error;
    }
  }
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const stat = lstatSync(root);
  if (
    stat.isSymbolicLink() ||
    !stat.isDirectory() ||
    (process.platform !== 'win32' && stat.uid !== process.getuid?.())
  ) {
    throw new Error('UNSAFE_MCP_SESSION_DIR');
  }
}

function sweepDeadSessions(root: string, selfPid: number): void {
  try {
    for (const name of readdirSync(root).slice(0, 64)) {
      if (!SESSION_FILE_PATTERN.test(name)) {
        continue;
      }
      const pid = Number(name.slice(0, -5));
      if (!Number.isInteger(pid) || pid <= 0 || pid === selfPid) {
        continue;
      }
      const entry = join(root, name);
      try {
        const stat = lstatSync(entry);
        if (!stat.isFile() || stat.isSymbolicLink() || isPidAlive(pid)) {
          continue;
        }
        unlinkSync(entry);
      } catch {
        // Best-effort sweep only.
      }
    }
  } catch {
    // Ignore directory read errors during sweep.
  }
}

function writeMcpSession(
  options: McpSessionOptions,
  requireExisting: boolean,
): { root: string; pid: number; target: string } | null {
  const pid = options.pid ?? process.pid;
  const hostPid = options.hostPid ?? process.ppid;
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(hostPid) || hostPid <= 0) {
    throw new Error('INVALID_MCP_SESSION_PID');
  }
  if (options.harness !== undefined && !LIVE_HOSTS.has(options.harness)) {
    throw new Error('INVALID_MCP_SESSION_HARNESS');
  }
  const root = resolve(options.sessionsRoot ?? defaultMcpSessionsRoot());
  if (requireExisting) {
    try {
      const dirStat = lstatSync(root);
      if (
        dirStat.isSymbolicLink() ||
        !dirStat.isDirectory() ||
        (process.platform !== 'win32' && dirStat.uid !== process.getuid?.())
      ) {
        throw new Error('UNSAFE_MCP_SESSION_DIR');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  } else {
    ensureSafeDirectory(root);
  }

  const target = join(root, `${pid}.json`);
  try {
    const existing = lstatSync(target);
    if (
      existing.isSymbolicLink() ||
      !existing.isFile() ||
      existing.nlink !== 1 ||
      (process.platform !== 'win32' && existing.uid !== process.getuid?.())
    ) {
      throw new Error('UNSAFE_MCP_SESSION_FILE');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      if (requireExisting) {
        return null;
      }
    } else {
      throw error;
    }
  }

  const payload = {
    schema_version: 1,
    pid,
    host_pid: hostPid,
    grants: {
      read: Boolean(options.grants.read),
      start: Boolean(options.grants.start),
      present: Boolean(options.grants.present),
      auto_present: Boolean(options.grants.autoPresent),
    },
    ...(options.harness !== undefined ? { harness: options.harness } : {}),
  };

  const temporary = join(root, `.${pid}-${randomUUID()}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600);
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile()) {
      throw new Error('UNSAFE_MCP_SESSION_FILE');
    }
    writeFileSync(fd, `${JSON.stringify(payload)}\n`);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, target);
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close failure on unwind.
      }
    }
    try {
      unlinkSync(temporary);
    } catch {
      // Already renamed or absent.
    }
  }

  return { root, pid, target };
}

/**
 * Atomically refresh an existing `<pid>.json` capability lease (for example,
 * to record a harness resolved during MCP initialization) without recreating a
 * released or absent lease.
 */
export function refreshMcpSession(options: McpSessionOptions): boolean {
  return writeMcpSession(options, true) !== null;
}

/**
 * Publish an atomic `<pid>.json` capability lease binding this MCP process to
 * its hosting harness `host_pid` (`process.ppid`), and return an idempotent releaser.
 */
export function registerMcpSession(options: McpSessionOptions): () => void {
  const { root, pid, target } = writeMcpSession(options, false)!;
  sweepDeadSessions(root, pid);

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    try {
      const stat = lstatSync(target);
      if (stat.isFile() && !stat.isSymbolicLink()) {
        unlinkSync(target);
      }
    } catch {
      // Ignore already-removed or missing lease file.
    }
  };
}
