---
name: work-bundle-gui
description: Present registered workspace views and artifacts to users through WorkBundle GUI, resolve exact visual destinations with its available MCP tools, or perform explicitly requested package setup.
---

# WorkBundle GUI Presentation

Use WorkBundle GUI to show the user their workspace visually—not to probe or analyze it on an agent's behalf or replace an answer with a statistics dump. Keep routine workspace inspection, semantic-model reads, knowledge lookup, and codebase discovery on direct WorkBundle CLI/files (`wb.py`, `orch.py`, `ks.py`, local files). Use supporting `wb_gui_*` read tools solely to resolve opaque handles (`recordKey`, `contentRef`, `itemKey`, flow IDs) needed for visual presentation.

## Non-Negotiable Boundaries

- **Read-only UI selection only:** GUI surfaces never author workspace records, dispatch workers, qualify plans, accept results, repair indexes, or mutate workflow state; projections never grant workflow or acceptance authority.
- **Standalone independence:** Ordinary text answers, implementation, and headless CLI workflows never require GUI startup, login, or grants.
- **Strict custody:** Never read, expose, or export `credentials/credentials.yaml`, account/password/session files, cookies, private bridge capabilities, `skill-registry.yaml`, or host MCP config files; never execute skill scripts or weaken sign-in or localhost CSRF/`SameSite=Strict` protections.
- **Distinct grants:** Browser auth, read (`--grant-local-read`), start (`--grant-local-start`), present (`--grant-local-present`), auto-channel (`--grant-local-auto-present`), and server-only live trace (`--grant-live-trace`) are separate. Presentation never authorizes account creation, MCP/skill/rule registration, or config writes.

## MCP-First Discovery & Fallback

1. **Discover callable tools first:** Check advertised host tools (searching deferred tools for `wb_gui_present` / `work-bundle-gui` when supported) before browser automation; empty MCP resources do not mean tools are absent. Invoke only advertised tools and schemas (source registers 18; older installs may expose fewer).
2. **Bounded browser fallback:** Fall back only when required MCP tools are unavailable, the destination is unsupported, or delivery is known `not_delivered`. State the exact fallback reason first (tools not exposed, missing registration, failed init, refused grant, or no eligible authenticated page). Never invent discovery APIs or loop connection probes.
3. **Reconnect after updates:** Source edits and rebuilt archives never refresh an installed MCP client automatically. Reconnect via host controls (or restart normally) and confirm live callable tools; a working browser or config file does not prove MCP refreshed.

## Proactive Milestones & Guarded Presentation Flow

Proactively present the affected artifact after **specification settlement**, **plan verification or update**, **agenda creation or update**, and **major task or review milestones** when GUI tools and grants are available.

1. **Resolve exact target & call `wb_gui_present`:**
   - Pass an admitted `workspaceId` (from `wb_gui_list_workspaces`; never infer from cwd/default), a view (`overview|agenda|specifications|knowledge|rules|skills|repository|flows|remote`), optional `section` (`overview|requirements|questions|flows|timeline|phase|task`), and exact server-issued selectors (`recordKey`, `contentRef`, `repositoryId`, `itemKey`, `commit`, `path`, `modelId`, `nodeId`, `flowView`). Ask when ambiguity materially changes the destination; never handcraft opaque URLs or infer targets from labels.
   - With `--grant-local-present --grant-local-auto-present` and `pageHandle` omitted, `channelMode` defaults to `'auto'` (one `/p/:channelId` channel per workspace; updates live in place even when header Live refresh is paused).
2. **Stopped daemon (`RUNTIME_UNAVAILABLE`):** Call `wb_gui_ensure_runtime({})` (requires `--grant-local-start`), then retry `wb_gui_present`. Reads never start the GUI. If ensure refuses or fails, report its bounded reason—never launch a competing server, edit runtime files, or infer a stale owner from PID/timeout.
3. **No open channel tab (`CHANNEL_NOT_OPEN`):** Open the returned canonical `/p/:channelId?<allowlisted-qs>` `structuredContent.data.url` in the side-browser (`browser` subagent) or system browser (or share the link and state the limit if browser navigation is unavailable). The 7 non-sensitive views (`overview`, `agenda`, `specifications`, `knowledge`, `rules`, `skills`, `flows`) burn a ~60s single-use `?ticket=...` into a single-workspace read-only `wb_present_session` cookie (never downgrading an existing full `wb_session`); the 2 sensitive views (`repository`, `remote`) omit tickets and require full `wb_session` sign-in. Ordinary `/` tabs never auto-attach; Tab 2 requires an explicit human click on **Take over in this tab**.
4. **Fallback delivery:** Use ordinary-tab manual pairing (`references/manual-pairing.md`) or `wb_gui_deep_link` / `data.url` only when auto-channel is unavailable or delivery is known `not_delivered`. Never invent copy-paste pairing when auto-channel works.

## Delivery, Errors & Truthful Reporting

- Inspect `structuredContent.data.delivery` and `structuredContent.hint` even on `isError: true`, and follow `hint` cleanly (`RUNTIME_UNAVAILABLE`, `CHANNEL_NOT_OPEN`, `AUTH_REQUIRED`, `PRESENTATION_EXPIRED`, `CHANNEL_REVOKED`, `INVALID_ARGUMENTS`).
- Distinguish `applied` (page acknowledged), `rejected` (refused), `not_delivered` (no command sent), and `unknown` (uncertain). **Never automatically retry or fall back to browser navigation after `unknown`.** Bare error text does not prove delivery, and a URL is not proof of page application.
- Keep `available`, `empty`, and `unavailable` distinct; report provenance, safe reasons, and tested limits truthfully.

## On-Demand References

- **[references/manual-pairing.md](references/manual-pairing.md)** — Ordinary-tab `wbgui1.*` pairing (`prepare_attachment`, `get_attachment`, `detach_page`), owner lease/expiry/`unknown` handling, and Public locator profile v1.
- **[references/tools-and-views.md](references/tools-and-views.md)** — 11 read-only supporting tools, closed schema bounds/cursors, semantic flows (`wb_gui_flow`), task-plan/agenda/sprint/repository/invocations/Visible Skills admission rules, and provenance rules.
- **[references/setup-and-runtime.md](references/setup-and-runtime.md)** — Explicitly requested package setup, grant/host/live-trace flags, `runtime-cli.js` / shared daemon / OS locking rules, `install-skill.js` (`--install-mcp`, `--install-rule`), and optional `hooks/antigravity/`.

## Self-Check

- [ ] The chosen destination matches the user's workspace, requested view, and exact target; discovery was only as broad as needed.
- [ ] Every invoked tool exists in actual discovery; startup/read/presentation grants remain distinct, and source capability is not mistaken for an installed refresh.
- [ ] Ensure, current validated origin, ordinary sign-in, and presentation follow the package contract; no PID/timeout takeover or runtime-state editing occurred.
- [ ] A generated link, delivered command, page acknowledgment, and observed visible content are reported distinctly; no unsupported success or blind retry.
- [ ] Availability/provenance are truthful, and no protected data, account/session material, workflow state, or unrequested configuration was changed.
