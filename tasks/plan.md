# Implementation Plan: Client Workspaces + Handoff Brief — V1

Source spec: `spec/SPEC-client-workspaces.md`
Detailed task list: `tasks/todo.md`

## Overview

Add workspaces as a first-class, client-scoped container for context profiles, then make Pro Bridge Chat produce a structured handoff brief. The work lands in five phases: (1) schema + non-destructive migration, (2) workspace management in the popup, (3) grouped profiles in the in-page popover, (4) the handoff dialog and brief builder, (5) docs and a full verification pass. No build step. The post-V1 addendum adds a Razorpay license service and opt-in smart features.

## Architecture Decisions

- **`profile.workspaceId` is the only link.** No stored `workspace.profileIds`; membership is derived. This avoids two sources of truth and makes merges safe later.
- **Popup writes, content reads.** `popup.js` owns all mutations and the one-shot migration. `content.js` stays read-only to avoid `chrome.storage.local` write races.
- **Migration is a single multi-key set and never deletes.** On failure the UI still renders legacy data; it retries on next popup open.
- **No global active workspace.** Popup filter is ephemeral; handoff chooses a profile at copy time. Prevents cross-tab client contamination.
- **Pro Bridge Chat opens a dialog.** Defaults are pre-filled, with "Copy transcript only" retained so the existing one-click behavior is still reachable.
- **Move-then-delete for non-empty workspaces.** No cascade deletes; the last workspace cannot be deleted.
- **Manifest changes are allow-listed.** `storage` stays the only permission; cloud AI and the license service use optional host permissions requested at opt-in. Colors are a fixed palette; all user text renders via `textContent`.
- **Background brokers network work.** `content.js` and `popup.js` call `background.js` for smart features; only the broker talks to cloud providers. The license service is called from `popup.js` during verification.

## Dependency Graph

```text
Task 1: schema + migration + tolerant content reads
   ├── Task 2: popup workspace create + filter chips
   │      └── Task 3: profile form select + badge + move
   │             └── Task 4: rename/delete + lifecycle
   │
   └── Task 5: in-page popover grouping (parallel-safe with 2-4)
          └── Task 6: handoff dialog
                 └── Task 7: brief builder + copy
                        └── Task 8: docs + copy
                               └── Final verification
```

Task 5 can run in parallel with Tasks 2-4 because it depends only on the schema from Task 1 and is read-only.

## Task List

### Phase 1: Foundation
- [x] Task 1: Schema v2, migration, prefixed IDs, tolerant content reads

### Checkpoint: Foundation
- [x] Legacy data migrates intact and idempotently
- [x] `node --check` passes; no writes from `content.js`

### Phase 2: Workspace core (popup)
- [x] Task 2: Workspace creation + filter chips + free/Pro gating
- [x] Task 3: Profile workspace select, move, card badges
- [x] Task 4: Rename/delete, move-then-delete, last-workspace guard

### Checkpoint: Workspace core
- [x] Create/move/rename/delete flows implemented for Free and Pro
- [ ] Reopen popup: all assignments persist, nothing deleted (manual browser check)

### Phase 3: In-page
- [x] Task 5: Grouped popover + workspace filter + live storage updates

### Checkpoint: In-page
- [ ] Profiles group correctly; insertion still works on all three sites

### Phase 4: Handoff
- [x] Task 6: Handoff dialog (selects, transcript toggle, defaults, a11y)
- [x] Task 7: Brief builder + copy brief / copy transcript only

### Checkpoint: Handoff
- [ ] End-to-end handoff works on ChatGPT, Claude, Gemini
- [ ] Free users still see the ₹1 paywall

### Phase 5: Polish and verify
- [ ] Task 8: README + website copy
- [ ] Final verification matrix

### Checkpoint: Complete
- [ ] All ten spec success criteria met
- [ ] Static checks pass; manual matrix recorded

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Migration corrupts or drops legacy profiles | High | Idempotent, non-destructive, single `set`, keep legacy data on write failure, seeded migration test |
| `content.js` and `popup.js` clobber each other's writes | High | Content stays read-only for `profiles`/`workspaces`; only popup writes |
| Site DOM extraction breaks the handoff | High | Do not modify extractors; smoke-test all three sites each task; transcript-only fallback |
| Free/Pro gating leaks (2nd workspace) | Medium | Enforce in the popup writer; test both `isPro` states; no gating logic in content |
| Scope creep (bundles, tags, audit) | Medium | Enforced by spec's Out of Scope list; park new ideas, don't fold in |
| Accessibility regressions in chips/dialog | Medium | `aria-pressed`, labeled selects, Esc handling, reuse existing modal/focus patterns |
| Storage quota growth | Low | Existing 4,000-char profile cap; note quota in review |

## Parallelization

- **Safe:** Task 5 alongside Tasks 2-4 (after Task 1); Task 8 alongside Task 6-7 once copy is final.
- **Sequential:** Task 1 must precede everything; Tasks 2→3→4 are ordered; 5→6→7 are ordered.

## Open Questions (defaults assumed, per approved spec)

1. Default workspace name: `"My workspace"`.
2. Handoff transcript warning threshold: 60,000 characters.
3. Handoff profile memory: per-tab ephemeral.

## Post-V1 Addendum: Razorpay + Smart Features (2026-12-10)

### Phase 6 - Razorpay license service

- Cloudflare Worker + KV in `server/license-worker` verifies Payment Link signatures, confirms payments with the Razorpay API, and issues/revokes keys.
- `PAYMENTS_MODE` switches the popup between legacy Gumroad/Lemon Squeezy verification and `POST /license/verify`.
- The extension opens a hosted Payment Link in a new tab; no embedded Checkout.js.
- Legacy providers remain until one live Razorpay purchase, verification, and refund test pass.

### Phase 7 - ML broker and UI

- `ml-core.js`: deterministic tokenization, hashed embeddings, ranking, workspace suggestion, and extractive summary. No Chrome APIs, no network.
- `background.js`: settings, API-key handling, built-in-AI detection, cloud adapters, cache, and heuristic fallbacks. Registered as the service worker.
- Popup: smart-feature panel for runtime, cloud provider, API key, consent, and cache clearing.
- Content: semantic search in the popover, workspace suggestion in the handoff dialog, and an optional summary section in the brief.

### Phase 8 - Docs and verification

- Update `CONSTRAINTS.md`, spec, plan, todo, README, and website copy for the license service, optional permissions, and ML privacy.
- Run `node --check`, `node --test`, and `scripts/check.ps1`.
- Manual matrix still required in Chrome, including a fresh-install no-network check and a live Razorpay purchase before removing legacy checkout.
