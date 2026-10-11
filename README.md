# WorkBundle GUI

A local authenticated console for registered WorkBundle observations, with an optional workspace-granted read-only stdio MCP entry and companion skill. Dashboard and Workspace are the primary views; workspace operations share context. Canonical records own meaning, while indexes and UI projections report observed facts. The console does not author records, dispatch, qualify or accept work, repair indexes or export credentials.

Requires Node.js24 or newer (including built-in SQLite) and pnpm. Build from this source checkout:

```sh
pnpm install --frozen-lockfile
pnpm run build:package
```

The local archive is `artifacts/work-bundle-gui.tar.gz`. Extract it into a new directory and prepare its declared locked runtime dependencies:

```sh
mkdir -p /absolute/package-directory
tar -xzf artifacts/work-bundle-gui.tar.gz -C /absolute/package-directory
cd /absolute/package-directory
pnpm install --prod --frozen-lockfile
node lib/server/account.js
node lib/server/index.js
```

The compiled entries run without the development source tree. Node entries bundle internal TypeScript modules; declared locked runtime packages resolve from top-level `node_modules`. Browser assets are in `lib/dist`; account/server state is package-local `lib/.local/gui.sqlite3`, created only through explicit account/runtime operation. Accounts have no defaults: the account CLI reads the chosen username/password from terminal or two-line stdin without echoing a piped password, stores salted hashes, and browser sessions expire after eight hours. Use an owner-controlled disposable package/account for testing; do not copy an existing account or session database into the package. Sign in at http://127.0.0.1:4311; `WB_GUI_PORT` changes the loopback port.

`WB_GUI_CONFIG_ROOT` optionally selects a trusted local WorkBundle bootstrap/registry configuration root at process launch; the default is `~/.work-bundle`. Registered metadata-v4 device bindings still determine source roots. This setting is useful for disposable synthetic fixtures; it does not add arbitrary filesystem tools or change any global registry. Package startup does not initialize/migrate WorkBundle or install a skill/MCP configuration.

## Explore observations

Ordinary and outline specifications lead through typed directed associations to exact `root-plan`, phase, task and evidence records. Family/path/workspace identity disambiguates repeated IDs. SVG cards use canonical order, not a fabricated time axis. Task categories expose orchestration artifacts, knowledge notes and exact member files. Lightweight outline stages render their inline closure without fabricated tasks. UTC start-to-acceptance estimates include waiting/review; missing or ambiguous endpoints remain unavailable. Creation/update metadata dates remain separate.

Shared read-only viewers display Markdown with no raw HTML or remote images, and local Monaco code/revisions/diffs. Internal links follow server-admitted opaque targets; display labels are not path resolution. Git is restricted to exact admitted member/files and full commit IDs; unavailable history does not enable arbitrary browsing. Closing/back retains specification/task/category/viewer or Notes/Tags scene context. Visible observations refresh asynchronously with stale-request cancellation, bounded local errors and preserved usable content. Hidden pages cancel polling. Notes relationships are explicit directed links; Tags organize membership. Drag/wheel changes the 3D camera and keyboard note/group controls remain available.

Public credential observations consume only an explicitly generated optional `.work-bundle/credential-index.yaml` with closed `{id,severity,operation,credential_kind}` entries and workspace/time provenance. Missing means unavailable; explicit empty means zero exported entries. Protected credentials, GUI account/session state, runtime evidence and excluded current/history content are never exposed by observation tools or bundled. Reading does not regenerate/export an index.

## Optional MCP

Launch only with the OS owner's explicit local read grant and exact registered workspace IDs (at least one, up to64):

```sh
node lib/server/mcp.js --grant-local-read --workspace EXACT-REGISTERED-ID
```

Unknown/missing grant refuses before workspace reads. Browser login/cookies do not authorize MCP; MCP does not instantiate GUI Auth/account/session state. `WB_GUI_ORIGIN` optionally selects a validated loopback HTTP origin for deep links, default http://127.0.0.1:4311; following a link still requires browser authentication.

Seven closed tools are available: `wb_gui_list_workspaces`, `wb_gui_list_records`, `wb_gui_get_record`, `wb_gui_get_invocations`, `wb_gui_get_content`, `wb_gui_git`, `wb_gui_deep_link`. The companion skill describes exact inputs. All requests reject unknown properties; there are no path/root/glob/shell/write/admin tools. List default25/max100, history default20/max50, cursor max512; text default16384/max65536 characters with safe nonnegative offset. Use nextCursor/nextOffset and exact opaque recordKey/contentRef. Record key64/content ref32/commit40 use lowercase hex. Availability envelopes distinguish available/empty/unavailable and retain provenance/safe reason. MCP invocations are filtered by the admitted device-bound workspace before aggregates/failure selection; browser defaults describe global retained rows. Retained count/window/means are not complete-history claims.

For a session-only Codex configuration, use its installed supported CLI overrides rather than persistent registration. Replace the literal absolute paths and registered ID below; keep `HOME` and `CODEX_HOME` unchanged:

```sh
codex exec --ephemeral --ignore-user-config --sandbox read-only \
  -c 'mcp_servers.wb_gui.command="/absolute/node24"' \
  -c 'mcp_servers.wb_gui.args=["/absolute/package-directory/lib/server/mcp.js","--grant-local-read","--workspace","EXACT-REGISTERED-ID"]' \
  -c 'mcp_servers.wb_gui.env={WB_GUI_CONFIG_ROOT="/absolute/synthetic-config"}' \
  'Inspect bounded admitted observations using the wb_gui tools.'
```

Ignoring user config still uses existing Codex authorization. Tested current client boundary: Codex0.153.2, maintained serverSDK2.3.1, Node24.21.0, negotiated protocol2025-06-18, synthetic scoped records/content/Git/deep links and denied ungranted workspace/content. This is scoped evidence, not a promise for every client/model/platform; setup/model failures need explicit diagnosis, not a fabricated compatibility claim.

## Companion placement

The archive ships `lib/skills/work-bundle-gui/SKILL.md`. Install only on explicit user request:

```sh
node lib/scripts/install-skill.js --registry /absolute/skills-directory --mode copy
node lib/scripts/install-skill.js --registry /another/skills-directory --mode link
```

Copy is the default mode; explicit invocation without `--registry` uses `~/.agents/skills`. The helper checks source identity, link safety and destination conflict before mutation, preserves unrelated skills, and refuses an existing `work-bundle-gui` destination. Link mode points at the shipped skill directory, so retain the extracted package. Test only in a disposable registry. No real global installation is part of building or running this package.

The archive allowlist contains compiled `lib/server/{index,account,mcp}.js`, `lib/scripts/install-skill.js`, `lib/dist`, `lib/skills/work-bundle-gui/SKILL.md`, package/lock and this README. It excludes development sources, `.local`, credentials/public live index, runtime evidence, node_modules and Git metadata.

Focused source checks: `pnpm run test:frontend`, `pnpm run test:mcp`, `pnpm run test:package`, and `pnpm run typecheck`. Source development uses `pnpm run account:source`, `pnpm run dev`, and optionally `pnpm run dev:web` at4310 with the API at4311. Browser/MCP observations remain optional consumers of existing toolkit workflows; compilation and tests alone are not product acceptance.
