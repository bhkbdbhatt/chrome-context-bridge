# Task List: Client Workspaces + Handoff Brief — V1

Source spec: `spec/SPEC-client-workspaces.md`
Plan: `tasks/plan.md`

## Task 1: Schema v2, migration, prefixed IDs, tolerant content reads

**Description:** Introduce the schema-v2 storage shape (`workspaces`, `profiles[].workspaceId`, `schemaVersion`), prefixed ID generation, and a non-destructive one-shot migration in the popup. Make the content script read the new shape tolerantly without ever writing profiles or workspaces.

**Acceptance criteria:**
- [x] `config.js` exposes `STORAGE_KEYS.WORKSPACES`, `STORAGE_KEYS.SCHEMA_VERSION`, and `MAX_FREE_WORKSPACES: 1`.
- [x] `generateId(prefix)` produces `ws_` / `pf_` prefixed IDs; existing bare-UUID profile IDs still work.
- [x] Opening the popup on legacy data creates one `"My workspace"` and assigns every profile a `workspaceId`, writing `{profiles, workspaces, schemaVersion: 2}` in one `storageSet`.
- [x] Reopening the popup does not duplicate the workspace (idempotent).
- [x] Profiles whose `workspaceId` points at a missing workspace are reassigned to the fallback on load.
- [x] `content.js` synthesizes a default workspace in memory when none exists and coerces missing `workspaceId`; it never writes `profiles`/`workspaces`.
- [x] On migration write failure, legacy data still renders and nothing is deleted.

**Verification:**
- [x] `node --check config.js`
- [x] `node --check popup.js`
- [x] `node --check content.js`
- [ ] Seed legacy data in the popup console, reopen, and inspect storage (see spec's migration test).
- [x] Migration logic exercised with a seeded Node harness (create, idempotent, orphan repair, write failure, v2 no-op).
- [ ] Confirm profile count is unchanged before/after in the real extension.

**Dependencies:** None
**Files likely touched:** `config.js`, `popup.js`, `content.js`
**Estimated scope:** Medium (3 files)

---

## Task 2: Workspace creation + filter chips + gating

**Description:** Add a workspace chip row above *Saved profiles* and a create flow (name + palette color). Pro can create multiple; Free is capped at one with the existing upgrade banner.

**Acceptance criteria:**
- [x] Chip row renders `All`, one chip per workspace, and `+ New workspace`.
- [x] Pro creates a workspace that persists across popup close/reopen.
- [x] Free attempting a second workspace sees the upgrade banner and no workspace is created.
- [x] Clicking a chip filters the profile list; the active chip has `aria-pressed="true"`.
- [x] Names are trimmed, required, and capped at 40 chars; colors come from the fixed palette.
- [x] No user text is rendered via `innerHTML`.

**Verification:**
- [x] `node --check popup.js`
- [x] `powershell -ExecutionPolicy Bypass -File scripts/check.ps1` passes.
- [ ] Manual with `isPro: false`: second workspace blocked.
- [ ] Manual with `isPro: true`: create, filter, reopen, confirm persistence.
- [x] Workspace creation/gating exercised with a seeded Node harness (free cap, Pro create, trim/cap, palette fallback, storage rollback).

**Dependencies:** Task 1
**Files likely touched:** `popup.html`, `popup.css`, `popup.js`
**Estimated scope:** Medium (3 files)

---

## Task 3: Profile workspace select, move, and badges

**Description:** Add a required Workspace `<select>` to the profile form, assign `workspaceId` on save, allow moving a profile via edit, and show a workspace badge on cards when `All` is selected.

**Acceptance criteria:**
- [x] New profiles persist the selected `workspaceId`.
- [x] Editing a profile can change its workspace; `updatedAt` updates.
- [x] `All` view shows a workspace badge per card; single-workspace view omits it.
- [x] Per-workspace empty state reads like "No profiles in {name} yet."
- [x] The existing free cap of 3 profiles is still enforced.

**Verification:**
- [x] `node --check popup.js`
- [x] `powershell -ExecutionPolicy Bypass -File scripts/check.ps1` passes.
- [ ] Manual: create in workspace A, move to B, close/reopen, confirm persisted.
- [ ] Manual: free account still blocked at the 4th profile.
- [x] Select, move, badge, empty-state, and free-cap behavior exercised with a seeded Node harness against the real source.

**Dependencies:** Task 2
**Files likely touched:** `popup.html`, `popup.css`, `popup.js`
**Estimated scope:** Medium (3 files)

---

## Task 4: Rename/delete and workspace lifecycle

**Description:** Add rename and delete actions. Deleting an empty workspace confirms and removes it; deleting a non-empty workspace requires a destination and reassigns profiles first. The last workspace cannot be deleted.

**Acceptance criteria:**
- [x] Rename validates and persists; profiles are unaffected.
- [x] Deleting an empty workspace removes it after confirmation.
- [x] Deleting a non-empty workspace requires choosing a destination, reassigns every profile, then deletes; no profiles are deleted.
- [x] The last remaining workspace cannot be deleted.
- [x] Deleting the workspace of the profile currently being edited resets the form safely.

**Verification:**
- [x] `node --check popup.js`
- [x] `powershell -ExecutionPolicy Bypass -File scripts/check.ps1` passes.
- [ ] Manual: delete non-empty with destination; inspect storage to confirm reassignment.
- [ ] Manual: attempt to delete the last workspace; action is blocked.
- [x] Rename, empty/non-empty delete, cancel, last-workspace guard, edit reset, and write rollback exercised with a seeded Node harness.

**Dependencies:** Task 3
**Files likely touched:** `popup.html`, `popup.css`, `popup.js`
**Estimated scope:** Medium (3 files)

---

## Checkpoint: Foundation + Workspace Core (Tasks 1-4)

- [x] `node --check` passes for all changed JS.
- [ ] Legacy data migrates once and only once.
- [ ] Free and Pro workspace flows behave per spec.
- [ ] Profile count and content are unchanged after migration.
- [ ] Human review before starting the in-page phase.

---

## Task 5: Grouped in-page popover + live updates

**Description:** Group profiles by workspace in the in-page popover, flatten the view for a single workspace, add a compact filter when there are many workspaces, and react to workspace storage changes.

**Acceptance criteria:**
- [x] Popover groups profiles under workspace headers, ordered by `updatedAt`.
- [x] With one workspace, the list renders flat with no headers.
- [x] With more than ~3 workspaces, a select filters the list.
- [x] `listenForStorageChanges` handles `WORKSPACES` as well as `PROFILES` and re-renders when open.
- [x] Profile insertion behavior is unchanged (or clipboard fallback still works).

**Verification:**
- [x] `node --check content.js`
- [ ] Manual on ChatGPT, Claude, Gemini: grouping and insertion.
- [ ] Manual: change a workspace in the popup while the popover is open; it updates live.
- [x] Grouping order, flat single-workspace view, four-workspace filter, empty filter state, workspace deletion fallback, live storage re-renders, and insertion clipboard fallback exercised with a seeded Node harness against the real source.

**Dependencies:** Task 1 (may run in parallel with Tasks 2-4)
**Files likely touched:** `content.js`, `content.css`
**Estimated scope:** Medium (2 files)

---

## Task 6: Handoff dialog

**Description:** Replace the Pro one-click Bridge copy with a handoff dialog: workspace select, profile select, transcript toggle, character count, and defaults. Free users keep the existing paywall modal.

**Acceptance criteria:**
- [x] Pro clicking Bridge Chat opens the dialog; Free still sees the ₹1 modal.
- [x] Dialog defaults to the last profile inserted in this tab, else the first profile; transcript on.
- [x] Live character count appears; a non-blocking warning shows above 60,000 chars.
- [x] Esc closes the dialog; initial focus is on the primary action.
- [x] Workspace/profile selects are labeled and keyboard accessible.

**Verification:**
- [x] `node --check content.js`
- [ ] Manual: Pro and Free paths.
- [ ] Manual: defaults correct after inserting a profile from a specific workspace.
- [x] Pro/Free paths, defaults, live count, size warning, Esc close, focus, and labeled selects exercised with a seeded Node harness against the real source.

**Dependencies:** Task 5
**Files likely touched:** `content.js`, `content.css`
**Estimated scope:** Medium (2 files)

---

## Task 7: Handoff brief builder and copy actions

**Description:** Build the deterministic Markdown brief from the chosen workspace/profile plus the extracted transcript, with "Copy brief" as primary and "Copy transcript only" as secondary.

**Acceptance criteria:**
- [x] Brief includes workspace name, prepared date, source platform, profile title/context, transcript, continuation instruction, and an empty Open Questions checklist.
- [x] `Copy brief` and `Copy transcript only` both write to the clipboard and show the correct toast.
- [x] Missing transcript or missing profile is handled without breaking the dialog.
- [x] Existing `formatTranscript` output is reused or preserved for transcript-only.

**Verification:**
- [x] `node --check content.js`
- [ ] Manual: copy on all three sites, paste into an editor, confirm sections.
- [ ] Manual: transcript-only matches prior Bridge Chat output.
- [x] Brief sections, both copy actions, toasts, missing-data handling, and transcript-only compatibility exercised with a seeded Node harness against the real source.

**Dependencies:** Task 6
**Files likely touched:** `content.js`
**Estimated scope:** Small-Medium (1 file)

---

## Checkpoint: In-page + Handoff (Tasks 5-7)

- [ ] Grouping, insertion, dialog, and brief all work end-to-end on all three sites.
- [ ] Free paywall unchanged.
- [ ] Human review before docs/verification.

---

## Task 8: Documentation and product copy

**Description:** Update the README and website copy to describe workspaces and the handoff brief while keeping the ₹1 Pro framing and purchase-gated licensing.

**Acceptance criteria:**
- [ ] README documents workspaces, the handoff brief, and the v2 storage shape at a high level.
- [ ] Website copy mentions client workspaces/handoff without changing the ₹1 price.
- [ ] No test-key or `PRO-TEST-2026` references are introduced.
- [ ] Project structure in README includes `spec/` and `tasks/`.

**Verification:**
- [ ] `node --check website/app.js`
- [ ] Grep for `PRO-TEST-2026|TEST_LICENSE_KEY` returns nothing.
- [ ] Confirm `₹1` / `INR` / `one-time` copy is intact.

**Dependencies:** Task 7 (content may be drafted earlier, finalized after 7)
**Files likely touched:** `README.md`, `website/index.html`
**Estimated scope:** Small (2 files)

---

## Final Checkpoint: Complete

- [ ] All spec success criteria verified.
- [ ] `node --check` passes for `config.js`, `popup.js`, `content.js`, `ml-core.js`, `background.js`, and `website/app.js`.
- [ ] `manifest.json` parses and stays inside the `CONSTRAINTS.md` allow-list.
- [ ] `node --test` passes for the ML core and license Worker.
- [ ] Manual matrix from the spec completed and recorded.
- [ ] Working tree reviewed with the human before commit.
- [ ] A live Razorpay purchase verifies Pro before legacy checkout is removed.

---

## Task 9: Razorpay license service + popup dispatcher

**Description:** Add a Cloudflare Worker + KV license service for Razorpay Payment Links and switch the popup between legacy providers and the service.

**Acceptance criteria:**
- [x] Worker verifies webhook and Payment Link signatures in constant time.
- [x] Worker confirms captured INR payments and issues/revokes hashed license keys.
- [x] Worker rejects replay, invalid signature, non-INR, and wrong-amount payments.
- [x] `popup.js` calls `POST {LICENSE_SERVICE_URL}/license/verify` when `PAYMENTS_MODE` is `razorpay`.
- [x] Popup requests the optional Worker host permission before verification.
- [x] Upgrade buttons open the hosted Payment Link; embedded Checkout.js is not used.
- [ ] Live purchase, verification, and refund test pass in a clean Chrome profile.

**Verification:**
- [x] `node --test server/license-worker/tests/core.test.mjs`
- [ ] Deploy the Worker, configure Razorpay test mode, and run the payment/refund matrix.

**Dependencies:** None
**Files likely touched:** `config.js`, `popup.js`, `background.js` (none), `server/license-worker/*`, `manifest.json`

---

## Task 10: ML broker, settings UI, and content integration

**Description:** Add the four smart capabilities behind a background broker with cloud, on-device, and heuristic runtimes.

**Acceptance criteria:**
- [x] `ml-core.js` implements tokenization, hashed embeddings, semantic ranking, workspace suggestion, and extractive summaries.
- [x] `background.js` handles settings, API keys, cache, cloud adapters, and heuristic fallbacks.
- [x] Popup exposes runtime, cloud provider, API key, consent, remember-key, and cache clearing.
- [x] Cloud mode requires consent plus an API key and requests the optional provider origin.
- [x] Popover supports semantic profile search with a local fallback.
- [x] Handoff dialog suggests a workspace and can add an ML summary with a local fallback.
- [x] The deterministic brief remains available when smart features are off.
- [ ] Chrome built-in AI availability is confirmed in the target Chrome build.

**Verification:**
- [x] `node --test tests/ml-core.test.mjs`
- [x] `node --test tests/background-broker.test.mjs`
- [x] `node --check background.js ml-core.js content.js popup.js` (run individually)
- [ ] Manual: run each runtime and its fallback in Chrome.

**Dependencies:** Task 7 for the dialog
**Files likely touched:** `ml-core.js`, `background.js`, `popup.html`, `popup.css`, `popup.js`, `content.js`, `content.css`, `manifest.json`

---

## Task 11: Docs, constraints, and website

**Description:** Align every published surface with the license service, optional permissions, and ML privacy model.

**Acceptance criteria:**
- [x] `CONSTRAINTS.md` allow-lists permissions and origin use.
- [x] `scripts/check.ps1` checks new files, the manifest allow-list, network ownership, secrets, and local fallback.
- [x] Spec, plan, and todo describe the post-V1 architecture.
- [x] README and website copy explain Razorpay, smart-feature privacy, and local fallback.
- [ ] Website privacy copy is reviewed by a human before publish.

**Verification:**
- [x] `powershell -ExecutionPolicy Bypass -File scripts/check.ps1`
- [x] Read the website end to end for stale "no backend / no network" claims.

**Dependencies:** Tasks 9-10
**Files likely touched:** `CONSTRAINTS.md`, `scripts/check.ps1`, `README.md`, `website/index.html`, `website/app.js`, spec/plan/todo

