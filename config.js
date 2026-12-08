/**
 * ContextBridge AI - Shared configuration
 * Single source of truth for pricing, checkout, and license verification.
 * Loaded by popup.html first, and injected before content.js.
 */
(function () {
  "use strict";

  const config = {
    // Replace with your real checkout link before publishing.
    // Create the product at a one-time ₹1 (INR) price.
    CHECKOUT_URL: "https://your-store.gumroad.com/l/contextbridge-ai-pro",

    // Bridge Chat is a one-time ₹1 unlock. INR, not USD.
    PRICE: {
      currency: "INR",
      symbol: "\u20B9",
      amount: 1,
      label: "\u20B91",
      period: "one-time"
    },

    MAX_FREE_PROFILES: 3,
    MAX_FREE_WORKSPACES: 1,

    STORAGE_KEYS: {
      PROFILES: "profiles",
      WORKSPACES: "workspaces",
      SCHEMA_VERSION: "schemaVersion",
      IS_PRO: "isPro",
      LICENSE_KEY: "licenseKey"
    },

    // License keys are issued by the checkout provider ONLY after a successful
    // ₹1 purchase. There is intentionally no local/test key bypass.
    LICENSE_PROVIDER: "gumroad", // "gumroad" or "lemonsqueezy"
    GUMROAD_PRODUCT_ID: "YOUR_GUMROAD_PRODUCT_ID",
    LEMONSQUEEZY_PRODUCT_ID: "YOUR_LEMONSQUEEZY_PRODUCT_ID",

    // Abort license verification if the provider does not respond in time.
    LICENSE_VERIFY_TIMEOUT_MS: 12000
  };

  const root = typeof globalThis !== "undefined" ? globalThis : window;
  root.ContextBridgeConfig = Object.freeze(config);
})();
