# Optional Antigravity Presentation Hook Adapter

This optional host adapter reinforces WorkBundle GUI proactive presentation reminders on Antigravity without introducing any dependency in `work-bundle-main`.

## How It Works (`Stop` Hook)

When an agent finishes a turn (`hookEventName: "Stop"` with `terminationReason: "NO_TOOL_CALL"` and no error), `remind-presentation.mjs` inspects a bounded tail (`<= 512 KiB`) of the supplied regular `transcriptPath` after the latest `USER_INPUT` entry:

- If a mutating `orch.py` milestone command or `.work-bundle/orchestration/` write ran in the current turn with **no subsequent** `wb_gui_present` call (matched across direct tool calls and `call_mcp_tool` regardless of custom MCP server alias), it returns `{"decision":"continue","reason":"..."}` so Antigravity wakes the agent once to call `wb_gui_present` with `channelMode: "auto"` (starting the runtime via `wb_gui_ensure_runtime` if stopped, or opening the returned `/p/:channelId?...` URL in the side/system browser on `CHANNEL_NOT_OPEN`), and conclude briefly without retrying if unavailable.
- If the artifact was already presented in the turn, no milestone ran, `error` is set, `terminationReason !== "NO_TOOL_CALL"`, or `continuationActive === true` (single-shot loop guard), it returns `{"decision":""}` silently.

## Opt-In Setup

1. Copy `hooks.json` and `remind-presentation.mjs` together into your Antigravity customization directory (workspace `.agents/` or global `~/.gemini/config/`), or merge the `"work-bundle-gui-presentation"` entry (`Stop` hook) into an existing `hooks.json` alongside `remind-presentation.mjs`.
2. To disable temporarily, set `"enabled": false` under `"work-bundle-gui-presentation"` in `hooks.json`, or remove the entry.

## Boundaries

- **Live host-PID grant guard**: Only triggers when a live `wb_gui` stdio `mcp.js` process sharing this harness ancestry (`host_pid` in its non-secret `mcp-sessions/<pid>.json` lease) holds `--grant-local-read`, `--grant-local-present`, and `--grant-local-auto-present`. Absent/stale leases, other host clients, or missing grants fail silently (`{"decision":""}`, exit `0`) without probing client config files.
- **WorkBundle workspace fallback guard**: Without `transcriptPath`, prose milestone phrases trigger only when `cwd` or `workspacePaths` belongs to a WorkBundle workspace (`.work-bundle/project.yaml`), or when explicit `orch.py` / `.work-bundle/orchestration/` signals appear.
- **Single-shot loop guard**: Always exits `0`, honors `continuationActive === true` plus prior transcript `WorkBundle GUI reminder:` system messages, and triggers at most one continuation per milestone.
- **Read-only & offline**: Reads only bounded stdin JSON (`<= 64 KiB`), a bounded regular-file `transcriptPath` tail (`<= 512 KiB`), and non-secret `mcp-sessions/*.json` capability leases (`<= 1 KiB`), emits bounded stdout JSON (`<= 512` bytes), makes zero network calls, performs zero workspace mutations, and never reads credentials or host client configs.
- **Core independence**: `work-bundle-main` orchestration, rules, and tests operate identically when this hook is absent or disabled.
