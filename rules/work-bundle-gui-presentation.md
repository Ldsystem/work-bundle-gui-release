---
id: work-bundle-gui-presentation
applies_when:
  - user asks to show or navigate a WorkBundle workspace overview or artifact as a view, or to visualize that content
  - user explicitly requests a visual presentation through WorkBundle GUI
  - agent prepares a user-facing visual presentation of WorkBundle workspace state or artifacts
enforcement: must
load: conditional
requires: []
---

# WorkBundle GUI Discovery and Presentation

## Purpose

Use available WorkBundle GUI capabilities to present the exact workspace or artifact requested by the user. This contract applies to visual presentation; ordinary textual answers, source implementation, and headless workflows do not require GUI use.

## Must

- Discover available WorkBundle GUI MCP capabilities and its companion skill when preparing a matching visual presentation. Use the companion for procedures and supported operations.
- Resolve the exact registered workspace and requested artifact or view before navigating or presenting it. Confirm ambiguous destinations before acting.
- When a live route can present the requested content, prefer that actual view over statistics alone or a URL alone. Verify the opened view corresponds to the resolved destination before claiming presentation.
- Present repository observations through discovered MCP repository/presentation capabilities when requested. Keep exact repository/item/commit/path selectors, independent Git facts, unknown coverage and historical task associations; open history/content only for explicit selection.
- Present authored workspace business flows independently of specifications, and keep specification business targets separate from implementation approaches. Preserve stable semantic identities, directed conditions, evidence basis, proposed meaning and unloaded coverage. Follow exact admitted task/product references intentionally; a diagram or task link does not establish fulfillment or acceptance.
- Present agenda entries, optional sprint grouping and contextual authored timelines through the existing read-only view when requested. Preserve exact links, independent canonical acceptance, and honest retained-history/policy observations; core CLI owns writing and settings. A ready request can proceed directly through normal execution without agenda capture.
- Treat a confirmed live page update as sufficient delivery; no duplicate chat page, Canvas, export or embedded screenshot is required.
- Respect separate authorization for reading, starting services, presenting views, and granting workspace access. Use ordinary sign-in for account access; never read, expose, or transfer workspace credential values.
- If the capability, route, access, or service is unavailable, report that bounded limitation and offer an ordinary non-GUI result or explicitly authorized setup. Continue independent authorized work.

## Must Not

- Do not force startup, installation, login, or workspace grants for every artifact mention or ordinary textual answer.
- Do not invent tool availability, registration, destinations, or successful presentation. This rule does not register MCP servers or change available tools.
- Do not impose a semantic acceptance or workflow gate on unrelated work, bypass authorization, or blindly retry or replay a presentation after unknown delivery.
- Do not duplicate the companion's procedural tutorial in this rule or treat skill discovery as authorization for setup or access changes.

## Validation

- Confirm the request or planned output has the visual presentation intent named by an activation condition.
- Confirm capability discovery, exact registered destination resolution, applicable action grants, and evidence of the actual presented view.
- If presentation cannot complete, state the observed limitation and the available authorized fallback without claiming success.

## On Violation

Stop the affected GUI action, correct the destination, evidence, or authorization gap, and resume only within established grants. Report a bounded limitation when correction needs unavailable capability or user action.
