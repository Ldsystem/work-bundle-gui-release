---
name: work-bundle-gui
description: Present registered workspace views and artifacts to users through WorkBundle GUI, resolve exact visual destinations with its available MCP tools, or perform explicitly requested package setup.
---

Use the GUI to show the user their workspace, not to replace it with a statistics dump. Presentation should apply the requested view/content to an authenticated open page through the available live tool; links are fallback destinations. Bounded reads support discovery or explicitly requested analysis. These surfaces do not author workspace records, dispatch workers, qualify plans, accept results, repair indexes or export credential metadata.

## Present the requested content

- Interpret the user's request as a workspace, an existing view (overview/specifications/knowledge/rules/credentials), and an optional exact artifact or content target. Resolve only missing identities; ask when ambiguity materially changes the destination. Do not enumerate unrelated records or retrieve statistics just to show a page.
- Inspect actual MCP tool discovery. This source server exposes nine tools: `wb_gui_ensure_runtime`, `wb_gui_present`, and the seven supporting tools below. Older installed servers may expose seven or eight. Source edits and a rebuilt archive do not refresh an installed MCP or companion automatically. Invoke only advertised tools and their discovered schemas.
- Ensure the GUI when needed through advertised `wb_gui_ensure_runtime({})`; startup is an explicit effect requiring its own process-launch grant. Its success is `{status:"started"|"reused",origin,pid,instance_id}` and failure is `{status:"unavailable",reason}`; use the measured current origin, then ordinary sign-in if needed, then presentation. Initialization and observation reads never start the GUI. If ensure is unavailable or refuses, report its bounded reason; do not launch a competing server, edit runtime state or infer a stale owner from a PID or timeout.
- For an exact target, resolve its server-issued key/ref and prefer `wb_gui_present` when actually advertised. Use `wb_gui_deep_link` and host navigation only when live presentation is unavailable or known not delivered. Open a fallback URL if the host supports it; otherwise provide the link and state the limitation. A URL is not evidence of page application, and `unknown` does not authorize an automatic second delivery.
- For an unsupported workspace/view request, use the authenticated GUI's existing navigation if browser control is available; otherwise explain the specific limit. No account creation, MCP registration or configuration write is implied by a presentation request. Preserve ordinary sign-in, and never inspect sessions/cookies to bypass it.
- When advertised, use `wb_gui_present({workspaceId,view,recordKey?,contentRef?,clientId?})`. Workspace/view alone is valid; resolve a key/ref only for an exact target. Send at most one target to the selected authenticated page and inspect the delivery outcome. With multiple eligible pages, select an exact server-issued `clientId` from the returned bounded summaries; do not broadcast or choose an arbitrary page. `applied` means the page reports application, `rejected` means the page refused, `not_delivered` means no command was sent, and `unknown` means a command was sent without a reliable application result. Do not retry or deliver a fallback automatically after `unknown`.
- Live presentation requires explicit local presentation permission in addition to workspace read grants; setup follows the implemented package contract. Never read, copy or expose private bridge capabilities or GUI account/session material. Presentation changes UI selection only, never WorkBundle workflow state; do not handcraft opaque links or infer targets from labels.

## Setup and consent

Use the package README for compiled commands. Require Node24 or newer with built-in SQLite and pnpm; prepare declared dependencies with `pnpm install --prod --frozen-lockfile` in the extracted package. Browser/account/MCP/ensure entries are `lib/server/{index,account,mcp,runtime-cli}.js`; static assets live in `lib/dist`. Account creation is explicit and reads username/password from stdin; there are no defaults. Its ignored state is package-local `lib/.local`. Never inspect or transfer account/password/session files or cookies.

The browser uses its own ordinary sign-in; ensure neither creates an account nor bypasses authentication. MCP requires the OS owner's explicit process launch grant: `node lib/server/mcp.js --grant-local-read --workspace <exact-registered-ID>` (repeat for up to64 IDs). Add `--grant-local-start` for `wb_gui_ensure_runtime({})` and `--grant-local-present` for presentation only when those effects are authorized. These grants are distinct; browser authentication does not grant MCP scope, and existing read/presentation grants do not widen to startup. Missing/unknown read grant refuses before workspace reads; no-start refuses before spawn/handle mutation. The workspace owner makes any one-time installed-client launch update using the README's exact configuration instructions; no per-call approval record or automatic registration is added.

The compiled command is `node lib/server/runtime-cli.js --grant-local-start` (or `pnpm run ensure:runtime --grant-local-start`). The command prints JSON `{ok:true,status: started|reused,handle:{schema_version,pid,instance_id,origin,installation_root,config_root}}` after actual listener/identity readiness; failure is `{ok:false,reason}` and exit status 1. Use `handle.origin`. Direct `node lib/server/index.js --grant-local-start` coordinates the same owner in the foreground, or reuses a ready existing owner and exits. GUI and MCP use the same extracted package and trusted `WB_GUI_CONFIG_ROOT` (default `~/.work-bundle`); registered device bindings still determine workspace roots. No tool accepts arbitrary executable, shell, PID, origin or root overrides.

There is one shared runtime per OS user, independent of workspace/client lifetime. Its owner-only runtime directory is `~/Library/Application Support/work-bundle-gui/runtime` on macOS or `~/.local/state/work-bundle-gui/runtime` on Linux, with permanent `owner.lock` and public `runtime.json`. The closed handle contains only `schema_version,pid,instance_id,origin,installation_root,config_root`; private publisher capabilities and account/session state remain separate. Agents never read, copy or pass their values. The normal runtime uses an OS-assigned IPv4-loopback port; an explicitly requested occupied `WB_GUI_PORT` refuses. Inherited `WB_GUI_ORIGIN` is ignored, with no retained diagnostic override. Links and presentation rediscover the current validated instance at each operation, including after restart or when the MCP client started before the GUI.

Ensure launches a detached GUI that outlives its invoking agent/adapter. Graceful shutdown removes only its matching handle and releases ownership; SIGKILL/crash residue is recovered only with kernel proof that the owner is gone. Live unresponsive, unsafe, ambiguous or context-mismatched state stays unavailable; do not kill a process or delete the lock/handle. macOS and Linux are supported with native kernel locks; Linux requires a local filesystem with OFD locking. Windows fails closed pending ACL/file-descriptor validation. No service, supervisor, heartbeat or automatic client registration is involved. Isolated tests must use separate owner-controlled runtime/config/account fixtures, never real protected state.

Install this companion only when the user requests placement: `node lib/scripts/install-skill.js --registry <absolute-skills-directory> --mode copy|link`. Default mode is copy; explicit invocation without registry chooses `~/.agents/skills`. Conflicts/unsafe paths refuse. Test placement in a disposable registry; package startup never installs/registers skills or MCP automatically.

The package owns a separate conditional discovery rule at `rules/work-bundle-gui-presentation.md`, shipped with its index under `lib/rules/`. Only explicitly requested setup runs `node lib/scripts/install-skill.js --install-rule` (default `~/.work-bundle`) or adds `--config-root <absolute-config-root>`. The GUI installer copies the rule to that configuration root's global `rules/` store and registers it through the bootstrap-resolved native WorkBundle dispatcher; `uv` is required. Identical completed installation is a no-op; a differing rule requires explicitly authorized `--replace-rule work-bundle-gui-presentation`. Inspect the separate reported rule/index effects and any failure. This rule supplies conditional awareness, not MCP registration, new permissions, login or automatic tool availability; normal text/headless work needs no GUI setup.

## Existing views and supporting discovery

Dashboard and Workspace are the primary views. Workspace operations share the same context. Start exploration at an ordinary or outline specification; follow typed directed associations to the exact `root-plan`, phase, task or evidence record. Duplicate IDs are labels, so retain family/path and workspace identity. SVG order is canonical phase/task order, not a duration axis. Expand task categories for orchestration artifacts, knowledge notes and exact member files. Lightweight outline stages show inline closure without fabricated tasks.

Read Markdown and code in the shared read-only viewer. Follow only server-admitted internal links; displayed labels do not resolve destinations. Code history/revisions/diff use exact admitted member/file and full commits. Closing/back retains task/category/viewer or Notes/Tags camera context. Opaque deep links restore exact workspace/spec/task/record/content after sign-in; unavailable targets stay unavailable.

These seven supporting tools retain their existing behavior. `wb_gui_deep_link` requires exactly one admitted target and cannot present a workspace/view alone. Actual discovery determines which server version is callable.

- `wb_gui_list_workspaces({cursor?,limit?})`
- `wb_gui_list_records({workspaceId,collection,family?,cursor?,limit?})`: collection is specifications/artifacts/notes/rules/defects/credentials; family only for artifacts and the admitted catalog.
- `wb_gui_get_record({workspaceId,recordKey})`
- `wb_gui_get_invocations({workspaceId,section,cursor?,limit?})`: section frequency/latency/failures; selected-workspace retained rows are scoped before aggregates/failure selection. Browser defaults describe global retained rows.
- `wb_gui_get_content({workspaceId,contentRef,offset?,maxChars?})`
- `wb_gui_git({workspaceId,contentRef,operation,...})`: history takes cursor/limit; revision takes commit; diff takes from/to; only revision/diff take offset/maxChars. Never mix branch inputs.
- `wb_gui_deep_link({workspaceId,recordKey? ,contentRef?})`: exactly one target, browser Auth still required.

Schemas are closed. Workspace IDs are exact/nonempty up to128 characters; recordKey is64 lowercase hex, contentRef32, commits40. Use server-issued scoped cursors up to512 characters. List default25/max100; history default20/max50. Text default16384/max65536 characters with safe nonnegative offset; use nextCursor/nextOffset rather than request a dump. No raw filesystem root/path, glob, shell, write or admin arguments exist.

## Interpret and check

Keep `available`, `empty` and `unavailable` distinct, and report the envelope's provenance and safe reason. Credentials mean only explicit optional public-index entries (`id,severity,operation,credential_kind`), never protected values; absent index is unavailable, explicit zero entries is empty. Never read protected stores or regenerate/export an index during observation.

Start-to-acceptance estimates use UTC task start and accepted-result endpoints, including waits/review. Metadata dates are separate; missing or ambiguous endpoints are unavailable. Invocation averages/counts/windows describe retained samples, not complete history. Canonical records own meaning; projections/status displays do not authorize effects.

Record only tested client/runtime/protocol limits; SDK mocks do not establish actual client compatibility. If setup/auth/model fails, report the specific limit without a success claim or unrequested global changes.

## Self-check

- [ ] The chosen destination matches the user's workspace, requested view and exact target; discovery was only as broad as needed.
- [ ] Every invoked tool exists in actual discovery; startup/read/presentation grants remain distinct, and source capability is not mistaken for an installed refresh.
- [ ] Ensure, current validated origin, ordinary sign-in and presentation follow the package contract; no PID/timeout takeover or runtime-state editing occurred.
- [ ] A generated link, delivered command, page acknowledgment and observed visible content are reported distinctly; no unsupported success or blind retry.
- [ ] Availability/provenance are truthful, and no protected data, account/session material, workflow state or unrequested configuration was changed.
