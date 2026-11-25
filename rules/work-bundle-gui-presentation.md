---
id: work-bundle-gui-presentation
applies_when:
  - user asks to show, navigate, or visualize a WorkBundle workspace overview or artifact in WorkBundle GUI
  - agent prepares a user-facing visual presentation of WorkBundle workspace state or artifacts
  - agent reaches an orchestration milestone (settled specification, verified/updated plan, agenda, or task/review milestone) with GUI presentation available
  - agent considers calling any wb_gui_* MCP tool
enforcement: must
load: conditional
requires: []
---

# WorkBundle GUI Discovery and Presentation

## Purpose

Present resolved WorkBundle workspaces and artifacts through WorkBundle GUI on visual requests and orchestration milestones. Ordinary text answers, investigation, and headless CLI workflows stay independent and never require GUI tools or startup.

## Must

- Discover GUI MCP tools and its companion skill before acting; rely on the companion skill for procedures and parameters.
- Proactively present affected artifacts after spec settlement, plan verification/update, agenda creation/update, and major task/review milestones when grants allow.
- Resolve the registered workspace, artifact, and section anchor before presenting; confirm ambiguous targets before acting.
- Prefer zero-friction surfaces: SEP-1865 MCP App aux-pane or `/p/:channelId` (`channelMode: "auto"`), using `wbgui1.*` pairing only as ordinary-tab fallback.
- Verify the updated live view matches the destination before claiming presentation; treat confirmed live updates as delivery without duplicate screenshots in chat.
- Preserve strict read-only semantics (separate business/implementation views, honest unloaded coverage) and distinct CLI grants (`read`, `start`, `present`, `auto-present`, `live-trace`); never expose credentials.
- Report bounded limitations cleanly if GUI routes or grants are unavailable without blocking core WorkBundle work.

## Must Not

- Do not use `wb_gui_*` MCP read tools (`wb_gui_list_records`, `wb_gui_get_record`, `wb_gui_get_content`, `wb_gui_flow`, `wb_gui_repository`, `wb_gui_git`) for routine workspace probing, architecture investigation, or analysis when direct WorkBundle scripts (`wb.py`, `orch.py`, `ks.py`) and local files are available; use `wb_gui_*` reads solely to resolve opaque `recordKey`/`contentRef` handles for presentation.
- Do not block core WorkBundle Main work or require GUI startup, login, or grants for ordinary answers.
- Do not invent manual pairing steps when aux-pane or `channelMode: "auto"` works, fabricate delivery/availability, blindly retry after `unknown`, or treat visual links as workflow/acceptance gates.

## Validation

- Confirm an activation condition (visual request or orchestration milestone) and discovered GUI capability.
- Confirm exact registered destination resolution, applicable grants, and verified live presentation or bounded fallback.

## On Violation

Stop the affected GUI action, correct the destination, evidence, or grant gap, and resume only within established grants. Report a bounded limitation when unavailable.
