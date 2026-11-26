# Optional Antigravity Presentation Hook Adapter

This optional host adapter reinforces WorkBundle GUI proactive presentation reminders on Antigravity without introducing any dependency in `work-bundle-main`.

## How It Works (`Stop` Hook)

When an agent finishes a turn (`hookEventName: "Stop"` with `terminationReason: "NO_TOOL_CALL"` and no error), `remind-presentation.mjs` inspects a bounded tail (`<= 512 KiB`) of the supplied regular `transcriptPath` after the latest `USER_INPUT` entry:

- If a mutating `orch.py` milestone command or `.work-bundle/orchestration/` write ran in the current turn with **no subsequent** `wb_gui_present` or `wb_gui_open_presentation_pane` call, it returns `{"decision":"continue","reason":"..."}` so Antigravity wakes the agent once to call `wb_gui_open_presentation_pane` (zero-grant MCP App `aux_pane`) first, or `wb_gui_present` with `channelMode: "pane"` (or `"auto"` only when `--grant-local-auto-present` is granted), and conclude briefly without retrying if unavailable.
- If the artifact was already presented in the turn, no milestone ran, `error` is set, `terminationReason !== "NO_TOOL_CALL"`, or `continuationActive === true` (single-shot loop guard), it returns `{"decision":""}` silently.

## Opt-In Setup

1. Export a self-contained Antigravity plugin (recommended) via `node lib/scripts/install-skill.js --export-antigravity-plugin --target-dir <abs-plugin-dir> --package-root <abs-package-root>`, or copy `hooks.json` and `remind-presentation.mjs` together into your Antigravity customization directory (workspace `.agents/` or global `~/.gemini/config/`), or merge the `"work-bundle-gui-presentation"` entry (`Stop` hook) into an existing `hooks.json` alongside `remind-presentation.mjs`.
2. To disable temporarily, set `"enabled": false` under `"work-bundle-gui-presentation"` in `hooks.json`, or remove the entry.

## Boundaries

- **Single-shot loop guard**: Always exits `0`, honors `continuationActive === true`, and triggers at most one continuation per user turn.
- **Read-only & offline**: Reads only bounded stdin JSON (`<= 64 KiB`) and a bounded regular-file `transcriptPath` tail (`<= 512 KiB`), emits bounded stdout JSON (`<= 512` bytes), makes zero network calls, performs zero filesystem or workspace mutations, and never reads credentials.
- **Core independence**: `work-bundle-main` orchestration, rules, and tests operate identically when this hook is absent or disabled.
