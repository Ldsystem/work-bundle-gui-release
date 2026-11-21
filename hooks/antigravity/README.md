# Optional Antigravity Presentation Hook Adapter

This optional host adapter reinforces WorkBundle GUI proactive presentation reminders on Antigravity without introducing any dependency in `work-bundle-main`.

## Opt-In Setup

1. Copy `hooks.json` and `remind-presentation.mjs` together into your Antigravity customization directory (workspace `.agents/` or global `~/.gemini/config/`), or merge the `"work-bundle-gui-presentation"` entry into an existing `hooks.json` alongside `remind-presentation.mjs`.
2. To disable temporarily, set `"enabled": false` under `"work-bundle-gui-presentation"` in `hooks.json`, or remove the entry.

## Boundaries

- **Non-blocking**: Always exits `0` and never sets `terminationBehavior` to `"terminate"` or `"force_continue"`.
- **Read-only & offline**: Reads only bounded stdin JSON (`<= 64 KiB`), emits bounded stdout JSON (`{}` or one short `systemMessage` reminder on `PostInvocation`), makes zero network calls, performs zero filesystem or workspace mutations, and never reads credentials.
- **Core independence**: `work-bundle-main` orchestration, rules, and tests operate identically when this hook is absent or disabled.
