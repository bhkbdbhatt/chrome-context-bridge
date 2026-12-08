# Client Workspaces + Handoff Brief

## Problem Statement
**How might we let agencies organize AI context by client and hand off a clean, reusable brief, without accounts, sync, or a backend?**

## Recommended Direction
Make **workspaces** a first-class object in the extension. A workspace represents one client (name, optional brand color, a set of profiles). The popup groups profiles by workspace; the in-page toolbar gains a workspace switcher so the right client's context is always one click away. The visible hero action is **Copy handoff brief**: the current conversation (`extractConversation` + `formatTranscript` in `content.js`) plus the active workspace's profile becomes a structured Markdown artifact — *client, persona, transcript, open questions* — pasteable into any AI or teammate chat.

This is deliberately one loop: **organize → use in-page → hand off.** It's useful solo on day one, and it establishes the schema that bundles, audit, and sync all reuse. Concretely, add a `workspaces` key to `config.js` `STORAGE_KEYS` (`{id, name, client, color, profileIds, schemaVersion, createdAt, updatedAt}`), a workspace selector in `popup.html`/`popup.js`, a grouped `renderPopoverContent` in `content.js`, and a handoff builder alongside `formatTranscript`. No new permissions: export/import later uses a Blob and a file input.

Gate it cleanly: **Free = 1 workspace (current 3-profile limit), Pro = unlimited workspaces + handoff brief.** That keeps ₹1 as the on-ramp and reserves the Team tier for bundles/sync/audit.

## Key Assumptions to Validate
- [ ] **Agencies actually juggle ≥3 clients in one browser** — talk to 5 agency users; inspect their current tab/bookmark habits before building.
- [ ] **A handoff brief beats "copy transcript"** — time-on-task with 3 users; count how much they edit the output.
- [ ] **File-based pack sharing is acceptable pre-sync** — ask a lead to send a pack to a teammate and observe the friction.
- [ ] **"Workspace per client" is the right mental model** (vs per-project or per-persona) — usability test; see what they create unprompted.
- [ ] **Teams will pay above ₹1 for sync/audit** — pricing-card or waitlist conversion before investing in C.
- [ ] **DOM extraction survives site changes** — smoke-test all three sites each release; this flagship inherits Bridge Chat's brittleness.

## MVP Scope
**In:** workspace CRUD; assign/move profiles to a workspace; workspace switcher in the in-page popover; "Copy handoff brief" (Pro); free tier capped at one workspace; migration that puts existing profiles in a "Default" workspace.
**Out (sequenced):** `.cbpack` export/import → variables/tags/search → audit log → team seats → live sync.

## Not Doing (and Why)
- **Real-time team sync** — needs a backend; prove the data model first.
- **Accounts, roles, approvals** — company-sized bet, not a Pro feature.
- **Team License Seats now** — provider seat enforcement is fragile; belongs with the Team tier.
- **Local Audit Trail now** — nothing to audit until workspaces exist; demand still unvalidated.
- **Variables/tags/search in v1** — table stakes, but they'd bloat the first loop; ship right after.
- **AI-generated summaries in the brief** — requires a backend or user API keys; a structured transcript is enough to test the handoff assumption.
- **Repricing ₹1** — keep it as the individual on-ramp while the Team tier takes shape.

## Open Questions
- Free tier: one workspace with 3 profiles total, or 3 profiles *per* workspace?
- Is the workspace unit **client**, **project**, or **persona** — or should users name it themselves?
- Handoff output: clipboard only, or also download as `.md`?
- Does the brief include the full transcript by default, with an option to trim?
- Do profiles belong to exactly one workspace, or can they be shared across clients?
