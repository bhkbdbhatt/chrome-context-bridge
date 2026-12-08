# Constraints

Last reviewed: 2026-12-08

This is a Chrome MV3 extension with no build step and no test framework. The
checks below are deliberately small: `node --check`, a manifest parse, and a
few greps that protect the product's non-negotiables. Run them before every
commit.

## Floor (always enforced, no setup required)

- No test-key or local unlock path. `PRO-TEST-2026` and `TEST_LICENSE_KEY` must not return.
- License keys are issued by the checkout provider only after a real ₹1 purchase.
- No new manifest permissions without an explicit product decision. `permissions` stays `["storage"]`.
- `content.js` never writes `profiles` or `workspaces`; only `popup.js` writes them.
- User-entered text (workspace names, profile titles, context) renders with `textContent`, never `innerHTML`.
- No new dependencies, bundler, framework, or build step.
- ₹1 INR one-time pricing copy stays intact.
- This file is not weakened to make a change pass.

## Enforced checks

| Dimension | Rule | Checked by | Runs at |
|---|---|---|---|
| JS syntax | All JS parses | `node --check` for `config.js`, `popup.js`, `content.js`, `website/app.js` | every change |
| Manifest | `manifest.json` parses and keeps only the `storage` permission | `scripts/check.ps1` | every change |
| License gate | No test-key bypass strings anywhere in shipped files | `scripts/check.ps1` | every change |
| Write ownership | `content.js` contains no profiles/workspaces writes | `scripts/check.ps1` | every change |
| Product limits | Free cap is 1 workspace / 3 profiles; price is INR 1 | `scripts/check.ps1` | every change |

Run all automated checks:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check.ps1
```

## Manual review

| Dimension | Rule | How |
|---|---|---|
| User text | No user text is assigned through `innerHTML` | Review the `innerHTML` lines printed by `scripts/check.ps1`; only empty clears and static markup are allowed |
| Accessibility | Chips use `aria-pressed`; selects and dialogs are keyboard accessible | Check with keyboard only during the task's manual matrix |
| Local-first | No network calls outside license verification | Review new `fetch` calls |

## Measured, not yet enforced

| Metric | Today | Direction |
|---|---|---|
| Tasks complete with static/logic verification (of 8) | 7 | must not regress |
| Real-browser migration test | 0 of 1 | must pass before release |

## Exceptions

| ID | Rule | Path | Reason | Owner | Expires |
|---|---|---|---|---|---|
| — | — | — | — | — | — |
