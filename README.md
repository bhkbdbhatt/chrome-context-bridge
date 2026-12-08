# ContextBridge AI

ContextBridge AI is a local-first Manifest V3 Chrome extension for saving reusable context profiles and using them inside ChatGPT, Claude, and Gemini. It also includes a **Bridge Chat** action that copies the current conversation as a clean transcript so you can continue it in another AI. Bridge Chat is unlocked with a one-time **₹1 (INR)** Pro license — not USD.

## What it does

- **Context profiles:** Save reusable personas/system prompts (title + instructions) in the extension popup.
- **One-click injection:** Insert a saved profile into the active prompt input on supported AI sites.
- **Bridge Chat (Pro, ₹1 one-time):** Extract the visible conversation, format it as a transcript, and copy it to your clipboard.
- **Local-first:** Profiles and Pro status are stored in `chrome.storage.local`. There are no accounts, analytics, or project backend.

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
2. Enter a profile title and context instructions.
3. Click **Save profile**.

Free plan: up to **3 profiles**. Pro: unlimited profiles plus Bridge Chat for a one-time **₹1** (INR) unlock.

### Inject context into an AI chat
1. Open ChatGPT, Claude, or Gemini.
2. Click the in-page **+ Context** button added by the extension.
3. Choose a profile. It is inserted into the active prompt input (with a clipboard fallback if insertion fails).

### Bridge a conversation (Pro)
1. Pay ₹1 through the checkout link in the popup.
2. The provider issues a license key. Paste it into **Have a license key?** and verify.
3. On a supported AI chat page, click **⇄ Bridge Chat**.
4. The extension copies a formatted transcript to your clipboard.
5. Paste it into another AI to continue.

## Project structure

```text
.
├── manifest.json      # MV3 manifest, permissions, host/content script wiring
├── config.js          # Shared pricing, checkout, and license-verification config
├── popup.html         # Popup UI markup
├── popup.css          # Popup styles
├── popup.js           # Profile CRUD, storage, free-limit logic, license verification
├── content.js         # In-page toolbar, context injection, Bridge Chat extraction/copy
├── content.css        # In-page UI styles (cb-ai-* prefixed)
├── icons/
│   └── icon.svg       # Extension icon
└── website/           # Static promotional landing page
    ├── index.html
    ├── styles.css
    ├── app.js
    └── favicon.svg
```

## Permissions and privacy

Declared in `manifest.json`:

- `storage` — save profiles and Pro status locally (`chrome.storage.local`).
- Host permissions / content script matches: `chatgpt.com`, `claude.ai`, `gemini.google.com` — required to render the toolbar and read/insert chat content on those pages.
- Host permissions for `api.gumroad.com` and `api.lemonsqueezy.com` — used only when a user verifies a purchase-issued license key.

**Privacy model:** profile data and Pro status stay in the browser's local extension storage. The extension does not include analytics or a project-owned backend. The only network request is the license-verification call to the provider you configure, and it runs only when a user submits a key.

## Configuration (before publishing)

### Checkout link
Create the product in your checkout provider at a **one-time ₹1 (INR)** price, then set the link in `config.js`:

```js
const config = {
  CHECKOUT_URL: "https://your-store.gumroad.com/l/contextbridge-ai-pro",
  PRICE: { label: "₹1", amount: 1, currency: "INR", period: "one-time" },
  // ...
};
```

`config.js` is the single source of truth for the popup, the in-page paywall, and license verification. Also update the matching checkout placeholder in `website/index.html`.

### License verification
License keys are issued by the checkout provider **only after a successful ₹1 purchase**. `popup.js` validates the key against the configured provider before enabling Pro:

```js
LICENSE_PROVIDER: "gumroad",           // or "lemonsqueezy"
GUMROAD_PRODUCT_ID: "YOUR_GUMROAD_PRODUCT_ID",
LEMONSQUEEZY_PRODUCT_ID: "YOUR_LEMONSQUEEZY_PRODUCT_ID"
```

- **Gumroad:** calls `POST https://api.gumroad.com/v2/licenses/verify`, then checks the purchase exists and is not refunded, disputed, or charged back.
- **Lemon Squeezy:** calls `POST https://api.lemonsqueezy.com/v1/licenses/validate`, then checks the key is active and belongs to the configured product.

There is intentionally **no local test key**. The only way to unlock Pro is a key issued by the provider after purchase. Enable license-key generation for the ₹1 product in Gumroad or Lemon Squeezy, then fill in its product ID before publishing.

## Development notes

- **No build step.** This is plain HTML/CSS/vanilla JS.
- **Shared config:** `config.js` is loaded before `popup.js` and injected before `content.js`. Change the ₹1 price, checkout URL, and license provider there so the popup and in-page paywall cannot drift.
- **Reload after changes:** visit `chrome://extensions/` and click **Reload** on the extension.
- **Content script selectors are best-effort.** ChatGPT/Claude/Gemini DOMs can change; update selectors in `content.js` if injection or extraction breaks.
- **Icon format:** the manifest currently references `icons/icon.svg`. If Chrome does not render SVG icons in your environment, export PNG sizes (16/32/48/128) and update `manifest.json`.
- **Promotional site:** open `website/index.html` directly in a browser to preview. Replace placeholder install/checkout URLs before publishing.

## Manual smoke test checklist

- [ ] Extension loads unpacked without manifest errors.
- [ ] Popup creates, edits, copies, and deletes profiles.
- [ ] Free limit blocks a 4th profile (unless Pro).
- [ ] `+ Context` injects a profile on ChatGPT, Claude, and Gemini.
- [ ] A real ₹1 purchase produces a license key that verifies and unlocks Pro.
- [ ] An invalid or refunded key is rejected.
- [ ] `⇄ Bridge Chat` copies a formatted transcript (Pro only).
- [ ] No profile data leaves local browser storage.

## License

No license file is included in this repository yet. Add a `LICENSE` file before distributing.
