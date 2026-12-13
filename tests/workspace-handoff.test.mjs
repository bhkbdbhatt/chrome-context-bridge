/**
 * Seeded harnesses for popup.js (Tasks 1-4) and content.js (Tasks 1, 5-7).
 *
 * Both scripts are IIFEs with no exports, so this file runs the real source
 * inside a VM with a small fake DOM and a fake chrome.storage. Interactions
 * go through the same event handlers the UI uses (form submits, chip and
 * button clicks); assertions read the fake storage store, the rendered
 * tree, and the captured clipboard writes.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

async function flush(times = 12) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

// Minimal selector support: tag, .class, #id, [attr], [attr='value'], and
// compounds such as button[data-action] or .a.b. Comma lists are handled by
// callers that split on commas outside brackets (all selectors used by the
// popup/content simpler paths fit this).
function matchesSimple(el, selector) {
  if (!el || typeof selector !== "string") return false;
  const sel = selector.trim();
  if (!sel || sel.includes(" ") || sel.includes(">") || sel.includes(":") ||
      sel.includes("*=") || sel.includes("^=") || sel.includes("$=") || sel.includes("~=")) {
    return false;
  }
  let rest = sel;
  const tagMatch = rest.match(/^[a-zA-Z][\w-]*/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length > 0) {
    if (rest.startsWith(".")) {
      const m = rest.match(/^\.([\w-]+)/);
      if (!m || !el.classList.contains(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith("#")) {
      const m = rest.match(/^#([\w-]+)/);
      if (!m || el.id !== m[1]) return false;
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith("[")) {
      const end = rest.indexOf("]");
      if (end === -1) return false;
      const body = rest.slice(1, end).trim();
      const eq = body.indexOf("=");
      if (eq === -1) {
        const name = body.trim();
        const present = name.startsWith("data-")
          ? camelData(el, name) !== undefined
          : el.getAttribute(name) !== null;
        if (!present) return false;
      } else {
        const name = body.slice(0, eq).trim();
        const value = body.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
        const actual = name.startsWith("data-") ? camelData(el, name) : el.getAttribute(name);
        if (actual !== value) return false;
      }
      rest = rest.slice(end + 1);
    } else {
      return false;
    }
  }
  return true;
}

function camelData(el, attrName) {
  const key = attrName.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  return el.dataset ? el.dataset[key] : undefined;
}

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.attrs = {};
    this.listeners = {};
    this._text = "";
    this._innerHTML = "";
    this._classes = new Set();
    this.style = {
      setProperty: (name, value) => { this.style[name] = value; }
    };
    this.value = "";
    this.checked = false;
    this.hidden = false;
    this.disabled = false;
    this.id = "";
    this.type = "";
    this.title = "";
    this.tabIndex = 0;
    this.href = "";
    this.innerText = "";
    this.nodeType = 1;
  }

  get className() { return [...this._classes].join(" "); }
  set className(value) {
    this._classes = new Set(String(value || "").split(/\s+/).filter(Boolean));
  }
  get classList() {
    const classes = this._classes;
    return {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (name) => classes.has(name)
    };
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent || "").join("");
  }
  set textContent(value) {
    this._text = String(value ?? "");
    this.children = [];
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) {
    this._innerHTML = String(value ?? "");
    if (!this._innerHTML) {
      this.children = [];
      this._text = "";
    }
  }
  get parentElement() { return this.parentNode; }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, reference) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const index = this.children.indexOf(reference);
    if (index === -1) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  removeChild(child) {
    this.children = this.children.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }
  replaceChildren(...nodes) {
    this.children = [];
    nodes.forEach((n) => this.appendChild(n));
  }
  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === "id") this.id = String(value);
  }
  getAttribute(name) {
    if (name in this.attrs) return this.attrs[name];
    if (name === "id") return this.id || null;
    return null;
  }
  removeAttribute(name) { delete this.attrs[name]; }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  removeEventListener(type, fn) {
    if (this.listeners[type]) {
      this.listeners[type] = this.listeners[type].filter((f) => f !== fn);
    }
  }
  dispatchEvent() { return true; }
  async fire(type, event = {}) {
    const ev = {
      preventDefault() {},
      stopPropagation() {},
      prevent() {},
      target: this,
      currentTarget: this,
      ...event
    };
    const results = [];
    for (const fn of [...(this.listeners[type] || [])]) results.push(fn(ev));
    await Promise.all(results.map((r) => Promise.resolve(r).catch(() => {})));
    return ev;
  }
  focus() {}
  select() {}
  setSelectionRange() {}
  getBoundingClientRect() {
    return { width: 10, height: 10, left: 0, top: 0, right: 10, bottom: 10 };
  }
  compareDocumentPosition() { return 4; }
  matches(selector) { return matchesSimple(this, selector); }
  closest(selector) {
    let current = this;
    while (current) {
      if (current instanceof FakeElement && matchesSimple(current, selector)) return current;
      current = current.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child instanceof FakeElement && matchesSimple(child, selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function findAll(el, predicate, out = []) {
  if (predicate(el)) out.push(el);
  for (const child of el.children || []) findAll(child, predicate, out);
  return out;
}

function textOf(el) {
  return (el && el.textContent) || "";
}

function makeDocument() {
  const byId = new Map();
  const docListeners = {};
  const body = new FakeElement("body");
  const document = {
    readyState: "complete",
    body,
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (text) => {
      const node = new FakeElement("#text");
      node.nodeType = 3;
      node._text = String(text);
      return node;
    },
    createRange: () => ({
      selectNodeContents() {},
      collapse() {},
      setStart() {},
      setEnd() {},
      cloneRange() { return this; },
      toString: () => ""
    }),
    createDocumentFragment: () => new FakeElement("#fragment"),
    getElementById(id) {
      if (!byId.has(id)) {
        const el = new FakeElement("div");
        el.id = id;
        // Match the initially-hidden elements in popup.html.
        if ([
          "workspace-form", "rename-workspace-form", "delete-workspace-form",
          "upgrade-banner", "workspace-manage", "license-panel", "ml-panel",
          "ml-cloud-fields", "cancel-edit-btn"
        ].includes(id)) {
          el.hidden = true;
        }
        byId.set(id, el);
      }
      return byId.get(id);
    },
    addEventListener(type, fn) { (docListeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) {
      if (docListeners[type]) docListeners[type] = docListeners[type].filter((f) => f !== fn);
    },
    async fireDocument(type, event = {}) {
      const results = [];
      for (const fn of [...(docListeners[type] || [])]) results.push(fn({ preventDefault() {}, stopPropagation() {}, ...event }));
      await Promise.all(results.map((r) => Promise.resolve(r).catch(() => {})));
    },
    contains(node) { return body.contains(node); },
    querySelectorAll: () => [],
    querySelector: () => null,
    execCommand: () => true
  };
  return { document, byId, docListeners };
}

function readStore(store, keys) {
  if (keys == null) return clone(store);
  if (typeof keys === "string") return keys in store ? { [keys]: clone(store[keys]) } : {};
  if (Array.isArray(keys)) {
    const out = {};
    for (const k of keys) if (k in store) out[k] = clone(store[k]);
    return out;
  }
  const out = {};
  for (const k of Object.keys(keys)) out[k] = k in store ? clone(store[k]) : clone(keys[k]);
  return out;
}

function createChrome(store, options = {}) {
  const sets = [];
  let failNext = Boolean(options.failNextSet);
  const changedListeners = [];
  const chrome = {
    runtime: { lastError: null },
    storage: {
      local: {
        get(keys, callback) { callback(readStore(store, keys)); },
        set(data, callback) {
          sets.push(clone(data));
          if (options.failSets || failNext) {
            failNext = false;
            chrome.runtime.lastError = { message: "QUOTA_BYTES quota exceeded" };
            if (callback) callback();
            chrome.runtime.lastError = null;
            return;
          }
          Object.assign(store, clone(data));
          if (callback) callback();
        },
        remove(keys, callback) {
          for (const k of [].concat(keys)) delete store[k];
          if (callback) callback();
        }
      },
      onChanged: {
        addListener(fn) { changedListeners.push(fn); }
      }
    },
    runtimeSendMessage: null
  };
  chrome.runtime.sendMessage = (message, callback) => {
    const respond = options.onMessage ? options.onMessage(message) : { ok: false, message: "unavailable" };
    if (callback) callback(respond);
  };
  return { chrome, sets, changedListeners };
}

function loadScript(context, file) {
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
}

// ---------------------------------------------------------------------------
// popup.js harness (Tasks 1-4)
// ---------------------------------------------------------------------------

async function createPopup(options = {}) {
  const store = clone(options.store || {});
  const { document, byId } = makeDocument();
  const { chrome, sets } = createChrome(store, options);
  const clipboard = [];

  const context = vm.createContext({
    console,
    crypto: globalThis.crypto,
    document,
    chrome,
    navigator: {
      clipboard: {
        writeText: async (text) => { clipboard.push(String(text)); }
      }
    },
    setTimeout: (fn, ms, ...a) => { const t = setTimeout(fn, ms, ...a); t.unref?.(); return t; },
    clearTimeout,
    setImmediate
  });
  context.window = {
    confirm: () => options.confirm !== false,
    scrollTo() {},
    open() {}
  };
  loadScript(context, "config.js");
  loadScript(context, "popup.js");
  await flush();

  const els = (id) => document.getElementById(id);
  return { store, sets, byId, els, clipboard, chrome, context };
}

function chipByWorkspaceId(popup, workspaceId) {
  return popup.els("workspace-chips").children.find(
    (chip) => chip.dataset.workspaceId === workspaceId
  );
}

async function clickChip(popup, workspaceId) {
  const chip = chipByWorkspaceId(popup, workspaceId);
  assert.ok(chip, `chip for ${workspaceId} should exist`);
  await popup.els("workspace-chips").fire("click", { target: chip });
  await flush(4);
}

const LEGACY_PROFILES = [
  { id: "legacy-1", title: "Old A", context: "ctx a", createdAt: 1, updatedAt: 2 },
  { id: "legacy-2", title: "Old B", context: "ctx b", createdAt: 3, updatedAt: 4 }
];

test("popup migration creates My workspace once and preserves legacy profiles (Task 1)", async () => {
  const popup = await createPopup({ store: { profiles: clone(LEGACY_PROFILES) } });

  assert.equal(popup.store.schemaVersion, 2);
  assert.equal(popup.store.workspaces.length, 1);
  assert.equal(popup.store.workspaces[0].id, "ws_default");
  assert.equal(popup.store.workspaces[0].name, "My workspace");
  // Profile count and content unchanged; only workspaceId was added.
  assert.equal(popup.store.profiles.length, 2);
  for (const legacy of LEGACY_PROFILES) {
    const migrated = popup.store.profiles.find((p) => p.id === legacy.id);
    assert.ok(migrated, `profile ${legacy.id} preserved`);
    assert.equal(migrated.title, legacy.title);
    assert.equal(migrated.context, legacy.context);
    assert.equal(migrated.createdAt, legacy.createdAt);
    assert.equal(migrated.updatedAt, legacy.updatedAt);
    assert.equal(migrated.workspaceId, "ws_default");
  }
  // Migration persisted in a single multi-key set.
  const migrationSets = popup.sets.filter((s) => s.schemaVersion === 2);
  assert.equal(migrationSets.length, 1);
  assert.deepEqual(Object.keys(migrationSets[0]).sort(), ["profiles", "schemaVersion", "workspaces"]);

  // Reopening (fresh VM over the migrated store) is idempotent: no new set.
  const reopened = await createPopup({ store: popup.store });
  assert.equal(reopened.store.workspaces.length, 1);
  assert.equal(reopened.sets.filter((s) => s.schemaVersion === 2).length, 0);
  // Both profiles still render.
  const titles = findAll(reopened.els("profile-list"), (el) => el.className.includes("profile-title"))
    .map((el) => textOf(el));
  assert.deepEqual(titles.sort(), ["Old A", "Old B"]);
});

test("popup migration repairs orphans and falls back to the palette color (Task 1)", async () => {
  const popup = await createPopup({
    store: {
      schemaVersion: 2,
      workspaces: [{ id: "ws_a", name: "Acme", color: "#000000", createdAt: 10, updatedAt: 10 }],
      profiles: [
        { id: "p1", workspaceId: "ws_missing", title: "Orphan", context: "ctx", createdAt: 1, updatedAt: 1 },
        { id: "p2", title: "No workspace field", context: "ctx2", createdAt: 2, updatedAt: 2 }
      ]
    }
  });

  // Invalid color is normalized to the default palette color on load.
  const workspace = popup.store.workspaces.find((w) => w.id === "ws_a");
  assert.equal(workspace.color, "#5ee6b0");
  // Orphans were reassigned to the existing workspace (persisted by migration repair).
  assert.equal(popup.store.profiles.find((p) => p.id === "p1").workspaceId, "ws_a");
  assert.equal(popup.store.profiles.find((p) => p.id === "p2").workspaceId, "ws_a");
});

test("popup migration write failure still renders legacy data and deletes nothing (Task 1)", async () => {
  const popup = await createPopup({
    store: { profiles: clone(LEGACY_PROFILES) },
    failSets: true
  });

  // Storage was not migrated (writes failed) and nothing was deleted.
  assert.equal(popup.store.schemaVersion, undefined);
  assert.deepEqual(popup.store.profiles, LEGACY_PROFILES);
  // The UI still renders the legacy profiles.
  const titles = findAll(popup.els("profile-list"), (el) => el.className.includes("profile-title"))
    .map((el) => textOf(el));
  assert.deepEqual(titles.sort(), ["Old A", "Old B"]);
});

test("free user is blocked at a second workspace with the upgrade banner (Task 2)", async () => {
  const popup = await createPopup({ store: { isPro: false, profiles: [] } });
  assert.equal(popup.store.workspaces.length, 1);

  // The + New workspace chip opens the form gate for free users.
  const newBtn = popup.els("workspace-chips").children.find((c) => c.dataset.action === "new-workspace");
  await popup.els("workspace-chips").fire("click", { target: newBtn });
  await flush(4);
  assert.equal(popup.els("upgrade-banner").hidden, false);
  assert.match(textOf(popup.els("upgrade-banner-title")), /workspace/i);
  assert.equal(popup.els("workspace-form").hidden, true);

  // Even dispatching the submit handler directly creates nothing.
  popup.els("workspace-name").value = "Second";
  await popup.els("workspace-form").fire("submit");
  assert.equal(popup.store.workspaces.length, 1);
});

test("Pro user creates a trimmed workspace, filters chips, and it persists (Task 2)", async () => {
  const popup = await createPopup({ store: { isPro: true, profiles: [] } });

  popup.els("workspace-name").value = "  Acme Corp  ";
  await popup.els("workspace-form").fire("submit");
  await flush(4);

  assert.equal(popup.store.workspaces.length, 2);
  const created = popup.store.workspaces.find((w) => w.name === "Acme Corp");
  assert.ok(created, "workspace name is trimmed");
  assert.ok(created.id.startsWith("ws_"), "prefixed workspace id");
  assert.ok(["#5ee6b0", "#7aa2f7", "#c792ea", "#f2c46d", "#f07a7a", "#f78fb3"].includes(created.color));

  // Chip row: All + one per workspace + new; active chip has aria-pressed.
  const chips = popup.els("workspace-chips").children;
  assert.equal(chips.length, 4);
  assert.equal(chips[0].textContent, "All");
  const active = chips.find((c) => c.dataset.workspaceId === created.id);
  assert.equal(active.getAttribute("aria-pressed"), "true");
  assert.equal(chips[0].getAttribute("aria-pressed"), "false");

  // Over-long names are capped at 40 chars.
  popup.els("workspace-name").value = "x".repeat(60);
  await popup.els("workspace-form").fire("submit");
  assert.equal(popup.store.workspaces.at(-1).name.length, 40);

  // Reopen: both workspaces persist.
  const reopened = await createPopup({ store: popup.store });
  assert.equal(reopened.store.workspaces.length, 3);
});

test("a tampered color swatch cannot store a non-palette color (Task 2)", async () => {
  const popup = await createPopup({ store: { isPro: true, profiles: [] } });

  // Open the form (renders real swatches), then tamper one swatch's dataset
  // the way a hostile page/DOM edit could, and click it.
  const newBtn = popup.els("workspace-chips").children.find((c) => c.dataset.action === "new-workspace");
  await popup.els("workspace-chips").fire("click", { target: newBtn });
  const swatch = popup.els("color-swatches").children[0];
  assert.ok(swatch, "swatches rendered");
  swatch.dataset.color = "#123456";
  await popup.els("color-swatches").fire("click", { target: swatch });

  popup.els("workspace-name").value = "Tampered";
  await popup.els("workspace-form").fire("submit");
  const created = popup.store.workspaces.find((w) => w.name === "Tampered");
  assert.ok(created);
  assert.ok(
    ["#5ee6b0", "#7aa2f7", "#c792ea", "#f2c46d", "#f07a7a", "#f78fb3"].includes(created.color),
    `color ${created.color} must come from the fixed palette`
  );
});

test("profile save assigns the selected workspace; edit moves it; All shows badges (Task 3)", async () => {
  const popup = await createPopup({ store: { isPro: true, profiles: [] } });

  popup.els("workspace-name").value = "Beta";
  await popup.els("workspace-form").fire("submit");
  const beta = popup.store.workspaces.find((w) => w.name === "Beta");
  const initial = popup.store.workspaces.find((w) => w.id === "ws_default");

  // Save a profile into Beta via the form select.
  popup.els("profile-title").value = "Beta brief";
  popup.els("profile-context").value = "Beta context";
  popup.els("profile-workspace").value = beta.id;
  await popup.els("profile-form").fire("submit");
  await flush(4);
  let saved = popup.store.profiles.find((p) => p.title === "Beta brief");
  assert.ok(saved, "profile saved");
  assert.ok(saved.id.startsWith("pf_"), "prefixed profile id");
  assert.equal(saved.workspaceId, beta.id);

  // Single-workspace view (Beta filter) omits the badge.
  await clickChip(popup, beta.id);
  assert.equal(
    findAll(popup.els("profile-list"), (el) => el.className.includes("profile-workspace-badge")).length,
    0
  );
  // Empty workspace shows the workspace-aware empty state.
  await clickChip(popup, initial.id);
  assert.match(textOf(popup.els("empty-state-title")), /No profiles in My workspace yet/);

  // All view shows the badge.
  await clickChip(popup, "all");
  const badges = findAll(popup.els("profile-list"), (el) => el.className.includes("profile-workspace-badge"));
  assert.equal(badges.length, 1);
  assert.equal(textOf(badges[0]), "Beta");

  // Edit -> move to My workspace -> persists with a fresh updatedAt.
  const editBtn = findAll(popup.els("profile-list"), (el) => el.dataset.action === "edit")[0];
  const beforeUpdatedAt = saved.updatedAt;
  await popup.els("profile-list").fire("click", { target: editBtn });
  assert.equal(popup.els("profile-title").value, "Beta brief");
  popup.els("profile-workspace").value = initial.id;
  popup.els("profile-context").value = "Beta context v2";
  await new Promise((r) => setTimeout(r, 5));
  await popup.els("profile-form").fire("submit");
  await flush(4);
  saved = popup.store.profiles.find((p) => p.title === "Beta brief");
  assert.equal(saved.workspaceId, initial.id);
  assert.equal(saved.context, "Beta context v2");
  assert.ok(saved.updatedAt >= beforeUpdatedAt);
});

test("free profile cap of 3 is still enforced (Task 3)", async () => {
  const profiles = [1, 2, 3].map((n) => ({
    id: `p${n}`, workspaceId: "ws_default", title: `P${n}`, context: `c${n}`, createdAt: n, updatedAt: n
  }));
  const popup = await createPopup({ store: { isPro: false, profiles } });

  popup.els("profile-title").value = "Fourth";
  popup.els("profile-context").value = "one too many";
  await popup.els("profile-form").fire("submit");

  assert.equal(popup.store.profiles.length, 3);
  assert.equal(popup.els("upgrade-banner").hidden, false);
});

test("rename persists and deleting a non-empty workspace moves profiles first (Task 4)", async () => {
  const popup = await createPopup({
    store: {
      isPro: true,
      schemaVersion: 2,
      workspaces: [
        { id: "ws_a", name: "A", color: "#5ee6b0", createdAt: 1, updatedAt: 1 },
        { id: "ws_b", name: "B", color: "#7aa2f7", createdAt: 2, updatedAt: 2 }
      ],
      profiles: [
        { id: "p1", workspaceId: "ws_a", title: "In A", context: "ctx a", createdAt: 1, updatedAt: 1 },
        { id: "p2", workspaceId: "ws_b", title: "In B", context: "ctx b", createdAt: 2, updatedAt: 2 }
      ]
    }
  });

  // Rename A -> A renamed.
  await clickChip(popup, "ws_a");
  await popup.els("rename-workspace-btn").fire("click");
  popup.els("rename-workspace-name").value = "A renamed";
  await popup.els("rename-workspace-form").fire("submit");
  assert.equal(popup.store.workspaces.find((w) => w.id === "ws_a").name, "A renamed");
  assert.equal(popup.store.profiles.find((p) => p.id === "p1").title, "In A");

  // Delete non-empty A: destination form appears listing only B.
  await popup.els("delete-workspace-btn").fire("click");
  await flush(4);
  assert.equal(popup.els("delete-workspace-form").hidden, false);
  const destinations = popup.els("delete-workspace-destination").children.map((o) => o.value);
  assert.deepEqual(destinations, ["ws_b"]);
  assert.match(textOf(popup.els("delete-workspace-text")), /will move to/);

  // Cancel path first: submit with no valid destination is rejected.
  popup.els("delete-workspace-destination").value = "";
  await popup.els("delete-workspace-form").fire("submit");
  assert.ok(popup.store.workspaces.some((w) => w.id === "ws_a"));

  popup.els("delete-workspace-destination").value = "ws_b";
  await popup.els("delete-workspace-form").fire("submit");
  await flush(4);
  assert.equal(popup.store.workspaces.length, 1);
  assert.equal(popup.store.workspaces[0].id, "ws_b");
  // No profiles deleted; p1 reassigned to B.
  assert.equal(popup.store.profiles.length, 2);
  assert.equal(popup.store.profiles.find((p) => p.id === "p1").workspaceId, "ws_b");
  assert.equal(popup.store.profiles.find((p) => p.id === "p2").workspaceId, "ws_b");

  // The last workspace cannot be deleted (button disabled + handler guard).
  await clickChip(popup, "ws_b");
  assert.equal(popup.els("delete-workspace-btn").disabled, true);
  await popup.els("delete-workspace-btn").fire("click");
  assert.equal(popup.store.workspaces.length, 1);
});

test("deleting an empty workspace confirms then removes it (Task 4)", async () => {
  const popup = await createPopup({
    store: {
      isPro: true,
      schemaVersion: 2,
      workspaces: [
        { id: "ws_a", name: "A", color: "#5ee6b0", createdAt: 1, updatedAt: 1 },
        { id: "ws_empty", name: "Empty", color: "#7aa2f7", createdAt: 2, updatedAt: 2 }
      ],
      profiles: []
    }
  });

  await clickChip(popup, "ws_empty");
  await popup.els("delete-workspace-btn").fire("click");
  await flush(4);
  assert.equal(popup.store.workspaces.length, 1);
  assert.equal(popup.store.workspaces[0].id, "ws_a");
});

// ---------------------------------------------------------------------------
// content.js harness (Tasks 1, 5-7)
// ---------------------------------------------------------------------------

FakeElement.DOCUMENT_POSITION_FOLLOWING = 4;
FakeElement.DOCUMENT_POSITION_PRECEDING = 2;
FakeElement.TEXT_NODE = 3;

class FakeEvent {
  constructor(type, opts = {}) {
    this.type = type;
    Object.assign(this, opts);
  }
}

async function createContent(options = {}) {
  const store = clone(options.store || {});
  const { document } = makeDocument();
  const clipboard = [];

  // Fake ChatGPT page: a composer with a textarea and message nodes.
  const composer = new FakeElement("div");
  document.body.appendChild(composer);
  const fakeInput = new FakeElement("textarea");
  composer.appendChild(fakeInput);

  const messageNodes = (options.messages || []).map((message) => {
    const node = new FakeElement("div");
    node.setAttribute("data-message-author-role", message.authorRole);
    node.innerText = message.text;
    node._text = message.text;
    document.body.appendChild(node);
    return node;
  });

  document.querySelectorAll = (selector) => {
    if (selector.includes("prompt-textarea")) return [fakeInput];
    if (selector.trim() === "[data-message-author-role]") return [...messageNodes];
    return [];
  };

  const { chrome, sets, changedListeners } = createChrome(store, {
    onMessage(message) {
      if (message.action === "ml:getCapabilities") {
        return { ok: true, runtime: options.runtime || "heuristic", pro: Boolean(store.isPro) };
      }
      if (message.action === "ml:summarize") {
        // Broker unavailable: content.js must keep its local fallback.
        return { ok: false, message: "broker unavailable in harness" };
      }
      if (message.action === "ml:suggestWorkspace") return { ok: true, suggestion: null };
      if (message.action === "ml:search") {
        const ids = (message.profiles || []).map((p) => p.id);
        return { ok: true, ids, mode: "heuristic" };
      }
      return { ok: false, message: "unknown action" };
    }
  });

  const windowListeners = {};
  const context = vm.createContext({
    console,
    crypto: globalThis.crypto,
    document,
    chrome,
    navigator: {
      clipboard: {
        writeText: async (text) => { clipboard.push(String(text)); }
      }
    },
    Element: FakeElement,
    HTMLElement: FakeElement,
    Node: FakeElement,
    MutationObserver: class { observe() {} disconnect() {} },
    Event: FakeEvent,
    InputEvent: FakeEvent,
    KeyboardEvent: FakeEvent,
    history: { pushState() {}, replaceState() {} },
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn, ms, ...a) => { const t = setTimeout(fn, ms, ...a); t.unref?.(); return t; },
    clearTimeout,
    setImmediate
  });
  context.window = context;
  context.location = { hostname: "chatgpt.com" };
  context.innerWidth = 1280;
  context.innerHeight = 800;
  context.addEventListener = (type, fn) => { (windowListeners[type] ||= []).push(fn); };
  context.removeEventListener = (type, fn) => {
    if (windowListeners[type]) windowListeners[type] = windowListeners[type].filter((f) => f !== fn);
  };
  context.dispatchEvent = () => true;
  context.getComputedStyle = () => ({ display: "block", visibility: "visible" });
  context.getSelection = () => null;
  context.open = () => {};
  context.HTMLTextAreaElement = class {};
  context.HTMLInputElement = class {};

  loadScript(context, "config.js");
  loadScript(context, "ml-core.js");
  loadScript(context, "content.js");
  await flush();

  const findInBody = (predicate) => findAll(document.body, predicate);
  const byIdInBody = (id) => findInBody((el) => el.id === id)[0] || null;
  const buttonByText = (text) =>
    findInBody((el) => el.tagName === "BUTTON" && textOf(el).includes(text))[0] || null;

  return {
    store,
    sets,
    document,
    clipboard,
    fakeInput,
    findInBody,
    byIdInBody,
    buttonByText,
    async fireStorageChange(changes) {
      for (const fn of changedListeners) fn(clone(changes), "local");
      await flush(6);
    }
  };
}

async function openContentPopover(content) {
  const contextBtn = content.byIdInBody("cb-ai-context-btn");
  assert.ok(contextBtn, "toolbar context button exists");
  await contextBtn.fire("click");
  await flush(8);
  const popover = content.byIdInBody("cb-ai-popover");
  assert.ok(popover, "popover opened");
  return popover;
}

function popoverBody(content) {
  const body = content.byIdInBody("cb-ai-popover-body");
  assert.ok(body, "popover body exists");
  return body;
}

function profileTitlesIn(rootEl) {
  return findAll(rootEl, (el) => el.className.includes("cb-ai-profile-name")).map((el) => textOf(el));
}

const CHAT_MESSAGES = [
  { authorRole: "user", text: "We need to decide how invoices are exported for the pilot." },
  { authorRole: "assistant", text: "I will add a CSV export button and keep the JSON endpoint for the API." }
];

test("content synthesizes a default workspace for legacy data and renders flat, read-only (Tasks 1, 5)", async () => {
  const content = await createContent({
    store: { profiles: clone(LEGACY_PROFILES), isPro: false }
  });

  const popover = await openContentPopover(content);
  assert.deepEqual(profileTitlesIn(popover).sort(), ["Old A", "Old B"]);
  // Single (synthesized) workspace: no group headers, no filter select.
  assert.equal(findAll(popover, (el) => el.className.includes("cb-ai-workspace-group")).length, 0);
  assert.equal(content.byIdInBody("cb-ai-workspace-filter"), null);
  // content.js never writes storage.
  assert.equal(content.sets.length, 0);
});

test("content groups profiles by workspace ordered by updatedAt and inserts on click (Task 5)", async () => {
  const content = await createContent({
    store: {
      isPro: false,
      schemaVersion: 2,
      workspaces: [
        { id: "ws_a", name: "Acme <b>Corp</b>", color: "#5ee6b0", createdAt: 1, updatedAt: 1 },
        { id: "ws_b", name: "Beta", color: "#7aa2f7", createdAt: 2, updatedAt: 2 }
      ],
      profiles: [
        { id: "pa1", workspaceId: "ws_a", title: "A old", context: "acme old context", createdAt: 1, updatedAt: 10 },
        { id: "pa2", workspaceId: "ws_a", title: "A new", context: "acme new context", createdAt: 2, updatedAt: 20 },
        { id: "pb1", workspaceId: "ws_b", title: "B newest", context: "beta context", createdAt: 3, updatedAt: 30 }
      ]
    }
  });

  const popover = await openContentPopover(content);
  const groups = findAll(popover, (el) => el.className.includes("cb-ai-workspace-group"));
  assert.equal(groups.length, 2);
  const headings = groups.map((g) => textOf(findAll(g, (el) => el.className.includes("cb-ai-workspace-name"))[0]));
  // Group with the latest profile first; user text rendered literally.
  assert.deepEqual(headings, ["Beta", "Acme <b>Corp</b>"]);
  const acmeGroup = groups[1];
  assert.deepEqual(profileTitlesIn(acmeGroup), ["A new", "A old"]);

  // Clicking a profile inserts its context into the fake textarea.
  const betaBtn = findAll(popover, (el) => el.dataset.profileId === "pb1")[0];
  await betaBtn.fire("click");
  await flush(6);
  assert.ok(content.fakeInput.value.includes("beta context"));
  assert.equal(content.clipboard.length, 0);
  assert.equal(content.sets.length, 0);
});

test("content re-renders live on WORKSPACES storage changes and filters with many workspaces (Task 5)", async () => {
  const content = await createContent({
    store: {
      isPro: false,
      schemaVersion: 2,
      workspaces: [{ id: "ws_a", name: "A", color: "#5ee6b0", createdAt: 1, updatedAt: 1 }],
      profiles: [{ id: "p1", workspaceId: "ws_a", title: "Only", context: "ctx", createdAt: 1, updatedAt: 1 }]
    }
  });

  const popover = await openContentPopover(content);
  assert.equal(findAll(popover, (el) => el.className.includes("cb-ai-workspace-group")).length, 0);

  // Popup deletes workspace A and files the profile under B while we watch.
  await content.fireStorageChange({
    workspaces: {
      newValue: [
        { id: "ws_b", name: "B", color: "#7aa2f7", createdAt: 2, updatedAt: 2 },
        { id: "ws_c", name: "C", color: "#c792ea", createdAt: 3, updatedAt: 3 }
      ]
    },
    profiles: {
      newValue: [{ id: "p1", workspaceId: "ws_b", title: "Only", context: "ctx", createdAt: 1, updatedAt: 5 }]
    }
  });
  const body = popoverBody(content);
  const headings = findAll(body, (el) => el.className.includes("cb-ai-workspace-name")).map((el) => textOf(el));
  assert.deepEqual(headings, ["B"]);

  // More than three workspaces: a filter select appears and narrows the list.
  await content.fireStorageChange({
    workspaces: {
      newValue: [
        { id: "ws_b", name: "B", color: "#7aa2f7", createdAt: 2, updatedAt: 2 },
        { id: "ws_c", name: "C", color: "#c792ea", createdAt: 3, updatedAt: 3 },
        { id: "ws_d", name: "D", color: "#f2c46d", createdAt: 4, updatedAt: 4 },
        { id: "ws_e", name: "E", color: "#f07a7a", createdAt: 5, updatedAt: 5 }
      ]
    }
  });
  const filter = content.byIdInBody("cb-ai-workspace-filter");
  assert.ok(filter, "workspace filter select renders with >3 workspaces");
  filter.value = "ws_c";
  await filter.fire("change");
  await flush(6);
  assert.deepEqual(profileTitlesIn(popoverBody(content)), []);
  assert.match(textOf(popoverBody(content)), /No profiles in "C" yet/);
});

test("Pro bridge opens the handoff dialog; Copy brief and transcript-only are correct (Tasks 6-7)", async () => {
  const content = await createContent({
    messages: CHAT_MESSAGES,
    store: {
      isPro: true,
      schemaVersion: 2,
      workspaces: [
        { id: "ws_a", name: "Acme", color: "#5ee6b0", createdAt: 1, updatedAt: 1 },
        { id: "ws_b", name: "Beta", color: "#7aa2f7", createdAt: 2, updatedAt: 2 }
      ],
      profiles: [
        { id: "pa", workspaceId: "ws_a", title: "Acme brief", context: "Acme working context.", createdAt: 1, updatedAt: 10 },
        { id: "pb", workspaceId: "ws_b", title: "Beta brief", context: "Beta working context.", createdAt: 2, updatedAt: 20 }
      ]
    }
  });

  const bridgeBtn = content.byIdInBody("cb-ai-bridge-btn");
  assert.ok(bridgeBtn, "bridge button exists");
  await bridgeBtn.fire("click");
  await flush(10);

  const overlay = content.byIdInBody("cb-ai-modal-overlay");
  assert.ok(overlay, "handoff dialog opened");
  assert.match(textOf(overlay), /Handoff brief/);
  const workspaceSelect = content.byIdInBody("cb-ai-handoff-workspace");
  const profileSelect = content.byIdInBody("cb-ai-handoff-profile");
  assert.ok(workspaceSelect && profileSelect, "labeled selects exist");
  // Defaults: most recently updated profile (Beta brief) and its workspace.
  assert.equal(profileSelect.value, "pb");
  assert.equal(workspaceSelect.value, "ws_b");
  assert.equal(content.byIdInBody("cb-ai-handoff-transcript").checked, true);
  const countText = findAll(overlay, (el) => el.className.includes("cb-ai-handoff-count"))
    .map((el) => textOf(el))
    .find((text) => /\d+ characters/.test(text));
  assert.match(countText, /\d+ characters/);

  // Copy brief.
  const copyBriefBtn = content.buttonByText("Copy brief");
  await copyBriefBtn.fire("click");
  await flush(8);
  assert.equal(content.clipboard.length, 1);
  const brief = content.clipboard[0];
  assert.match(brief, /^# Handoff: Beta\n/);
  assert.match(brief, /Prepared with ContextBridge AI on \d{4}-\d{2}-\d{2}/);
  assert.match(brief, /Source: ChatGPT/);
  assert.match(brief, /## Working context — Beta brief\nBeta working context\./);
  assert.match(brief, /## Summary/);
  assert.match(brief, /## Conversation so far\nUser:\nWe need to decide how invoices are exported for the pilot\./);
  assert.match(brief, /Assistant:\nI will add a CSV export button/);
  assert.match(brief, /## Continue\nPick up from the last message above\. Ask me for anything missing before proposing changes\./);
  assert.match(brief, /## Open questions\n- \[ \]/);
  assert.match(textOf(content.document.body), /Handoff brief copied/);
  assert.equal(content.byIdInBody("cb-ai-modal-overlay"), null, "dialog closes after copy");

  // Reopen and copy transcript only: output matches the legacy Bridge format.
  await content.byIdInBody("cb-ai-bridge-btn").fire("click");
  await flush(10);
  const transcriptBtn = content.buttonByText("Copy transcript only");
  await transcriptBtn.fire("click");
  await flush(8);
  assert.equal(content.clipboard.length, 2);
  assert.equal(
    content.clipboard[1],
    "Context from my previous conversation on ChatGPT:\n\n" +
      "User:\nWe need to decide how invoices are exported for the pilot.\n\n---\n\n" +
      "Assistant:\nI will add a CSV export button and keep the JSON endpoint for the API.\n\n" +
      "Please review this context and continue helping me from where we left off."
  );

  // Esc closes the dialog.
  await content.byIdInBody("cb-ai-bridge-btn").fire("click");
  await flush(10);
  assert.ok(content.byIdInBody("cb-ai-modal-overlay"), "dialog reopened");
  await content.document.fireDocument("keydown", { key: "Escape" });
  assert.equal(content.byIdInBody("cb-ai-modal-overlay"), null);
  assert.equal(content.sets.length, 0, "content.js never writes storage");
});

test("handoff dialog warns (non-blocking) above 60,000 characters (Task 6)", async () => {
  const content = await createContent({
    messages: CHAT_MESSAGES,
    store: {
      isPro: true,
      schemaVersion: 2,
      workspaces: [{ id: "ws_a", name: "Acme", color: "#5ee6b0", createdAt: 1, updatedAt: 1 }],
      profiles: [
        { id: "big", workspaceId: "ws_a", title: "Big", context: "x".repeat(61000), createdAt: 1, updatedAt: 1 }
      ]
    }
  });

  await content.byIdInBody("cb-ai-bridge-btn").fire("click");
  await flush(10);
  const overlay = content.byIdInBody("cb-ai-modal-overlay");
  assert.ok(overlay);
  const countEl = findAll(overlay, (el) => el.className.includes("cb-ai-handoff-count"))
    .find((el) => /large brief/.test(textOf(el)));
  assert.ok(countEl, "large-brief warning element exists");
  assert.match(textOf(countEl), /\d+ characters/);
  // Non-blocking: Copy brief is still enabled.
  assert.equal(content.buttonByText("Copy brief").disabled, false);
});

test("handoff defaults to the last profile inserted in this tab (Task 6)", async () => {
  const content = await createContent({
    messages: CHAT_MESSAGES,
    store: {
      isPro: true,
      schemaVersion: 2,
      workspaces: [{ id: "ws_a", name: "Acme", color: "#5ee6b0", createdAt: 1, updatedAt: 1 }],
      profiles: [
        { id: "newer", workspaceId: "ws_a", title: "Newer profile", context: "newer ctx", createdAt: 1, updatedAt: 99 },
        { id: "older", workspaceId: "ws_a", title: "Older profile", context: "older ctx", createdAt: 2, updatedAt: 10 }
      ]
    }
  });

  // Insert the older profile from the popover, then open Bridge Chat:
  // the dialog must default to the inserted one, not the newest.
  const popover = await openContentPopover(content);
  const olderBtn = findAll(popover, (el) => el.dataset.profileId === "older")[0];
  await olderBtn.fire("click");
  await flush(6);

  await content.byIdInBody("cb-ai-bridge-btn").fire("click");
  await flush(10);
  assert.ok(content.byIdInBody("cb-ai-modal-overlay"), "handoff dialog opened");
  assert.equal(content.byIdInBody("cb-ai-handoff-profile").value, "older");
});

test("free bridge click still shows the ₹1 paywall, not the handoff dialog (Task 6)", async () => {
  const content = await createContent({
    messages: CHAT_MESSAGES,
    store: {
      isPro: false,
      schemaVersion: 2,
      workspaces: [{ id: "ws_a", name: "Acme", color: "#5ee6b0", createdAt: 1, updatedAt: 1 }],
      profiles: [{ id: "pa", workspaceId: "ws_a", title: "Acme brief", context: "ctx", createdAt: 1, updatedAt: 1 }]
    }
  });

  await content.byIdInBody("cb-ai-bridge-btn").fire("click");
  await flush(8);
  const overlay = content.byIdInBody("cb-ai-modal-overlay");
  assert.ok(overlay, "paywall modal opened");
  assert.match(textOf(overlay), /Bridge this chat for ₹1/);
  assert.equal(content.byIdInBody("cb-ai-handoff-workspace"), null);
  assert.equal(content.clipboard.length, 0);
});
