# Constraints

Last reviewed: 2026-12-10

This is a Chrome MV3 extension with no build step. The checks below are
deliberately small: `node --check`, a manifest parse, seeded Node harnesses, and
a few greps that protect the product's non-negotiables. Run them before every
commit.

## Floor (always enforced, no setup required)

- No test-key or local unlock path. `PRO-TEST-2026` and `TEST_LICENSE_KEY` must not return.
- License keys are issued by the checkout provider or the Razorpay license
  service only after a real purchase.
- Manifest permissions are allow-listed below. Adding a permission requires an
  explicit product decision and an update to this file.
- `content.js` never writes `profiles` or `workspaces`; only `popup.js` writes them.
- `content.js` never calls a payment provider, the license service, or a cloud AI
  endpoint directly. All of that traffic goes through `background.js`.
- User-entered text (workspace names, profile titles, context) renders with
  `textContent`, never `innerHTML`.
- Cloud smart features require an explicit consent flag plus a user-supplied API
  key. Every smart feature has a local heuristic fallback that works offline.
- Razorpay `key_secret` and webhook secrets never appear in any extension file;
  they live only in Worker secrets.
- No new dependencies, bundler, framework, or build step.
- ₹1 INR one-time pricing copy stays intact until a separately reviewed price
  change lands.
- This file is not weakened to make a change pass.

## Allowed manifest surface

| Area | Allowed |
|---|---|
| `permissions` | `storage` only |
| `host_permissions` | ChatGPT, Claude, Gemini, Gumroad API, Lemon Squeezy API |
| `optional_host_permissions` | Gemini API, OpenAI API, `https://*.workers.dev/*` license service |
| `background` | `background.js` service worker |
| `content_scripts` | `config.js`, `ml-core.js`, `content.js`, `content.css` |

Optional origins are requested from the popup at the moment the user enables a
cloud runtime or verifies a Razorpay license. They must not become required host
permissions without a new decision.

## Enforced checks

| Dimension | Rule | Checked by | Runs at |
|---|---|---|---|
| JS syntax | All JS parses, including the service worker, ML core, and Worker | `node --check` for `config.js`, `popup.js`, `content.js`, `ml-core.js`, `background.js`, `website/app.js`, `server/license-worker/src/*.js` | every change |
| Manifest | Manifest parses and stays inside the allow-list above | `scripts/check.ps1` | every change |
| License gate | No test-key bypass strings anywhere in shipped files | `scripts/check.ps1` | every change |
| Write ownership | `content.js` contains no profiles/workspaces writes | `scripts/check.ps1` | every change |
| Network ownership | `content.js` has no `fetch` calls or provider URLs | `scripts/check.ps1` | every change |
| Product limits | Free cap is 1 workspace / 3 profiles; price is INR 1 | `scripts/check.ps1` | every change |
| Local fallback | `ml-core.js` and the heuristic runtime remain shipped | `scripts/check.ps1` | every change |
| Worker secrets | Razorpay secrets are absent from extension files | `scripts/check.ps1` | every change |
| Unit tests | ML core and Worker core tests pass | `node --test` | every change |

Run all automated checks:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check.ps1
```

## Manual review

| Dimension | Rule | How |
|---|---|---|
| User text | No user text is assigned through `innerHTML` | Review the `innerHTML` lines printed by `scripts/check.ps1`; only empty clears and static markup are allowed |
| Accessibility | Chips use `aria-pressed`; selects and dialogs are keyboard accessible | Check with keyboard only during the task's manual matrix |
| Consent | Cloud mode cannot be saved without the consent checkbox and an API key | Enable, save, and verify the fallback path in the popup |
| Local-first default | Fresh install stays on `heuristic` and makes no network calls | Load unpacked with no settings change and inspect the Network panel |
| Razorpay | A live payment unlocks Pro only after `/license/verify` returns valid | Complete one real ₹1 purchase and verify in a clean profile |

## Measured, not yet enforced

| Metric | Today | Direction |
|---|---|---|
| Tasks complete with static/logic verification (of 11) | 11 | must not regress |
| Unit tests (ML core + broker + workspace/handoff + Worker core) | 52 passing | must not regress |
| Real-browser migration test | 0 of 1 | must pass before release |
| Live Razorpay purchase test | 0 of 1 | must pass before removing legacy checkout |
| Manual ML runtime matrix (off/heuristic/ondevice/cloud) | 0 of 4 | must pass before release |

## Exceptions

| ID | Rule | Path | Reason | Owner | Expires |
|---|---|---|---|---|---|
| — | — | — | — | — | — |
