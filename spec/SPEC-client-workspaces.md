# Spec: Client Workspaces + Handoff Brief — V1

Status: proposed
Source: `docs/ideas/client-workspaces.md`
Date: 2026-12-08

## Objective

Give agency operators a way to organize reusable AI context **per client** and hand a conversation off as a clean, structured brief — without accounts or sync. The only backend is a stateless license service that verifies Razorpay payments and issues keys; smart features can call a cloud model only with the user's own API key and explicit consent.

- **User:** a solo agency operator (or the lead of a small team) who uses ChatGPT, Claude, and/or Gemini across multiple clients in one browser.
- **Problem:** today every profile lives in one flat list. There is no way to say "these prompts belong to Acme." Bridge Chat copies a raw transcript with no client context.
- **V1 outcome:** workspaces become first-class; profiles belong to exactly one workspace; the in-page toolbar groups profiles by workspace; Pro users copy a **handoff brief** that combines the active profile, the transcript, and a continuation instruction.
- **Strategic outcome:** the workspace schema is the seam a future paid Team tier (bundles, sync, audit) will reuse. V1 stays local-first and keeps ₹1 Pro as the on-ramp.

Success looks like: a user can create a second workspace, file profiles under it, insert the right client's context from the page, and copy a brief a teammate can paste into another AI — with every pre-existing profile preserved.

## Assumptions (confirmed or inferred)

Confirmed by the user:
1. Profile → workspace linkage is `profile.workspaceId` (single source of truth; no `workspace.profileIds`).
2. Pro Bridge Chat opens a **handoff dialog** with sensible defaults; "Copy transcript only" is retained as a secondary action.
3. Deleting a non-empty workspace is **move-then-delete**: the user picks a destination, profiles are reassigned, then the workspace is removed.

Inferred (flag now if wrong; otherwise these are baked into the spec):
4. The default migrated workspace is named **"My workspace"** with the accent color `#5ee6b0`.
5. Free tier = **1 workspace + 3 profiles total** (current profile cap preserved). Pro = unlimited workspaces, unlimited profiles, handoff brief.
6. Workspace names are free-form, trimmed, **max 40 chars**; colors come from a **fixed palette**, not free-form hex.
7. `manifest.json` stays on the `storage` permission and an allow-listed set of origins. Cloud AI origins and the license service are **optional** host permissions, requested from the popup when the user opts in.
8. `content.js` remains **read-only** for profiles/workspaces; `popup.js` owns all writes and migration. `content.js` never calls providers directly; `background.js` brokers smart features and license traffic.
9. There is **no automated test framework** and no build step; verification is static checks plus a manual matrix.
10. Existing single-workspace users see **no behavioral change** to injection or Bridge Chat besides the grouped popover and handoff dialog.

## Tech Stack

- Chrome Extension **Manifest V3**
- Vanilla HTML/CSS/JavaScript (no framework, no bundler, no build step)
- `chrome.storage.local` for all state
- License verification via `config.js` + `popup.js`; Razorpay keys come from a Cloudflare Worker + KV license service
- Smart features via `background.js` with three runtimes: local heuristics, Chrome built-in AI, and a user-key cloud provider
- No accounts, no sync, no analytics

## Commands

```powershell
# Syntax-check every JS file (no build step exists)
node --check config.js
node --check popup.js
node --check content.js
node --check website/app.js

# Validate the manifest parses
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8')); console.log('manifest valid')"

# Guard against regressions in product copy/keys
Select-String -Path config.js,popup.js,popup.html,content.js,popup.css,README.md,manifest.json -Pattern 'PRO-TEST-2026|TEST_LICENSE_KEY'
```

Manual load and test:

```text
chrome://extensions → Developer mode → Load unpacked → D:\chrome-context-bridge
```

Toggle Pro locally while testing (no license needed):

```js
// Extension popup DevTools console
await chrome.storage.local.set({ isPro: true });
await chrome.storage.local.set({ isPro: false });
```

## Project Structure

```text
config.js              Shared price, checkout, storage keys, provider IDs, limits
popup.html             Popup markup (profile form, list, license panel)
popup.css              Popup styles
popup.js               Profile CRUD, workspace CRUD, migration, license verification
content.js             In-page toolbar, popover, context injection, Bridge/handoff
content.css            In-page styles (cb-ai-* prefixes)
manifest.json          MV3 wiring (no changes in V1)
spec/                  This spec
docs/ideas/            Refined idea one-pagers
website/               Static landing page (copy updates only)
```

## Code Style

Match the existing vanilla IIFE style: `"use strict"`, 2-space indent, double quotes, `const`/`let`, `async`/`await`, DOM built with `createElement` + `textContent`, in-page classes prefixed `cb-ai-`.

```js
function createWorkspaceChip(workspace, isActive) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "workspace-chip" + (isActive ? " is-active" : "");
  chip.dataset.workspaceId = workspace.id;
  chip.setAttribute("aria-pressed", isActive ? "true" : "false");
  chip.textContent = workspace.name;
  return chip;
}
```

Rules: never put user-entered text through `innerHTML`; validate/trim names; keep storage shapes flat; do not add a build tool or dependency.

## Technical Design

### 1. Data model (schema v2)

Storage keys added to `config.js` `STORAGE_KEYS`:

```js
WORKSPACES: "workspaces",
SCHEMA_VERSION: "schemaVersion"
```

Plus `MAX_FREE_WORKSPACES: 1`.

`chrome.storage.local` shape:

```js
{
  schemaVersion: 2,

  workspaces: [{
    id: "ws_<uuid>",
    name: "Acme Corp",        // trimmed, 1..40 chars
    color: "#5ee6b0",         // from fixed palette
    createdAt: 1700000000000,
    updatedAt: 1700000000000
  }],

  profiles: [{
    id: "pf_<uuid>",
    workspaceId: "ws_<uuid>", // exactly one; source of truth
    title: "...",             // <= 60 chars (existing)
    context: "...",           // <= 4000 chars (existing)
    createdAt: 1700000000000,
    updatedAt: 1700000000000
  }]
}
```

Deliberate decisions:
- `workspace.profileIds` is **not** stored; membership is derived by filtering profiles on `workspaceId`.
- No global `activeWorkspaceId` in storage. Popup filter state is ephemeral; the in-page handoff picks a profile at copy time.
- `generateId(prefix)` gains an optional prefix so IDs are `ws_…` / `pf_…`. Existing bare-UUID profiles remain valid.
- No `archived`/`deletedAt` yet (sync tombstone concern; deferred).

### 2. Migration — popup writes, content tolerates

`popup.js` `loadState()` calls `migrateIfNeeded(data)` before normalizing state:

- If `schemaVersion >= 2`, do nothing.
- Otherwise create a default workspace if none exists (id `ws_default`, name `"My workspace"`, color `#5ee6b0`, `createdAt` = earliest profile time).
- Reassign any profile whose `workspaceId` is absent or points at an unknown workspace to the fallback workspace.
- Persist `{ profiles, workspaces, schemaVersion: 2 }` in **one** `storageSet` call.
- On write failure, return the original data so the UI still renders; retry on the next popup open.
- Never delete data during migration.

`content.js` `loadData()` does **not** migrate. It:
- reads `workspaces`, synthesizing an in-memory default when absent;
- coerces missing/invalid `workspaceId` to the default at read time;
- never writes profiles/workspaces, avoiding cross-surface write races (`chrome.storage.local` has no transactions).

`listenForStorageChanges()` in `content.js` must also react to `STORAGE_KEYS.WORKSPACES` and re-render the popover if open.

### 3. Lifecycle semantics

| Action | Behavior |
|---|---|
| Create profile | Assigned to the workspace chosen in the form; `workspaceId` required |
| Edit profile | `workspaceId` unchanged unless the form's workspace select changes |
| Move profile | Update `workspaceId` + `updatedAt` only |
| Delete profile | Remove from `profiles`; workspace remains, even if empty |
| Rename workspace | Update `name` + `updatedAt` |
| Delete empty workspace | Confirm, then remove |
| Delete non-empty workspace | Choose destination → reassign all profiles → delete |
| Delete last workspace | Blocked; rename only |
| Empty workspace | Valid; renders an empty state, not auto-pruned |

### 4. Gating

- Free: 1 workspace, 3 profiles total.
- Pro: unlimited workspaces, unlimited profiles, handoff brief.
- A free user attempting a second workspace sees the existing upgrade banner with workspace-specific copy.
- Gating lives in `popup.js` (the only writer). `content.js` needs no limit logic in V1 because imports (which could exceed limits) are deferred.
- Known gap: no re-verification of refunded keys; unchanged and out of scope.

### 5. Popup UI (`popup.html` / `popup.js`)

- Filter chip row above *Saved profiles*: `All` · each workspace · `+ New workspace`.
- Profile form gains a labeled **Workspace** `<select>`, defaulting to the active filter (or the first workspace).
- When `All` is active, each profile card shows a workspace badge.
- Empty states are workspace-aware (*"No profiles in Acme yet."*).
- Rename/delete behind a small row-level menu; one modal reusing existing styles.
- Color selection is a fixed palette of ~6 accessible swatches, rendered as buttons with `aria-pressed`.
- Chips use `aria-pressed`; the workspace select and modal are keyboard accessible.

### 6. In-page UI (`content.js`)

- `renderPopoverContent()` groups profiles under workspace headers, sorted by `updatedAt`.
- Single workspace → render flat with no headers (no extra chrome for the common case).
- More than ~3 workspaces → compact `<select>` filter at the top of the popover.
- `handleProfileSelect()` is unchanged (insert by profile id).
- `handleBridgeButtonClick()` for Pro opens the handoff dialog; for free it keeps opening the existing paywall modal.

### 7. Handoff brief (`content.js`)

Pro Bridge Chat opens a dialog (same modal pattern as `showProModal`):

- Workspace select → profile select → **Include transcript** toggle → **Add a summary** toggle.
- Defaults: last profile inserted **in this tab** (ephemeral state), else the first profile; transcript on. Local summaries are on by default; cloud summaries are opt-in per handoff so opening the dialog never sends a transcript to a provider by itself.
- The summary request goes through `background.js`. If cloud/on-device is unavailable, the local extractive summary is used instead; the toggle still works offline.
- A workspace suggestion appears when the background broker has enough confidence; it is advisory and never changes the selection automatically.
- Live character count; warn (non-blocking) above ~60,000 characters.
- Primary: **Copy brief**. Secondary: **Copy transcript only** (current behavior).
- Esc closes; focus starts on the primary action; toast on copy success/failure via existing `copyToClipboard` + `showToast`.

Deterministic template; the optional `## Summary` section is filled by the ML broker or its local fallback:

```md
# Handoff: {workspace name}

Prepared with ContextBridge AI on {date}
Source: {ChatGPT | Claude | Gemini}

## Working context — {profile title}
{profile context}

## Summary
{optional ML summary with a local extractive fallback}

## Conversation so far
{formatted messages, reusing formatTranscript logic}

## Continue
Pick up from the last message above. Ask me for anything missing before proposing changes.

## Open questions
- [ ] 
```

The *Open questions* section is a human-editable placeholder, not generated content.

### 8. Sync-readiness

- Stable IDs from `crypto.randomUUID()` with `ws_`/`pf_` prefixes.
- `createdAt`/`updatedAt` on every record → last-writer-wins later.
- Top-level `schemaVersion`.
- No derived data stored (no `profileIds`), so merges cannot contradict themselves.
- Per-device/UI state stays out of shared objects.
- A future bundle/export is a slice of the same shapes: `{ schemaVersion, exportedAt, workspace, profiles }`.

### 9. Consistency and concurrency

- Only `popup.js` writes; `content.js` reads. This prevents clobbering the `profiles` array from two surfaces.
- Multiple popup windows: last write wins; acceptable for V1.
- Migration is a single multi-key `set`, so there is no partially migrated state.
- Orphan repair runs on every popup load, so a workspace deleted mid-edit cannot strand a profile.

### 10. Edge cases to handle

- First install with empty storage (create default workspace lazily).
- Legacy profiles with no `workspaceId` (migration).
- Orphaned `workspaceId` (fallback repair).
- Workspace with zero profiles (empty state).
- Duplicate workspace names (allow, warn).
- Empty / over-long workspace names (reject / cap at 40).
- Deleting the workspace of the profile currently being edited (reset the form).
- `chrome.storage.local` quota (~10 MB without `unlimitedStorage`).
- User text must always use `textContent` (workspace names in the popover included).
- DOM extraction failures on any supported site (handoff inherits Bridge Chat brittleness; see testing matrix).

## Testing Strategy

No test framework exists and none is introduced in V1. Verification is layered:

### Static (must pass every change)

- `node --check` on `config.js`, `popup.js`, `content.js`, `website/app.js`.
- `manifest.json` JSON parse.
- Grep for forbidden strings (`PRO-TEST-2026`, `TEST_LICENSE_KEY`).
- Grep/read to confirm no user-entered text is assigned via `innerHTML`.

### Migration test (manual, seeded)

In the popup DevTools console, seed legacy data, reopen the popup, then inspect:

```js
await chrome.storage.local.set({
  profiles: [
    { id: "legacy-1", title: "Old A", context: "ctx a", createdAt: 1, updatedAt: 2 },
    { id: "legacy-2", title: "Old B", context: "ctx b", createdAt: 3, updatedAt: 4 }
  ],
  workspaces: undefined,
  schemaVersion: undefined
});
// reopen popup, then:
await chrome.storage.local.get(["profiles", "workspaces", "schemaVersion"]);
```

Expected: two profiles intact with `workspaceId`, one `"My workspace"`, `schemaVersion: 2`; reopening again does not duplicate the workspace.

### Manual matrix

| Area | Check |
|---|---|
| Free gating | 2nd workspace blocked with upgrade banner; 4th profile blocked as today |
| Pro gating | 2nd workspace created; unlimited profiles |
| Popup filtering | All / single workspace; badges under All; empty state per workspace |
| Move profile | Profile moves and persists after popup reopen |
| Delete workspace | Non-empty requires destination; profiles reassigned; empty deletes |
| Popover | Grouped headers; flat with one workspace; live update via `onChanged` |
| Insertion | Profile still injects into ChatGPT, Claude, Gemini (or clipboard fallback) |
| Handoff | Defaults correct; brief sections present; transcript-only still works; char warning |
| Paywall | Free Bridge click still shows the ₹1 modal |
| Persistence | Reload page/tab; Pro state and workspace assignment survive |

## Boundaries

- **Always**
  - Keep profiles and workspaces local; network calls are limited to license verification and opt-in smart features.
  - Route license and cloud traffic through `background.js`; `content.js` never calls providers.
  - Preserve existing profiles through migration; never delete during migration.
  - Use `textContent` for user data; validate names and workspace references.
  - Keep `config.js` the single source for price, storage keys, limits, and ML defaults.
  - Keep the local heuristic runtime as the default and as the fallback for every smart feature.
  - Run the static checks before declaring work done.
- **Ask first**
  - Any schema change beyond v2, or adding tombstones/archive.
  - Adding a required permission or a new origin beyond the allow-list in `CONSTRAINTS.md`.
  - Adding accounts, sync, or storing chat content on a server.
  - Changing the ₹1 price or the free-tier limits.
- **Never**
  - Reintroduce a test-key or offline Pro bypass.
  - Cascade-delete profiles when a workspace is deleted.
  - Put user-entered workspace names through `innerHTML`.
  - Ship a Razorpay `key_secret`, webhook secret, or API key in any extension file.
  - Commit storage dumps or real license keys.

## Success Criteria

1. With legacy data, opening the popup migrates every profile into one `"My workspace"` with `schemaVersion: 2`; no profile content changes and nothing is deleted.
2. Migration is idempotent: opening the popup again creates no duplicate workspaces.
3. A Pro user can create, rename, and delete workspaces; a free user is blocked at 1 with the upgrade banner.
4. Moving a profile between workspaces persists across popup close/reopen.
5. Deleting a non-empty workspace requires a destination and reassigns all its profiles; the last workspace cannot be deleted.
6. The in-page popover groups profiles by workspace and updates live on storage changes; a single workspace renders flat.
7. Context insertion works unchanged on all three supported sites.
8. Pro Bridge Chat opens the handoff dialog; the copied brief contains workspace, profile context, an optional summary, transcript, and continuation sections; transcript-only remains available.
9. Free Bridge Chat still shows the ₹1 paywall modal.
10. Manifest permissions stay within the `CONSTRAINTS.md` allow-list; `node --check`, `node --test`, manifest parse, and forbidden-string grep all pass.
11. A fresh install makes no network calls until the user verifies a license or opts into a cloud runtime.
12. Every smart feature still works with the runtime set to `heuristic` or when a cloud/on-device model is unavailable.

## Out of Scope (Deferred)

- **Workspace bundles** (`.cbpack` export/import) — next slice; tests file-based team sharing.
- **Prompt Library v2** (variables, tags, search, duplicate) — table stakes, after the core loop.
- **Local audit trail** — nothing to audit until workspaces exist; demand unvalidated.
- **Team license seats** — provider seat enforcement is fragile; belongs to a Team tier.
- **Live sync / orgs / roles** — requires a backend and a higher price.
- **Server-side AI without a user key** — would make the project pay for inference and store user text; deferred.
- **Email delivery of license keys** — the success page shows the key once; support handles recovery.
- **Archive/tombstone soft-delete** — only needed when sync arrives.
- **Multi-workspace profile membership** — V1 keeps exactly one workspace per profile.
- **Re-verification of refunded Pro keys** — pre-existing gap, not addressed here.

## Open Questions

1. Should the default workspace be named `"My workspace"`, or `"Personal"` / `"Default"`? (Spec assumes `"My workspace"`.)
2. Is a 60,000-character transcript warning the right threshold, or should the brief hard-cap?
3. Should the handoff dialog remember the last profile choice across tabs (persisted preference) or stay strictly per-tab ephemeral? (Spec assumes per-tab.)

## Addendum: Razorpay + smart features (2026-12-10)

### Payments

- `PAYMENTS_MODE` in `config.js` switches between the legacy Gumroad/Lemon Squeezy path and Razorpay.
- Razorpay uses a **hosted Payment Link opened in a new tab**; embedded Checkout.js is not viable under the MV3 CSP.
- The extension contains only the public `key_id`-less Payment Link URL and `LICENSE_SERVICE_URL`. The `key_secret` and webhook secret live only in Worker secrets.
- A Cloudflare Worker + KV verifies the Payment Link signature, confirms the payment with the Razorpay API, and issues/revokes a license key. The extension verifies the pasted key with `POST /license/verify`.
- The legacy providers stay in the code until one real Razorpay purchase, verification, and refund test pass.

### Smart features

- Four capabilities: AI handoff summary, semantic profile search, workspace suggestion, and the local extractive brief.
- `background.js` is the single broker. It exposes `ml:getCapabilities`, `ml:saveSettings`, `ml:clearCache`, `ml:summarize`, `ml:search`, and `ml:suggestWorkspace`.
- Runtimes: `heuristic` (default, no network), `ondevice` (Chrome built-in AI when available), and `cloud` (user key + explicit consent).
- Cloud calls go only to `generativelanguage.googleapis.com` or `api.openai.com`, after the popup requests the optional host permission.
- Cached summaries and embeddings live in `chrome.storage.local` and can be cleared from the popup.
- Every runtime falls back to `ml-core.js` heuristics, so a missing key, unavailable model, or offline state never blocks a feature.

### Privacy

- Profiles, workspaces, and transcripts stay in the browser.
- The license service stores payment metadata and hashed license keys only.
- Cloud mode sends the selected profile text and transcript to the user's chosen provider; the consent checkbox states this before saving.

