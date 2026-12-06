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
    IS_PRO: "isPro"
  };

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
    isPro: false,
    toolbarEl: null,
    popoverEl: null,
    modalEl: null,
    toastEl: null,
    toastTimer: null,
    currentInputEl: null,
    observer: null,
    refreshTimer: null,
    popoverOpen: false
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

  async function loadData() {
    const data = await storageGet([STORAGE_KEYS.PROFILES, STORAGE_KEYS.IS_PRO]);
    const rawProfiles = Array.isArray(data[STORAGE_KEYS.PROFILES]) ? data[STORAGE_KEYS.PROFILES] : [];
    state.profiles = rawProfiles
      .filter((p) => p && typeof p === "object" && typeof p.id === "string")
      .map((p) => ({
        id: String(p.id),
        title: typeof p.title === "string" ? p.title : "Untitled profile",
        context: typeof p.context === "string" ? p.context : ""
      }))
      .filter((p) => p.title.trim() && p.context.trim());
    state.isPro = Boolean(data[STORAGE_KEYS.IS_PRO]);
  }

  function listenForStorageChanges() {
    if (!chrome.storage || !chrome.storage.onChanged) return;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      let shouldRefresh = false;

      if (changes[STORAGE_KEYS.PROFILES]) {
        const next = changes[STORAGE_KEYS.PROFILES].newValue;
        const rawProfiles = Array.isArray(next) ? next : [];
        state.profiles = rawProfiles
          .filter((p) => p && typeof p === "object" && typeof p.id === "string")
          .map((p) => ({
            id: String(p.id),
            title: typeof p.title === "string" ? p.title : "Untitled profile",
            context: typeof p.context === "string" ? p.context : ""
          }))
          .filter((p) => p.title.trim() && p.context.trim());
        shouldRefresh = true;
      }

      if (changes[STORAGE_KEYS.IS_PRO]) {
        state.isPro = Boolean(changes[STORAGE_KEYS.IS_PRO].newValue);
        shouldRefresh = true;
      }

      if (shouldRefresh && state.popoverOpen) {
        renderPopoverContent();
      }
    });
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
    bridgeBtn.setAttribute("title", "Copy conversation to continue in another AI");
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
      bridgeBtn.setAttribute("title", "Bridge Chat is a Pro feature");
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
    closePopover();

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

    const body = document.createElement("div");
    body.className = "cb-ai-popover-body";
    body.id = "cb-ai-popover-body";

    const footer = document.createElement("div");
    footer.className = "cb-ai-popover-footer";
    footer.textContent = "Manage profiles from the extension popup.";

    popover.appendChild(header);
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

  function renderPopoverContent() {
    const body = state.popoverEl ? state.popoverEl.querySelector("#cb-ai-popover-body") : null;
    if (!body) return;

    body.innerHTML = "";

    if (state.profiles.length === 0) {
      const empty = document.createElement("div");
      empty.className = "cb-ai-empty";

      const emptyTitle = document.createElement("p");
      emptyTitle.className = "cb-ai-empty-title";
      emptyTitle.textContent = "No profiles saved yet";

      const emptyText = document.createElement("p");
      emptyText.className = "cb-ai-empty-text";
      emptyText.textContent = "Open the ContextBridge AI extension popup to create your first profile.";

      empty.appendChild(emptyTitle);
      empty.appendChild(emptyText);
      body.appendChild(empty);
      return;
    }

    const list = document.createElement("ul");
    list.className = "cb-ai-profile-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Context profiles");

    state.profiles.forEach((profile) => {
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
      list.appendChild(item);
    });

    body.appendChild(list);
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
      showToast("Context inserted: " + truncateText(profile.title, 40), "success");
    } else {
      // Fallback: copy to clipboard so the user can paste manually.
      const copied = await copyToClipboard(profile.context);
      if (copied) {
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

    if (!state.isPro) {
      showProModal();
      return;
    }

    const transcript = extractConversation();
    if (!transcript || transcript.messages.length === 0) {
      showToast("No conversation messages found to bridge.", "error");
      return;
    }

    const formatted = formatTranscript(transcript);
    const copied = await copyToClipboard(formatted);

    if (copied) {
      showToast("✓ Conversation copied! Paste into another AI to continue.", "success");
    } else {
      showToast("Could not copy conversation to clipboard.", "error");
    }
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

  function formatTranscript(transcript) {
    const platform = transcript.platform || getPlatformLabel();
    const header = "Context from my previous conversation on " + platform + ":";
    const body = transcript.messages
      .map((msg) => msg.role + ":\n" + msg.text)
      .join("\n\n---\n\n");

    return header + "\n\n" + body + "\n\nPlease review this context and continue helping me from where we left off.";
  }

  // ============================================================
  // PRO MODAL
  // ============================================================
  function showProModal() {
    closeProModal();

    const overlay = document.createElement("div");
    overlay.id = "cb-ai-modal-overlay";
    overlay.className = "cb-ai-modal-overlay";
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeProModal();
    });

    const modal = document.createElement("div");
    modal.className = "cb-ai-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Bridge Chat is a Pro feature");

    const icon = document.createElement("div");
    icon.className = "cb-ai-modal-icon";
    icon.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="5" y="10" width="14" height="10" rx="2.2" stroke="currentColor" stroke-width="1.6"/>' +
      '<path d="M8 10V7a4 4 0 1 1 8 0v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
      "</svg>";

    const title = document.createElement("h2");
    title.className = "cb-ai-modal-title";
    title.textContent = "Bridge Chat is a Pro feature";

    const text = document.createElement("p");
    text.className = "cb-ai-modal-text";
    text.textContent = "Bridge Chat copies your current conversation in a clean format so you can paste it into another AI and continue seamlessly. Upgrade to Pro to unlock it.";

    const note = document.createElement("p");
    note.className = "cb-ai-modal-note";
    note.textContent = "Unlock Pro from the ContextBridge AI extension popup ($4.99 one-time).";

    const actions = document.createElement("div");
    actions.className = "cb-ai-modal-actions";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "cb-ai-btn cb-ai-btn-primary";
    closeBtn.textContent = "Got it";
    closeBtn.addEventListener("click", closeProModal);

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "cb-ai-btn cb-ai-btn-ghost";
    dismissBtn.textContent = "Close";
    dismissBtn.addEventListener("click", closeProModal);

    actions.appendChild(closeBtn);
    actions.appendChild(dismissBtn);

    modal.appendChild(icon);
    modal.appendChild(title);
    modal.appendChild(text);
    modal.appendChild(note);
    modal.appendChild(actions);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    state.modalEl = overlay;
    closeBtn.focus();

    document.addEventListener("keydown", handleModalKeydown, true);
  }

  function closeProModal() {
    if (state.modalEl && state.modalEl.parentNode) {
      state.modalEl.parentNode.removeChild(state.modalEl);
    }
    state.modalEl = null;
    document.removeEventListener("keydown", handleModalKeydown, true);
  }

  function handleModalKeydown(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      closeProModal();
    }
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
