/**
 * ContextBridge AI - Shared configuration
 * Single source of truth for pricing, checkout, and license verification.
 * Loaded by popup.html first, and injected before content.js.
 */
(function () {
  "use strict";

  const config = {
    // Legacy checkout provider. Keep this until a live Razorpay purchase passes.
    // Replace with your real checkout link before publishing.
    CHECKOUT_URL: "https://your-store.gumroad.com/l/contextbridge-ai-pro",

    // "legacy" (Gumroad/Lemon Squeezy) or "razorpay" (Payment Link + Worker).
    // Do not switch to "razorpay" until the live payment + refund test passes.
    PAYMENTS_MODE: "legacy",

    // Hosted Razorpay Payment Link. Embedded Checkout.js is intentionally not
    // used because MV3 CSP blocks it. Open this URL in a new tab.
    RAZORPAY_PAYMENT_LINK: "https://rzp.io/l/YOUR_RAZORPAY_PAYMENT_LINK",

    // The license service is the only backend. It verifies Razorpay payments
    // and issues/revokes keys. Never put a Razorpay key_secret here.
    LICENSE_SERVICE_URL: "https://contextbridge-license.YOUR-SUBDOMAIN.workers.dev",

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
      LICENSE_KEY: "licenseKey",
      ML_SETTINGS: "mlSettings",
      ML_CACHE: "mlCache",
      ML_API_KEY: "mlApiKey",
      ML_REMEMBER_KEY: "mlRememberKey",
      ML_CONSENT: "mlConsent"
    },

    // License keys are issued after a real purchase. Legacy keys come from the
    // checkout provider; Razorpay keys come from the license service.
    // There is intentionally no local/test key bypass.
    LICENSE_PROVIDER: "gumroad", // "gumroad", "lemonsqueezy", or "razorpay"
    GUMROAD_PRODUCT_ID: "YOUR_GUMROAD_PRODUCT_ID",
    LEMONSQUEEZY_PRODUCT_ID: "YOUR_LEMONSQUEEZY_PRODUCT_ID",

    // Abort license verification if the provider does not respond in time.
    LICENSE_VERIFY_TIMEOUT_MS: 12000,

    ML: {
      DEFAULT_RUNTIME: "heuristic", // "off", "heuristic", "ondevice", "cloud"
      DEFAULT_CLOUD_PROVIDER: "gemini", // "gemini" or "openai"
      MAX_TRANSCRIPT_CHARS: 120000,
      MAX_SUMMARY_CHARS: 5000,
      GEMINI_MODEL: "gemini-2.0-flash",
      GEMINI_EMBEDDING_MODEL: "text-embedding-004",
      OPENAI_MODEL: "gpt-4o-mini",
      OPENAI_EMBEDDING_MODEL: "text-embedding-3-small",
      CLOUD_TIMEOUT_MS: 20000,
      CACHE_LIMIT: 40,
      SEMANTIC_MIN_SCORE: 0.08,
      WORKSPACE_SUGGEST_CONFIDENCE: 0.45,
      WORKSPACE_SUGGEST_MARGIN: 0.08
    }
  };

  const root = typeof globalThis !== "undefined" ? globalThis : window;
  root.ContextBridgeConfig = Object.freeze(config);
})();
