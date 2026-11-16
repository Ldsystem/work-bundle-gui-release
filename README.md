# WorkBundle GUI

A local authenticated console for registered WorkBundle observations, with optional explicitly granted stdio MCP reads and live page presentation. Dashboard and Workspace are the primary views; workspace operations share context. Canonical records own meaning, while indexes and UI projections report observed facts. Presentation changes page selection only. The console does not author records, dispatch, qualify or accept work, repair indexes or export credentials.

The dependency authority is [package.json](package.json): `engines.node` is the supported Node range, `packageManager` pins pnpm, `workBundleToolchain.nodeBaseline` names the reproducible Node baseline, `workBundleToolchain.python` selects Python for GUI-launched public scripts, and `dependencies` plus `pnpm-lock.yaml` pin runtime packages. `workBundleToolchain.qualified` records exact observed versions; an observed patch is evidence, not a newly inferred minimum. Use these values before probing or replacing a dependency. Node must include built-in SQLite and the native lock package must have a compatible installed prebuild.

Git is required for repository observations. `uv` and the manifest-selected Python are required for native WorkBundle reads/rule installation; use `uv run --python <manifest version> --script /absolute/toolkit/scripts/wb.py` (or `orch.py`), never a separate workspace toolkit environment. Storage uses that already cached Python in offline mode. Optional invocation analytics additionally use the installed SQLite CLI. Building requires the manifest-pinned pnpm and tar/gzip; packaged entries require production dependencies, not pnpm at every launch. Windows private state requires stock Windows PowerShell at the manifest version with its .NET Framework filesystem ACL APIs. No PowerShell module, PowerShell7, Python ACL package or execution-policy bypass is needed.

Build from this source checkout:

```sh
pnpm install --frozen-lockfile
pnpm run build:package
```

The local archive is `artifacts/work-bundle-gui.tar.gz`. Extract it into a new, owner-controlled directory and prepare its declared locked runtime dependencies:

```sh
mkdir -p /absolute/package-directory
tar -xzf artifacts/work-bundle-gui.tar.gz -C /absolute/package-directory
cd /absolute/package-directory
pnpm install --prod --frozen-lockfile
node lib/server/runtime-cli.js --grant-local-start
# Equivalent package operation:
pnpm run ensure:runtime --grant-local-start
```

The command prints JSON `{ok:true,status: started|reused,handle:{schema_version,pid,instance_id,origin,installation_root,config_root}}` after the loopback listener and identity probe are ready. Failure is `{ok:false,reason}` with a safe literal reason and exit status 1. Open the returned `handle.origin` and use ordinary browser sign-in, then present the requested view. Ensure does not create an account or log in a browser. If account creation is explicitly requested, run `node lib/server/account.js`: it reads the chosen username/password from terminal or two-line stdin without echoing a piped password, stores salted hashes, and has no defaults. Browser sessions expire after eight hours. Use an owner-controlled disposable package/account for testing; do not copy an existing account or session database.

The compiled entries run outside the development source tree. Internal TypeScript modules are bundled; declared locked runtime packages resolve from top-level `node_modules`. In particular, `fs-native-extensions@1.5.1` remains external and uses its installed native prebuilds. Browser assets are in `lib/dist`; private account/session state is separate from public runtime discovery. On macOS/Linux it remains package-local `lib/.local/gui.sqlite3`. On Windows it lives under `~/.work-bundle-gui/installations/<canonical-installation-hash>/gui.sqlite3`; the account command, runtime and MCP resolve the same installation realm. Changing installation directory changes that realm. The single Windows path factory is shared by runtime/account/MCP and does not redirect LOCALAPPDATA or uv caches. Existing account files (including earlier LocalAppData/package-local state) are not copied or imported automatically.

## Explicit page ownership

Interactive presentation now requires an approved, current `pageHandle`; the old optional `clientId`/sole-page selection is retired. Independently launched stdio adapters are separate owners. **Chats sharing an adapter share its owner; this is not per-chat isolation.** Existing read/start/present launch grants remain separate.

In the GUI, choose **Connect agent → Copy page reference**. The adapter calls `wb_gui_prepare_attachment({workspaceId,reference})`, and the runtime automatically delivers the request to that exact authenticated page. The page shows the approval dialog; the human clicks **Allow presentation**. No browser automation or console code is needed, and delivery alone cannot approve. `wb_gui_get_attachment({requestRef})` reports authoritative readiness; ready returns a pageHandle. `wb_gui_list_pages({})` and `wb_gui_page_capabilities({pageHandle})` expose only owned ready pages and the existing present operation. Call `wb_gui_present({workspaceId,view,pageHandle,...target})`; `wb_gui_detach_page({pageHandle})` revokes automation without closing the tab or ordinary reads.

The public locator uses the exact `wbgui1.` canonical unpadded Base64url profile defined in the companion and shared/interaction.ts (2048 encoded characters / 1536 decoded UTF-8 bytes). It is non-authorizing. Broker-issued adapter credentials and document context/challenges stay inside their adapter/page/broker; no new credential file, browser shared-storage secret or account migration is introduced. A 30-second owner lease is renewed privately every 10 seconds; a page approval lasts at most 30 minutes. Pending requests expire after 120 seconds. Logout, document/socket replacement, expiry, revoke and adapter lease loss invalidate handles. No implicit restart attachment or unknown-effect replay occurs.

A lost or canceled prepare/detach response may report `unknown` / `INTERACTION_OUTCOME_UNKNOWN`. Inspect the page prompt and owned-page list before any further effect; do not replay automatically. A lost prepare response without a request reference can leave only bounded pending state, which expires after 120 seconds.

Use `pnpm run test:interaction` for the focused broker, socket/HTTP, SDK, grant and delivery regressions. Synthetic protocol approvals do not establish genuine human approval in a live page. Source/build capability and installed-client qualification must be reported separately.

## Shared runtime and lifetime

One default GUI runtime belongs to the OS user and is shared across workspaces and MCP clients. Its canonical runtime directory is `~/Library/Application Support/work-bundle-gui/runtime` on macOS, `~/.local/state/work-bundle-gui/runtime` on Linux, and `~/.work-bundle-gui/runtime` on Windows. The owner-only directory contains a permanent owner-only `owner.lock` and an atomically published `runtime.json`. The public handle has exactly six fields: `schema_version`, `pid`, `instance_id`, `origin`, `installation_root`, and `config_root`. These are non-secret discovery/context metadata; private publisher capabilities and account/session data are never put in this handle. Never edit or delete the lock/handle to force takeover.

Default startup uses an OS-assigned IPv4-loopback port. `WB_GUI_PORT` can explicitly request a port at process launch; an occupied requested port refuses without replacing its owner or silently choosing another port. Normal ensure, link and presentation operations ignore inherited `WB_GUI_ORIGIN`; no diagnostic origin override is retained. Use the returned/current validated origin, not a remembered port. Installation and configuration roots must match the running instance; a context mismatch is unavailable and does not replace it.

`node lib/server/index.js --grant-local-start` and source `pnpm run dev --grant-local-start` use the same ownership coordination as ensure. Direct entry runs the owner in the foreground; if a ready owner already exists it reuses that owner and exits. It cannot bypass the startup grant or create a competing default instance. A GUI launched through ensure is detached and outlives its invoking process/MCP client; closing an adapter does not stop it. Ordinary MCP initialization and observation reads never launch it. Each link/presentation operation rediscovers the ready instance, so an adapter started before the GUI or before a restart can use the current origin.

Normal close and supported termination clean only the matching instance's handle and release ownership. SIGKILL, crashes or power loss can leave residue. A later ensure recovers only when kernel lock ownership mechanically proves the old owner is gone. A failed HTTP probe, elapsed timeout or PID existence alone never permits takeover: live unresponsive, ambiguous, unsafe or mismatched state is unavailable. There is no OS service, supervisor, heartbeat or automatic restart/client registration.

The runtime uses native kernel locks on macOS/Linux and Windows. Linux requires a local filesystem with open-file-description (OFD) locking. POSIX detached startup retains the inherited lock; a Windows child acquires its own LockFileEx claim before Auth or private publisher initialization. Windows private state is created with a protected native DACL under the OS user profile, allowing only the current user and the existing privileged SYSTEM/Administrators authorities. Every admission checks ownership, ancestor mutation rights, reparse points and single-link regular files; existing unsafe directories are refused without ACL repair. Keep this state on a local Windows filesystem supporting those APIs. Normal Windows forced process termination may leave the public handle for proof-based recovery. Report each actually tested platform/context separately; macOS checks do not qualify Windows or Linux.

`WB_GUI_CONFIG_ROOT` optionally selects a trusted local WorkBundle bootstrap/registry configuration root at process launch; the default is `~/.work-bundle`. Registered metadata-v4 device bindings still determine source roots. GUI and MCP must use the same extracted package and configuration root. Trusted isolated fixtures must use separate runtime/configuration state and cannot join the normal user's singleton. Package startup does not initialize/migrate WorkBundle or install a skill/MCP configuration.

## Explore observations

Ordinary and outline specifications lead through typed directed associations to exact `root-plan`, phase, task and evidence records. Family/path/workspace identity disambiguates repeated IDs. SVG cards use canonical order, not a fabricated time axis. Task categories expose orchestration artifacts, knowledge notes and exact member files. Lightweight outline stages render their inline closure without fabricated tasks. UTC start-to-acceptance estimates include waiting/review; missing or ambiguous endpoints remain unavailable. Creation/update metadata dates remain separate.

Retained lightweight plans use the distinct `task-plan` family. The selected workspace overview and specification catalog summarize the same admitted specifications, outlines and lightweight plans under **Specifications and plans**, with lifecycle location separate from declared status. Dashboard specification metrics remain specification-only. Discover them through `wb_gui_list_records({workspaceId,collection:'artifacts',family:'task-plan'})`, then read or present the returned `recordKey` in the specifications view. Linked plans retain their declared specification relationship; unbound plans open directly. Current YAML plans display ordered steps and exact source-node links; supported historical Markdown remains readable without rewriting its bytes. The retained execution outcome is separate from outline-stage settlement. Task-plan record keys survive active-to-archive moves; each lookup rechecks the current workspace, canonical identity and unique record. Content references keep their existing admission semantics, so resolve the current record before reading its content.

## Semantic business flows

Workspace **Business flow** opens independently of specifications and plans. Choose a current authored semantic model, browse repository/capability/component levels, and inspect a node. Capability branches describe responsibilities, independently of Git branches. Specifications with current flow data expose separate **Business target** and **Implementation approach** views. Expected contracts, observed evidence, agent-assessed gaps and proposed changes retain their declared meaning; these views do not establish fulfillment or acceptance. Legacy specifications without flows stay unavailable to flow reads.

The graph uses the existing React/SVG interface and the locked `elkjs` layout engine. Graph coordinates, expansion and zoom are disposable. The equivalent node list and directed relation disclosure preserve endpoints, labels, conditions, cycles and boundary identities for keyboard and linear reading. Node details show I/O, evidence and knowledge classifications/roles, decisions, questions, obligations and direct versus descendant task links. Explicit references open through the existing admitted artifact/content viewer; source bodies and task products are loaded only when followed.

Authenticated GET `/api/flow` and read-only `wb_gui_flow` consume public `list-semantic-models`, `read-semantic-model` and `read-spec-flow` commands and validate semantic-projection v2. Select `workspaceId`, `sourceKind`, `sourceId`, `view` and `operation`; model discovery uses `list` without sourceId. Roots omit nodeId; children/neighbors/detail/subtree require it. `node-view` resolves one specification/node occurrence and omits view. All other specification reads require business or implementation. Optional `limit` defaults to 50 (1–256); subtree `depth` defaults to 1 (0–64). Hard budgets are `maxNodes` 128 (2–256, including boundary nodes), `maxRelations` 128 (1–256), and `maxBytes` 65536 (1024–262144 serialized UTF-8 projection bytes).

Use a returned opaque `cursor` (max 4096 characters) with unchanged scope and budgets. One continuation covers primary nodes and deferred edges; an edge-only page can contain boundary nodes only. The GUI loads pages on request and merges only within a window bounded by the effective node/relation/byte budgets, replacing the window when adding a page would exceed them. It never automatically drains continuation. Required opaque `generation` is separate from authored evidence revision; changed generations cannot merge. Typed `diagnostic` projections are unavailable observations even when the native process exits 0. Stale cursors offer reload; oversized indivisible content and work-limit refusals retain their distinct reasons.

Specification roots leave task links unloaded. Use `task-links` with an exact node and `linkMode: direct|descendant` (default direct), then `resolve-link` with a returned `linkId` and the same source/view/node/mode. Task generations include contributing task/plan inputs. Evidence/output links from selected detail use `reference` and its returned `referenceId`. Intentional follows recheck current device bindings and content admission; request paths are never accepted. The GUI keeps supported legacy specifications visible and labels them **Legacy specification**; flow availability does not control catalog admission. Unsupported older forms remain excluded by existing adapters.

Shared read-only viewers display Markdown with no raw HTML or remote images, and local Monaco code/revisions/diffs. Internal links follow server-admitted opaque targets; display labels are not path resolution. Git is restricted to exact admitted member/files and full commit IDs; unavailable history does not enable arbitrary browsing. Closing/back retains specification/task/category/viewer or Notes/Tags scene context. **Manual loading is the default.** The header badge toggles Live loading; the preference is retained locally. Refresh now performs one selected observation. Manual mode suppresses automatic snapshot, viewer and authored-history requests, including visibility resumes; explicit navigation and reads remain available. Live mode refreshes visible views every ten seconds with stale-request cancellation. Hidden pages cancel polling. Dashboard reads summaries; workspace views load their section, and exact specification targets load the selected graph and files. Derived activity-index timestamps support ordering only; content always rechecks current canonical admission. Missing inputs remain unavailable. Notes relationships are explicit directed links; Tags organize membership. In both views, left drag orbits, middle-button drag pans the camera focus, and the wheel zooms; keyboard note/group controls remain available.

Public credential observations consume only an explicitly generated optional `.work-bundle/credential-index.yaml` with closed `{id,severity,operation,credential_kind}` entries and workspace/time provenance. Missing means unavailable; explicit empty means zero exported entries. Protected credentials, GUI account/session state, runtime evidence and excluded current/history content are never exposed by observation tools or bundled. Reading does not regenerate/export an index.

Visible identifiers and paths have copy icons on hover or keyboard focus, with touch access. Copying uses the complete underlying value and leaves navigation/filter selection unchanged. Rule scope labels use readable workspace names; RulePanel supports local scope and workspace filters with removable chips. Duplicate-rule warnings evaluate each workspace’s enabled scopes independently.

Agenda is one workspace operation with Entries and Sprints tabs, compact list/board layouts and filters. Agenda entries are explicit planning records; sprint membership is optional grouping in canonical order. Descriptions render as safe Markdown with exact planning metadata in the shared viewer. Linked canonical states, retained acceptance/closure records and current amendment availability remain separate; planning status, annotations and archive location never imply acceptance. Specifications retain execution drill-down.

Capture an agenda only when the user authorizes tracking an idea, issue or future work. A ready request may go directly through the normal execution path without first creating an agenda or sprint. Core CLI commands own authoring, transitions, optional history and settings; the GUI has read/presentation capabilities only. Resolving an agenda may link a separately authorized knowledge note, and never promotes one automatically.

Specification, agenda and sprint catalogs place settled records lower and order each group by declared creation time descending, then status, preserving exact ties. Phase/task and sprint-member order stays canonical. Expanded task details form a drawer inside the selected task card. Clicking the card summary toggles it; copy controls and drawer actions remain independent.

The browser shows authored updates only in Agenda’s Sprints tab and sprint-group details. The contextual activity timeline reads shared core policy separately from retained history. It supports workspace, exact admitted artifact, exact outline stage and caller-selected activity key contexts, optionally filtered by sprint. Comment/summary/progress text, author role/label and display status are authored annotations. Recorded time, author-observed time and canonical task execution timestamps have distinct labels. History is paginated in the core's chronological order: use **Load later entries** for the next bounded retained page. Retention/range/partial-history observations and missing references stay visible. Empty after selected CLI cleanup does not establish that nothing was ever recorded. Core currently supplies oldest-first cursors; reverse/earlier-page queries are unavailable.

A disabled or unavailable effective policy stops automatic history reads. **Read retained history** remains an intentional read when disabled. Errors and cancellation are local; agendas, retained links and specification navigation remain available. There are no GUI comment, mutation, cleanup or settings endpoints, raw database access, or independent settings parser.

## Selected control-plane storage

The common sidebar shows **Control-plane storage**; detailed workspace metadata remains in Overview. Storage loads automatically for the admitted selected workspace when its page opens, and the header’s existing Refresh now/Live snapshot generations refresh the panel. Hidden-page and selection changes cancel its request. No storage traversal runs at daemon startup, in snapshots/MCP reads, or across the workspace catalog. There is no separate collector, polling timer, persistent cache, cleanup action or MCP tool.

Storage measurement uses `uv` and an already cached Python3.13 in offline mode; no dependency or interpreter download is triggered. Missing tooling makes only this panel unavailable. The bundled Python standard-library helpers pin directories without regular-file content reads: POSIX uses descriptor-relative no-follow operations, and Windows uses metadata handles with OPEN_REPARSE_POINT and no delete sharing, retaining every ancestor while walking its descendants. Windows reparse/mount entries are excluded, and file identity/volume metadata is read from opened handles. Node owns admission, cancellation and a five-second process ceiling. Windows starts storage inside an unnamed, noninheritable kill-on-close Job Object before spawning uv; terminating that wrapper also kills its uv/Python descendants, even if their original parent has exited. Failure to establish the job makes the measurement unavailable before launch.

Authenticated GET `/api/storage/:workspaceId` accepts only a registered current workspace ID and no query overrides. It freshly admits that workspace before and after measurement. Only regular single-link file lengths under its contained `.work-bundle` count, using stat metadata without opening file contents. This is logical file size, not allocated disk space, free space or reclaimable bytes. Source members and external Git stores are outside scope. An observation is not an atomic filesystem snapshot.

Categories are disjoint: knowledge/notes → Knowledge notes; runtime, cache/caches, logs, artifacts and knowledge/orchestration indexes → Runtime & generated; remaining orchestration → Orchestration records; git and .git → Git storage; remaining files → Other files (including rules, configuration and other knowledge material). Runtime/generated is a storage category, not permission to delete retained files. Symlinks, multiply-linked files, special entries, mounted filesystems and protected directories are excluded. Unreadable/changed entries or traversal limits produce partial lower bounds (displayed units round down); an unavailable root has no numeric total. Reads stop at 20,000 entries, depth64 or a 1.5-second budget checked between filesystem operations. No individual file names or content are exported.

## Optional MCP

Launch with the OS owner's explicit local read grant. One registration serves the currently eligible device-bound workspaces in its trusted local WorkBundle configuration:

```sh
node lib/server/mcp.js --grant-local-read
```

This local stdio adapter has no client username/password or API key. Authorization comes from the OS owner's process launch configuration; it is not a remote HTTP MCP service. Unknown/missing read grant refuses before workspace reads. Browser login/cookies do not authorize MCP; MCP does not instantiate GUI Auth/account/session state. The separate startup and presentation grants authorize different effects:

```sh
node lib/server/mcp.js --grant-local-read --grant-local-start --grant-local-present
```

`wb_gui_ensure_runtime({})` is a closed, effect-bearing tool. It requires `--grant-local-start` before any spawn or handle mutation; read/presentation grants alone do not authorize startup. Success is `{status:"started"|"reused",origin,pid,instance_id}`; failure is `{status:"unavailable",reason}`. Unlike the compiled command, the tool returns the success fields directly. Follow ensure → returned/current origin → ordinary sign-in if needed → `wb_gui_present`. The authenticated GUI page must be open at that instance for live presentation. The runtime manages its matching private publisher capability internally with owner-only permissions; agents never read, copy or pass its value.

Live presentation retains its five-second deadline, including target admission. A `wb_gui_present` handler error retains `isError:true` and safe text, and also returns `structuredContent` with `{state:"unavailable",reason,provenance,data:{delivery:{status,reason}}}`. Before publication its delivery status is `not_delivered`; an unexpected failure after publication was attempted is conservatively `unknown`. No destination URL or selection is issued by this error envelope. Inspect `data.delivery` even on an error; never automatically retry or use a fallback after `unknown`. Schema rejection occurs before the handler and has no delivery envelope. Older adapters may return only error text, which does not identify the failed phase.

`wb_gui_deep_link` is a read-only destination lookup and sends no page command. It uses bounded runtime discovery and ordinary fresh selected-workspace admission, without the live-presentation deadline. Scoped record/content/link/presentation admission reads the selected workspace rather than rebuilding unrelated workspace projections; current registry/metadata checks and separate content stores remain in force.

For a one-time installed-client update, the workspace owner changes its existing `wb_gui` stdio registration to the compiled entry and adds only the grants it authorizes. For a Codex TOML registration, replace the literal paths with the selected installed package and configuration root:

```toml
[mcp_servers.wb_gui]
command = "/absolute/node24"
args = ["/absolute/package-directory/lib/server/mcp.js", "--grant-local-read", "--grant-local-start", "--grant-local-present"]

[mcp_servers.wb_gui.env]
WB_GUI_CONFIG_ROOT = "/absolute/trusted-config-root"
```

For an Antigravity JSON registration (`~/.gemini/config/mcp_config.json` by default), use the explicit MCP installer with the authorized grants:

```sh
node lib/scripts/install-skill.js --install-mcp --host antigravity \
  --package-root /absolute/package-directory --node /absolute/node24 \
  --config-root /absolute/trusted-config-root \
  --grant-local-read --grant-local-start --grant-local-present --dry-run
# Repeat without --dry-run to write; add --replace-mcp wb_gui when updating a differing entry.
```

Use the GUI's same trusted configuration root, or omit the env block in both processes to use `~/.work-bundle`. The retired launch-time `--workspace` flag is rejected; remove it when upgrading. Reconnect the client after updating its launch configuration. Source changes, archive creation and runtime ensure do not refresh existing installations or register clients. These are owner instructions; building/running the package does not perform the update.

Verify the connection in the client that will use it: discover the GUI tools and complete a bounded operation. A standalone SDK handshake verifies that launch path only. An existing client can retain a failed connection or an earlier launch configuration; if supported reconnection does not refresh it, restart the client normally. HTTP GUI availability and browser sign-in do not establish MCP readiness.

Agents use GUI MCP first for presentation, with `wb_gui_present` as the routing operation. Browser automation is a fallback after a specific unavailable, unsupported or known-not-delivered outcome; report that reason before navigating. Inspect exposed tools and supported deferred discovery before deciding that MCP is unavailable. An empty MCP resources list does not mean that the server has no tools. The companion skill owns the full discovery and fallback procedure.

Select the target at call time with the exact `workspaceId` returned by `wb_gui_list_workspaces({})`, for example `wb_gui_list_records({workspaceId:"wb-example",collection:"specifications"})`. Every workspace-scoped tool requires this field. Enumeration and `wb_gui_ensure_runtime({})` are global and need no workspace selector. The server checks current registered device bindings and matching metadata-v4 identity for each operation; removing or rebinding a workspace takes effect without re-registering the client. Unbound portable locators, missing/invalid/ambiguous targets and foreign record/content references are refused. No call selects a workspace from the current directory, latest activity or a default, and no call accepts a filesystem root or another account's configuration. Workspace selection does not grant startup or presentation permission.

Opaque record keys now include the registered workspace root so an old reference cannot silently resolve the same path in a rebound checkout. Rediscover record targets after upgrading; links saved with earlier record keys become unavailable. Current browser and MCP consumers use the same keys.

This source server exposes eighteen closed tools (the five ownership tools above plus these thirteen): `wb_gui_ensure_runtime`, `wb_gui_present`, and the existing `wb_gui_list_workspaces`, `wb_gui_list_records`, `wb_gui_flow`, `wb_gui_get_record`, `wb_gui_repository`, `wb_gui_get_sprint_policy`, `wb_gui_list_sprint_entries`, `wb_gui_get_invocations`, `wb_gui_get_content`, `wb_gui_git`, `wb_gui_deep_link`. Older installed servers may expose seven or eight; inspect actual discovery before calling a tool. The companion skill describes exact inputs. `wb_gui_get_sprint_policy({workspaceId})` reads policy without opening history. `wb_gui_list_sprint_entries({workspaceId,recordKey?,stageId?,activityKey?,sprintId?,limit?,cursor?})` reads retained annotations, default100/max500. A stage requires the exact outline record key and its stage ID; an activity key excludes artifact/stage selectors. Omit target selectors for workspace-wide retained history. These added tools retain the existing read grant. All requests reject unknown properties; there are no path/root/glob/shell/write/admin tools. List default25/max100, history default20/max50, cursor max512; text default16384/max65536 characters with safe nonnegative offset. Use nextCursor/nextOffset and exact opaque recordKey/contentRef. Record key64/content ref32/commit40 use lowercase hex. Availability envelopes distinguish available/empty/unavailable and retain provenance/safe reason. MCP invocations are filtered by the admitted device-bound workspace before aggregates/failure selection; browser defaults describe global retained rows. Retained count/window/medians are not complete-history claims.

`wb_gui_present({workspaceId,view,pageHandle,recordKey?,contentRef?,repositoryId?,itemKey?,commit?,path?,modelId?,nodeId?,flowView?})` selects `overview`, `agenda`, `specifications`, `knowledge`, `rules`, `credentials`, `repository`, or `flows` on that exact current owned page handle. For `flows`, optional `modelId` and `nodeId` identify the exact authored model/entity; for `specifications`, an exact specification `recordKey` plus `flowView:business|implementation` optionally selects a `nodeId`. Flow selectors exclude content/repository/task selectors. The workspace must match its approved scope. An optional exact target uses its server-issued key/ref; an ordinary workspace/view needs no record lookup. No clientId, sole-page, active-tab or same-URL fallback is accepted. Invalid/ungranted destinations issue no usable URL or command. Calls expire within five seconds and are never broadcast, queued or replayed on reconnect.

The response distinguishes page-reported `applied` and `rejected`, `not_delivered` (no command sent), and `unknown` (sent without a reliable application result). An acknowledgment does not establish user evaluation or workflow acceptance. An admitted URL is a fallback after known non-delivery; an unknown result does not justify an automatic retry or second delivery. A confirmed live update is sufficient delivery; no duplicate chat page, Canvas, screenshot embed or export is required. `wb_gui_deep_link` keeps its exact-target link behavior and does not route a workspace/view alone.

For a session-only Codex configuration, use its installed supported CLI overrides rather than persistent registration. Replace the literal absolute paths below; keep `HOME` and `CODEX_HOME` unchanged:

```sh
codex exec --ephemeral --ignore-user-config --sandbox read-only \
  -c 'mcp_servers.wb_gui.command="/absolute/node24"' \
  -c 'mcp_servers.wb_gui.args=["/absolute/package-directory/lib/server/mcp.js","--grant-local-read"]' \
  -c 'mcp_servers.wb_gui.env={WB_GUI_CONFIG_ROOT="/absolute/synthetic-config"}' \
  'Inspect bounded admitted observations using the wb_gui tools.'
```

Ignoring user config still uses existing Codex authorization. Earlier fixed-scope client observations used Codex0.153.2, maintained serverSDK2.3.1, Node24.21.0 and negotiated protocol2025-06-18 for synthetic records/content/Git/deep links. They do not establish an installed client's upgrade to runtime workspace selection. Inspect actual tool discovery and the installed launch contract; setup/model failures need explicit diagnosis, not a fabricated compatibility claim.

## Companion and presentation-rule installation

The archive ships `lib/skills/work-bundle-gui/SKILL.md`. Install only on explicit user request:

```sh
node lib/scripts/install-skill.js --registry /absolute/skills-directory --mode copy
node lib/scripts/install-skill.js --registry /absolute/skills-directory --mode copy --replace-skill work-bundle-gui
node lib/scripts/install-skill.js --registry /another/skills-directory --mode link
```

Copy is the default mode; explicit invocation without `--registry` uses `~/.agents/skills` (for Antigravity, pass `--registry ~/.gemini/config/skills`). The helper checks source identity, link safety and destination conflict before mutation, preserves unrelated skills, and refuses an existing `work-bundle-gui` destination unless `--replace-skill work-bundle-gui` is passed in copy mode against an ordinary directory. Link mode points at the shipped skill directory, so retain the extracted package. On Windows link mode additionally needs the OS permission to create symbolic links; use the default copy mode otherwise. The installer never elevates or changes that permission. Test only in a disposable registry. No real global installation is part of building or running this package.

The package also owns `rules/work-bundle-gui-presentation.md` and its source index, shipped under `lib/rules/`. This conditional rule reminds agents to discover the GUI tools and companion when preparing requested visual workspace/artifact content. It is installed in the global user rule store, not a member's project rules or the toolkit:

```sh
node lib/scripts/install-skill.js --install-rule
# An isolated or explicitly selected WorkBundle configuration root:
node lib/scripts/install-skill.js --install-rule --config-root /absolute/config-root
# Replace only this named rule when its existing body differs and replacement is authorized:
node lib/scripts/install-skill.js --install-rule --replace-rule work-bundle-gui-presentation
```

Rule installation requires `uv` and the selected configuration root's existing `bootstrap.yaml`. It resolves the toolkit dispatcher from that bootstrap and uses native `create-rules`/`validate-rules` commands. The default destination is `~/.work-bundle/rules/work-bundle-gui-presentation.md`; `--config-root` selects the same `rules/` location beneath another trusted configuration root. Installation copies the packaged rule, preserves unrelated rules and configuration, and reports rule/index effects separately as JSON. An identical completed installation is a no-op. A differing target refuses without the exact named replacement option; an indexing failure is reported even if the rule file was already written. Rule and skill installation are separate explicit operations.

Choose the existing workspace-project rule or the global rule for that workspace, so the same rule ID is not enabled in both scopes. The installer does not scan or rewrite other workspaces.

The native staging check resolves dependencies within the selected rule store. Existing global rules that require toolkit-only rule IDs can therefore cause a refusal before writes; the installer does not rewrite those dependencies. A completed identical installation still validates through the selected store's supported native route.

The rule does not register MCP servers, grant startup/read/presentation access, sign in, or change tools available to an existing client session. Ordinary text answers and headless WorkBundle workflows remain usable. Building, starting or refreshing the GUI never installs the rule automatically.

The archive allowlist contains compiled `lib/server/{index,account,mcp,runtime-cli}.js`, the metadata-only `lib/server/{storage-helper,windows_storage_helper}.py` and native metadata-only `lib/server/{windows-private-state,windows-child-job}.ps1`, `lib/scripts/install-skill.js`, `lib/dist`, `lib/skills/work-bundle-gui/SKILL.md`, `lib/rules/{index.yaml,work-bundle-gui-presentation.md}`, `lib/libraries/{browser-tool-dispatcher,live-page-bridge,socket-transport}.js`, [reusable library documentation](docs/live-page-libraries.md), package/lock and this README. It excludes development sources, `.local`, credentials/public live index, runtime evidence, node_modules and Git metadata. The libraries are directly importable ESM; packaging does not publish an npm package or implement an embedded agent harness.

Focused source checks: `pnpm run test:frontend`, `pnpm run test:mcp`, `pnpm run test:package`, and `pnpm run typecheck`. Source development uses `pnpm run account:source` and `pnpm run dev --grant-local-start`. The optional Vite development page uses `pnpm run dev:web` at4310; explicitly request `WB_GUI_PORT=4311` when using its configured API proxy. Browser/MCP observations remain optional consumers of existing toolkit workflows; compilation and tests alone are not product acceptance.

`pnpm run test:server` includes real-toolkit repository and task-plan integration tests and requires `uv`, Python3.13, and an actual compatible WorkBundle toolkit with its maintained execution-inventory reader, task-plan catalog/schema and public write/read/list/archive/related commands. The task-plan fixture needs no migration implementation. These fixtures use `WB_GUI_TEST_TOOLKIT_ROOT` when set; otherwise they read only `work_bundle_root` from `bootstrap.yaml` beneath `WB_GUI_CONFIG_ROOT` or the default `~/.work-bundle`. The selected toolkit root must be an absolute existing directory. An empty, relative or nonexistent explicit root fails without falling back; a missing bootstrap or incompatible toolkit also fails rather than skipping the integration. A standalone GUI clone must supply this toolkit prerequisite. Native Windows tests create their own protected fixture directories under a separate user-profile test namespace; they do not need LOCALAPPDATA/TEMP overrides or join the real GUI state. Fixture workspaces, registries and runtime records are synthetic temporary state; selecting the configured toolkit does not traverse the user's registry or mutate its records.

## Repository observations

Use discovered MCP tools first: `wb_gui_repository` exposes the same six read-only operations as authenticated `GET /api/repository`: summary, inventory, log, commit, tree and blob. Every operation requires workspaceId; all except summary require repositoryId. Inventory defaults to detail summary; intentional owners detail resolves exact owner references without reading their bodies. Its optional initial itemKey seeks the bounded canonical page containing that exact item. Do not combine itemKey with cursor; continuation uses the issued cursor with unchanged limit/detail. Counts cover the whole observed repository, independently of the displayed page.

Overview loads selected-workspace Git summaries with zero toolkit attribution/history/tree/blob reads. Repository view uses owners inventory; item, commit and file/directory selections open their bounded reads. Metadata pages default to 50 and cap at 100. A log retains captured immutable roots and replaces the mounted page when Older commits is selected. Exact commit changes compare against first parent (root against empty tree). Trees list direct children. Guarded regular-file blobs cap at 2 MiB, with default 16384/max65536-character slices; repository preview uses the existing local read-only code viewer. Unavailable or intentionally unloaded facts remain distinct from zero, and incomplete counts are lower bounds.

Native execution attribution accepts inventory response versions 1 and 2 against the corresponding installed toolkit schema. The adapter requests `--response-version 2` when that toolkit has the v2 schema; v1-only toolkits keep their original CLI arguments. Each read uses one native invocation. Version 2 adds optional diagnostic source/field context; version 1 retains its strict existing shape. Unsupported or unexpected response versions, an unsafe interface, or a missing matching schema leave attribution unavailable without a retry. Summary requests still leave owner chains unloaded; diagnostic context triggers no additional reads.

Present a repository through `wb_gui_present({workspaceId,view:'repository',repositoryId?,itemKey?,commit?,path?})`. Repository selectors cannot mix with artifact/content fields. A path requires a full commit: omitted path is root, one trailing slash denotes a directory, no trailing slash denotes a file. Current grants/bindings and exact targets are re-admitted; URLs carry no bearer capability. Back/forward restores the exact selector. Branch-only associations retain historical task acceptance; they establish no current native owner, branch continuity or HEAD acceptance. Checkout types, status and freshness remain per checkout when a branch has several.

Development fixtures stay behind the DEV-only preview and are excluded from production imports. The Vite proxy matches `^/api/`, leaving `/api.ts` as source and Socket.IO websocket forwarding intact. Updating this package does not install a global skill/rule, refresh an installed MCP client, start a production daemon or change account/session state.

The Specifications catalog includes retained lightweight task plans alongside specifications and outlines, with specification counts kept separate. Root selection loads details on demand. Artifact repository labels reflect only explicit `repository_ids` (absent: undeclared; empty: none). Task-plan related records use exact typed identities and namespaces. Products open admitted current member files or the exact declared Git revision, with unavailable targets preserved and no fallback to current content. These observations confer no workflow authority or source-retention guarantee.
