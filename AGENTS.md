# ContextBridge AI — agent notes

MV3 Chrome extension (vanilla HTML/CSS/JS, no build step) + a Cloudflare
license Worker. Read `CONSTRAINTS.md` before writing code. Do not weaken it
to make a change pass.

## Verify — trust `scripts/check.ps1`, not `package.json`

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check.ps1   # authoritative, run before every commit
node --test tests/ml-core.test.mjs                            # single suite
node --test tests/background-broker.test.mjs
node --test tests/workspace-handoff.test.mjs
node --test server/license-worker/tests/core.test.mjs
```

- `check.ps1` does: `node --check` on all shipped JS (incl. Worker), manifest
  allow-list parse, greps for test-key/secret leaks, `content.js` write/network
  ownership, product-limit literals in `config.js`, and all 4 test suites
  (52 tests). It also prints `innerHTML` lines for manual review — only `""`
  clears and static markup are allowed there.
- `package.json` scripts are **stale**: `npm test` omits
  `tests/workspace-handoff.test.mjs`; `lint` (`tsc --noEmit || true`) swallows
  failures and `typescript` isn't even a dependency; `build` is an echo.
  `scripts/record-demo.mjs` and `server.ts` keep the Express/Playwright/tsx
  deps — the extension itself must take no new deps, bundler, or framework.
- `popup.js`/`content.js` are export-less IIFEs; their tests run the real
  source in a VM with a fake DOM + fake `chrome.storage`
  (`tests/workspace-handoff.test.mjs`). No real-browser test exists yet.

## Architecture boundaries (load-bearing)

- `config.js` is the single source of truth (price, checkout URLs, storage
  keys, ML defaults); it freezes `ContextBridgeConfig`. Load order matters
  everywhere: `popup.html` loads it before `popup.js`, `manifest.json`
  content scripts are `[config.js, ml-core.js, content.js]`, and
  `background.js` does `importScripts("config.js", "ml-core.js")`.
- **Only `popup.js` writes `profiles`/`workspaces`** (schema v2, one multi-key
  set; legacy profiles migrate into "My workspace" on first popup open,
  idempotently). `content.js` only reads them tolerantly and synthesizes a
  default workspace for legacy data — never writes.
- **Only `background.js` talks to the network for AI/payments.** `content.js`
  and `popup.js` go through `chrome.runtime.sendMessage`; `content.js` must
  contain no `fetch(` or provider/license URLs (`check.ps1` greps this).
  The popup requests optional host origins at the moment the user enables a
  cloud runtime or verifies a Razorpay license — never make them required.
- `ml-core.js` is pure JS: no Chrome APIs, no DOM, no network, deterministic.
  It ships in the service worker and runs in Node tests. The local heuristic
  fallback must always work offline; cloud mode needs consent + user API key.
- User-entered text (workspace names, titles, context) renders with
  `textContent`, never `innerHTML`.
- Manifest allow-list (`CONSTRAINTS.md`): `permissions` = `storage` only;
  hosts = ChatGPT/Claude/Gemini + Gumroad/Lemon Squeezy APIs; optional =
  Gemini/OpenAI APIs + `*.workers.dev`. Adding a permission needs a product
  decision and a `CONSTRAINTS.md` update.

## Payments / licensing gotchas

- `config.js`: `PAYMENTS_MODE: "legacy"`, `PRICE` = ₹1 INR one-time,
  `MAX_FREE_PROFILES: 3`, `MAX_FREE_WORKSPACES: 1`. `check.ps1` regex-greps
  these literals in `config.js` (e.g. `MAX_FREE_PROFILES:\s*3`) — keep the
  exact form. Free = 1 workspace / 3 profiles.
- Do **not** flip to `PAYMENTS_MODE: "razorpay"` until a live ₹1 purchase +
  refund test passes (see "Measured, not yet enforced" in `CONSTRAINTS.md`).
- There is intentionally **no test/local unlock key** — keys come only from a
  real purchase. `RAZORPAY_KEY_SECRET` / webhook secrets / `LICENSE_ENCRYPTION_KEY`
  live only as Worker secrets (`wrangler secret put`), never in extension files.
- Embedded Razorpay Checkout.js is blocked by MV3 CSP: the flow is hosted
  Payment Link (new tab) → Worker verifies → key shown once → popup calls
  `POST /license/verify`. `server/license-worker/` is the only backend
  (Worker + KV; `src/core.js` is the pure, unit-tested part). Deploy per its
  README — its `wrangler.toml` KV IDs are still `REPLACE_WITH_…` placeholders.

## Running / manual checks

- No build: `chrome://extensions/` → Developer mode → Load unpacked → repo
  root (`manifest.json` is at the root). Reload the extension after changes,
  especially to `background.js`.
- Fresh install defaults to the `heuristic` runtime and must make **no**
  network calls until license verification or explicit cloud opt-in.
- `content.js` site selectors (top-of-file `SELECTORS` map) are best-effort;
  ChatGPT/Claude/Gemini DOM changes break injection/extraction there.
- Real-browser migration, live Razorpay purchase, and the manual ML runtime
  matrix are **not yet passing** per `CONSTRAINTS.md` — don't claim
  release-ready, and don't remove the legacy checkout path.

## Secondary pieces (not the extension)

- `server.ts` (Express, port 3000): serves `website/` at `/`, the whole repo
  root at `/extension`, and `/api/status`. Run via `npm run dev` (`tsx`).
- `npm run record` (`scripts/record-demo.mjs`): Playwright demo video; needs
  the server running on `localhost:3000` plus `ffmpeg`/`ffprobe` on PATH.
  Outputs to `recordings/`. Not part of `check.ps1`.
- `website/` is a static landing page — open `website/index.html` directly.
- Feature context: `spec/SPEC-client-workspaces.md`, `tasks/plan.md`,
  `tasks/todo.md`. Ignore root `session-*.md` (old transcripts), `ps.png`,
  and `metadata.json` — nothing references them.
