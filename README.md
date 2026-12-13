# ContextBridge AI

ContextBridge AI is a local-first Manifest V3 Chrome extension for saving reusable context profiles and using them inside ChatGPT, Claude, and Gemini. It also includes a **Bridge Chat** action that copies the current conversation as a clean transcript or a structured handoff brief so you can continue it in another AI. Bridge Chat is unlocked with a one-time **₹1 (INR)** Pro license — not USD.

## What it does

- **Context profiles:** Save reusable personas/system prompts (title + instructions) in the extension popup.
- **One-click injection:** Insert a saved profile into the active prompt input on supported AI sites.
- **Bridge Chat (Pro, ₹1 one-time):** Extract the visible conversation and copy a clean transcript or a structured handoff brief.
- **Smart features (Pro, opt-in):** Semantic profile search, workspace suggestions, and an AI handoff summary, with a local heuristic fallback.
- **Local-first by default:** Profiles, workspaces, settings, and Pro status stay in `chrome.storage.local`. There are no accounts or analytics. A small license service verifies Razorpay payments, and cloud AI runs only with your own key and explicit consent.

## Supported sites

- `https://chatgpt.com/*`
- `https://claude.ai/*`
- `https://gemini.google.com/*`

## Quick start (load unpacked)

1. Open `chrome://extensions/`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this project folder: `D:\chrome-context-bridge` (or the folder where you cloned/copied it).
5. Pin **ContextBridge AI** from the extensions menu.

## How to use

### Save a profile
1. Click the extension icon to open the popup.
2. Choose the workspace the profile belongs to.
3. Enter a profile title and context instructions.
4. Click **Save profile**.

Free plan: up to **3 profiles**. Pro: unlimited profiles plus Bridge Chat for a one-time **₹1** (INR) unlock.

### Workspaces and the handoff brief

A **workspace** files profiles under one client or project (for example, "Acme Corp"). Every profile belongs to exactly one workspace — membership is the profile's `workspaceId`, with no separate stored list.

- **Organize:** filter the popup list with the workspace chips (`All` shows a workspace badge on each card), move a profile by editing it and changing its workspace, rename a workspace, or delete one. Deleting a non-empty workspace first asks where its profiles should move — profiles are reassigned, never deleted. The last workspace cannot be deleted.
- **Limits:** Free includes **1 workspace** and 3 profiles total. Pro unlocks unlimited workspaces and profiles.
- **In-page:** the `+ Context` popover groups profiles under workspace headers (flat when there is only one workspace, with a filter select when there are more than three) and updates live when popup storage changes.
- **Handoff brief (Pro):** `⇄ Bridge Chat` opens a dialog to pick the workspace and profile (defaults to the last profile inserted in the tab). **Copy brief** produces Markdown with the workspace name, prepared date, source platform, working context, an optional summary (local heuristic fallback included), the transcript, a continuation instruction, and an empty Open Questions checklist. **Copy transcript only** keeps the original one-click Bridge Chat output.

Storage is schema v2, written by the popup in one multi-key set:

```js
{
  schemaVersion: 2,
  workspaces: [{ id: "ws_…", name: "Acme Corp", color: "#5ee6b0", createdAt, updatedAt }],
  profiles: [{ id: "pf_…", workspaceId: "ws_…", title, context, createdAt, updatedAt }]
}
```

Legacy (pre-v2) profiles migrate into one **"My workspace"** on first popup open; migration is non-destructive and idempotent, and the content script only ever reads this shape tolerantly — it never writes profiles or workspaces.

### Inject context into an AI chat
1. Open ChatGPT, Claude, or Gemini.
2. Click the in-page **+ Context** button added by the extension.
3. Choose a profile. It is inserted into the active prompt input (with a clipboard fallback if insertion fails).

### Bridge a conversation (Pro)
1. Click **Unlock Pro (₹1)** and pay through the configured checkout (Razorpay Payment Link when enabled).
2. After a Razorpay payment, the success page shows a license key once. Paste it into **Have a license key?** and verify.
3. On a supported AI chat page, click **⇄ Bridge Chat**.
4. Choose the workspace and profile, then copy the handoff brief or the transcript only.
5. Paste it into another AI to continue.

### Smart features (Pro, optional)
1. Open the popup footer and expand **Smart features**.
2. Choose a runtime:
   - **Local heuristics** — default, no network.
   - **On-device model** — Chrome built-in AI when available.
   - **Cloud model** — your own Gemini or OpenAI API key, with explicit consent.
3. Cloud mode asks for permission for that provider's origin. Local fallbacks run automatically if a model is missing or a request fails.
4. Use the popover search box or the handoff dialog's summary toggle to try each capability.

## Project structure

```text
.
├── manifest.json      # MV3 manifest, permissions, service worker, content scripts
├── config.js          # Shared pricing, payments, storage, ML defaults
├── popup.html         # Popup UI markup
├── popup.css          # Popup styles
├── popup.js           # Profile/workspace CRUD, limits, license verification, settings
├── background.js      # Service-worker broker for smart features and API keys
├── ml-core.js         # Pure local tokenization, embeddings, ranking, extractive summary
├── content.js         # In-page toolbar, injection, search, handoff dialog/extraction
├── content.css        # In-page UI styles (cb-ai-* prefixed)
├── icons/
│   └── icon.svg       # Extension icon
├── server/
│   └── license-worker/ # Cloudflare Worker + KV Razorpay license service
├── tests/
│   ├── ml-core.test.mjs
│   ├── background-broker.test.mjs
│   └── workspace-handoff.test.mjs  # popup migration/workspaces + content handoff (VM + fake DOM)
├── spec/
│   └── SPEC-client-workspaces.md   # Client workspaces + handoff brief spec
├── tasks/
│   ├── plan.md        # Phased implementation plan
│   └── todo.md        # Task list with acceptance criteria
├── scripts/
│   └── check.ps1      # Constraint checks (syntax, manifest allow-list, tests)
├── docs/
│   └── pricing/       # Razorpay fee/settlement model
└── website/           # Static promotional landing page
    ├── index.html
    ├── styles.css
    ├── app.js
    └── favicon.svg
```

## Permissions and privacy

Declared in `manifest.json`:

- `storage` — save profiles, workspaces, settings, and Pro status locally.
- Host permissions / content script matches: `chatgpt.com`, `claude.ai`, `gemini.google.com` — required to render the toolbar and read/insert chat content on those pages.
- Host permissions for `api.gumroad.com` and `api.lemonsqueezy.com` — used only when a user verifies a legacy license key.
- Optional host permissions for `generativelanguage.googleapis.com`, `api.openai.com`, and the `workers.dev` license service — requested only when you enable cloud smart features or verify a Razorpay license.

**Privacy model:**

- Profiles, workspaces, transcripts, and cached smart-feature output stay in extension storage.
- The license service stores payment metadata and a **hashed** license key. It never stores profiles, prompts, or chat transcripts.
- Cloud mode sends the selected profile text and transcript to your chosen provider. It requires an explicit consent checkbox and your own API key.
- On-device mode uses Chrome's built-in AI when available; otherwise it uses local heuristics.
- No analytics, accounts, sync, or server-side chat storage.

See `CONSTRAINTS.md` for the enforced permission and network allow-list.

## Configuration (before publishing)

### Payments
`config.js` is the single source of truth. Keep legacy checkout until a live Razorpay test passes:

```js
const config = {
  PAYMENTS_MODE: "legacy",              // "legacy" or "razorpay"
  CHECKOUT_URL: "https://your-store.gumroad.com/l/contextbridge-ai-pro",
  RAZORPAY_PAYMENT_LINK: "https://rzp.io/l/YOUR_RAZORPAY_PAYMENT_LINK",
  LICENSE_SERVICE_URL: "https://contextbridge-license.YOUR-SUBDOMAIN.workers.dev",
  LICENSE_PROVIDER: "gumroad",          // used while PAYMENTS_MODE is "legacy"
  PRICE: { label: "₹1", amount: 1, currency: "INR", period: "one-time" }
};
```

- **Legacy:** `popup.js` verifies Gumroad or Lemon Squeezy keys directly.
- **Razorpay:** the popup opens the hosted Payment Link in a new tab; the Worker verifies the payment and issues a key; the popup calls `POST /license/verify`.
- If you deploy the Worker on a custom domain instead of `workers.dev`, add that origin to `optional_host_permissions` in `manifest.json` and to the allow-list in `CONSTRAINTS.md`.
- Embedded Razorpay Checkout.js is not used because the MV3 CSP blocks it.
- `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` belong only in Worker secrets, never in this repository.

See `server/license-worker/README.md` for deployment and test-mode steps, and `docs/pricing/razorpay-fee-model.md` for the fee analysis.

### Smart features
`config.js` also holds the ML defaults (runtime, provider, models, timeouts, cache limit). A fresh install uses `heuristic`, so it makes no network calls. Cloud mode requires an API key and consent in the popup; the popup requests the optional provider origin at save time.

### Legacy license verification
While `PAYMENTS_MODE` is `legacy`, `popup.js` validates the key against the configured provider:

```js
LICENSE_PROVIDER: "gumroad",           // or "lemonsqueezy"
GUMROAD_PRODUCT_ID: "YOUR_GUMROAD_PRODUCT_ID",
LEMONSQUEEZY_PRODUCT_ID: "YOUR_LEMONSQUEEZY_PRODUCT_ID"
```

- **Gumroad:** calls `POST https://api.gumroad.com/v2/licenses/verify`, then checks the purchase exists and is not refunded, disputed, or charged back.
- **Lemon Squeezy:** calls `POST https://api.lemonsqueezy.com/v1/licenses/validate`, then checks the key is active and belongs to the configured product.

There is intentionally **no local test key**. The only way to unlock Pro is a key issued after a real purchase.

## Development notes

- **No build step.** This is plain HTML/CSS/vanilla JS.
- **Shared config:** `config.js` is loaded before `popup.js`, before `content.js`, and by `background.js`. Change the price, checkout URLs, permission-related origins, and ML defaults there so surfaces cannot drift.
- **Service worker:** `background.js` uses `importScripts("config.js", "ml-core.js")`. Reload the extension after changing it.
- **Reload after changes:** visit `chrome://extensions/` and click **Reload** on the extension.
- **Content script selectors are best-effort.** ChatGPT/Claude/Gemini DOMs can change; update selectors in `content.js` if injection or extraction breaks.
- **Smart-feature boundary:** `content.js` and `popup.js` call `background.js` via `chrome.runtime.sendMessage`; only the broker talks to cloud providers. Keep it that way.
- **Icon format:** the manifest currently references `icons/icon.svg`. If Chrome does not render SVG icons in your environment, export PNG sizes (16/32/48/128) and update `manifest.json`.
- **Promotional site:** open `website/index.html` directly in a browser to preview. Replace placeholder install/checkout URLs before publishing.

## Checks

```powershell
node --test tests/ml-core.test.mjs
node --test tests/background-broker.test.mjs
node --test tests/workspace-handoff.test.mjs
node --test server/license-worker/tests/core.test.mjs
powershell -ExecutionPolicy Bypass -File scripts/check.ps1
```

`scripts/check.ps1` syntax-checks every JS file, validates the manifest allow-list and local fallback, scans for test-key and secret leaks, and runs all four Node test suites.

## Manual smoke test checklist

- [ ] Extension loads unpacked without manifest errors.
- [ ] Popup creates, edits, copies, and deletes profiles.
- [ ] Workspaces: create/filter/move/rename/delete (non-empty moves profiles; last workspace blocked).
- [ ] Free limit blocks a 4th profile and a 2nd workspace (unless Pro).
- [ ] `+ Context` injects a profile on ChatGPT, Claude, and Gemini.
- [ ] Popover search filters profiles and still works with smart features off.
- [ ] Handoff dialog copies the brief with and without a summary.
- [ ] A fresh install makes no network calls until license verification or cloud opt-in.
- [ ] A real ₹1 Razorpay purchase produces a key that verifies and unlocks Pro.
- [ ] An invalid or refunded key is rejected.
- [ ] Cloud summary falls back to a local summary when the key or network is missing.
- [ ] `⇄ Bridge Chat` copies the brief/transcript (Pro only).

## License

No license file is included in this repository yet. Add a `LICENSE` file before distributing.
