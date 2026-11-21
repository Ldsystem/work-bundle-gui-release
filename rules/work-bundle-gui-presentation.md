---
id: work-bundle-gui-presentation
applies_when:
  - user asks to show, navigate, or visualize a WorkBundle workspace overview or artifact in WorkBundle GUI
  - agent prepares a user-facing visual presentation of WorkBundle workspace state or artifacts
  - agent reaches an orchestration milestone (settled specification, verified or updated plan, newly created or updated agenda, or major task/review milestone) while WorkBundle GUI presentation capabilities are available
enforcement: must
load: conditional
requires: []
---

# WorkBundle GUI Discovery and Presentation

## Purpose

Present resolved WorkBundle workspaces and artifacts through available WorkBundle GUI capabilities on explicit visual requests and orchestration milestones. Ordinary textual answers, source implementation, and headless CLI workflows remain independent and never require GUI use.

## Must

- Discover available WorkBundle GUI MCP capabilities and its companion skill before acting; rely on the companion skill for procedures and supported parameters.
- Proactively present the affected artifact after specification settlement, plan verification or update, agenda creation or update, and major task or review milestones when GUI presentation capabilities and grants are available.
- Resolve the exact registered workspace, artifact, and optional section anchor before presenting. Confirm ambiguous destinations before acting.
- Prefer zero-friction presentation surfaces when available: SEP-1865 MCP App aux-pane or auto-connecting `/p/:channelId` channels (`channelMode: "auto"`). Use manual `wbgui1.*` pairing only as ordinary-tab fallback.
- Verify the opened or updated live view matches the resolved destination before claiming presentation. Treat a confirmed live update as sufficient delivery without duplicating pages or screenshots in chat.
- Preserve strict read-only semantics: keep exact repository/artifact selectors, independent Git and canonical acceptance facts, separate business versus implementation flows, and honest unloaded coverage.
- Respect separate authorization grants (`read`, `start`, `present`, `auto-present`, `live-trace`) and ordinary sign-in; never read, expose, or transfer workspace credentials.
- If GUI capabilities, routes, grants, or services are unavailable, report the bounded limitation and continue independent core WorkBundle work without blocking.

## Must Not

- Do not block core WorkBundle Main operations or force startup, installation, login, or grants for ordinary answers or headless workflows.
- Do not invent manual copy-paste pairing steps when MCP App aux-pane or `/p/:channelId` auto-channel presentation is available.
- Do not fabricate tool availability, destinations, or presentation success, bypass authorization, or blindly retry after unknown delivery.
- Do not impose semantic acceptance or workflow gates from a visual link, or duplicate companion skill tutorials here.

## Validation

- Confirm an activation condition (visual request or orchestration milestone) and discovered GUI capability.
- Confirm exact registered destination resolution, applicable grants, and verified live presentation or bounded fallback.

## On Violation

Stop the affected GUI action, correct the destination, evidence, or grant gap, and resume only within established grants. Report a bounded limitation when unavailable.
