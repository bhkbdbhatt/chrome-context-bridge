/**
 * ContextBridge AI - Content Script
 * Injects a floating toolbar near AI chat inputs on ChatGPT, Claude, and Gemini.
 * Features:
 *  - "+ Context": insert a saved profile into the active prompt input
 *  - "⇄ Bridge Chat" (Pro): copy the current conversation for continuation elsewhere
 *
 * Privacy: all data is read from chrome.storage.local; no external requests.
 */

(() => {
  "use strict";

  // ============================================================
  // CONSTANTS
  // ============================================================
  const STORAGE_KEYS = {
    PROFILES: "profiles",
    WORKSPACES: "workspaces",
    IS_PRO: "isPro"
  };

  const DEFAULT_WORKSPACE_ID = "ws_default";
  const DEFAULT_WORKSPACE_NAME = "My workspace";
  const DEFAULT_WORKSPACE_COLOR = "#5ee6b0";
  const ALL_WORKSPACES = "all";
  const WORKSPACE_FILTER_THRESHOLD = 3;
  const HANDOFF_WARNING_THRESHOLD = 60000;
  const TRANSCRIPT_CONTINUATION = "Please review this context and continue helping me from where we left off.";
  const HANDOFF_CONTINUATION = "Pick up from the last message above. Ask me for anything missing before proposing changes.";

  const SHARED_CONFIG = (() => {
    try {
      return (typeof globalThis !== "undefined" && globalThis.ContextBridgeConfig) || {};
    } catch (error) {
      return {};
    }
  })();

  const BRIDGE_PRICE_LABEL = (SHARED_CONFIG.PRICE && SHARED_CONFIG.PRICE.label) || "\u20B91";
  const CHECKOUT_URL = SHARED_CONFIG.CHECKOUT_URL || "";
  const PAYMENTS_MODE = SHARED_CONFIG.PAYMENTS_MODE || "legacy";
  const RAZORPAY_PAYMENT_LINK = SHARED_CONFIG.RAZORPAY_PAYMENT_LINK || "";
  const PAYMENT_URL = PAYMENTS_MODE === "razorpay" &&
    RAZORPAY_PAYMENT_LINK &&
    RAZORPAY_PAYMENT_LINK.indexOf("YOUR_") === -1
    ? RAZORPAY_PAYMENT_LINK
    : CHECKOUT_URL;

  const HOST = window.location.hostname;
  const PLATFORM = detectPlatform(HOST);

  const SELECTORS = {
    chatgpt: {
      input: [
        "#prompt-textarea",
        "textarea[data-id='root']",
        "div[contenteditable='true'][data-placeholder]",
        "textarea[placeholder*='Message']",
        "div.ProseMirror[contenteditable='true']"
      ],
      messages: [
        "[data-message-author-role]",
        "[data-message-id]"
      ],
      userMarker: "[data-message-author-role='user']",
      assistantMarker: "[data-message-author-role='assistant']"
    },
    claude: {
      input: [
        "div.ProseMirror[contenteditable='true']",
        "div[contenteditable='true'][aria-label*='Message']",
        "div[contenteditable='true'][data-placeholder]",
        "fieldset div[contenteditable='true']",
        "textarea[placeholder*='Message']"
      ],
      messages: [
        "[data-testid='user-message']",
        ".font-claude-message",
        "[data-is-streaming]",
        ".font-user-message"
      ],
      userMarker: "[data-testid='user-message'], .font-user-message, [class*='user-message']",
      assistantMarker: ".font-claude-message, [data-is-streaming], [class*='claude-message']"
    },
    gemini: {
      input: [
        "rich-textarea div.ql-editor[contenteditable='true']",
        "div.ql-editor[contenteditable='true']",
        "rich-textarea .textarea",
        "div[contenteditable='true'][aria-label*='Enter a prompt']",
        "div[contenteditable='true'][aria-label*='prompt']",
        "textarea[aria-label*='Enter a prompt']"
      ],
      messages: [
        "message-content",
        ".query-text",
        ".model-response-text",
        ".message-content",
        "user-query",
        "model-response"
      ],
      userMarker: ".query-text, user-query, [data-message-author-role='user'], .user-query",
      assistantMarker: ".model-response-text, model-response, message-content.model-response-text, [data-message-author-role='model']"
    }
  };

  // ============================================================
  // STATE
  // ============================================================
  const state = {
    profiles: [],
    workspaces: [],
    isPro: false,
    toolbarEl: null,
    popoverEl: null,
    modalEl: null,
    toastEl: null,
    toastTimer: null,
    currentInputEl: null,
    observer: null,
    refreshTimer: null,
    popoverOpen: false,
    popoverWorkspaceFilter: ALL_WORKSPACES,
    lastProfileId: null,
    mlRuntime: "heuristic",
    mlPro: false,
    mlCapabilities: null,
    searchQuery: "",
    searchResultIds: null,
    searchMode: "",
    searchWarning: "",
    searchTimer: null,
    searchRequestId: 0,
    handoffSummary: "",
    handoffSummaryMode: "",
    handoffSummaryLoading: false,
    handoffSummaryWarning: "",
    handoffSummaryProfileId: "",
    handoffSummaryRequestId: 0,
    handoffSuggestion: null
  };

  // ============================================================
  // PLATFORM DETECTION
  // ============================================================
  function detectPlatform(hostname) {
    if (hostname.includes("chatgpt.com")) return "chatgpt";
    if (hostname.includes("claude.ai")) return "claude";
    if (hostname.includes("gemini.google.com")) return "gemini";
    return "unknown";
  }

  function getPlatformLabel() {
    switch (PLATFORM) {
      case "chatgpt": return "ChatGPT";
      case "claude": return "Claude";
      case "gemini": return "Gemini";
      default: return "AI";
    }
  }

  // ============================================================
  // STORAGE
  // ============================================================
  function storageGet(keys) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(keys, (result) => {
          if (chrome.runtime.lastError) {
            console.warn("[ContextBridge] Storage read error:", chrome.runtime.lastError.message);
            resolve({});
            return;
          }
          resolve(result || {});
        });
      } catch (error) {
        console.warn("[ContextBridge] Storage unavailable:", error);
        resolve({});
      }
    });
  }

  function createMemoryWorkspace() {
    return {
      id: DEFAULT_WORKSPACE_ID,
      name: DEFAULT_WORKSPACE_NAME,
      color: DEFAULT_WORKSPACE_COLOR,
      createdAt: 0,
      updatedAt: 0
    };
  }

  function normalizeWorkspaces(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const workspaces = list
      .filter((workspace) => (
        workspace &&
        typeof workspace === "object" &&
        typeof workspace.id === "string" &&
        String(workspace.name || "").trim()
      ))
      .map((workspace) => {
        const createdAt = typeof workspace.createdAt === "number" ? workspace.createdAt : 0;
        return {
          id: String(workspace.id),
          name: String(workspace.name).replace(/\s+/g, " ").trim().slice(0, 40),
          color: typeof workspace.color === "string" ? workspace.color : DEFAULT_WORKSPACE_COLOR,
          createdAt: createdAt,
          updatedAt: typeof workspace.updatedAt === "number" ? workspace.updatedAt : createdAt
        };
      });

    // Read-only fallback so the popover always has a container, even before
    // the popup has migrated legacy data.
    return workspaces.length > 0 ? workspaces : [createMemoryWorkspace()];
  }

  function normalizeProfiles(raw, workspaces) {
    const knownIds = new Set(workspaces.map((workspace) => workspace.id));
    const fallbackId = workspaces[0].id;
    const list = Array.isArray(raw) ? raw : [];

    return list
      .filter((profile) => profile && typeof profile === "object" && typeof profile.id === "string")
      .map((profile) => {
        const createdAt = typeof profile.createdAt === "number" ? profile.createdAt : 0;
        return {
          id: String(profile.id),
          workspaceId: typeof profile.workspaceId === "string" && knownIds.has(profile.workspaceId)
            ? profile.workspaceId
            : fallbackId,
          title: typeof profile.title === "string" ? profile.title : "Untitled profile",
          context: typeof profile.context === "string" ? profile.context : "",
          createdAt: createdAt,
          updatedAt: typeof profile.updatedAt === "number" ? profile.updatedAt : createdAt
        };
      })
      .filter((profile) => profile.title.trim() && profile.context.trim());
  }

  async function loadData() {
    const data = await storageGet([
      STORAGE_KEYS.PROFILES,
      STORAGE_KEYS.WORKSPACES,
      STORAGE_KEYS.IS_PRO
    ]);

    // content.js never migrates or writes profiles/workspaces; it only reads
    // and coerces them in memory to avoid cross-surface write races.
    state.workspaces = normalizeWorkspaces(data[STORAGE_KEYS.WORKSPACES]);
    state.profiles = normalizeProfiles(data[STORAGE_KEYS.PROFILES], state.workspaces);
    state.isPro = Boolean(data[STORAGE_KEYS.IS_PRO]);
  }

  function listenForStorageChanges() {
    if (!chrome.storage || !chrome.storage.onChanged) return;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      let shouldRefresh = false;

      if (changes[STORAGE_KEYS.WORKSPACES]) {
        state.workspaces = normalizeWorkspaces(changes[STORAGE_KEYS.WORKSPACES].newValue);
        state.profiles = normalizeProfiles(state.profiles, state.workspaces);
        shouldRefresh = true;
      }

      if (changes[STORAGE_KEYS.PROFILES]) {
        state.profiles = normalizeProfiles(changes[STORAGE_KEYS.PROFILES].newValue, state.workspaces);
        shouldRefresh = true;
      }

      if (changes[STORAGE_KEYS.IS_PRO]) {
        state.isPro = Boolean(changes[STORAGE_KEYS.IS_PRO].newValue);
        updateBridgeLockState();
        shouldRefresh = true;
      }

      if (shouldRefresh && state.popoverOpen) {
        renderPopoverContent();
        positionPopover();
      }
    });
  }

  // ============================================================
  // SMART FEATURES (ML BROKER)
  // ============================================================
  function sendBridgeMessage(message) {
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

  async function refreshMlCapabilities() {
    const caps = await sendBridgeMessage({ action: "ml:getCapabilities" });
    if (caps && caps.ok) {
      state.mlRuntime = caps.runtime || "heuristic";
      state.mlPro = Boolean(caps.pro);
      state.mlCapabilities = caps;
    }
    return caps;
  }

  function sliceText(text, maxLength) {
    const value = String(text || "");
    if (value.length <= maxLength) return value;
    return value.slice(0, maxLength);
  }

  function transcriptToText(transcript) {
    const messages = transcript && Array.isArray(transcript.messages) ? transcript.messages : [];
    return messages.map((message) => message.role + ":\n" + message.text).join("\n\n");
  }

  function localSearchIds(query) {
    const ML = globalThis.ContextBridgeML;
    if (ML && typeof ML.scoreProfiles === "function") {
      try {
        return ML.scoreProfiles(query, state.profiles, { useEmbeddings: true })
          .filter((item) => item.score > 0.03)
          .map((item) => item.id);
      } catch (error) {
        // Fall through to the plain keyword scan below.
      }
    }
    const needle = String(query || "").toLowerCase();
    return state.profiles
      .filter((profile) => ((profile.title || "") + " " + (profile.context || "")).toLowerCase().indexOf(needle) !== -1)
      .map((profile) => profile.id);
  }

  function scheduleProfileSearch(rawQuery) {
    state.searchQuery = String(rawQuery || "");
    state.searchResultIds = null;
    state.searchMode = "";
    state.searchWarning = "";

    if (state.searchTimer) {
      clearTimeout(state.searchTimer);
      state.searchTimer = null;
    }

    const query = state.searchQuery.trim();
    if (query.length < 2) {
      state.searchRequestId += 1;
      renderPopoverContent();
      return;
    }

    const requestId = ++state.searchRequestId;
    renderPopoverContent();

    state.searchTimer = setTimeout(async () => {
      const response = await sendBridgeMessage({
        action: "ml:search",
        query: query,
        profiles: state.profiles
      });

      if (requestId !== state.searchRequestId) return;

      if (response && response.ok && Array.isArray(response.ids)) {
        state.searchResultIds = response.ids;
        state.searchMode = response.mode || "local";
        state.searchWarning = response.warning || "";
      } else {
        state.searchResultIds = localSearchIds(query);
        state.searchMode = "local-fallback";
        state.searchWarning = (response && response.message) || "";
      }

      if (state.popoverOpen) {
        renderPopoverContent();
        positionPopover();
      }
    }, 180);
  }

  function localExtractiveSummary(text) {
    const ML = globalThis.ContextBridgeML;
    if (ML && typeof ML.extractiveSummary === "function") {
      try {
        return ML.extractiveSummary(text, { maxPoints: 10, maxChars: 1600 });
      } catch (error) {
        // Fall through to the inline summary below.
      }
    }
    const sentences = String(text || "")
      .split(/(?<=[.!?])\s+|\n+/)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.length >= 24)
      .slice(0, 8);
    if (sentences.length === 0) {
      return "The conversation did not contain enough text for a local summary.";
    }
    return "**Current state**\n" + sentences.map((sentence) => "- " + truncateText(sentence, 240)).join("\n");
  }

  async function requestHandoffSummary(transcript, profile, onUpdate) {
    const text = transcriptToText(transcript);
    const requestId = ++state.handoffSummaryRequestId;
    if (!text.trim()) {
      state.handoffSummaryLoading = false;
      if (onUpdate) onUpdate();
      return;
    }

    state.handoffSummaryLoading = true;
    state.handoffSummary = "";
    state.handoffSummaryMode = "";
    state.handoffSummaryWarning = "";
    state.handoffSummaryProfileId = profile ? profile.id : "";
    if (onUpdate) onUpdate();

    const response = await sendBridgeMessage({
      action: "ml:summarize",
      transcriptText: sliceText(text, 120000),
      profileContext: profile ? profile.context : ""
    });

    // A newer request (dialog reopened or the selection changed) wins.
    if (requestId !== state.handoffSummaryRequestId) return;

    state.handoffSummaryLoading = false;
    if (response && response.ok && response.text) {
      state.handoffSummary = String(response.text);
      state.handoffSummaryMode = response.mode || "heuristic";
      state.handoffSummaryWarning = response.warning || "";
    } else {
      state.handoffSummary = localExtractiveSummary(text);
      state.handoffSummaryMode = "local-fallback";
      state.handoffSummaryWarning = (response && response.message) || "";
    }
    if (onUpdate) onUpdate();
  }

  async function requestHandoffWorkspaceSuggestion(transcript, onUpdate) {
    const text = transcriptToText(transcript);
    if (text.trim().length < 24 || state.workspaces.length < 2) return;

    const response = await sendBridgeMessage({
      action: "ml:suggestWorkspace",
      text: sliceText(text, 16000),
      workspaces: state.workspaces.map((workspace) => ({ id: workspace.id, name: workspace.name })),
      profiles: state.profiles
    });

    if (response && response.ok && response.suggestion) {
      state.handoffSuggestion = response.suggestion;
      state.handoffSuggestion.mode = response.mode || "heuristic";
      if (onUpdate) onUpdate();
    }
  }

  // ============================================================
  // DOM HELPERS
  // ============================================================
  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  }

  function findFirstVisible(selectors) {
    for (const selector of selectors) {
      const candidates = document.querySelectorAll(selector);
      for (const el of candidates) {
        if (isVisible(el)) return el;
      }
    }
    return null;
  }

  function findChatInput() {
    const config = SELECTORS[PLATFORM];
    if (!config) return null;
    return findFirstVisible(config.input);
  }

  function closestMatch(el, selector) {
    if (!el || !(el instanceof Element)) return null;
    try {
      return el.closest(selector);
    } catch (e) {
      return null;
    }
  }

  // ============================================================
  // TOOLBAR
  // ============================================================
  function createToolbar() {
    const toolbar = document.createElement("div");
    toolbar.id = "cb-ai-toolbar";
    toolbar.className = "cb-ai-toolbar";
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", "ContextBridge AI tools");

    const contextBtn = document.createElement("button");
    contextBtn.type = "button";
    contextBtn.className = "cb-ai-btn cb-ai-btn-context";
    contextBtn.id = "cb-ai-context-btn";
    contextBtn.setAttribute("aria-haspopup", "dialog");
    contextBtn.setAttribute("aria-expanded", "false");
    contextBtn.setAttribute("title", "Insert a saved context profile");
    contextBtn.innerHTML =
      '<span class="cb-ai-btn-icon" aria-hidden="true">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
      "</span>" +
      '<span class="cb-ai-btn-label">Context</span>';

    const bridgeBtn = document.createElement("button");
    bridgeBtn.type = "button";
    bridgeBtn.className = "cb-ai-btn cb-ai-btn-bridge";
    bridgeBtn.id = "cb-ai-bridge-btn";
    bridgeBtn.setAttribute("title", "Bridge Chat \u2014 unlock for " + BRIDGE_PRICE_LABEL);
    bridgeBtn.innerHTML =
      '<span class="cb-ai-btn-icon" aria-hidden="true">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M7 7h11l-3-3m3 3-3 3M17 17H6l3-3m-3 3 3 3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      "</span>" +
      '<span class="cb-ai-btn-label">Bridge Chat</span>' +
      '<span class="cb-ai-lock" id="cb-ai-lock-icon" aria-label="Pro feature">' +
      '<svg width="10" height="10" viewBox="0 0 24 24" fill="none"><rect x="5" y="10" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1.7"/><path d="M8 10V7a4 4 0 1 1 8 0v3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>' +
      "</span>";

    contextBtn.addEventListener("click", handleContextButtonClick);
    bridgeBtn.addEventListener("click", handleBridgeButtonClick);

    toolbar.appendChild(contextBtn);
    toolbar.appendChild(bridgeBtn);

    return toolbar;
  }

  function ensureToolbar() {
    const input = findChatInput();
    if (!input) {
      detachToolbar();
      return;
    }

    // If we already have a toolbar attached near the same input, keep it.
    if (state.toolbarEl && state.currentInputEl === input && document.contains(state.toolbarEl)) {
      updateBridgeLockState();
      return;
    }

    detachToolbar();

    const toolbar = createToolbar();
    state.toolbarEl = toolbar;
    state.currentInputEl = input;

    const placement = getToolbarPlacement(input);
    placement.parent.insertBefore(toolbar, placement.reference);
    updateBridgeLockState();
  }

  function getToolbarPlacement(input) {
    // Prefer placing the toolbar above the input's nearest form/composer container.
    const containerCandidates = [
      input.closest("form"),
      input.closest("fieldset"),
      input.closest("[data-testid*='composer']"),
      input.closest("[class*='composer']"),
      input.closest("[class*='input-area']"),
      input.closest("[class*='prompt']"),
      input.parentElement
    ].filter(Boolean);

    const container = containerCandidates[0] || input.parentElement || document.body;

    // If the container is a form/fieldset, insert before it when possible.
    if (container.tagName === "FORM" || container.tagName === "FIELDSET") {
      if (container.parentElement) {
        return { parent: container.parentElement, reference: container };
      }
    }

    // Otherwise insert before the container itself.
    if (container.parentElement) {
      return { parent: container.parentElement, reference: container };
    }

    // Fallback: insert before input.
    return { parent: input.parentElement || document.body, reference: input };
  }

  function detachToolbar() {
    closePopover();
    if (state.toolbarEl && state.toolbarEl.parentNode) {
      state.toolbarEl.parentNode.removeChild(state.toolbarEl);
    }
    state.toolbarEl = null;
    state.currentInputEl = null;
  }

  function updateBridgeLockState() {
    if (!state.toolbarEl) return;
    const lock = state.toolbarEl.querySelector("#cb-ai-lock-icon");
    const bridgeBtn = state.toolbarEl.querySelector("#cb-ai-bridge-btn");
    if (!lock || !bridgeBtn) return;

    if (state.isPro) {
      lock.classList.add("cb-ai-hidden");
      bridgeBtn.classList.remove("cb-ai-btn-locked");
      bridgeBtn.setAttribute("title", "Copy conversation to continue in another AI");
    } else {
      lock.classList.remove("cb-ai-hidden");
      bridgeBtn.classList.add("cb-ai-btn-locked");
      bridgeBtn.setAttribute("title", "Bridge Chat \u2014 unlock for " + BRIDGE_PRICE_LABEL);
    }
  }

  // ============================================================
  // POPOVER (CONTEXT PROFILES)
  // ============================================================
  function handleContextButtonClick(event) {
    event.preventDefault();
    event.stopPropagation();

    if (state.popoverOpen) {
      closePopover();
      return;
    }

    openPopover();
  }

  async function openPopover() {
    await loadData();
    await refreshMlCapabilities();
    closePopover();
    state.popoverWorkspaceFilter = ALL_WORKSPACES;
    state.searchQuery = "";
    state.searchResultIds = null;
    state.searchMode = "";
    state.searchWarning = "";
    state.searchRequestId += 1;
    if (state.searchTimer) {
      clearTimeout(state.searchTimer);
      state.searchTimer = null;
    }

    const popover = document.createElement("div");
    popover.id = "cb-ai-popover";
    popover.className = "cb-ai-popover";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "Saved context profiles");
    popover.setAttribute("aria-modal", "false");

    const header = document.createElement("div");
    header.className = "cb-ai-popover-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "cb-ai-popover-title-wrap";

    const title = document.createElement("p");
    title.className = "cb-ai-popover-title";
    title.textContent = "Context profiles";

    const subtitle = document.createElement("p");
    subtitle.className = "cb-ai-popover-subtitle";
    subtitle.textContent = "Click a profile to insert it into the prompt.";

    titleWrap.appendChild(title);
    titleWrap.appendChild(subtitle);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "cb-ai-icon-btn";
    closeBtn.setAttribute("aria-label", "Close profiles menu");
    closeBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
    closeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closePopover();
    });

    header.appendChild(titleWrap);
    header.appendChild(closeBtn);

    const searchWrap = document.createElement("div");
    searchWrap.className = "cb-ai-search-wrap";
    searchWrap.hidden = state.profiles.length === 0;

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "cb-ai-search-input";
    searchInput.id = "cb-ai-profile-search";
    searchInput.placeholder = "Search profiles by meaning";
    searchInput.setAttribute("aria-label", "Search saved context profiles");
    searchInput.setAttribute("autocomplete", "off");
    searchInput.addEventListener("input", () => scheduleProfileSearch(searchInput.value));
    searchWrap.appendChild(searchInput);

    const body = document.createElement("div");
    body.className = "cb-ai-popover-body";
    body.id = "cb-ai-popover-body";

    const footer = document.createElement("div");
    footer.className = "cb-ai-popover-footer";
    footer.textContent = "Manage profiles from the extension popup.";

    popover.appendChild(header);
    popover.appendChild(searchWrap);
    popover.appendChild(body);
    popover.appendChild(footer);

    document.body.appendChild(popover);
    state.popoverEl = popover;
    state.popoverOpen = true;

    const contextBtn = state.toolbarEl ? state.toolbarEl.querySelector("#cb-ai-context-btn") : null;
    if (contextBtn) {
      contextBtn.setAttribute("aria-expanded", "true");
    }

    renderPopoverContent();
    positionPopover();

    // Close on outside click / escape.
    setTimeout(() => {
      document.addEventListener("mousedown", handleDocumentMouseDown, true);
      document.addEventListener("keydown", handlePopoverKeydown, true);
      window.addEventListener("resize", positionPopover, true);
      window.addEventListener("scroll", positionPopover, true);
    }, 0);
  }

  function getRecordSortTime(record) {
    const updatedAt = typeof record.updatedAt === "number" ? record.updatedAt : 0;
    const createdAt = typeof record.createdAt === "number" ? record.createdAt : 0;
    return Math.max(updatedAt, createdAt);
  }

  function compareProfilesByUpdatedAt(a, b) {
    const timeDiff = getRecordSortTime(b) - getRecordSortTime(a);
    if (timeDiff !== 0) return timeDiff;
    return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
  }

  function buildWorkspaceGroups(profiles, workspaces) {
    const groups = [];

    workspaces.forEach((workspace) => {
      const items = profiles
        .filter((profile) => profile.workspaceId === workspace.id)
        .sort(compareProfilesByUpdatedAt);

      if (items.length === 0) return;

      groups.push({
        workspace: workspace,
        profiles: items,
        latestAt: Math.max(getRecordSortTime(items[0]), getRecordSortTime(workspace))
      });
    });

    return groups.sort((a, b) => {
      const timeDiff = b.latestAt - a.latestAt;
      if (timeDiff !== 0) return timeDiff;
      return a.workspace.name < b.workspace.name ? -1 : a.workspace.name > b.workspace.name ? 1 : 0;
    });
  }

  function getPopoverWorkspaceFilter() {
    if (state.workspaces.length <= WORKSPACE_FILTER_THRESHOLD) return ALL_WORKSPACES;

    const selected = state.popoverWorkspaceFilter;
    return state.workspaces.some((workspace) => workspace.id === selected)
      ? selected
      : ALL_WORKSPACES;
  }

  function createEmptyState(titleText, bodyText) {
    const empty = document.createElement("div");
    empty.className = "cb-ai-empty";

    const emptyTitle = document.createElement("p");
    emptyTitle.className = "cb-ai-empty-title";
    emptyTitle.textContent = titleText;

    const emptyText = document.createElement("p");
    emptyText.className = "cb-ai-empty-text";
    emptyText.textContent = bodyText;

    empty.appendChild(emptyTitle);
    empty.appendChild(emptyText);
    return empty;
  }

  function createWorkspaceFilter(selectedId) {
    const wrap = document.createElement("div");
    wrap.className = "cb-ai-workspace-filter";

    const select = document.createElement("select");
    select.className = "cb-ai-workspace-filter-select";
    select.id = "cb-ai-workspace-filter";
    select.setAttribute("aria-label", "Filter profiles by workspace");

    const allOption = document.createElement("option");
    allOption.value = ALL_WORKSPACES;
    allOption.textContent = "All workspaces";
    select.appendChild(allOption);

    state.workspaces.forEach((workspace) => {
      const option = document.createElement("option");
      option.value = workspace.id;
      option.textContent = workspace.name;
      select.appendChild(option);
    });

    select.value = selectedId;
    select.addEventListener("change", () => {
      state.popoverWorkspaceFilter = select.value || ALL_WORKSPACES;
      renderPopoverContent();
      positionPopover();
    });

    wrap.appendChild(select);
    return wrap;
  }

  function createProfileListItem(profile) {
    const item = document.createElement("li");
    item.className = "cb-ai-profile-item";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cb-ai-profile-btn";
    btn.dataset.profileId = profile.id;
    btn.setAttribute("role", "option");

    const name = document.createElement("span");
    name.className = "cb-ai-profile-name";
    name.textContent = profile.title;

    const preview = document.createElement("span");
    preview.className = "cb-ai-profile-preview";
    preview.textContent = truncateText(profile.context, 90);

    btn.appendChild(name);
    btn.appendChild(preview);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleProfileSelect(profile.id);
    });

    item.appendChild(btn);
    return item;
  }

  function createProfileList(profiles, label) {
    const list = document.createElement("ul");
    list.className = "cb-ai-profile-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", label);

    profiles.forEach((profile) => {
      list.appendChild(createProfileListItem(profile));
    });

    return list;
  }

  function createWorkspaceGroup(group) {
    const groupEl = document.createElement("div");
    groupEl.className = "cb-ai-workspace-group";
    groupEl.setAttribute("role", "group");
    groupEl.setAttribute("aria-label", "Workspace: " + group.workspace.name);

    const heading = document.createElement("p");
    heading.className = "cb-ai-workspace-heading";

    const dot = document.createElement("span");
    dot.className = "cb-ai-workspace-dot";
    dot.style.setProperty("--cb-ai-workspace-color", group.workspace.color);

    const name = document.createElement("span");
    name.className = "cb-ai-workspace-name";
    name.textContent = group.workspace.name;

    heading.appendChild(dot);
    heading.appendChild(name);
    groupEl.appendChild(heading);
    groupEl.appendChild(createProfileList(group.profiles, "Profiles in " + group.workspace.name));
    return groupEl;
  }

  function describeSearchMode() {
    switch (state.searchMode) {
      case "cloud":
        return "Semantic results from your cloud provider";
      case "ondevice":
        return "Semantic results on this device";
      case "keyword":
        return "Keyword results";
      case "keyword-fallback":
        return "Keyword results (cloud unavailable)";
      case "local-fallback":
        return "Local results";
      case "heuristic":
        return "Local results";
      default:
        return "Results";
    }
  }

  function renderPopoverContent() {
    const body = state.popoverEl ? state.popoverEl.querySelector("#cb-ai-popover-body") : null;
    if (!body) return;

    body.innerHTML = "";

    if (state.profiles.length === 0) {
      body.appendChild(
        createEmptyState(
          "No profiles saved yet",
          "Open the ContextBridge AI extension popup to create your first profile."
        )
      );
      return;
    }

    const filter = getPopoverWorkspaceFilter();
    state.popoverWorkspaceFilter = filter;

    if (state.workspaces.length > WORKSPACE_FILTER_THRESHOLD) {
      body.appendChild(createWorkspaceFilter(filter));
    }

    const query = state.searchQuery.trim();
    if (query.length >= 2) {
      if (state.searchResultIds === null) {
        body.appendChild(createEmptyState("Searching profiles...", "Ranking profiles on this device."));
        return;
      }

      const byId = new Map(state.profiles.map((profile) => [profile.id, profile]));
      const results = state.searchResultIds
        .map((id) => byId.get(id))
        .filter((profile) => profile && (filter === ALL_WORKSPACES || profile.workspaceId === filter));

      const note = document.createElement("p");
      note.className = "cb-ai-search-note";
      note.textContent = describeSearchMode() +
        (state.searchWarning ? " \u00b7 " + state.searchWarning : "");
      body.appendChild(note);

      if (results.length === 0) {
        body.appendChild(
          createEmptyState("No matching profiles", "Try a different phrase or clear the search.")
        );
        return;
      }

      body.appendChild(createProfileList(results, "Search results"));
      return;
    }

    const visibleProfiles = filter === ALL_WORKSPACES
      ? state.profiles
      : state.profiles.filter((profile) => profile.workspaceId === filter);

    if (visibleProfiles.length === 0) {
      const workspace = state.workspaces.find((item) => item.id === filter);
      body.appendChild(
        createEmptyState(
          workspace ? "No profiles in \"" + workspace.name + "\" yet" : "No profiles here yet",
          "Open the ContextBridge AI extension popup to add one."
        )
      );
      return;
    }

    // A single workspace, or a specific filter, skips redundant headers.
    if (filter !== ALL_WORKSPACES || state.workspaces.length <= 1) {
      const sorted = [...visibleProfiles].sort(compareProfilesByUpdatedAt);
      body.appendChild(createProfileList(sorted, "Context profiles"));
      return;
    }

    buildWorkspaceGroups(visibleProfiles, state.workspaces).forEach((group) => {
      body.appendChild(createWorkspaceGroup(group));
    });
  }

  function positionPopover() {
    if (!state.popoverEl || !state.toolbarEl) return;

    const anchor = state.toolbarEl.querySelector("#cb-ai-context-btn") || state.toolbarEl;
    const anchorRect = anchor.getBoundingClientRect();
    const popover = state.popoverEl;

    // Make visible for measurement.
    popover.style.visibility = "hidden";
    popover.style.display = "block";
    popover.style.top = "0px";
    popover.style.left = "0px";

    const popRect = popover.getBoundingClientRect();
    const margin = 8;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let left = anchorRect.left;
    let top = anchorRect.top - popRect.height - margin;

    // If not enough space above, place below.
    if (top < margin) {
      top = anchorRect.bottom + margin;
    }

    // Clamp horizontally.
    if (left + popRect.width > viewportWidth - margin) {
      left = viewportWidth - popRect.width - margin;
    }
    if (left < margin) {
      left = margin;
    }

    // Clamp vertically if needed.
    if (top + popRect.height > viewportHeight - margin) {
      top = Math.max(margin, viewportHeight - popRect.height - margin);
    }

    popover.style.left = Math.round(left) + "px";
    popover.style.top = Math.round(top) + "px";
    popover.style.visibility = "visible";
  }

  function closePopover() {
    if (state.popoverEl && state.popoverEl.parentNode) {
      state.popoverEl.parentNode.removeChild(state.popoverEl);
    }
    state.popoverEl = null;
    state.popoverOpen = false;
    if (state.searchTimer) {
      clearTimeout(state.searchTimer);
      state.searchTimer = null;
    }
    state.searchRequestId += 1;

    const contextBtn = state.toolbarEl ? state.toolbarEl.querySelector("#cb-ai-context-btn") : null;
    if (contextBtn) {
      contextBtn.setAttribute("aria-expanded", "false");
    }

    document.removeEventListener("mousedown", handleDocumentMouseDown, true);
    document.removeEventListener("keydown", handlePopoverKeydown, true);
    window.removeEventListener("resize", positionPopover, true);
    window.removeEventListener("scroll", positionPopover, true);
  }

  function handleDocumentMouseDown(event) {
    if (!state.popoverOpen || !state.popoverEl) return;
    const target = event.target;
    if (!(target instanceof Node)) return;

    if (state.popoverEl.contains(target)) return;
    if (state.toolbarEl && state.toolbarEl.contains(target)) return;

    closePopover();
  }

  function handlePopoverKeydown(event) {
    if (!state.popoverOpen) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      closePopover();
      const contextBtn = state.toolbarEl ? state.toolbarEl.querySelector("#cb-ai-context-btn") : null;
      if (contextBtn) contextBtn.focus();
    }
  }

  async function handleProfileSelect(profileId) {
    const profile = state.profiles.find((p) => p.id === profileId);
    if (!profile) {
      showToast("Profile not found. Please reopen the menu.", "error");
      return;
    }

    const inserted = insertTextIntoInput(profile.context);
    closePopover();

    if (inserted) {
      state.lastProfileId = profile.id;
      showToast("Context inserted: " + truncateText(profile.title, 40), "success");
    } else {
      // Fallback: copy to clipboard so the user can paste manually.
      const copied = await copyToClipboard(profile.context);
      if (copied) {
        state.lastProfileId = profile.id;
        showToast("Could not access the input. Profile copied to clipboard.", "warning");
      } else {
        showToast("Could not insert or copy the profile. Please click the chat input and try again.", "error");
      }
    }
  }

  // ============================================================
  // TEXT INSERTION (textarea + contenteditable/ProseMirror)
  // ============================================================
  function insertTextIntoInput(text) {
    const input = findChatInput();
    if (!input) return false;

    try {
      if (isTextInput(input)) {
        return insertIntoTextInput(input, text);
      }
      if (isContentEditable(input)) {
        return insertIntoContentEditable(input, text);
      }
      return false;
    } catch (error) {
      console.warn("[ContextBridge] Insertion error:", error);
      return false;
    }
  }

  function isTextInput(el) {
    if (!(el instanceof HTMLElement)) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "textarea") return true;
    if (tag === "input") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      return ["text", "search", ""].includes(type);
    }
    return false;
  }

  function isContentEditable(el) {
    if (!(el instanceof HTMLElement)) return false;
    return el.isContentEditable || el.getAttribute("contenteditable") === "true";
  }

  function insertIntoTextInput(el, text) {
    el.focus();

    const value = typeof el.value === "string" ? el.value : "";
    const start = typeof el.selectionStart === "number" ? el.selectionStart : value.length;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : value.length;
    const before = value.slice(0, start);
    const after = value.slice(end);
    const separatorBefore = before && !/\s$/.test(before) ? "\n\n" : "";
    const separatorAfter = after && !/^\s/.test(after) ? "\n\n" : "";
    const nextValue = before + separatorBefore + text + separatorAfter + after;

    // Use native setter so React/Vue controlled inputs detect the change.
    const proto = el.tagName.toLowerCase() === "textarea"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value");

    if (nativeSetter && typeof nativeSetter.set === "function") {
      nativeSetter.set.call(el, nextValue);
    } else {
      el.value = nextValue;
    }

    const caretPos = (before + separatorBefore + text).length;
    try {
      el.setSelectionRange(caretPos, caretPos);
    } catch (e) {
      // Some input types don't support selection ranges.
    }

    dispatchInputEvents(el, text);
    return true;
  }

  function insertIntoContentEditable(el, text) {
    el.focus();

    // Normalize selection into the editor.
    const selection = window.getSelection();
    if (!selection) return false;

    const rangeIsInside = selection.rangeCount > 0 && el.contains(selection.anchorNode);
    if (!rangeIsInside) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }

    const beforeText = getTextBeforeCursor(el);
    const needsPrefix = beforeText && !/\s$/.test(beforeText);
    const textToInsert = (needsPrefix ? "\n\n" : "") + text;

    // Preferred path: execCommand works well with ProseMirror/Quill/contenteditable.
    let inserted = false;
    try {
      inserted = document.execCommand("insertText", false, textToInsert);
    } catch (e) {
      inserted = false;
    }

    // Fallback: manual DOM insertion.
    if (!inserted) {
      inserted = insertTextAtSelection(textToInsert);
    }

    // Last resort: append a text node.
    if (!inserted) {
      if (el.textContent && !/\s$/.test(el.textContent)) {
        el.appendChild(document.createTextNode("\n\n"));
      }
      el.appendChild(document.createTextNode(text));
      placeCursorAtEnd(el);
      inserted = true;
    }

    dispatchInputEvents(el, textToInsert);
    return inserted;
  }

  function getTextBeforeCursor(container) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return container.textContent || "";
    const range = selection.getRangeAt(0).cloneRange();
    range.selectNodeContents(container);
    range.setEnd(selection.getRangeAt(0).endContainer, selection.getRangeAt(0).endOffset);
    return range.toString();
  }

  function insertTextAtSelection(text) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return false;

    const range = selection.getRangeAt(0);
    range.deleteContents();

    const lines = text.split("\n");
    const fragment = document.createDocumentFragment();
    let lastNode = null;

    lines.forEach((line, index) => {
      if (index > 0) {
        const br = document.createElement("br");
        fragment.appendChild(br);
        lastNode = br;
      }
      if (line.length > 0) {
        const textNode = document.createTextNode(line);
        fragment.appendChild(textNode);
        lastNode = textNode;
      }
    });

    if (!lastNode) {
      lastNode = document.createTextNode("");
      fragment.appendChild(lastNode);
    }

    range.insertNode(fragment);

    // Move caret after inserted content.
    const newRange = document.createRange();
    if (lastNode.nodeType === Node.TEXT_NODE) {
      newRange.setStart(lastNode, lastNode.textContent.length);
    } else {
      newRange.setStartAfter(lastNode);
    }
    newRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(newRange);

    return true;
  }

  function placeCursorAtEnd(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function dispatchInputEvents(el, text) {
    // Dispatch events that React/ProseMirror-based editors listen for.
    try {
      el.dispatchEvent(new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: text
      }));
    } catch (e) {
      // Some browsers may not support InputEvent constructor options fully.
    }

    try {
      el.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        cancelable: false,
        inputType: "insertText",
        data: text
      }));
    } catch (e) {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }

    el.dispatchEvent(new Event("change", { bubbles: true }));

    // Some frameworks also listen for keyup.
    try {
      el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: " " }));
    } catch (e) {
      // Ignore.
    }
  }

  // ============================================================
  // BRIDGE CHAT (PRO)
  // ============================================================
  async function handleBridgeButtonClick(event) {
    event.preventDefault();
    event.stopPropagation();

    await loadData();
    closePopover();

    if (!state.isPro) {
      showProModal();
      return;
    }

    await refreshMlCapabilities();
    showHandoffDialog(extractConversation());
  }

  function extractConversation() {
    switch (PLATFORM) {
      case "chatgpt":
        return extractChatGPTConversation();
      case "claude":
        return extractClaudeConversation();
      case "gemini":
        return extractGeminiConversation();
      default:
        return { platform: getPlatformLabel(), messages: [] };
    }
  }

  function extractChatGPTConversation() {
    const messages = [];
    const nodes = document.querySelectorAll("[data-message-author-role]");

    nodes.forEach((node) => {
      const roleAttr = node.getAttribute("data-message-author-role");
      const role = roleAttr === "user" ? "User" : roleAttr === "assistant" ? "Assistant" : null;
      if (!role) return;

      let text = "";
      if (role === "User") {
        // User text is often in a specific content container.
        const content = node.querySelector(".whitespace-pre-wrap, [data-message-text], .user-message-bubble-color");
        text = cleanText(content ? content.innerText : node.innerText);
      } else {
        const content = node.querySelector(".markdown, .prose, [data-message-text]");
        text = cleanText(content ? content.innerText : node.innerText);
      }

      if (text) {
        messages.push({ role: role, text: text });
      }
    });

    return { platform: "ChatGPT", messages: dedupeMessages(messages) };
  }

  function extractClaudeConversation() {
    const messages = [];
    const seen = new Set();

    // User messages
    const userNodes = document.querySelectorAll("[data-testid='user-message'], .font-user-message");
    userNodes.forEach((node) => {
      const text = cleanText(node.innerText);
      if (!text) return;
      const key = "u:" + text.slice(0, 200);
      if (seen.has(key)) return;
      seen.add(key);
      messages.push({ role: "User", text: text, node: node });
    });

    // Assistant messages
    const assistantNodes = document.querySelectorAll(".font-claude-message, [data-is-streaming='false'], [data-is-streaming='true']");
    assistantNodes.forEach((node) => {
      // Avoid nested duplicates by preferring top-level message containers.
      if (node.closest(".font-claude-message") !== node && node.matches("[data-is-streaming]")) {
        const parentMessage = node.closest(".font-claude-message");
        if (parentMessage) return;
      }
      const text = cleanText(node.innerText);
      if (!text) return;
      const key = "a:" + text.slice(0, 200);
      if (seen.has(key)) return;
      seen.add(key);
      messages.push({ role: "Assistant", text: text, node: node });
    });

    // If we couldn't pair by selectors reliably, fall back to DOM order.
    if (messages.length === 0) {
      const fallbackNodes = document.querySelectorAll("[data-testid='user-message'], .font-user-message, .font-claude-message");
      fallbackNodes.forEach((node) => {
        const isUser = node.matches("[data-testid='user-message'], .font-user-message, [class*='user-message']");
        const role = isUser ? "User" : "Assistant";
        const text = cleanText(node.innerText);
        if (!text) return;
        messages.push({ role: role, text: text, node: node });
      });
    }

    // Sort by DOM order when nodes are available.
    const withNodes = messages.filter((m) => m.node instanceof Node);
    if (withNodes.length > 1) {
      withNodes.sort((a, b) => {
        const pos = a.node.compareDocumentPosition(b.node);
        if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
        if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
        return 0;
      });
    }

    return {
      platform: "Claude",
      messages: dedupeMessages(withNodes.length > 0 ? withNodes : messages).map(({ role, text }) => ({ role, text }))
    };
  }

  function extractGeminiConversation() {
    const messages = [];

    // Gemini's DOM structure varies; try multiple strategies.
    const userSelectors = [
      ".query-text",
      "user-query .query-text",
      "user-query",
      "[data-message-author-role='user']",
      ".user-query-bubble-with-background",
      "div[aria-label='User message']"
    ];

    const assistantSelectors = [
      "model-response .markdown",
      "model-response .model-response-text",
      ".model-response-text .markdown",
      "message-content .markdown",
      ".response-container .markdown",
      "[data-message-author-role='model']"
    ];

    const userNodes = collectUniqueNodes(userSelectors);
    const assistantNodes = collectUniqueNodes(assistantSelectors);

    // Build a combined list ordered by DOM position.
    const combined = [];
    userNodes.forEach((node) => {
      const text = cleanText(node.innerText);
      if (text) combined.push({ role: "User", text: text, node: node });
    });
    assistantNodes.forEach((node) => {
      const text = cleanText(node.innerText);
      if (text) combined.push({ role: "Assistant", text: text, node: node });
    });

    if (combined.length === 0) {
      // Fallback: look for conversation turns.
      const turns = document.querySelectorAll(".conversation-container, .turn, [class*='conversation-turn']");
      turns.forEach((turn) => {
        const user = turn.querySelector(".query-text, user-query, [class*='user']");
        const assistant = turn.querySelector(".model-response-text, model-response, .markdown, [class*='model']");
        if (user) {
          const text = cleanText(user.innerText);
          if (text) messages.push({ role: "User", text: text });
        }
        if (assistant) {
          const text = cleanText(assistant.innerText);
          if (text) messages.push({ role: "Assistant", text: text });
        }
      });
      return { platform: "Gemini", messages: dedupeMessages(messages) };
    }

    combined.sort((a, b) => {
      const pos = a.node.compareDocumentPosition(b.node);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });

    return {
      platform: "Gemini",
      messages: dedupeMessages(combined.map(({ role, text }) => ({ role, text })))
    };
  }

  function collectUniqueNodes(selectors) {
    const nodes = [];
    const seen = new Set();
    selectors.forEach((selector) => {
      try {
        document.querySelectorAll(selector).forEach((node) => {
          if (seen.has(node)) return;
          // Skip nodes nested inside an already-collected node.
          const isNested = nodes.some((existing) => existing.contains(node) || node.contains(existing));
          if (isNested) {
            // Prefer the more specific (inner) node for text extraction.
            const parentIndex = nodes.findIndex((existing) => node.contains(existing));
            if (parentIndex !== -1) {
              nodes[parentIndex] = node;
              seen.add(node);
            }
            return;
          }
          seen.add(node);
          nodes.push(node);
        });
      } catch (e) {
        // Invalid selector in a future DOM variant; ignore.
      }
    });
    return nodes;
  }

  function cleanText(text) {
    if (!text) return "";
    return String(text)
      .replace(/\u00A0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function dedupeMessages(messages) {
    const result = [];
    for (const msg of messages) {
      if (!msg || !msg.text) continue;
      const last = result[result.length - 1];
      if (last && last.role === msg.role && last.text === msg.text) {
        continue;
      }
      result.push({ role: msg.role, text: msg.text });
    }
    return result;
  }

  function formatTranscriptMessages(transcript) {
    return transcript.messages
      .map((msg) => msg.role + ":\n" + msg.text)
      .join("\n\n---\n\n");
  }

  function formatTranscript(transcript) {
    const platform = transcript.platform || getPlatformLabel();
    const header = "Context from my previous conversation on " + platform + ":";
    const body = formatTranscriptMessages(transcript);

    return header + "\n\n" + body + "\n\n" + TRANSCRIPT_CONTINUATION;
  }

  function formatHandoffDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
  }

  function buildHandoffBrief(options) {
    const opts = options || {};
    const workspace = opts.workspace || null;
    const profile = opts.profile || null;
    const transcript = opts.transcript || null;
    const includeTranscript = Boolean(opts.includeTranscript);
    const includeSummary = Boolean(opts.includeSummary);
    const summaryText = includeSummary ? String(opts.summaryText || "").trim() : "";
    const date = opts.date instanceof Date ? opts.date : new Date();
    const platform = (transcript && transcript.platform) || getPlatformLabel();
    const messages = transcript && Array.isArray(transcript.messages) ? transcript.messages : [];
    const lines = [];

    lines.push("# Handoff: " + (workspace ? workspace.name : "Untitled workspace"));
    lines.push("");
    lines.push("Prepared with ContextBridge AI on " + formatHandoffDate(date));
    lines.push("Source: " + platform);
    lines.push("");
    lines.push("## Working context" + (profile ? " \u2014 " + profile.title : ""));
    lines.push(profile ? profile.context : "No saved context profile selected.");
    lines.push("");

    if (summaryText) {
      lines.push("## Summary");
      lines.push(summaryText);
      lines.push("");
    }

    if (includeTranscript && messages.length > 0) {
      lines.push("## Conversation so far");
      lines.push(formatTranscriptMessages(transcript));
      lines.push("");
    } else if (messages.length === 0) {
      lines.push("## Conversation so far");
      lines.push("No conversation messages were detected.");
      lines.push("");
    }

    lines.push("## Continue");
    lines.push(HANDOFF_CONTINUATION);
    lines.push("");
    lines.push("## Open questions");
    lines.push("- [ ] ");
    return lines.join("\n").trimEnd() + "\n";
  }

  // ============================================================
  // PRO MODAL
  // ============================================================
  function showProModal() {
    closeModal();

    const overlay = document.createElement("div");
    overlay.id = "cb-ai-modal-overlay";
    overlay.className = "cb-ai-modal-overlay";
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeModal();
    });

    const modal = document.createElement("div");
    modal.className = "cb-ai-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Bridge Chat \u2014 unlock for " + BRIDGE_PRICE_LABEL);

    const icon = document.createElement("div");
    icon.className = "cb-ai-modal-icon";
    icon.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="5" y="10" width="14" height="10" rx="2.2" stroke="currentColor" stroke-width="1.6"/>' +
      '<path d="M8 10V7a4 4 0 1 1 8 0v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
      "</svg>";

    const title = document.createElement("h2");
    title.className = "cb-ai-modal-title";
    title.textContent = "Bridge this chat for " + BRIDGE_PRICE_LABEL;

    const text = document.createElement("p");
    text.className = "cb-ai-modal-text";
    text.textContent = "Bridge Chat copies your current conversation as a clean transcript so you can paste it into another AI and continue where you left off. It is included in Pro.";

    const note = document.createElement("p");
    note.className = "cb-ai-modal-note";
    note.textContent = "One-time " + BRIDGE_PRICE_LABEL + " unlock (INR). Your license key is issued after purchase \u2014 verify it in the ContextBridge AI popup.";

    const actions = document.createElement("div");
    actions.className = "cb-ai-modal-actions";

    const unlockBtn = document.createElement("button");
    unlockBtn.type = "button";
    unlockBtn.className = "cb-ai-btn cb-ai-btn-primary";
    unlockBtn.textContent = "Unlock for " + BRIDGE_PRICE_LABEL;
    unlockBtn.addEventListener("click", () => {
      if (PAYMENT_URL) {
        window.open(PAYMENT_URL, "_blank", "noopener,noreferrer");
      }
      closeModal();
    });

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "cb-ai-btn cb-ai-btn-ghost";
    dismissBtn.textContent = "Not now";
    dismissBtn.addEventListener("click", closeModal);

    actions.appendChild(unlockBtn);
    actions.appendChild(dismissBtn);

    modal.appendChild(icon);
    modal.appendChild(title);
    modal.appendChild(text);
    modal.appendChild(note);
    modal.appendChild(actions);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    state.modalEl = overlay;
    unlockBtn.focus();

    document.addEventListener("keydown", handleModalKeydown, true);
  }

  function closeModal() {
    // Invalidate any summary still in flight so it cannot write into a later dialog.
    state.handoffSummaryRequestId += 1;
    state.handoffSummaryLoading = false;
    if (state.modalEl && state.modalEl.parentNode) {
      state.modalEl.parentNode.removeChild(state.modalEl);
    }
    state.modalEl = null;
    document.removeEventListener("keydown", handleModalKeydown, true);
  }

  function handleModalKeydown(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      closeModal();
    }
  }

  // ============================================================
  // HANDOFF DIALOG
  // ============================================================
  function getDefaultHandoffProfile() {
    const lastProfile = state.profiles.find((profile) => profile.id === state.lastProfileId);
    if (lastProfile) return lastProfile;
    return [...state.profiles].sort(compareProfilesByUpdatedAt)[0] || null;
  }

  function createHandoffField(labelText, control) {
    const field = document.createElement("div");
    field.className = "cb-ai-handoff-field";

    const label = document.createElement("label");
    label.className = "cb-ai-handoff-label";
    label.setAttribute("for", control.id);
    label.textContent = labelText;

    field.appendChild(label);
    field.appendChild(control);
    return field;
  }

  function showHandoffDialog(transcript) {
    closeModal();

    state.handoffSummary = "";
    state.handoffSummaryMode = "";
    state.handoffSummaryLoading = false;
    state.handoffSummaryWarning = "";
    state.handoffSummaryProfileId = "";
    state.handoffSuggestion = null;

    const safeTranscript = transcript && Array.isArray(transcript.messages)
      ? transcript
      : { platform: getPlatformLabel(), messages: [] };
    const hasTranscript = safeTranscript.messages.length > 0;
    const defaultProfile = getDefaultHandoffProfile();
    let includeTranscript = hasTranscript;

    const overlay = document.createElement("div");
    overlay.id = "cb-ai-modal-overlay";
    overlay.className = "cb-ai-modal-overlay";
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeModal();
    });

    const modal = document.createElement("div");
    modal.className = "cb-ai-modal cb-ai-handoff-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Create a handoff brief");

    const title = document.createElement("h2");
    title.className = "cb-ai-modal-title";
    title.textContent = "Handoff brief";

    const text = document.createElement("p");
    text.className = "cb-ai-modal-text";
    text.textContent = "Choose the client context to carry forward, then copy a Markdown brief into another AI or teammate chat.";

    const workspaceSelect = document.createElement("select");
    workspaceSelect.className = "cb-ai-handoff-select";
    workspaceSelect.id = "cb-ai-handoff-workspace";
    state.workspaces.forEach((workspace) => {
      const option = document.createElement("option");
      option.value = workspace.id;
      option.textContent = workspace.name;
      workspaceSelect.appendChild(option);
    });

    const defaultWorkspace = state.workspaces.find(
      (workspace) => defaultProfile && workspace.id === defaultProfile.workspaceId
    ) || state.workspaces[0] || null;
    if (defaultWorkspace) {
      workspaceSelect.value = defaultWorkspace.id;
    }

    const profileSelect = document.createElement("select");
    profileSelect.className = "cb-ai-handoff-select";
    profileSelect.id = "cb-ai-handoff-profile";

    function getWorkspaceProfiles(workspaceId) {
      return state.profiles
        .filter((profile) => profile.workspaceId === workspaceId)
        .sort(compareProfilesByUpdatedAt);
    }

    function renderProfileOptions(preferredId) {
      profileSelect.innerHTML = "";
      const profiles = getWorkspaceProfiles(workspaceSelect.value);

      if (profiles.length === 0) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "No profiles in this workspace";
        profileSelect.appendChild(option);
        profileSelect.value = "";
        profileSelect.disabled = true;
        return;
      }

      profileSelect.disabled = false;
      profiles.forEach((profile) => {
        const option = document.createElement("option");
        option.value = profile.id;
        option.textContent = profile.title;
        profileSelect.appendChild(option);
      });

      const preferred = profiles.some((profile) => profile.id === preferredId)
        ? preferredId
        : profiles[0].id;
      profileSelect.value = preferred;
    }

    renderProfileOptions(defaultProfile ? defaultProfile.id : "");

    const transcriptToggle = document.createElement("input");
    transcriptToggle.type = "checkbox";
    transcriptToggle.className = "cb-ai-handoff-toggle-input";
    transcriptToggle.id = "cb-ai-handoff-transcript";
    transcriptToggle.checked = includeTranscript;
    transcriptToggle.disabled = !hasTranscript;
    transcriptToggle.addEventListener("change", () => {
      includeTranscript = transcriptToggle.checked;
      updateCount();
    });

    const toggleLabel = document.createElement("label");
    toggleLabel.className = "cb-ai-handoff-toggle";
    toggleLabel.setAttribute("for", transcriptToggle.id);
    toggleLabel.textContent = "Include conversation transcript";

    const toggleWrap = document.createElement("div");
    toggleWrap.className = "cb-ai-handoff-toggle-row";
    toggleWrap.appendChild(transcriptToggle);
    toggleWrap.appendChild(toggleLabel);

    // Local summaries are free and automatic; cloud summaries are opt-in per
    // handoff so opening the dialog never sends a transcript to a provider.
    let includeSummary = hasTranscript && state.mlRuntime !== "off" && state.mlRuntime !== "cloud";
    const summaryToggle = document.createElement("input");
    summaryToggle.type = "checkbox";
    summaryToggle.className = "cb-ai-handoff-toggle-input";
    summaryToggle.id = "cb-ai-handoff-summary";
    summaryToggle.checked = includeSummary;
    summaryToggle.disabled = !hasTranscript || state.mlRuntime === "off";

    const summaryLabel = document.createElement("label");
    summaryLabel.className = "cb-ai-handoff-toggle";
    summaryLabel.setAttribute("for", summaryToggle.id);
    if (state.mlRuntime === "off") {
      summaryLabel.textContent = "Summary (smart features are off)";
    } else if (state.mlRuntime === "cloud") {
      summaryLabel.textContent = "Add a cloud summary (sends this conversation to your provider)";
    } else {
      summaryLabel.textContent = "Add a summary (local fallback if AI is off)";
    }

    const summaryToggleWrap = document.createElement("div");
    summaryToggleWrap.className = "cb-ai-handoff-toggle-row";
    summaryToggleWrap.appendChild(summaryToggle);
    summaryToggleWrap.appendChild(summaryLabel);

    const summaryStatus = document.createElement("p");
    summaryStatus.className = "cb-ai-handoff-count";
    summaryStatus.setAttribute("role", "status");
    summaryStatus.setAttribute("aria-live", "polite");

    const count = document.createElement("p");
    count.className = "cb-ai-handoff-count";
    count.setAttribute("role", "status");
    count.setAttribute("aria-live", "polite");

    function getSelectedWorkspace() {
      return state.workspaces.find((workspace) => workspace.id === workspaceSelect.value) || null;
    }

    function getSelectedProfile() {
      return state.profiles.find((profile) => profile.id === profileSelect.value) || null;
    }

    function buildCurrentBrief() {
      return buildHandoffBrief({
        workspace: getSelectedWorkspace(),
        profile: getSelectedProfile(),
        transcript: safeTranscript,
        includeTranscript: includeTranscript,
        includeSummary: includeSummary && Boolean(state.handoffSummary),
        summaryText: state.handoffSummary
      });
    }

    function updateSummaryStatus() {
      if (state.mlRuntime === "off") {
        summaryStatus.textContent = "Smart features are off. Enable them in the popup to add a summary.";
        return;
      }
      if (!hasTranscript) {
        summaryStatus.textContent = "No conversation messages to summarize.";
        return;
      }
      if (!includeSummary) {
        summaryStatus.textContent = state.mlRuntime === "cloud"
          ? "Cloud summary is opt-in. Turn on the toggle to send this conversation to your provider."
          : "";
        return;
      }
      if (state.handoffSummaryLoading) {
        summaryStatus.textContent = "Writing summary...";
        return;
      }
      if (!state.handoffSummary) {
        summaryStatus.textContent = "";
        return;
      }
      const modeLabel = state.handoffSummaryMode === "cloud"
        ? "cloud"
        : state.handoffSummaryMode === "ondevice"
          ? "on-device"
          : state.handoffSummaryMode === "heuristic"
            ? "local"
            : "local fallback";
      summaryStatus.textContent = "Summary ready (" + modeLabel + ")" +
        (state.handoffSummaryWarning ? " \u2014 " + state.handoffSummaryWarning : "");
    }

    function afterSummaryUpdate() {
      if (!document.body.contains(overlay)) return;
      updateSummaryStatus();
      updateCount();
    }

    summaryToggle.addEventListener("change", () => {
      includeSummary = summaryToggle.checked;
      if (includeSummary && hasTranscript) {
        const selected = getSelectedProfile();
        if (!state.handoffSummary || state.handoffSummaryProfileId !== (selected ? selected.id : "")) {
          requestHandoffSummary(safeTranscript, selected, afterSummaryUpdate);
        }
      }
      updateSummaryStatus();
      updateCount();
    });

    function updateCount() {
      const length = buildCurrentBrief().length;
      const isLarge = length > HANDOFF_WARNING_THRESHOLD;
      count.className = "cb-ai-handoff-count" + (isLarge ? " cb-ai-handoff-count-warning" : "");
      count.textContent = String(length) + " characters" +
        (isLarge ? " \u2014 large brief, some tools may truncate it." : "");
    }

    function refreshSummaryForSelection() {
      if (!includeSummary || !hasTranscript) return;
      const selected = getSelectedProfile();
      const selectedId = selected ? selected.id : "";
      if (state.handoffSummary && state.handoffSummaryProfileId === selectedId) {
        return;
      }
      if (state.handoffSummaryLoading && state.handoffSummaryProfileId === selectedId) {
        return;
      }
      requestHandoffSummary(safeTranscript, selected, afterSummaryUpdate);
    }

    workspaceSelect.addEventListener("change", () => {
      renderProfileOptions("");
      refreshSummaryForSelection();
      updateCount();
    });
    profileSelect.addEventListener("change", () => {
      refreshSummaryForSelection();
      updateCount();
    });
    updateSummaryStatus();
    updateCount();

    const hint = document.createElement("p");
    hint.className = "cb-ai-handoff-hint";
    hint.textContent = "No conversation messages were detected. The brief will include your working context only.";
    hint.hidden = hasTranscript;

    const suggestion = document.createElement("p");
    suggestion.className = "cb-ai-handoff-hint cb-ai-handoff-suggestion";
    suggestion.hidden = true;

    function afterSuggestionUpdate() {
      if (!document.body.contains(overlay) || !state.handoffSuggestion) return;
      const suggested = state.handoffSuggestion;
      if (!state.workspaces.some((workspace) => workspace.id === suggested.workspaceId)) return;

      suggestion.replaceChildren();
      suggestion.hidden = false;
      suggestion.appendChild(
        document.createTextNode("Suggested workspace: " + suggested.name + " ")
      );

      const useBtn = document.createElement("button");
      useBtn.type = "button";
      useBtn.className = "cb-ai-handoff-suggestion-btn";
      useBtn.textContent = "Use";
      useBtn.addEventListener("click", () => {
        workspaceSelect.value = suggested.workspaceId;
        renderProfileOptions("");
        updateCount();
        suggestion.hidden = true;
      });
      suggestion.appendChild(useBtn);
    }

    const actions = document.createElement("div");
    actions.className = "cb-ai-modal-actions cb-ai-handoff-actions";

    const copyBriefBtn = document.createElement("button");
    copyBriefBtn.type = "button";
    copyBriefBtn.className = "cb-ai-btn cb-ai-btn-primary";
    copyBriefBtn.textContent = "Copy brief";
    copyBriefBtn.addEventListener("click", async () => {
      if (includeSummary && hasTranscript && state.handoffSummaryLoading) {
        showToast("The summary is still being written. Try again in a moment.", "error");
        return;
      }
      const copied = await copyToClipboard(buildCurrentBrief());
      if (copied) {
        closeModal();
        showToast("Handoff brief copied! Paste it into another AI or teammate chat.", "success");
      } else {
        showToast("Could not copy the handoff brief to clipboard.", "error");
      }
    });

    const copyTranscriptBtn = document.createElement("button");
    copyTranscriptBtn.type = "button";
    copyTranscriptBtn.className = "cb-ai-btn cb-ai-btn-ghost";
    copyTranscriptBtn.textContent = "Copy transcript only";
    copyTranscriptBtn.disabled = !hasTranscript;
    if (!hasTranscript) {
      copyTranscriptBtn.title = "No conversation messages to copy.";
    }
    copyTranscriptBtn.addEventListener("click", async () => {
      if (!hasTranscript) {
        showToast("No conversation messages found to bridge.", "error");
        return;
      }
      const copied = await copyToClipboard(formatTranscript(safeTranscript));
      if (copied) {
        closeModal();
        showToast("✓ Conversation copied! Paste into another AI to continue.", "success");
      } else {
        showToast("Could not copy conversation to clipboard.", "error");
      }
    });

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "cb-ai-btn cb-ai-btn-ghost";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", closeModal);

    actions.appendChild(copyBriefBtn);
    actions.appendChild(copyTranscriptBtn);
    actions.appendChild(cancelBtn);

    modal.appendChild(title);
    modal.appendChild(text);
    modal.appendChild(createHandoffField("Workspace", workspaceSelect));
    modal.appendChild(createHandoffField("Context profile", profileSelect));
    modal.appendChild(toggleWrap);
    modal.appendChild(summaryToggleWrap);
    modal.appendChild(summaryStatus);
    modal.appendChild(hint);
    modal.appendChild(count);
    modal.appendChild(suggestion);
    modal.appendChild(actions);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    state.modalEl = overlay;
    copyBriefBtn.focus();
    document.addEventListener("keydown", handleModalKeydown, true);

    if (includeSummary && hasTranscript) {
      requestHandoffSummary(safeTranscript, getSelectedProfile(), afterSummaryUpdate);
    }
    requestHandoffWorkspaceSuggestion(safeTranscript, afterSuggestionUpdate);
  }

  // ============================================================
  // TOAST
  // ============================================================
  function showToast(message, type) {
    if (state.toastEl && state.toastEl.parentNode) {
      state.toastEl.parentNode.removeChild(state.toastEl);
    }
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }

    const toast = document.createElement("div");
    toast.className = "cb-ai-toast cb-ai-toast-" + (type || "success");
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");

    const icon = document.createElement("span");
    icon.className = "cb-ai-toast-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = type === "error" ? "!" : type === "warning" ? "!" : "✓";

    const text = document.createElement("span");
    text.className = "cb-ai-toast-text";
    text.textContent = message;

    toast.appendChild(icon);
    toast.appendChild(text);
    document.body.appendChild(toast);

    // Trigger animation.
    requestAnimationFrame(() => {
      toast.classList.add("cb-ai-toast-visible");
    });

    state.toastEl = toast;
    state.toastTimer = setTimeout(() => {
      toast.classList.remove("cb-ai-toast-visible");
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
        if (state.toastEl === toast) state.toastEl = null;
      }, 220);
    }, 2800);
  }

  // ============================================================
  // UTILITIES
  // ============================================================
  function truncateText(text, maxLength) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (clean.length <= maxLength) return clean;
    return clean.slice(0, maxLength - 1).trimEnd() + "\u2026";
  }

  async function copyToClipboard(text) {
    // Modern clipboard API (works on user gesture).
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      // Fallback.
    }

    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      textarea.style.top = "0";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch (error) {
      console.warn("[ContextBridge] Clipboard copy failed:", error);
      return false;
    }
  }

  // ============================================================
  // OBSERVER / BOOTSTRAP
  // ============================================================
  function scheduleRefresh() {
    if (state.refreshTimer) {
      clearTimeout(state.refreshTimer);
    }
    state.refreshTimer = setTimeout(() => {
      state.refreshTimer = null;
      ensureToolbar();
    }, 250);
  }

  function startObserver() {
    if (state.observer) return;

    state.observer = new MutationObserver((mutations) => {
      // Ignore mutations caused by our own UI.
      for (const mutation of mutations) {
        const target = mutation.target;
        if (target instanceof Element) {
          if (target.closest && target.closest("#cb-ai-toolbar, #cb-ai-popover, #cb-ai-modal-overlay, .cb-ai-toast")) {
            continue;
          }
        }
        scheduleRefresh();
        return;
      }
    });

    state.observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  function handleUrlChange() {
    // SPA navigation: re-check for input after route changes.
    scheduleRefresh();
    setTimeout(scheduleRefresh, 800);
    setTimeout(scheduleRefresh, 2000);
  }

  function patchHistoryMethod(methodName) {
    const original = history[methodName];
    if (typeof original !== "function") return;
    history[methodName] = function patchedHistoryMethod() {
      const result = original.apply(this, arguments);
      window.dispatchEvent(new Event("cb-ai:urlchange"));
      return result;
    };
  }

  function listenForNavigation() {
    window.addEventListener("popstate", handleUrlChange);
    window.addEventListener("hashchange", handleUrlChange);
    window.addEventListener("cb-ai:urlchange", handleUrlChange);
    patchHistoryMethod("pushState");
    patchHistoryMethod("replaceState");
  }

  async function init() {
    if (PLATFORM === "unknown") return;

    await loadData();
    await refreshMlCapabilities();
    listenForStorageChanges();
    listenForNavigation();
    startObserver();

    // Initial attempts (SPAs render inputs asynchronously).
    ensureToolbar();
    setTimeout(ensureToolbar, 500);
    setTimeout(ensureToolbar, 1500);
    setTimeout(ensureToolbar, 3000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
