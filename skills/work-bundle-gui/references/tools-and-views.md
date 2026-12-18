# Supporting Read Tools, Views & Admission Rules

Use direct WorkBundle CLI/files for workspace analysis. Use the 11 read-only MCP tools below only when resolving opaque handles or inspecting GUI-specific projections for presentation. Always check live tool discovery for the installed server's advertised schemas.

## Visual Modes & Live Updates

- **Dashboard / Workspace Overview:** O(summary) operational awareness with In-Flight / Needs-Attention strips (never eagerly scanning unselected workspaces).
- **Focused Topic Views:** Specification, Outline, Task-Plan, Plan, Flow, Knowledge, Agenda, Rules, Visible Skills, Repository, and Remote auto-collapse secondary chrome for full-width reading.
- **Event-driven Live refresh:** Debounced Socket.IO `workspace:invalidated` pushes (keyed on `snapshot.revision` so flow graphs do not wipe) are default, with header **Pause / Manual** and **Refresh now** controls. Explicit `wb_gui_present` still applies when paused.
- Live publication calls keep a 5-second deadline decoupled from 15-second bounded runtime discovery/admission. `wb_gui_deep_link` sends no page command and omits the 5-second presentation deadline.

## 11 Read-Only Supporting Tools & Closed Schema Bounds

- `wb_gui_list_workspaces({cursor?, limit?})`
- `wb_gui_list_records({workspaceId, collection, family?, cursor?, limit?})`: `collection` is `specifications | artifacts | notes | rules | skills | defects`; `family` applies only to `artifacts` (including `agenda`, `sprint`, `task-plan`).
- `wb_gui_get_record({workspaceId, recordKey})`
- `wb_gui_get_content({workspaceId, contentRef, offset?, maxChars?})`
- `wb_gui_git({workspaceId, contentRef, operation, ...})`: `history` (`cursor`/`limit`), `revision` (`commit`, `offset`/`maxChars`), `diff` (`from`/`to`, `offset`/`maxChars`). Never mix branch inputs.
- `wb_gui_deep_link({workspaceId, recordKey?, contentRef?})`: requires exactly one admitted target (cannot present a bare workspace/view); browser auth still applies.
- `wb_gui_repository({workspaceId, operation, ...})`: `summary`; `inventory` (`repositoryId`, optional `detail: summary|owners`, optional initial `itemKey` seek—never combined with `cursor`—plus `cursor`/`limit`); `log` (`repositoryId`, `itemKey`); `commit` (`repositoryId`, full commit); `tree` (`repositoryId`, full commit, optional directory); `blob` (`repositoryId`, full commit, `path`, optional `offset`/`maxChars`). Metadata default 50 / max 100; blob slices default 16384 / max 65536 chars on admitted `<= 2 MiB` regular files. Continuations retain `detail`/`limit` and pass only the issued cursor.
- `wb_gui_flow({workspaceId, sourceKind, sourceId?, view?, operation, nodeId?, depth?, limit?, maxNodes?, maxRelations?, maxBytes?, cursor?, referenceId?, linkMode?, linkId?})`: see *Semantic Flows* below.
- `wb_gui_get_sprint_policy({workspaceId})`: reads effective policy without opening any history store.
- `wb_gui_list_sprint_entries({workspaceId, recordKey?, stageId?, activityKey?, sprintId?, limit?, cursor?})`: chronological annotations (default 100 / max 500). `stageId` requires an admitted outline `recordKey`; `activityKey` excludes artifact/stage; omit target selectors for workspace-wide history. Follow `next_cursor` forward only (no reverse pagination).
- `wb_gui_get_invocations({workspaceId, section, from?, to?, cursor?, limit?})`: `section` is `frequency | latency | failures`. Latency returns `{command, samples, medianMs}`. `from`/`to` must be paired UTC `YYYY-MM-DDTHH:MM:SSZ` (optional 1–3 fractional digits) with `from <= to`, bounding `started_at_utc` inclusively; cursors bind to their range. Selected-workspace rows are scoped before aggregation; browser defaults show global retained rows.
- **Closed schema bounds:** `workspaceId` nonempty `<= 128` chars; `recordKey` 64 lowercase hex; `contentRef` 32 lowercase hex; commits 40 lowercase hex; cursors `<= 512` chars (flow cursors `<= 4096`). List default 25 / max 100; history default 20 / max 50; text slices default 16384 / max 65536 chars with nonnegative offset (paginate via `nextCursor`/`nextOffset`, never request dumps). No raw filesystem paths, globs, shell, write, or admin args exist.

## View-Specific Admission & Interpretation Rules

### Specifications, Plans & Retained Lightweight Task Plans
- Start exploration at a specification or outline and follow typed directed associations to `root-plan`, phase, task, or evidence records; retain family/path and workspace identity (IDs can repeat). Phase/task lanes preserve canonical order (not a duration axis) with tabbed task drawers (Overview & Steps, Validation & Files, Reviews & Acceptance, on-demand Live Workers). Lightweight outline stages show inline closure without fabricated tasks.
- The Specifications root catalog lists retained `task-plan` records alongside specifications/outlines while keeping specification counts separate. Resolve retained task plans via `collection: 'artifacts', family: 'task-plan'`, then present with `view: 'specifications'`.
- `source_spec_id` links to its exact specification (`null` = unbound); missing/ambiguous sources stay unavailable without guessing context while keeping the plan readable. `repository_ids` is descriptive only (missing = undeclared, `[]` = none; never infer involvement or authority). Products without a commit open the admitted current member file; products with a full commit open that exact Git revision with no current-content fallback.
- `task-plan` `recordKey` stays stable across archive, but every lookup freshly admits the canonical record and current workspace/root; fetch the current record to obtain its current `contentRef`. Current YAML plans and supported historical Markdown stay readable byte-intact.

### Agenda & Authored Sprint History
- Agenda combines Entries/Sprints tabs, list/board layouts, and planning-state/sprint filters (`collection: 'artifacts'`, exact family). Core CLI owns all writes/history/settings; never infer acceptance from task status, prose, archived/missing records, display status, or test output.
- Before automatic optional timeline reads, check `wb_gui_get_sprint_policy` first: a disabled/unavailable policy suppresses automatic reads (intentional retained reads still work). Distinguish script-recorded time, author-observed time, and task start/acceptance timestamps; empty after explicit CLI cleanup does not mean history was never recorded. Never read SQLite/settings files directly.

### Visible Skills (`view: 'skills'`)
- Derives the active harness server-side from the live connected agent channel/session with no manual host selector (for Antigravity, includes `~/.agents/skills` labeled `general` alongside workspace, `~/.gemini/config/skills`, enabled plugin, and built-in roots with realpath deduplication and shadowing), or enumerates all canonical harness registries when disconnected or unrecognized, labeled with harness, scope, and origin.

### Semantic Flows (`view: 'flows'` & `wb_gui_flow`)
- List models with `wb_gui_flow({workspaceId, sourceKind: 'semantic-model', view: 'model', operation: 'list'})`. `model` belongs to `semantic-model`; `business`/`implementation` belong to `specification`. `roots` omits `nodeId`; `children`/`neighbors`/`detail`/`subtree` take an exact `nodeId`. Forward task-node lookup uses `sourceKind: 'specification'`, `operation: 'node-view'`, `sourceId`, `nodeId` (omitting `view`).
- Budgets: `limit` default 50 (1–256), `depth` default 1 (0–64), `maxNodes` default 128 (2–256), `maxRelations` default 128 (1–256), `maxBytes` default 65536 (1024–262144). Pass returned opaque cursor with unchanged scope/budgets only when another page is needed (deferred edges may arrive on boundary-only pages). Never merge different generations or auto-drain all pages. Read diagnostic `code` and `retryable` even on exit 0; reload stale pages explicitly and narrow scope on work-limit refusal.
- Task backlinks use `task-links` (`linkMode: 'direct' | 'descendant'`), followed via `resolve-link` with the same source/view/node/mode; detail evidence/output links use `reference` with `referenceId`. Both require fresh viewer admission.
- Present models with `wb_gui_present({workspaceId, view: 'flows', modelId?, nodeId?})` (`nodeId` requires `modelId`); present spec flows with exact `recordKey` + `view: 'specifications', flowView: 'business' | 'implementation', nodeId?`. Do not mix flow selectors with content, repository, or task selectors.
- Capability/component roles are authored semantic understanding independent of Git branches; model coordinates are disposable while canonical YAML is authoritative. Supported legacy specs show a *Legacy specification* label with unavailable flows; unsupported older forms stay hidden—never infer flows from headings or rewrite historical authority.

### Repository Presentation (`view: 'repository'`)
- Selectors: `repositoryId`, `itemKey`, full 40-hex `commit`, `path` (excludes artifact/content selectors and unrelated views). `path` requires a full `commit`: omitted = root tree, trailing `/` = directory, no trailing `/` = file. Obtain opaque `itemKey` from admitted inventory—never derive from labels/paths.
- Bare repository/item admission reads no toolkit owner bodies/history; Overview reads Git summaries without attribution, while Repository view loads owners once per inventory observation. Unknown/partial coverage never means zero, and historical branch task acceptance never proves current ownership or HEAD freshness.

### Viewer & Provenance Rules
- Follow only server-admitted internal links (never resolve destinations from labels). Closing/back preserves task/category/viewer or Notes/Tags context.
- Start-to-acceptance estimates use UTC task start and accepted-result endpoints (including waits/review), distinct from metadata dates; missing/ambiguous endpoints are unavailable. Invocation stats describe retained samples only. Record only tested client/runtime/protocol limits (SDK mocks do not prove live client compatibility).
