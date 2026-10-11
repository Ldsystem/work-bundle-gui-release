# WorkBundle GUI

A local, authenticated, read-only console for current WorkBundle observations. Dashboard lists registered workspaces, specification dates, indexed rules and defects, and retained invocation statistics. Workspace scopes its overview, specification timeline, 3D knowledge scene, visible rules and public credential-index metadata to one registry workspace.

Requires Node.js 24 or newer and pnpm. From this repository:

```sh
pnpm install
pnpm run account
pnpm run build
pnpm run dev
```

The account CLI reads a local username and password through stdin; there are no default credentials. It stores salted password hashes and eight-hour sessions in GUI-owned `.local/gui.sqlite3`. Sign in at **http://127.0.0.1:4311**. Keep the process running while using the console. The service binds to loopback; `WB_GUI_PORT` changes its local port. For source development, run `pnpm run dev:web` separately at http://127.0.0.1:4310 with the API service running on port 4311.

Only Dashboard and Workspace are primary views. Workspace Quick Operations change the central panel. Ordinary and outline specifications are the orchestration entry points; exact canonical links lead to plans, phases, tasks, evidence and references. SVG cards use canonical ordering rather than a fabricated time axis. Execution duration and timestamp labels come from the safe projection; date-only creation/update fields do not imply execution intervals. Missing or incomplete timing remains unavailable or partial.

Knowledge uses a Three.js scene with selectable tag groups and note leaves. Tag membership is organizational, while gold edges show explicitly declared note relationships. Drag to orbit, use the wheel to zoom, or use the group and note controls for keyboard navigation. Selected notes open the same read-only viewer used by task items, anchored inside the scene. Closing retains camera context. Markdown uses `react-markdown` and GFM without raw HTML or remote image loads. Code and Git revisions/diffs use locally bundled Monaco, configured read-only. Viewer input stays inside its own popup.

The service resolves bootstrap, metadata-v4 and device bindings, reads the installed artifact catalog and validates supported families. Ordinary specification-v1 and outline-v1/v2 are supported, including full and lightweight associations. Unsupported, absent, inaccessible and unresolved inputs remain visible as bounded diagnostics. Indexes support lookup; canonical artifacts retain authority. Counts and statuses are observed fields, with lifecycle location kept separate from qualification or acceptance. Invocation frequency and mean latency describe only the retained window and available sample counts.

Credential counts and rendering use a supported safe credential index only. When no safe index is registered, the count and view are unavailable. The protected credential store and secret-bearing runtime paths are excluded before current or historical reads. Git history is offered only for admitted project files with an exact member identity, contained path and resolved commit. Unavailable history does not enable arbitrary path or repository browsing.

Visible authenticated pages refresh asynchronously every ten seconds, retaining equal data branches, selected workspace/specification/task/category/note, viewer context and scroll. Hidden pages cancel polling and in-flight reads. URL hashes carry view and selection; browser back/forward restores them. Recoverable read failures keep available content in place. GUI account/session state is the only persistent write surface used by the browser; no workspace authoring, dispatch, acceptance, index repair or source editing is offered.

Focused checks:

```sh
pnpm run test:frontend
pnpm run test:server
pnpm run test:security
pnpm run build
```

Frontend state tests cover URL identity round trips, unchanged-reference reconciliation, stale responses, visibility/disposal cancellation and current-request failure recovery. Server tests cover current-contract projections, timestamp/duration handling, authentication, protected reads and exact Git content. A successful build checks TypeScript and browser dependency wiring; product acceptance additionally requires inspection of the actual local console.

MCP transport, installation packaging, workflow execution, source editing and remote publication are outside this prototype.
