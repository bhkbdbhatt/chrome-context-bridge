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
  const CONFIG = {
    CHECKOUT_URL: "https://your-store.gumroad.com/l/contextbridge-ai-pro",
    MAX_FREE_PROFILES: 3,
    STORAGE_KEYS: {
      PROFILES: "profiles",
      IS_PRO: "isPro",
      LICENSE_KEY: "licenseKey"
    },
    // Hardcoded test key for local Pro UI testing.
    TEST_LICENSE_KEY: "PRO-TEST-2026",
    // Set to "gumroad" or "lemonsqueezy" when wiring a real provider.
    LICENSE_PROVIDER: "gumroad",
    GUMROAD_PRODUCT_ID: "YOUR_GUMROAD_PRODUCT_ID",
    LEMONSQUEEZY_API_KEY: "YOUR_LEMON_SQUEEZY_API_KEY"
  };

  // ============================================================
  // STATE
  // ============================================================
  const state = {
    profiles: [],
    isPro: false,
    editingId: null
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
    profileTitle: document.getElementById("profile-title"),
    profileContext: document.getElementById("profile-context"),
    charCount: document.getElementById("char-count"),
    formMessage: document.getElementById("form-message"),
    formModeLabel: document.getElementById("form-mode-label"),
    saveBtnLabel: document.getElementById("save-btn-label"),
    cancelEditBtn: document.getElementById("cancel-edit-btn"),
    upgradeBanner: document.getElementById("upgrade-banner"),
    dismissBannerBtn: document.getElementById("dismiss-banner-btn"),
    profileList: document.getElementById("profile-list"),
    profileCount: document.getElementById("profile-count"),
    emptyState: document.getElementById("empty-state"),
    toggleLicenseBtn: document.getElementById("toggle-license-btn"),
    licensePanel: document.getElementById("license-panel"),
    licenseKeyInput: document.getElementById("license-key-input"),
    verifyLicenseBtn: document.getElementById("verify-license-btn"),
    licenseMessage: document.getElementById("license-message"),
    upgradeBtn: document.getElementById("upgrade-btn")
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
  // UTILITIES
  // ============================================================
  function generateId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "pf_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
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

  function updateCharCount() {
    const length = els.profileContext.value.length;
    els.charCount.textContent = length + " / 4000";
  }

  // ============================================================
  // LICENSE VERIFICATION
  // ============================================================
  /**
   * Verifies a license key.
   * - Accepts the local test key "PRO-TEST-2026" for immediate Pro unlock.
   * - Includes real API templates for Gumroad and Lemon Squeezy.
   *
   * @param {string} key - The license key to verify.
   * @returns {Promise<{valid: boolean, message: string}>}
   */
  async function verifyLicenseKey(key) {
    const trimmedKey = String(key || "").trim();

    if (!trimmedKey) {
      return { valid: false, message: "Please enter a license key." };
    }

    // Local test key for development/testing.
    if (trimmedKey === CONFIG.TEST_LICENSE_KEY) {
      return { valid: true, message: "Test license verified. Pro unlocked locally." };
    }

    // ---- Gumroad License Verification Template ----
    // Uncomment and configure CONFIG.GUMROAD_PRODUCT_ID to use.
    /*
    try {
      const response = await fetch("https://api.gumroad.com/v2/licenses/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          product_id: CONFIG.GUMROAD_PRODUCT_ID,
          license_key: trimmedKey,
          increment_uses_count: "false"
        })
      });

      const data = await response.json();
      const purchase = data && data.purchase;
      const isValid = Boolean(
        data &&
        data.success &&
        purchase &&
        !purchase.refunded &&
        !purchase.disputed &&
        !purchase.chargebacked
      );

      if (isValid) {
        return { valid: true, message: "License verified. Pro unlocked." };
      }

      return { valid: false, message: "License key is invalid or has been refunded." };
    } catch (error) {
      console.error("[ContextBridge] Gumroad verification error:", error);
      return { valid: false, message: "Could not verify license. Check your connection and try again." };
    }
    */

    // ---- Lemon Squeezy License Verification Template ----
    // Uncomment and configure CONFIG.LEMONSQUEEZY_API_KEY to use.
    /*
    try {
      const response = await fetch("https://api.lemonsqueezy.com/v1/licenses/validate", {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json"
          // For some setups you may also include:
          // "Authorization": "Bearer " + CONFIG.LEMONSQUEEZY_API_KEY
        },
        body: JSON.stringify({
          license_key: trimmedKey
        })
      });

      const data = await response.json();
      const status = data && data.license_key ? data.license_key.status : null;
      const isValid = Boolean(data && data.valid === true && status === "active");

      if (isValid) {
        return { valid: true, message: "License verified. Pro unlocked." };
      }

      return { valid: false, message: "License key is invalid or inactive." };
    } catch (error) {
      console.error("[ContextBridge] Lemon Squeezy verification error:", error);
      return { valid: false, message: "Could not verify license. Check your connection and try again." };
    }
    */

    // Default fallback when no real provider is configured.
    return {
      valid: false,
      message: "Invalid license key. Use PRO-TEST-2026 for local testing, or connect a license provider in popup.js."
    };
  }

  // ============================================================
  // RENDERING
  // ============================================================
  function renderPlanUI() {
    const count = state.profiles.length;
    const limit = CONFIG.MAX_FREE_PROFILES;

    if (state.isPro) {
      els.planPill.textContent = "Pro";
      els.planPill.classList.add("is-pro");
      els.planUsage.textContent = count + " Profile" + (count === 1 ? "" : "s") + " (Unlimited)";
      els.planStatus.classList.add("is-pro");
      els.upgradeBtn.classList.add("is-pro");
      els.upgradeBtn.textContent = "Pro Plan Active";
      els.upgradeBtn.setAttribute("aria-disabled", "true");
      els.upgradeBtn.removeAttribute("href");
      els.upgradeBtn.tabIndex = -1;
    } else {
      els.planPill.textContent = "Free";
      els.planPill.classList.remove("is-pro");
      els.planUsage.textContent = count + "/" + limit + " Profiles";
      els.planStatus.classList.remove("is-pro");
      els.upgradeBtn.classList.remove("is-pro");
      els.upgradeBtn.innerHTML = '<span class="btn-icon" aria-hidden="true">✦</span><span>Upgrade to Pro ($4.99)</span>';
      els.upgradeBtn.href = CONFIG.CHECKOUT_URL;
      els.upgradeBtn.removeAttribute("aria-disabled");
      els.upgradeBtn.tabIndex = 0;
    }
  }

  function renderProfiles() {
    els.profileList.innerHTML = "";
    els.profileCount.textContent = String(state.profiles.length);

    const hasProfiles = state.profiles.length > 0;
    els.emptyState.hidden = hasProfiles;

    if (!hasProfiles) {
      return;
    }

    const sorted = [...state.profiles].sort((a, b) => {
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

      const title = document.createElement("h3");
      title.className = "profile-title";
      title.textContent = profile.title;

      const meta = document.createElement("span");
      meta.className = "profile-meta";
      meta.textContent = formatRelativeTime(profile.updatedAt || profile.createdAt);

      top.appendChild(title);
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
        title: title,
        context: context,
        updatedAt: Date.now()
      };

      state.profiles[index] = updated;
      const saved = await storageSet({ [CONFIG.STORAGE_KEYS.PROFILES]: state.profiles });
      if (!saved) {
        setMessage(els.formMessage, "Could not save changes. Please try again.", "error");
        return;
      }

      resetForm();
      setMessage(els.formMessage, "Profile updated.", "success");
      render();
      return;
    }

    // New profile: enforce free limit.
    if (!state.isPro && state.profiles.length >= CONFIG.MAX_FREE_PROFILES) {
      els.upgradeBanner.hidden = false;
      setMessage(els.formMessage, "Free plan limit reached. Upgrade to save more profiles.", "error");
      return;
    }

    const newProfile = {
      id: generateId(),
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
        state.isPro = true;
        await storageSet({
          [CONFIG.STORAGE_KEYS.IS_PRO]: true,
          [CONFIG.STORAGE_KEYS.LICENSE_KEY]: key
        });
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
  // INITIALIZATION
  // ============================================================
  async function loadState() {
    const data = await storageGet([
      CONFIG.STORAGE_KEYS.PROFILES,
      CONFIG.STORAGE_KEYS.IS_PRO,
      CONFIG.STORAGE_KEYS.LICENSE_KEY
    ]);

    const rawProfiles = Array.isArray(data[CONFIG.STORAGE_KEYS.PROFILES])
      ? data[CONFIG.STORAGE_KEYS.PROFILES]
      : [];

    // Sanitize profiles to avoid rendering corrupted storage entries.
    state.profiles = rawProfiles
      .filter((p) => p && typeof p === "object" && typeof p.id === "string")
      .map((p) => ({
        id: String(p.id),
        title: typeof p.title === "string" ? p.title : "Untitled profile",
        context: typeof p.context === "string" ? p.context : "",
        createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
        updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : (typeof p.createdAt === "number" ? p.createdAt : Date.now())
      }))
      .filter((p) => p.title.trim() && p.context.trim());

    state.isPro = Boolean(data[CONFIG.STORAGE_KEYS.IS_PRO]);
  }

  function bindEvents() {
    els.profileForm.addEventListener("submit", handleSave);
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
    els.toggleLicenseBtn.addEventListener("click", toggleLicensePanel);
    els.verifyLicenseBtn.addEventListener("click", handleVerifyLicense);
    els.licenseKeyInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        handleVerifyLicense();
      }
    });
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
