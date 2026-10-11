---
name: work-bundle-gui
description: Use the local WorkBundle GUI or its optional MCP tools to inspect and present registered workspace observations, navigate exact specifications/tasks/notes/content, or prepare its compiled package and explicit companion installation.
---

Use the authenticated local GUI for visual exploration and the optional stdio MCP for bounded agent reads. These surfaces observe current data; they do not author workspace records, dispatch workers, qualify plans, accept results, repair indexes or export credential metadata.

## Setup and consent

Use the package README for compiled commands. Require Node24 or newer with built-in SQLite and pnpm; prepare declared dependencies with `pnpm install --prod --frozen-lockfile` in the extracted package. Browser/account/MCP entries are `lib/server/{index,account,mcp}.js`; static assets live in `lib/dist`. Account creation is explicit and reads username/password from stdin; there are no defaults. Its ignored state is package-local `lib/.local`. Never inspect or transfer account/password/session files or cookies.

The browser uses its own ordinary sign-in. MCP requires the OS owner's explicit process launch grant: `node lib/server/mcp.js --grant-local-read --workspace <exact-registered-ID>` (repeat for up to64 IDs). Missing/unknown grant refuses before workspace reads. Browser authentication does not grant MCP scope. `WB_GUI_CONFIG_ROOT` is trusted process-start bootstrap/registry selection, not a tool path input; IDs still resolve through registered device bindings. `WB_GUI_ORIGIN` must be loopback HTTP, default `http://127.0.0.1:4311`.

Install this companion only when the user requests placement: `node lib/scripts/install-skill.js --registry <absolute-skills-directory> --mode copy|link`. Default mode is copy; explicit invocation without registry chooses `~/.agents/skills`. Conflicts/unsafe paths refuse. Test placement in a disposable registry; package startup never installs/registers skills or MCP automatically.

## Choose the observation surface

Dashboard and Workspace are the primary views. Workspace operations share the same context. Start exploration at an ordinary or outline specification; follow typed directed associations to the exact `root-plan`, phase, task or evidence record. Duplicate IDs are labels, so retain family/path and workspace identity. SVG order is canonical phase/task order, not a duration axis. Expand task categories for orchestration artifacts, knowledge notes and exact member files. Lightweight outline stages show inline closure without fabricated tasks.

Read Markdown and code in the shared read-only viewer. Follow only server-admitted internal links; displayed labels do not resolve destinations. Code history/revisions/diff use exact admitted member/file and full commits. Closing/back retains task/category/viewer or Notes/Tags camera context. Opaque deep links restore exact workspace/spec/task/record/content after sign-in; unavailable targets stay unavailable.

For MCP use only these seven tools:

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

Before presenting a finding, check exact workspace/record/ref identity, current available provenance, bounded paging/text, real observed timing basis and authorization. Record only the tested client/runtime/protocol limits; SDK mocks do not establish actual client compatibility. If setup/auth/model fails, report the specific limit through the existing owner without a success claim or unrequested global changes.
