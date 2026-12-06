# ContextBridge AI

ContextBridge AI is a local-first Manifest V3 Chrome extension for saving reusable context profiles and using them inside ChatGPT, Claude, and Gemini. It also includes a Pro-gated **Bridge Chat** action that copies the current conversation as a clean transcript so you can continue it in another AI.

## What it does

- **Context profiles:** Save reusable personas/system prompts (title + instructions) in the extension popup.
- **One-click injection:** Insert a saved profile into the active prompt input on supported AI sites.
- **Bridge Chat (Pro):** Extract the visible conversation, format it as a transcript, and copy it to your clipboard.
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

Free plan: up to **3 profiles**. Pro: unlimited profiles.

### Inject context into an AI chat
1. Open ChatGPT, Claude, or Gemini.
2. Click the in-page **+ Context** button added by the extension.
3. Choose a profile. It is inserted into the active prompt input (with a clipboard fallback if insertion fails).

### Bridge a conversation (Pro)
1. Unlock Pro in the popup (license key flow).
2. On a supported AI chat page, click **⇄ Bridge Chat**.
3. The extension copies a formatted transcript to your clipboard.
4. Paste it into another AI to continue.

## Project structure

```text
.
├── manifest.json      # MV3 manifest, permissions, host/content script wiring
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
- `activeTab` — declared for extension-tab interaction compatibility.
- Host permissions / content script matches: `chatgpt.com`, `claude.ai`, `gemini.google.com` — required to render the toolbar and read/insert chat content on those pages.

**Privacy model:** profile data and Pro status stay in the browser's local extension storage. The extension does not include analytics or a project-owned backend. If you enable real license verification, only the license verification request configured by you runs when a user verifies a key.

## Configuration (before publishing)

### Checkout link
In `popup.js`, set:

```js
const CONFIG = {
  CHECKOUT_URL: "https://your-store.gumroad.com/l/contextbridge-ai-pro",
  // ...
};
```

Also update the matching checkout placeholder in `website/index.html`.

### License verification
`popup.js` contains `verifyLicenseKey(key)` with:
- a local test key (`PRO-TEST-2026`) for development/testing;
- commented Gumroad and Lemon Squeezy verification templates.

Before release:
- configure the provider block you use (product/endpoint details);
- remove or disable the test key if you do not want it active in production.

## Development notes

- **No build step.** This is plain HTML/CSS/vanilla JS.
- **Reload after changes:** visit `chrome://extensions/` and click **Reload** on the extension.
- **Content script selectors are best-effort.** ChatGPT/Claude/Gemini DOMs can change; update selectors in `content.js` if injection or extraction breaks.
- **Icon format:** the manifest currently references `icons/icon.svg`. If Chrome does not render SVG icons in your environment, export PNG sizes (16/32/48/128) and update `manifest.json`.
- **Promotional site:** open `website/index.html` directly in a browser to preview. Replace placeholder install/checkout URLs before publishing.

## Manual smoke test checklist

- [ ] Extension loads unpacked without manifest errors.
- [ ] Popup creates, edits, copies, and deletes profiles.
- [ ] Free limit blocks a 4th profile (unless Pro).
- [ ] `+ Context` injects a profile on ChatGPT, Claude, and Gemini.
- [ ] Pro unlock flow works (test key in dev, real key in production config).
- [ ] `⇄ Bridge Chat` copies a formatted transcript (Pro only).
- [ ] No profile data leaves local browser storage.

## License

No license file is included in this repository yet. Add a `LICENSE` file before distributing.
