/**
 * ContextBridge AI - Popup Script
 * Handles profile CRUD, storage, freemium limits, and license verification.
 * All data is stored locally via chrome.storage.local.
 */

(() => {
  "use strict";

  // ============================================================
  // CONFIGURATION
  // ============================================================
  const SHARED_CONFIG = (() => {
    try {
      return (typeof globalThis !== "undefined" && globalThis.ContextBridgeConfig) || {};
    } catch (error) {
      return {};
    }
  })();

  const PRICE_LABEL = (SHARED_CONFIG.PRICE && SHARED_CONFIG.PRICE.label) || "\u20B91";

  const CURRENT_SCHEMA_VERSION = 2;
  const DEFAULT_WORKSPACE_NAME = "My workspace";
  const DEFAULT_WORKSPACE_ID = "ws_default";
  const DEFAULT_WORKSPACE_COLOR = "#5ee6b0";
  const MAX_WORKSPACE_NAME_LENGTH = 40;
  const ALL_WORKSPACES = "all";

  // Fixed palette: every workspace color is one of these accessible swatches.
  const WORKSPACE_COLORS = [
    { value: "#5ee6b0", name: "Mint" },
    { value: "#7aa2f7", name: "Blue" },
    { value: "#c792ea", name: "Purple" },
    { value: "#f2c46d", name: "Amber" },
    { value: "#f07a7a", name: "Coral" },
    { value: "#f78fb3", name: "Pink" }
  ];
  const WORKSPACE_COLOR_VALUES = WORKSPACE_COLORS.map((color) => color.value);

  const CONFIG = {
    CHECKOUT_URL: SHARED_CONFIG.CHECKOUT_URL || "https://your-store.gumroad.com/l/contextbridge-ai-pro",
    PAYMENTS_MODE: SHARED_CONFIG.PAYMENTS_MODE || "legacy",
    RAZORPAY_PAYMENT_LINK: SHARED_CONFIG.RAZORPAY_PAYMENT_LINK || "",
    LICENSE_SERVICE_URL: SHARED_CONFIG.LICENSE_SERVICE_URL || "",
    MAX_FREE_PROFILES: SHARED_CONFIG.MAX_FREE_PROFILES || 3,
    MAX_FREE_WORKSPACES: SHARED_CONFIG.MAX_FREE_WORKSPACES || 1,
    STORAGE_KEYS: SHARED_CONFIG.STORAGE_KEYS || {
      PROFILES: "profiles",
      WORKSPACES: "workspaces",
      SCHEMA_VERSION: "schemaVersion",
      IS_PRO: "isPro",
      LICENSE_KEY: "licenseKey"
    },
    // Keys are issued by the checkout provider only after a successful purchase.
    LICENSE_PROVIDER: SHARED_CONFIG.LICENSE_PROVIDER || "gumroad",
    GUMROAD_PRODUCT_ID: SHARED_CONFIG.GUMROAD_PRODUCT_ID || "YOUR_GUMROAD_PRODUCT_ID",
    LEMONSQUEEZY_PRODUCT_ID: SHARED_CONFIG.LEMONSQUEEZY_PRODUCT_ID || "YOUR_LEMONSQUEEZY_PRODUCT_ID",
    LICENSE_VERIFY_TIMEOUT_MS: SHARED_CONFIG.LICENSE_VERIFY_TIMEOUT_MS || 12000,
    ML: SHARED_CONFIG.ML || {
      DEFAULT_RUNTIME: "heuristic",
      DEFAULT_CLOUD_PROVIDER: "gemini"
    },
    PRICE_LABEL
  };

  const CLOUD_PERMISSION_ORIGINS = {
    gemini: "https://generativelanguage.googleapis.com/*",
    openai: "https://api.openai.com/*"
  };

  const UPGRADE_COPY = {
    profile: {
      title: "Free plan limit reached",
      text: "You can save up to " + CONFIG.MAX_FREE_PROFILES + " profiles on the free plan. Upgrade for " +
        CONFIG.PRICE_LABEL + " to unlock unlimited profiles and Bridge Chat."
    },
    workspace: {
      title: "Free plan workspace limit reached",
      text: "The free plan includes " + pluralize(CONFIG.MAX_FREE_WORKSPACES, "workspace") +
        ". Upgrade for " + CONFIG.PRICE_LABEL +
        " to unlock unlimited client workspaces, unlimited profiles, and the handoff brief."
    }
  };

  // ============================================================
  // STATE
  // ============================================================
  const state = {
    profiles: [],
    workspaces: [],
    isPro: false,
    editingId: null,
    activeWorkspaceId: null,
    newWorkspaceColor: DEFAULT_WORKSPACE_COLOR
  };

  // ============================================================
  // DOM REFERENCES
  // ============================================================
  const els = {
    planPill: document.getElementById("plan-pill"),
    planStatus: document.getElementById("plan-status"),
    planUsage: document.getElementById("plan-usage"),
    profileForm: document.getElementById("profile-form"),
    profileId: document.getElementById("profile-id"),
    profileWorkspace: document.getElementById("profile-workspace"),
    profileTitle: document.getElementById("profile-title"),
    profileContext: document.getElementById("profile-context"),
    charCount: document.getElementById("char-count"),
    formMessage: document.getElementById("form-message"),
    formModeLabel: document.getElementById("form-mode-label"),
    saveBtnLabel: document.getElementById("save-btn-label"),
    cancelEditBtn: document.getElementById("cancel-edit-btn"),
    upgradeBanner: document.getElementById("upgrade-banner"),
    upgradeBannerTitle: document.getElementById("upgrade-banner-title"),
    upgradeBannerText: document.getElementById("upgrade-banner-text"),
    dismissBannerBtn: document.getElementById("dismiss-banner-btn"),
    workspaceChips: document.getElementById("workspace-chips"),
    workspaceMessage: document.getElementById("workspace-message"),
    workspaceManage: document.getElementById("workspace-manage"),
    workspaceManageName: document.getElementById("workspace-manage-name"),
    renameWorkspaceBtn: document.getElementById("rename-workspace-btn"),
    deleteWorkspaceBtn: document.getElementById("delete-workspace-btn"),
    renameWorkspaceForm: document.getElementById("rename-workspace-form"),
    renameWorkspaceName: document.getElementById("rename-workspace-name"),
    renameWorkspaceMessage: document.getElementById("rename-workspace-message"),
    cancelRenameWorkspaceBtn: document.getElementById("cancel-rename-workspace-btn"),
    deleteWorkspaceForm: document.getElementById("delete-workspace-form"),
    deleteWorkspaceText: document.getElementById("delete-workspace-text"),
    deleteWorkspaceDestination: document.getElementById("delete-workspace-destination"),
    deleteWorkspaceMessage: document.getElementById("delete-workspace-message"),
    cancelDeleteWorkspaceBtn: document.getElementById("cancel-delete-workspace-btn"),
    workspaceForm: document.getElementById("workspace-form"),
    workspaceName: document.getElementById("workspace-name"),
    workspaceFormMessage: document.getElementById("workspace-form-message"),
    colorSwatches: document.getElementById("color-swatches"),
    cancelWorkspaceBtn: document.getElementById("cancel-workspace-btn"),
    profileList: document.getElementById("profile-list"),
    profileCount: document.getElementById("profile-count"),
    emptyState: document.getElementById("empty-state"),
    emptyStateTitle: document.getElementById("empty-state-title"),
    emptyStateText: document.getElementById("empty-state-text"),
    toggleLicenseBtn: document.getElementById("toggle-license-btn"),
    licensePanel: document.getElementById("license-panel"),
    licenseKeyInput: document.getElementById("license-key-input"),
    verifyLicenseBtn: document.getElementById("verify-license-btn"),
    licenseMessage: document.getElementById("license-message"),
    licenseHint: document.getElementById("license-hint"),
    upgradeBtn: document.getElementById("upgrade-btn"),
    toggleMlBtn: document.getElementById("toggle-ml-btn"),
    mlPanel: document.getElementById("ml-panel"),
    mlRuntime: document.getElementById("ml-runtime"),
    mlCloudFields: document.getElementById("ml-cloud-fields"),
    mlCloudProvider: document.getElementById("ml-cloud-provider"),
    mlApiKey: document.getElementById("ml-api-key"),
    mlRememberKey: document.getElementById("ml-remember-key"),
    mlConsent: document.getElementById("ml-consent"),
    mlMessage: document.getElementById("ml-message"),
    saveMlSettingsBtn: document.getElementById("save-ml-settings-btn"),
    clearMlCacheBtn: document.getElementById("clear-ml-cache-btn")
  };

  // ============================================================
  // STORAGE HELPERS
  // ============================================================
  function storageGet(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (result) => {
        if (chrome.runtime.lastError) {
          console.error("[ContextBridge] Storage get error:", chrome.runtime.lastError.message);
          resolve({});
          return;
        }
        resolve(result || {});
      });
    });
  }

  function storageSet(data) {
    return new Promise((resolve) => {
      chrome.storage.local.set(data, () => {
        if (chrome.runtime.lastError) {
          console.error("[ContextBridge] Storage set error:", chrome.runtime.lastError.message);
          resolve(false);
          return;
        }
        resolve(true);
      });
    });
  }

  // ============================================================
  // MIGRATION (schema v1 -> v2)
  // ============================================================
  /**
   * Non-destructive, idempotent migration to schema v2.
   * - Creates a default workspace when none exists.
   * - Files every profile under a known workspace.
   * - Persists everything in a single storage set before the UI renders.
   * Returns the original data if the write fails, so legacy data still renders
   * and the migration retries on the next popup open. Never deletes anything.
   */
  async function migrateIfNeeded(data) {
    const version = data[CONFIG.STORAGE_KEYS.SCHEMA_VERSION];
    const rawProfiles = Array.isArray(data[CONFIG.STORAGE_KEYS.PROFILES])
      ? data[CONFIG.STORAGE_KEYS.PROFILES]
      : [];
    const rawWorkspaces = Array.isArray(data[CONFIG.STORAGE_KEYS.WORKSPACES])
      ? data[CONFIG.STORAGE_KEYS.WORKSPACES]
      : [];

    let workspaces = normalizeWorkspaces(rawWorkspaces);
    const needsDefaultWorkspace = workspaces.length === 0;

    if (needsDefaultWorkspace) {
      const earliest = rawProfiles.reduce((min, profile) => {
        if (!profile || typeof profile !== "object") return min;
        const time = typeof profile.createdAt === "number" ? profile.createdAt : Infinity;
        return time < min ? time : min;
      }, Infinity);
      workspaces = [createDefaultWorkspace(Number.isFinite(earliest) ? earliest : Date.now())];
    }

    const knownIds = new Set(workspaces.map((workspace) => workspace.id));
    const fallbackId = workspaces[0].id;

    let needsRepair = (
      typeof version !== "number" ||
      version < CURRENT_SCHEMA_VERSION ||
      needsDefaultWorkspace ||
      workspaces.length !== rawWorkspaces.length
    );

    const profiles = rawProfiles.map((profile) => {
      if (!profile || typeof profile !== "object") return profile;
      if (typeof profile.workspaceId === "string" && knownIds.has(profile.workspaceId)) {
        return profile;
      }
      needsRepair = true;
      return { ...profile, workspaceId: fallbackId };
    });

    if (!needsRepair) {
      return data;
    }

    const payload = {
      [CONFIG.STORAGE_KEYS.PROFILES]: profiles,
      [CONFIG.STORAGE_KEYS.WORKSPACES]: workspaces,
      [CONFIG.STORAGE_KEYS.SCHEMA_VERSION]: CURRENT_SCHEMA_VERSION
    };

    const saved = await storageSet(payload);
    if (!saved) {
      return data;
    }

    return { ...data, ...payload };
  }

  // ============================================================
  // UTILITIES
  // ============================================================
  function generateId(prefix) {
    const idPrefix = typeof prefix === "string" && prefix ? prefix : "pf";
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return idPrefix + "_" + crypto.randomUUID();
    }
    return idPrefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
  }

  function createDefaultWorkspace(createdAt) {
    const timestamp = typeof createdAt === "number" && createdAt > 0 ? createdAt : Date.now();
    return {
      id: DEFAULT_WORKSPACE_ID,
      name: DEFAULT_WORKSPACE_NAME,
      color: DEFAULT_WORKSPACE_COLOR,
      createdAt: timestamp,
      updatedAt: timestamp
    };
  }

  function normalizeWorkspace(workspace) {
    if (!workspace || typeof workspace !== "object" || typeof workspace.id !== "string") {
      return null;
    }

    const name = String(workspace.name || "").replace(/\s+/g, " ").trim().slice(0, MAX_WORKSPACE_NAME_LENGTH);
    if (!name) return null;

    const createdAt = typeof workspace.createdAt === "number" ? workspace.createdAt : Date.now();
    return {
      id: String(workspace.id),
      name: name,
      color: WORKSPACE_COLOR_VALUES.includes(workspace.color) ? workspace.color : DEFAULT_WORKSPACE_COLOR,
      createdAt: createdAt,
      updatedAt: typeof workspace.updatedAt === "number" ? workspace.updatedAt : createdAt
    };
  }

  function normalizeWorkspaces(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeWorkspace).filter(Boolean);
  }

  function resolveWorkspaceId(workspaceId, workspaces) {
    const id = typeof workspaceId === "string" ? workspaceId : "";
    if (workspaces.some((workspace) => workspace.id === id)) return id;
    return workspaces.length > 0 ? workspaces[0].id : DEFAULT_WORKSPACE_ID;
  }

  function findWorkspace(workspaceId) {
    return state.workspaces.find((workspace) => workspace.id === workspaceId) || null;
  }

  function getFilteredProfiles() {
    if (state.activeWorkspaceId === null) return state.profiles;
    return state.profiles.filter((profile) => profile.workspaceId === state.activeWorkspaceId);
  }

  function pluralize(count, singular) {
    return count + " " + singular + (count === 1 ? "" : "s");
  }

  function pickNextWorkspaceColor() {
    const index = state.workspaces.length % WORKSPACE_COLORS.length;
    return WORKSPACE_COLORS[index].value;
  }

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function truncate(text, maxLength) {
    const clean = normalizeText(text);
    if (clean.length <= maxLength) return clean;
    return clean.slice(0, maxLength - 1).trimEnd() + "\u2026";
  }

  function formatRelativeTime(timestamp) {
    if (!timestamp) return "";
    const diff = Date.now() - timestamp;
    const minute = 60 * 1000;
    const hour = 60 * minute;
    const day = 24 * hour;
    if (diff < minute) return "Just now";
    if (diff < hour) return Math.floor(diff / minute) + "m ago";
    if (diff < day) return Math.floor(diff / hour) + "h ago";
    if (diff < 7 * day) return Math.floor(diff / day) + "d ago";
    return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function setMessage(el, text, type) {
    el.textContent = text;
    el.classList.remove("is-error", "is-success");
    if (type === "error") el.classList.add("is-error");
    if (type === "success") el.classList.add("is-success");
  }

  function clearFormMessage() {
    setMessage(els.formMessage, "", null);
  }

  function showUpgradeBanner(reason) {
    const copy = UPGRADE_COPY[reason] || UPGRADE_COPY.profile;
    els.upgradeBannerTitle.textContent = copy.title;
    els.upgradeBannerText.textContent = copy.text;
    els.upgradeBanner.hidden = false;
  }

  function updateCharCount() {
    const length = els.profileContext.value.length;
    els.charCount.textContent = length + " / 4000";
  }

  // ============================================================
  // LICENSE VERIFICATION
  // ============================================================
  /**
   * Verifies a license key with the configured checkout provider.
   * Keys are only issued by the provider after a successful ₹1 purchase, so
   * there is deliberately no local test key or offline unlock path.
   *
   * @param {string} key - The license key supplied by the provider.
   * @returns {Promise<{valid: boolean, message: string}>}
   */
  async function verifyLicenseKey(key) {
    const trimmedKey = String(key || "").trim();

    if (!trimmedKey) {
      return { valid: false, message: "Please enter the license key from your purchase." };
    }

    const provider = getActiveLicenseProvider();

    if (provider === "gumroad") {
      return verifyGumroadLicense(trimmedKey);
    }

    if (provider === "lemonsqueezy") {
      return verifyLemonSqueezyLicense(trimmedKey);
    }

    if (provider === "razorpay") {
      return verifyRazorpayLicense(trimmedKey);
    }

    return {
      valid: false,
      message: "License verification is not configured. Set LICENSE_PROVIDER in config.js."
    };
  }

  function isPlaceholder(value) {
    return !value || String(value).indexOf("YOUR_") !== -1;
  }

  function isPlaceholderUrl(value) {
    return !value || String(value).indexOf("YOUR_") !== -1 || String(value).indexOf("YOUR-") !== -1;
  }

  function originPattern(url) {
    try {
      return new URL(url).origin + "/*";
    } catch (error) {
      return "";
    }
  }

  function requestOriginPermission(origin) {
    return new Promise((resolve) => {
      if (!origin) {
        resolve(false);
        return;
      }
      if (!chrome.permissions || !chrome.permissions.request) {
        resolve(true);
        return;
      }
      // Call request() directly from the click handler so Chrome keeps the user
      // gesture. It resolves true without a prompt when already granted.
      try {
        chrome.permissions.request({ origins: [origin] }, (granted) => {
          resolve(Boolean(granted) && !chrome.runtime.lastError);
        });
      } catch (error) {
        resolve(false);
      }
    });
  }

  function getPaymentUrl() {
    if (CONFIG.PAYMENTS_MODE === "razorpay" && !isPlaceholderUrl(CONFIG.RAZORPAY_PAYMENT_LINK)) {
      return CONFIG.RAZORPAY_PAYMENT_LINK;
    }
    return CONFIG.CHECKOUT_URL;
  }

  function getActiveLicenseProvider() {
    if (CONFIG.PAYMENTS_MODE === "razorpay") return "razorpay";
    return String(CONFIG.LICENSE_PROVIDER || "").toLowerCase();
  }

  function renderLicenseHint() {
    if (!els.licenseHint) return;
    if (getActiveLicenseProvider() === "razorpay") {
      els.licenseHint.textContent =
        "Pay through Razorpay, then copy the license key shown on the success page and verify it here.";
      return;
    }
    els.licenseHint.textContent =
      "Your license key is issued by the checkout provider after your " + CONFIG.PRICE_LABEL + " purchase.";
  }

  async function verifyRazorpayLicense(licenseKey) {
    if (isPlaceholderUrl(CONFIG.LICENSE_SERVICE_URL)) {
      return {
        valid: false,
        message: "License verification is not configured. Set LICENSE_SERVICE_URL in config.js."
      };
    }

    const origin = originPattern(CONFIG.LICENSE_SERVICE_URL);
    const permissionGranted = await requestOriginPermission(origin);
    if (!permissionGranted) {
      return {
        valid: false,
        message: "Access to the license service was blocked. Allow it to verify your purchase."
      };
    }

    try {
      const url = String(CONFIG.LICENSE_SERVICE_URL).replace(/\/+$/, "") + "/license/verify";
      const data = await fetchJsonWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: licenseKey })
      });

      if (!data) {
        return { valid: false, message: "Could not verify your license right now. Please try again." };
      }

      if (data.valid === true) {
        return { valid: true, message: data.message || "Purchase verified. Pro unlocked." };
      }

      return { valid: false, message: data.message || "This license key is invalid." };
    } catch (error) {
      console.error("[ContextBridge] Razorpay license verification error:", error);
      return {
        valid: false,
        message: error && error.name === "AbortError"
          ? "License verification timed out. Please try again."
          : "Could not verify your license. Check your connection and try again."
      };
    }
  }

  async function fetchJsonWithTimeout(url, options) {
    const controller = new AbortController();
    const timeoutMs = CONFIG.LICENSE_VERIFY_TIMEOUT_MS || 12000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
      const text = await response.text();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch (parseError) {
        return null;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async function verifyGumroadLicense(licenseKey) {
    if (isPlaceholder(CONFIG.GUMROAD_PRODUCT_ID)) {
      return {
        valid: false,
        message: "License verification is not configured. Set GUMROAD_PRODUCT_ID in config.js."
      };
    }

    try {
      const data = await fetchJsonWithTimeout("https://api.gumroad.com/v2/licenses/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          product_id: CONFIG.GUMROAD_PRODUCT_ID,
          license_key: licenseKey,
          increment_uses_count: "false"
        })
      });

      if (!data) {
        return { valid: false, message: "Could not verify your license right now. Please try again." };
      }

      const purchase = data.purchase;
      const isValid = Boolean(
        data.success &&
        purchase &&
        !purchase.refunded &&
        !purchase.disputed &&
        !purchase.chargebacked
      );

      if (isValid) {
        return { valid: true, message: "Purchase verified. Pro unlocked." };
      }

      return { valid: false, message: "This license key is invalid, refunded, or not for this product." };
    } catch (error) {
      console.error("[ContextBridge] Gumroad verification error:", error);
      return {
        valid: false,
        message: error && error.name === "AbortError"
          ? "License verification timed out. Please try again."
          : "Could not verify your license. Check your connection and try again."
      };
    }
  }

  async function verifyLemonSqueezyLicense(licenseKey) {
    if (isPlaceholder(CONFIG.LEMONSQUEEZY_PRODUCT_ID)) {
      return {
        valid: false,
        message: "License verification is not configured. Set LEMONSQUEEZY_PRODUCT_ID in config.js."
      };
    }

    try {
      const data = await fetchJsonWithTimeout("https://api.lemonsqueezy.com/v1/licenses/validate", {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          license_key: licenseKey
        })
      });

      if (!data) {
        return { valid: false, message: "Could not verify your license right now. Please try again." };
      }

      const license = data.license_key;
      const expectedProductId = String(CONFIG.LEMONSQUEEZY_PRODUCT_ID);
      const isValid = Boolean(
        data.valid === true &&
        license &&
        license.status === "active" &&
        license.product_id != null &&
        String(license.product_id) === expectedProductId
      );

      if (isValid) {
        return { valid: true, message: "Purchase verified. Pro unlocked." };
      }

      return { valid: false, message: "This license key is invalid, inactive, or not for this product." };
    } catch (error) {
      console.error("[ContextBridge] Lemon Squeezy verification error:", error);
      return {
        valid: false,
        message: error && error.name === "AbortError"
          ? "License verification timed out. Please try again."
          : "Could not verify your license. Check your connection and try again."
      };
    }
  }

  // ============================================================
  // RENDERING
  // ============================================================
  function renderPlanUI() {
    const count = state.profiles.length;
    const workspaceCount = state.workspaces.length;
    const limit = CONFIG.MAX_FREE_PROFILES;

    if (state.isPro) {
      els.planPill.textContent = "Pro";
      els.planPill.classList.add("is-pro");
      els.planUsage.textContent = pluralize(count, "Profile") + " · " +
        pluralize(workspaceCount, "workspace") + " (Unlimited)";
      els.planStatus.classList.add("is-pro");
      els.upgradeBtn.classList.add("is-pro");
      els.upgradeBtn.textContent = "Pro Plan Active";
      els.upgradeBtn.setAttribute("aria-disabled", "true");
      els.upgradeBtn.removeAttribute("href");
      els.upgradeBtn.tabIndex = -1;
    } else {
      els.planPill.textContent = "Free";
      els.planPill.classList.remove("is-pro");
      els.planUsage.textContent = count + "/" + limit + " Profiles · " +
        workspaceCount + "/" + CONFIG.MAX_FREE_WORKSPACES + " Workspace" +
        (CONFIG.MAX_FREE_WORKSPACES === 1 ? "" : "s");
      els.planStatus.classList.remove("is-pro");
      els.upgradeBtn.classList.remove("is-pro");
      els.upgradeBtn.innerHTML =
        '<span class="btn-icon" aria-hidden="true">\u2726</span>' +
        '<span>Unlock Pro (' + CONFIG.PRICE_LABEL + ')</span>';
      els.upgradeBtn.href = getPaymentUrl();
      els.upgradeBtn.removeAttribute("aria-disabled");
      els.upgradeBtn.tabIndex = 0;
    }

    renderLicenseHint();
  }

  function createWorkspaceChip(workspace, isActive) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "workspace-chip" + (isActive ? " is-active" : "");
    chip.dataset.workspaceId = workspace.id;
    chip.setAttribute("aria-pressed", isActive ? "true" : "false");
    chip.style.setProperty("--workspace-color", workspace.color);
    chip.textContent = workspace.name;
    chip.title = workspace.name;
    return chip;
  }

  function createAllWorkspaceChip(isActive) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "workspace-chip workspace-chip-all" + (isActive ? " is-active" : "");
    chip.dataset.workspaceId = ALL_WORKSPACES;
    chip.setAttribute("aria-pressed", isActive ? "true" : "false");
    chip.textContent = "All";
    return chip;
  }

  function createNewWorkspaceButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "workspace-chip workspace-chip-new";
    button.dataset.action = "new-workspace";
    button.setAttribute("aria-controls", "workspace-form");
    button.setAttribute("aria-expanded", String(!els.workspaceForm.hidden));
    button.textContent = "+ New workspace";
    return button;
  }

  function renderWorkspaceChips() {
    els.workspaceChips.innerHTML = "";
    els.workspaceChips.appendChild(createAllWorkspaceChip(state.activeWorkspaceId === null));

    state.workspaces.forEach((workspace) => {
      els.workspaceChips.appendChild(
        createWorkspaceChip(workspace, workspace.id === state.activeWorkspaceId)
      );
    });

    els.workspaceChips.appendChild(createNewWorkspaceButton());
  }

  function renderWorkspaceManage() {
    const workspace = findWorkspace(state.activeWorkspaceId);
    els.workspaceManage.hidden = !workspace;
    if (!workspace) return;

    const isLastWorkspace = state.workspaces.length <= 1;
    els.workspaceManageName.textContent = workspace.name;
    els.workspaceManageName.title = workspace.name;
    els.workspaceManageName.style.setProperty("--workspace-color", workspace.color);
    els.deleteWorkspaceBtn.disabled = isLastWorkspace;
    els.deleteWorkspaceBtn.title = isLastWorkspace
      ? "The last workspace cannot be deleted."
      : "Delete this workspace";
  }

  function renderColorSwatches() {
    els.colorSwatches.innerHTML = "";

    WORKSPACE_COLORS.forEach((color) => {
      const isActive = color.value === state.newWorkspaceColor;
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = "color-swatch" + (isActive ? " is-active" : "");
      swatch.dataset.color = color.value;
      swatch.style.setProperty("--swatch-color", color.value);
      swatch.setAttribute("aria-pressed", isActive ? "true" : "false");
      swatch.setAttribute("aria-label", color.name);
      swatch.title = color.name;
      els.colorSwatches.appendChild(swatch);
    });
  }

  function getEditingProfile() {
    if (!state.editingId) return null;
    return state.profiles.find((profile) => profile.id === state.editingId) || null;
  }

  function renderProfileWorkspaceSelect(preferredId) {
    els.profileWorkspace.innerHTML = "";

    state.workspaces.forEach((workspace) => {
      const option = document.createElement("option");
      option.value = workspace.id;
      option.textContent = workspace.name;
      els.profileWorkspace.appendChild(option);
    });

    els.profileWorkspace.value = resolveWorkspaceId(preferredId, state.workspaces);
  }

  function syncProfileWorkspaceSelect() {
    const editing = getEditingProfile();
    renderProfileWorkspaceSelect(editing ? editing.workspaceId : state.activeWorkspaceId);
  }

  function getPreferredProfileWorkspaceId() {
    const editing = getEditingProfile();
    if (editing && findWorkspace(editing.workspaceId)) return editing.workspaceId;
    if (findWorkspace(els.profileWorkspace.value)) return els.profileWorkspace.value;
    return state.activeWorkspaceId;
  }

  function revealWorkspace(workspaceId) {
    if (state.activeWorkspaceId !== null && state.activeWorkspaceId !== workspaceId) {
      state.activeWorkspaceId = workspaceId;
    }
  }

  function createWorkspaceBadge(workspace) {
    const badge = document.createElement("span");
    badge.className = "profile-workspace-badge";
    badge.style.setProperty("--workspace-color", workspace.color);
    badge.textContent = workspace.name;
    badge.title = workspace.name;
    badge.setAttribute("aria-label", "Workspace: " + workspace.name);
    return badge;
  }

  function updateEmptyState() {
    const activeWorkspace = findWorkspace(state.activeWorkspaceId);

    if (activeWorkspace) {
      els.emptyStateTitle.textContent = "No profiles in " + activeWorkspace.name + " yet";
      els.emptyStateText.textContent = "Create a profile above and assign it to this workspace.";
      return;
    }

    els.emptyStateTitle.textContent = "No profiles yet";
    els.emptyStateText.textContent =
      "Save your first context profile above. It will appear here and in the in-page toolbar.";
  }

  function renderProfiles() {
    els.profileList.innerHTML = "";

    const visibleProfiles = getFilteredProfiles();
    els.profileCount.textContent = String(visibleProfiles.length);
    els.emptyState.hidden = visibleProfiles.length > 0;

    if (visibleProfiles.length === 0) {
      updateEmptyState();
      return;
    }

    const sorted = [...visibleProfiles].sort((a, b) => {
      const aTime = a.updatedAt || a.createdAt || 0;
      const bTime = b.updatedAt || b.createdAt || 0;
      return bTime - aTime;
    });

    sorted.forEach((profile) => {
      const card = document.createElement("article");
      card.className = "profile-card";
      card.dataset.id = profile.id;
      if (state.editingId === profile.id) {
        card.classList.add("is-editing");
      }

      const top = document.createElement("div");
      top.className = "profile-card-top";

      const heading = document.createElement("div");
      heading.className = "profile-card-heading";

      const title = document.createElement("h3");
      title.className = "profile-title";
      title.textContent = profile.title;
      heading.appendChild(title);

      if (state.activeWorkspaceId === null) {
        const workspace = findWorkspace(profile.workspaceId);
        if (workspace) {
          heading.appendChild(createWorkspaceBadge(workspace));
        }
      }

      const meta = document.createElement("span");
      meta.className = "profile-meta";
      meta.textContent = formatRelativeTime(profile.updatedAt || profile.createdAt);

      top.appendChild(heading);
      top.appendChild(meta);

      const preview = document.createElement("p");
      preview.className = "profile-preview";
      preview.textContent = profile.context;

      const actions = document.createElement("div");
      actions.className = "profile-actions";

      actions.appendChild(createCardButton("Edit", "edit", profile.id, false));
      actions.appendChild(createCardButton("Copy", "copy", profile.id, false));
      actions.appendChild(createCardButton("Delete", "delete", profile.id, true));

      card.appendChild(top);
      card.appendChild(preview);
      card.appendChild(actions);
      els.profileList.appendChild(card);
    });
  }

  function createCardButton(label, action, profileId, isDanger) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "card-btn" + (isDanger ? " card-btn-danger" : "");
    button.dataset.action = action;
    button.dataset.id = profileId;
    button.setAttribute("aria-label", label + " profile");
    button.textContent = label;
    return button;
  }

  function render() {
    renderPlanUI();
    renderWorkspaceChips();
    renderWorkspaceManage();
    renderProfileWorkspaceSelect(getPreferredProfileWorkspaceId());
    renderProfiles();
  }

  // ============================================================
  // PROFILE ACTIONS
  // ============================================================
  function resetForm() {
    state.editingId = null;
    els.profileId.value = "";
    els.profileTitle.value = "";
    els.profileContext.value = "";
    els.saveBtnLabel.textContent = "Save profile";
    els.formModeLabel.textContent = "Create a reusable persona or system prompt.";
    els.cancelEditBtn.hidden = true;
    clearFormMessage();
    updateCharCount();
    syncProfileWorkspaceSelect();
    renderProfiles();
  }

  function startEdit(profileId) {
    const profile = state.profiles.find((p) => p.id === profileId);
    if (!profile) return;

    state.editingId = profileId;
    els.profileId.value = profileId;
    els.profileTitle.value = profile.title;
    els.profileContext.value = profile.context;
    els.saveBtnLabel.textContent = "Update profile";
    els.formModeLabel.textContent = "Editing \"" + truncate(profile.title, 32) + "\".";
    els.cancelEditBtn.hidden = false;
    clearFormMessage();
    updateCharCount();
    syncProfileWorkspaceSelect();
    renderProfiles();
    els.profileTitle.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleSave(event) {
    event.preventDefault();
    clearFormMessage();
    els.upgradeBanner.hidden = true;

    const title = String(els.profileTitle.value || "").trim();
    const context = String(els.profileContext.value || "").trim();
    const workspaceId = resolveWorkspaceId(els.profileWorkspace.value, state.workspaces);
    const editingId = state.editingId;

    if (!title) {
      setMessage(els.formMessage, "Profile title is required.", "error");
      els.profileTitle.focus();
      return;
    }

    if (!context) {
      setMessage(els.formMessage, "Context instructions are required.", "error");
      els.profileContext.focus();
      return;
    }

    if (title.length > 60) {
      setMessage(els.formMessage, "Title must be 60 characters or less.", "error");
      els.profileTitle.focus();
      return;
    }

    if (context.length > 4000) {
      setMessage(els.formMessage, "Context instructions must be 4000 characters or less.", "error");
      els.profileContext.focus();
      return;
    }

    if (editingId) {
      const index = state.profiles.findIndex((p) => p.id === editingId);
      if (index === -1) {
        setMessage(els.formMessage, "Profile not found. It may have been deleted.", "error");
        resetForm();
        return;
      }

      const updated = {
        ...state.profiles[index],
        workspaceId: workspaceId,
        title: title,
        context: context,
        updatedAt: Date.now()
      };

      const previous = state.profiles[index];
      state.profiles[index] = updated;
      const saved = await storageSet({ [CONFIG.STORAGE_KEYS.PROFILES]: state.profiles });
      if (!saved) {
        state.profiles[index] = previous;
        setMessage(els.formMessage, "Could not save changes. Please try again.", "error");
        return;
      }

      revealWorkspace(workspaceId);
      resetForm();
      setMessage(els.formMessage, "Profile updated.", "success");
      render();
      return;
    }

    // New profile: enforce free limit.
    if (!state.isPro && state.profiles.length >= CONFIG.MAX_FREE_PROFILES) {
      showUpgradeBanner("profile");
      setMessage(els.formMessage, "Free plan limit reached. Upgrade to save more profiles.", "error");
      return;
    }

    const newProfile = {
      id: generateId("pf"),
      workspaceId: workspaceId,
      title: title,
      context: context,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    state.profiles.push(newProfile);
    const saved = await storageSet({ [CONFIG.STORAGE_KEYS.PROFILES]: state.profiles });
    if (!saved) {
      state.profiles.pop();
      setMessage(els.formMessage, "Could not save profile. Please try again.", "error");
      return;
    }

    revealWorkspace(workspaceId);
    resetForm();
    setMessage(els.formMessage, "Profile saved.", "success");
    render();
  }

  async function deleteProfile(profileId) {
    const profile = state.profiles.find((p) => p.id === profileId);
    if (!profile) return;

    const confirmed = window.confirm(
      "Delete \"" + profile.title + "\"?\n\nThis cannot be undone."
    );
    if (!confirmed) return;

    state.profiles = state.profiles.filter((p) => p.id !== profileId);
    const saved = await storageSet({ [CONFIG.STORAGE_KEYS.PROFILES]: state.profiles });
    if (!saved) {
      setMessage(els.formMessage, "Could not delete profile. Please try again.", "error");
      await loadState();
      render();
      return;
    }

    if (state.editingId === profileId) {
      resetForm();
    }

    clearFormMessage();
    render();
    setMessage(els.formMessage, "Profile deleted.", "success");
  }

  async function copyProfile(profileId) {
    const profile = state.profiles.find((p) => p.id === profileId);
    if (!profile) return;

    try {
      await navigator.clipboard.writeText(profile.context);
      setMessage(els.formMessage, "Copied \"" + truncate(profile.title, 28) + "\" to clipboard.", "success");
    } catch (error) {
      // Fallback for environments where clipboard API is restricted.
      const textarea = document.createElement("textarea");
      textarea.value = profile.context;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "absolute";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      let copied = false;
      try {
        copied = document.execCommand("copy");
      } catch (e) {
        copied = false;
      }
      document.body.removeChild(textarea);

      if (copied) {
        setMessage(els.formMessage, "Copied \"" + truncate(profile.title, 28) + "\" to clipboard.", "success");
      } else {
        setMessage(els.formMessage, "Could not copy to clipboard.", "error");
      }
    }
  }

  function handleProfileListClick(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) return;

    const action = button.dataset.action;
    const profileId = button.dataset.id;
    if (!action || !profileId) return;

    if (action === "edit") {
      startEdit(profileId);
      return;
    }

    if (action === "copy") {
      copyProfile(profileId);
      return;
    }

    if (action === "delete") {
      deleteProfile(profileId);
    }
  }

  // ============================================================
  // WORKSPACE ACTIONS
  // ============================================================
  function handleWorkspaceChipsClick(event) {
    const button = event.target.closest("button");
    if (!button || !els.workspaceChips.contains(button)) return;

    if (button.dataset.action === "new-workspace") {
      openWorkspaceForm();
      return;
    }

    const workspaceId = button.dataset.workspaceId;
    if (!workspaceId) return;

    closeWorkspaceForm();
    closeWorkspaceEditors();
    state.activeWorkspaceId = workspaceId === ALL_WORKSPACES ? null : workspaceId;
    syncProfileWorkspaceSelect();
    renderWorkspaceChips();
    renderWorkspaceManage();
    renderProfiles();
  }

  function openWorkspaceForm() {
    if (!state.isPro && state.workspaces.length >= CONFIG.MAX_FREE_WORKSPACES) {
      showUpgradeBanner("workspace");
      return;
    }

    closeWorkspaceEditors();
    els.workspaceForm.hidden = false;
    els.workspaceName.value = "";
    state.newWorkspaceColor = pickNextWorkspaceColor();
    setMessage(els.workspaceMessage, "", null);
    setMessage(els.workspaceFormMessage, "", null);
    renderColorSwatches();
    renderWorkspaceChips();
    els.workspaceName.focus();
  }

  function closeWorkspaceForm() {
    els.workspaceForm.hidden = true;
    els.workspaceName.value = "";
    setMessage(els.workspaceMessage, "", null);
    setMessage(els.workspaceFormMessage, "", null);
    renderWorkspaceChips();
  }

  function handleColorSwatchClick(event) {
    const swatch = event.target.closest("button[data-color]");
    if (!swatch) return;
    // Colors come from the fixed palette only; ignore anything else.
    if (!WORKSPACE_COLOR_VALUES.includes(swatch.dataset.color)) return;
    state.newWorkspaceColor = swatch.dataset.color;
    renderColorSwatches();
  }

  function closeRenameWorkspaceForm() {
    els.renameWorkspaceForm.hidden = true;
    els.renameWorkspaceName.value = "";
    setMessage(els.renameWorkspaceMessage, "", null);
  }

  function closeDeleteWorkspaceForm() {
    els.deleteWorkspaceForm.hidden = true;
    els.deleteWorkspaceDestination.innerHTML = "";
    setMessage(els.deleteWorkspaceMessage, "", null);
  }

  function closeWorkspaceEditors() {
    closeRenameWorkspaceForm();
    closeDeleteWorkspaceForm();
  }

  function openRenameWorkspaceForm() {
    const workspace = findWorkspace(state.activeWorkspaceId);
    if (!workspace) return;

    closeWorkspaceForm();
    closeDeleteWorkspaceForm();
    els.renameWorkspaceForm.hidden = false;
    els.renameWorkspaceName.value = workspace.name;
    setMessage(els.renameWorkspaceMessage, "", null);
    els.renameWorkspaceName.focus();
  }

  async function handleRenameWorkspace(event) {
    event.preventDefault();
    const workspace = findWorkspace(state.activeWorkspaceId);
    if (!workspace) {
      setMessage(els.renameWorkspaceMessage, "Workspace not found. Refresh and try again.", "error");
      return;
    }

    const name = normalizeText(els.renameWorkspaceName.value).slice(0, MAX_WORKSPACE_NAME_LENGTH);
    if (!name) {
      setMessage(els.renameWorkspaceMessage, "Workspace name is required.", "error");
      els.renameWorkspaceName.focus();
      return;
    }

    const index = state.workspaces.findIndex((item) => item.id === workspace.id);
    if (index === -1) {
      setMessage(els.renameWorkspaceMessage, "Workspace not found. Refresh and try again.", "error");
      return;
    }

    const duplicate = state.workspaces.some(
      (item) => item.id !== workspace.id && item.name.toLowerCase() === name.toLowerCase()
    );
    const previous = state.workspaces[index];
    state.workspaces[index] = { ...previous, name: name, updatedAt: Date.now() };

    const saved = await storageSet({ [CONFIG.STORAGE_KEYS.WORKSPACES]: state.workspaces });
    if (!saved) {
      state.workspaces[index] = previous;
      setMessage(els.renameWorkspaceMessage, "Could not rename workspace. Please try again.", "error");
      return;
    }

    closeRenameWorkspaceForm();
    render();
    setMessage(
      els.workspaceMessage,
      duplicate ? "Workspace renamed. Another workspace already uses this name." : "Workspace renamed.",
      "success"
    );
  }

  function renderDeleteWorkspaceDestinations(excludeId) {
    els.deleteWorkspaceDestination.innerHTML = "";

    state.workspaces
      .filter((workspace) => workspace.id !== excludeId)
      .forEach((workspace) => {
        const option = document.createElement("option");
        option.value = workspace.id;
        option.textContent = workspace.name;
        els.deleteWorkspaceDestination.appendChild(option);
      });
  }

  async function handleDeleteWorkspaceClick() {
    const workspace = findWorkspace(state.activeWorkspaceId);
    if (!workspace) return;

    if (state.workspaces.length <= 1) {
      setMessage(els.workspaceMessage, "The last workspace cannot be deleted.", "error");
      return;
    }

    const profileCount = state.profiles.filter(
      (profile) => profile.workspaceId === workspace.id
    ).length;

    if (profileCount === 0) {
      const confirmed = window.confirm(
        "Delete workspace \"" + workspace.name + "\"?\n\nThis cannot be undone."
      );
      if (!confirmed) return;
      await deleteWorkspaceRecord(workspace.id, null);
      return;
    }

    closeWorkspaceForm();
    closeRenameWorkspaceForm();
    renderDeleteWorkspaceDestinations(workspace.id);
    els.deleteWorkspaceText.textContent = pluralize(profileCount, "profile") +
      " in \"" + workspace.name + "\" will move to the workspace you choose. No profiles are deleted.";
    setMessage(els.deleteWorkspaceMessage, "", null);
    els.deleteWorkspaceForm.hidden = false;
    els.deleteWorkspaceDestination.focus();
  }

  async function handleDeleteWorkspace(event) {
    event.preventDefault();
    const workspace = findWorkspace(state.activeWorkspaceId);
    if (!workspace) {
      setMessage(els.deleteWorkspaceMessage, "Workspace not found. Refresh and try again.", "error");
      return;
    }

    const destination = findWorkspace(els.deleteWorkspaceDestination.value);
    if (!destination || destination.id === workspace.id) {
      setMessage(els.deleteWorkspaceMessage, "Choose a destination workspace.", "error");
      return;
    }

    await deleteWorkspaceRecord(workspace.id, destination.id);
  }

  async function deleteWorkspaceRecord(workspaceId, destinationId) {
    const workspace = findWorkspace(workspaceId);
    if (!workspace || state.workspaces.length <= 1) return false;

    const previousProfiles = state.profiles;
    const previousWorkspaces = state.workspaces;
    const timestamp = Date.now();
    const wasEditingDeletedWorkspace = Boolean(
      state.editingId && previousProfiles.some(
        (profile) => profile.id === state.editingId && profile.workspaceId === workspaceId
      )
    );

    let movedCount = 0;
    const profiles = destinationId
      ? previousProfiles.map((profile) => {
          if (profile.workspaceId !== workspaceId) return profile;
          movedCount += 1;
          return { ...profile, workspaceId: destinationId, updatedAt: timestamp };
        })
      : previousProfiles;
    const workspaces = previousWorkspaces.filter((item) => item.id !== workspaceId);
    const payload = { [CONFIG.STORAGE_KEYS.WORKSPACES]: workspaces };
    if (destinationId) {
      payload[CONFIG.STORAGE_KEYS.PROFILES] = profiles;
    }

    state.profiles = profiles;
    state.workspaces = workspaces;
    const saved = await storageSet(payload);
    if (!saved) {
      state.profiles = previousProfiles;
      state.workspaces = previousWorkspaces;
      const messageTarget = els.deleteWorkspaceForm.hidden ? els.workspaceMessage : els.deleteWorkspaceMessage;
      setMessage(messageTarget, "Could not delete workspace. Please try again.", "error");
      return false;
    }

    state.activeWorkspaceId = null;
    closeWorkspaceEditors();
    if (wasEditingDeletedWorkspace) {
      resetForm();
    }
    render();

    const destination = destinationId ? findWorkspace(destinationId) : null;
    setMessage(
      els.workspaceMessage,
      destination
        ? "Workspace deleted. " + pluralize(movedCount, "profile") + " moved to \"" + destination.name + "\"."
        : "Workspace deleted.",
      "success"
    );
    return true;
  }

  async function handleCreateWorkspace(event) {
    event.preventDefault();
    setMessage(els.workspaceFormMessage, "", null);

    if (!state.isPro && state.workspaces.length >= CONFIG.MAX_FREE_WORKSPACES) {
      showUpgradeBanner("workspace");
      return;
    }

    const name = normalizeText(els.workspaceName.value).slice(0, MAX_WORKSPACE_NAME_LENGTH);
    if (!name) {
      setMessage(els.workspaceFormMessage, "Workspace name is required.", "error");
      els.workspaceName.focus();
      return;
    }

    const duplicate = state.workspaces.some(
      (workspace) => workspace.name.toLowerCase() === name.toLowerCase()
    );

    const workspace = {
      id: generateId("ws"),
      name: name,
      color: WORKSPACE_COLOR_VALUES.includes(state.newWorkspaceColor)
        ? state.newWorkspaceColor
        : DEFAULT_WORKSPACE_COLOR,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    state.workspaces.push(workspace);
    const saved = await storageSet({ [CONFIG.STORAGE_KEYS.WORKSPACES]: state.workspaces });
    if (!saved) {
      state.workspaces.pop();
      setMessage(els.workspaceFormMessage, "Could not create workspace. Please try again.", "error");
      return;
    }

    state.activeWorkspaceId = workspace.id;
    syncProfileWorkspaceSelect();
    closeWorkspaceForm();
    render();
    setMessage(
      els.workspaceMessage,
      duplicate ? "Workspace created. Another workspace already uses this name." : "Workspace created.",
      "success"
    );
  }

  // ============================================================
  // LICENSE UI
  // ============================================================
  function toggleLicensePanel() {
    const isHidden = els.licensePanel.hidden;
    els.licensePanel.hidden = !isHidden;
    els.toggleLicenseBtn.setAttribute("aria-expanded", String(isHidden));
    if (isHidden) {
      els.licenseKeyInput.focus();
    }
  }

  async function handleVerifyLicense() {
    const key = String(els.licenseKeyInput.value || "").trim();
    setMessage(els.licenseMessage, "", null);

    if (!key) {
      setMessage(els.licenseMessage, "Please enter a license key.", "error");
      els.licenseKeyInput.focus();
      return;
    }

    els.verifyLicenseBtn.disabled = true;
    els.verifyLicenseBtn.textContent = "Verifying...";
    setMessage(els.licenseMessage, "Verifying license...", null);

    try {
      const result = await verifyLicenseKey(key);

      if (result.valid) {
        const saved = await storageSet({
          [CONFIG.STORAGE_KEYS.IS_PRO]: true,
          [CONFIG.STORAGE_KEYS.LICENSE_KEY]: key
        });
        if (!saved) {
          setMessage(els.licenseMessage, "License verified, but saving Pro status failed. Please try again.", "error");
          return;
        }
        state.isPro = true;
        setMessage(els.licenseMessage, result.message || "Pro unlocked.", "success");
        els.licenseKeyInput.value = "";
        els.upgradeBanner.hidden = true;
        render();
      } else {
        setMessage(els.licenseMessage, result.message || "Invalid license key.", "error");
      }
    } catch (error) {
      console.error("[ContextBridge] License verification failed:", error);
      setMessage(els.licenseMessage, "Verification failed. Please try again.", "error");
    } finally {
      els.verifyLicenseBtn.disabled = false;
      els.verifyLicenseBtn.textContent = "Verify";
    }
  }

  // ============================================================
  // SMART FEATURES (ML)
  // ============================================================
  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, message: "Smart features are unavailable right now." });
            return;
          }
          resolve(response || { ok: false, message: "No response from the smart-feature service." });
        });
      } catch (error) {
        resolve({ ok: false, message: "Smart features are unavailable right now." });
      }
    });
  }

  function toggleMlPanel() {
    const isHidden = els.mlPanel.hidden;
    els.mlPanel.hidden = !isHidden;
    els.toggleMlBtn.setAttribute("aria-expanded", String(isHidden));
    if (isHidden) {
      loadMlSettings();
    }
  }

  function updateMlRuntimeVisibility() {
    const isCloud = els.mlRuntime.value === "cloud";
    els.mlCloudFields.hidden = !isCloud;
    els.mlCloudProvider.disabled = !isCloud;
  }

  function describeMlCapabilities(caps) {
    if (!caps || caps.ok === false) {
      return caps && caps.message ? caps.message : "Could not read smart-feature settings.";
    }
    if (!caps.pro) {
      return "Smart features are included in Pro. Save settings now and they apply after you unlock.";
    }
    switch (caps.runtime) {
      case "off":
        return "Smart features are off.";
      case "ondevice":
        return caps.builtInAI && caps.builtInAI.available
          ? "On-device mode: Chrome's built-in AI is ready. Falls back to local heuristics."
          : "On-device mode: " + ((caps.builtInAI && caps.builtInAI.reason) ||
            "Chrome's built-in AI is unavailable, so local heuristics will be used.");
      case "cloud":
        if (!caps.cloudConsent) return "Cloud mode needs consent before it can send text.";
        if (!caps.hasApiKey) return "Cloud mode needs an API key. Local heuristics are used until then.";
        if (!caps.hostPermission) return "Cloud mode needs permission for the provider origin.";
        return "Cloud mode is ready. " + (caps.cloudProvider === "openai" ? "OpenAI" : "Gemini") +
          " handles summaries and search; local fallback stays available.";
      default:
        return "Local heuristics run on this device with no network calls.";
    }
  }

  async function loadMlSettings() {
    const caps = await sendRuntimeMessage({ action: "ml:getCapabilities" });
    if (caps && caps.ok !== false) {
      els.mlRuntime.value = caps.runtime || CONFIG.ML.DEFAULT_RUNTIME || "heuristic";
      els.mlCloudProvider.value = caps.cloudProvider === "openai" ? "openai" : "gemini";
      els.mlConsent.checked = Boolean(caps.cloudConsent);
      els.mlRememberKey.checked = Boolean(caps.rememberApiKey);
    }
    updateMlRuntimeVisibility();
    setMessage(els.mlMessage, describeMlCapabilities(caps), caps && caps.ok === false ? "error" : null);
  }

  async function handleSaveMlSettings() {
    const runtime = els.mlRuntime.value || "heuristic";
    const cloudProvider = els.mlCloudProvider.value === "openai" ? "openai" : "gemini";
    const apiKey = String(els.mlApiKey.value || "").trim();
    const rememberApiKey = els.mlRememberKey.checked;
    const cloudConsent = els.mlConsent.checked;

    setMessage(els.mlMessage, "", null);

    if (runtime === "cloud") {
      if (!cloudConsent) {
        setMessage(els.mlMessage, "Confirm what leaves your device before saving cloud mode.", "error");
        return;
      }
      const origin = CLOUD_PERMISSION_ORIGINS[cloudProvider];
      const granted = await requestOriginPermission(origin);
      if (!granted) {
        setMessage(els.mlMessage, "Permission for the cloud provider origin was not granted.", "error");
        return;
      }
    }

    els.saveMlSettingsBtn.disabled = true;
    els.saveMlSettingsBtn.textContent = "Saving...";
    try {
      const result = await sendRuntimeMessage({
        action: "ml:saveSettings",
        settings: {
          runtime: runtime,
          cloudProvider: cloudProvider,
          apiKey: apiKey,
          rememberApiKey: rememberApiKey,
          cloudConsent: cloudConsent
        }
      });

      if (!result || result.ok === false) {
        setMessage(els.mlMessage, (result && result.message) || "Could not save smart-feature settings.", "error");
        return;
      }

      els.mlApiKey.value = "";
      setMessage(els.mlMessage, describeMlCapabilities(result), "success");
      updateMlRuntimeVisibility();
    } finally {
      els.saveMlSettingsBtn.disabled = false;
      els.saveMlSettingsBtn.textContent = "Save smart settings";
    }
  }

  async function handleClearMlCache() {
    els.clearMlCacheBtn.disabled = true;
    try {
      const result = await sendRuntimeMessage({ action: "ml:clearCache" });
      setMessage(
        els.mlMessage,
        result && result.ok !== false ? "Summary and embedding cache cleared." : "Could not clear the cache.",
        result && result.ok !== false ? "success" : "error"
      );
    } finally {
      els.clearMlCacheBtn.disabled = false;
    }
  }

  // ============================================================
  // INITIALIZATION
  // ============================================================
  async function loadState() {
    const rawData = await storageGet([
      CONFIG.STORAGE_KEYS.PROFILES,
      CONFIG.STORAGE_KEYS.WORKSPACES,
      CONFIG.STORAGE_KEYS.SCHEMA_VERSION,
      CONFIG.STORAGE_KEYS.IS_PRO,
      CONFIG.STORAGE_KEYS.LICENSE_KEY
    ]);

    const data = await migrateIfNeeded(rawData);

    const workspaces = normalizeWorkspaces(data[CONFIG.STORAGE_KEYS.WORKSPACES]);
    state.workspaces = workspaces.length > 0 ? workspaces : [createDefaultWorkspace()];

    if (state.activeWorkspaceId !== null && !findWorkspace(state.activeWorkspaceId)) {
      state.activeWorkspaceId = null;
    }

    const rawProfiles = Array.isArray(data[CONFIG.STORAGE_KEYS.PROFILES])
      ? data[CONFIG.STORAGE_KEYS.PROFILES]
      : [];

    // Sanitize profiles to avoid rendering corrupted storage entries.
    state.profiles = rawProfiles
      .filter((p) => p && typeof p === "object" && typeof p.id === "string")
      .map((p) => {
        const createdAt = typeof p.createdAt === "number" ? p.createdAt : Date.now();
        return {
          id: String(p.id),
          workspaceId: resolveWorkspaceId(p.workspaceId, state.workspaces),
          title: typeof p.title === "string" ? p.title : "Untitled profile",
          context: typeof p.context === "string" ? p.context : "",
          createdAt: createdAt,
          updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : createdAt
        };
      })
      .filter((p) => p.title.trim() && p.context.trim());

    state.isPro = Boolean(data[CONFIG.STORAGE_KEYS.IS_PRO]);
  }

  function bindEvents() {
    els.profileForm.addEventListener("submit", handleSave);
    els.profileWorkspace.addEventListener("change", clearFormMessage);
    els.profileContext.addEventListener("input", () => {
      updateCharCount();
      clearFormMessage();
    });
    els.profileTitle.addEventListener("input", clearFormMessage);
    els.cancelEditBtn.addEventListener("click", resetForm);
    els.dismissBannerBtn.addEventListener("click", () => {
      els.upgradeBanner.hidden = true;
    });
    els.profileList.addEventListener("click", handleProfileListClick);
    els.workspaceChips.addEventListener("click", handleWorkspaceChipsClick);
    els.workspaceForm.addEventListener("submit", handleCreateWorkspace);
    els.workspaceName.addEventListener("input", () => {
      setMessage(els.workspaceFormMessage, "", null);
    });
    els.colorSwatches.addEventListener("click", handleColorSwatchClick);
    els.cancelWorkspaceBtn.addEventListener("click", closeWorkspaceForm);
    els.renameWorkspaceBtn.addEventListener("click", openRenameWorkspaceForm);
    els.deleteWorkspaceBtn.addEventListener("click", handleDeleteWorkspaceClick);
    els.renameWorkspaceForm.addEventListener("submit", handleRenameWorkspace);
    els.renameWorkspaceName.addEventListener("input", () => {
      setMessage(els.renameWorkspaceMessage, "", null);
    });
    els.cancelRenameWorkspaceBtn.addEventListener("click", closeRenameWorkspaceForm);
    els.deleteWorkspaceForm.addEventListener("submit", handleDeleteWorkspace);
    els.deleteWorkspaceDestination.addEventListener("change", () => {
      setMessage(els.deleteWorkspaceMessage, "", null);
    });
    els.cancelDeleteWorkspaceBtn.addEventListener("click", closeDeleteWorkspaceForm);
    els.toggleLicenseBtn.addEventListener("click", toggleLicensePanel);
    els.verifyLicenseBtn.addEventListener("click", handleVerifyLicense);
    els.licenseKeyInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        handleVerifyLicense();
      }
    });
    els.toggleMlBtn.addEventListener("click", toggleMlPanel);
    els.mlRuntime.addEventListener("change", updateMlRuntimeVisibility);
    els.saveMlSettingsBtn.addEventListener("click", handleSaveMlSettings);
    els.clearMlCacheBtn.addEventListener("click", handleClearMlCache);
  }

  async function init() {
    bindEvents();
    updateCharCount();
    await loadState();
    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
