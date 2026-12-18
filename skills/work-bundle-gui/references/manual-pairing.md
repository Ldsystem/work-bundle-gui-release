# Manual Ordinary-Tab Pairing (`wbgui1.*`) & Public Locator Profile v1

Use this procedure only when auto-channel (`/p/:channelId`) is unavailable and you need to pair an ordinary signed-in `/` browser tab via an explicit `pageHandle` (`channelMode: 'pageHandle'`).

## Identity & Lease Boundary

- The identity boundary is an independently launched stdio adapter. The broker privately provisions a unique credential inside that adapter and verifies it on every owned operation. Chats sharing one adapter share one owner (no per-chat isolation claimed). The package publisher capability authenticates private provisioning only and cannot command another owner's handle.
- The owner lease lasts 30 seconds and renews privately every 10 seconds while the adapter runs; renewal does not extend the page grant (maximum 30 minutes).
- Browser login, local read/start/present grants, workspace admission, and page approval are completely separate.

## 6-Step Pairing Flow

1. **Obtain a fresh page reference:** Ensure the shared runtime, open an ordinary signed-in page (or reuse an existing signed-in page—existing-page bootstrap preserves URL, history, and drafts), and ask the user for **Connect agent → Copy page reference**.
2. **Reserve attachment state:** Call `wb_gui_prepare_attachment({workspaceId, reference})`. This reserves bounded state for this owner/document/workspace and returns only public owner/request references, expiry, and automatic delivery details.
3. **Wait for automatic delivery to that exact tab:** The runtime sends only the public request reference over that document's authenticated connection; the page prepares its private challenge in closure and opens the approval dialog (no browser provider, JS hook, or DevTools console needed). If the page is disconnected or outdated, report that state and ask for a normal reload and fresh reference—never inspect private state or substitute DOM effects.
4. **Leave approval strictly to the human:** Only a real human clicking **Allow presentation** grants consent. No qualified host-attestation profile exists; request delivery, pasted references, synthetic clicks, login, or launch grants never substitute for page-local human approval (and test-only synthetic approval is not live-consent evidence).
5. **Poll for ready handle:** Call `wb_gui_get_attachment({requestRef})`. Only broker status `ready` supplies `pageHandle`; `pending`/`connecting` or request delivery grants no control.
   - `wb_gui_list_pages({})` lists this adapter's ready pages and active auto-channels (`mode: 'channel' | 'pageHandle'`, `channelId`, `workspaceId`, `ready`, `connectedAt`).
   - `wb_gui_page_capabilities({pageHandle})` returns the registered `present` operation and schema for both modes (never exposing arbitrary frontend actions).
6. **Present & detach cleanly:** Present with that explicit `pageHandle` (`channelMode: 'pageHandle'`) and approved `workspaceId` (`clientId` selection and sole-page fallback are retired).
   - `wb_gui_detach_page({pageHandle})` or the page's **Disconnect agent** (inside the unified `Agent Live · <workspace>` header connection dialog) revokes automation while keeping ordinary reads and the tab intact. For `mode === 'channel'`, detach/disconnect/logout/expiry permanently revokes `channelId` and any bound `wb_present_session` (channels also support **Take over in this tab** and **Leave channel** in the connection dialog and status banner, surviving ~1s fast reloads).
   - For manual `pageHandle`, reload, socket loss, logout/session expiry, owner lease loss, or grant expiry revokes the binding. Restart requires fresh pairing; foreign/stale handles fail.

## Uncertain Outcomes (`unknown`)

- A lost or canceled prepare/detach response may return `unknown` / `INTERACTION_OUTCOME_UNKNOWN`. Inspect the page prompt and `wb_gui_list_pages({})` before taking further action; never replay automatically.
- A lost prepare response without a `requestRef` leaves only bounded pending state, which expires after 120 seconds.

## Public Locator Profile v1

- **Envelope:** `wbgui1.` + canonical **unpadded Base64url**, max 2048 characters total; decode at most 1536 bytes with strict UTF-8.
- **Canonical compact JSON field order:** `kind,version,application,runtimeRef,documentRef,expiresAt,bootstrapMode`.
- **Exact values:**
  - `kind`: `"interactive-page-reference"`
  - `version`: numeric `1`
  - `application`: `"work-bundle-gui"`
  - `runtimeRef`: ASCII `[A-Za-z0-9_-]`, 1–128 chars (resolve only against the configured current GUI runtime instance—never an arbitrary decoded URL)
  - `documentRef`: 32 lowercase hex chars
  - `expiresAt`: positive safe-integer UTC epoch milliseconds
  - `bootstrapMode`: `"reference-rendezvous-v1"`
- **Validation & secrecy:** Reject whitespace/noncanonical JSON, duplicate/undeclared fields, type coercions, unsupported versions, padded/alternate Base64, invalid UTF-8, oversized, or expired values; never reflect the blob in errors. Decode once with `shared/interaction.ts` (or equivalent bounded decoder), re-encode the closed object, and require exact equality.
- The locator, public owner ID, `requestRef`, and `pageHandle` confer no authority on their own, and another same-account tab cannot use them to obtain or approve the target's private document context. Private adapter credentials, socket context, and challenges must never enter tool I/O, URLs, clipboard, DOM, storage, errors, or logs.
