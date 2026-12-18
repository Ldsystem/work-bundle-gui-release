# Setup, Grants, Shared Runtime & Explicit Installation

Consult `package.json` (`engines`, `packageManager`, `workBundleToolchain`, locked dependencies) and [README.md](../../../README.md) as the dependency/command authority. Perform setup, installation, or MCP/rule registration **only on explicit user request**.

## Package Layout & Private State

- Install runtime dependencies in an extracted package with `pnpm install --prod --frozen-lockfile`.
- Compiled entries: `lib/server/{index,account,mcp,runtime-cli}.js`, `lib/scripts/install-skill.js`; static UI assets live in `lib/dist`.
- Account creation is explicit (`node lib/server/account.js`), reading username/password from stdin with no defaults.
- Private account/session/presentation state lives outside the installation directory under the OS user's private application data root (`~/Library/Application Support/work-bundle-gui/installations/<installation-hash>` on macOS, `~/.local/state/work-bundle-gui/installations/<installation-hash>` on Linux, `~/.work-bundle-gui/installations/<installation-hash>` on Windows) so upgrading `lib/` preserves accounts. Never migrate legacy account files automatically, repair refused Windows ACLs, bypass reparse points, or inspect/transfer account/session/cookie files.

## Launch Grants & Multi-Workspace Admission

- MCP stdio uses explicit OS-owner launch grants on `node lib/server/mcp.js` (no MCP username/password or API key):
  - `--grant-local-read` (required for workspace reads; missing/unknown refuses before reads)
  - `--grant-local-start` (required for `wb_gui_ensure_runtime({})`; missing refuses before spawn/handle writes)
  - `--grant-local-present` (required for live `wb_gui_present`)
  - `--grant-local-auto-present` (enables `/p/:channelId` auto-channels; strictly requires `--grant-local-present`)
  - Optional `--host <antigravity|codex|claude|cursor|gemini-cli>` (rejects `general`, duplicate, unknown, or bare `--host`) to declare the live harness for Visible Skills; omitted falls back lazily to MCP initialize `clientInfo.name`.
- **Live Workers trace (`--grant-live-trace`):** Strictly an explicit HTTP server launch flag (`node lib/server/index.js --grant-local-start --grant-live-trace`), never accepted by `runtime-cli.js` and never auto-propagated by MCP `--grant-local-start`. When disabled, the server performs zero transcript/swarm reads and reports `grant-disabled`. When enabled and expanded in a Task drawer, the read-only `LiveExecutionAdapter` reads bounded (`<= 128 KiB` tail), secret-scrubbed status and collapsed-by-default CoT under `O_NOFOLLOW | O_NONBLOCK` containment (degrading cleanly to `adapter-unavailable` / `not-found`).
- **Workspace admission:** One MCP registration serves all eligible device-bound workspaces in `WB_GUI_CONFIG_ROOT` (default `~/.work-bundle`). Always resolve an exact `workspaceId` via `wb_gui_list_workspaces`; current device bindings and matching metadata-v4 identity govern admission dynamically on every call (portable locators alone do not authorize reads; retired `--workspace` launch flag is rejected). No tool accepts arbitrary filesystem roots, executables, shells, PIDs, or origins.

## Shared Per-OS-User Runtime & Locking

- Ensure command: `node lib/server/runtime-cli.js --grant-local-start` (or `pnpm run ensure:runtime --grant-local-start`), printing `{ok: true, status: "started"|"reused", handle: {schema_version, pid, instance_id, origin, installation_root, config_root}}` after listener/identity readiness, or `{ok: false, reason}` (exit 1). Direct `node lib/server/index.js --grant-local-start` coordinates the same owner in foreground or reuses an existing owner and exits.
- Shared runtime directory: `~/Library/Application Support/work-bundle-gui/runtime` (macOS) or `~/.local/state/work-bundle-gui/runtime` (Linux), holding permanent `owner.lock` and public `runtime.json` (closed handle only; private publisher capabilities and account/session state stay separate and unreadable by agents).
- Networking: Normal launches prefer IPv4-loopback port `43127` with automatic `EADDRINUSE` fallback to an OS-assigned port (isolated tests use `0`); an explicitly set occupied `WB_GUI_PORT` strictly refuses. Inherited `WB_GUI_ORIGIN` is ignored. Links and presentation rediscover the validated running instance on every call.
- Lifecycle & crash safety: Ensure spawns a detached daemon outliving the caller. Graceful shutdown removes only its matching handle; SIGKILL/crash residue recovers only with kernel proof that the owner exited. Never kill an unresponsive/ambiguous process or delete lock/handle files. Supported on macOS and Linux (local filesystem with OFD locking); Windows fails closed pending ACL/FD validation. Isolated tests must use separate owner-controlled fixtures, never real protected state.

## Explicit Skill, MCP, Rule & Hook Installation

- **Install companion skill:** `node lib/scripts/install-skill.js --registry <absolute-skills-dir> --mode copy|link` (defaults to `copy` and `~/.agents/skills`; add `--replace-skill work-bundle-gui` in copy mode to replace an existing ordinary skill directory; for Antigravity legacy root use `--registry ~/.gemini/config/skills`). Conflicts and symlinked/unsafe paths refuse; startup never auto-installs.
- **Register Antigravity MCP (`wb_gui`):** `node lib/scripts/install-skill.js --install-mcp --host antigravity --package-root <abs-pkg-root> [--node <abs-node24>] [--config-root <abs-config-root>] [--replace-mcp wb_gui]` (emits `--host antigravity` and all 4 default local grants; pass explicit `--grant-*` flags to narrow, keeping `--grant-local-present` with `--grant-local-auto-present`).
- **Install conditional discovery rule:** `node lib/scripts/install-skill.js --install-rule [--config-root <abs-config-root>] [--replace-rule work-bundle-gui-presentation]` copies `rules/work-bundle-gui-presentation.md` into global `rules/` and registers it through the bootstrap-resolved WorkBundle dispatcher (`uv` required). Identical installs are a no-op; differing rules require explicit `--replace-rule`. This provides conditional awareness only—not MCP registration, permissions, or login.
- **Optional Antigravity reminder hook:** Lives under `hooks/antigravity/` (`hooks.json`, `remind-presentation.mjs`, `README.md`) strictly outside `work-bundle-main`. Read-only, always exits `0`, uses a `continuationActive`-guarded `Stop` hook for single-shot milestone presentation reminders with zero core toolkit dependency.
- Source/package updates never mutate installed clients, global skills/rules, accounts, or running daemons automatically.
