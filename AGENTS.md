# GUI contributor guidance

Follow the inherited workspace instructions. The shared maintenance policy is the toolkit rule `agent-facing-reference-maintenance` at `$work_bundle_root/rules/agent-facing-reference-maintenance.md`; resolve `work_bundle_root` through `~/.work-bundle/bootstrap.yaml`. This file maps the GUI's maintained references.

When an implemented change affects agent-facing GUI behavior, reconcile the affected references below for activation conditions, tools and arguments, permissions, outcomes and runtime lifecycle, and setup or installation placement. Update only guidance affected by that change; keep procedures in the companion and setup instructions in the README.

- [skills/work-bundle-gui/SKILL.md](skills/work-bundle-gui/SKILL.md) owns agent procedures and supported operation guidance.
- [rules/work-bundle-gui-presentation.md](rules/work-bundle-gui-presentation.md) and [rules/index.yaml](rules/index.yaml) own conditional GUI discovery and its activation metadata. These are package source assets; the package's `rules/index.yaml` is not the active workspace rule registry.
- [README.md](README.md) owns package setup, launch grants, installed-client configuration, and explicit companion/rule installation instructions.
- [scripts/build-package.ts](scripts/build-package.ts) and [package.json](package.json) own the archive allowlist and package commands. The builder copies the maintained companion to `lib/skills/work-bundle-gui/SKILL.md` and the rule/index to `lib/rules/`.
- [scripts/compile-mcp.ts](scripts/compile-mcp.ts) owns compiled MCP/runtime entries and public library entries; reconcile README and companion entry-point guidance when those outputs change.
- [scripts/install-skill.ts](scripts/install-skill.ts) owns explicit companion copy/link placement and rule placement in the selected configuration root's global `rules/` store through the bootstrap-resolved toolkit dispatcher.

Edit maintained sources rather than generated `lib/` copies. A source edit or rebuilt archive does not refresh an installed companion, rule, or MCP client; keep claims about source capability and actual installed discovery distinct.
