/**
 * Seeded harness for background.js.
 *
 * background.js is a service worker (no exports), so this test runs it inside a
 * VM context with a fake chrome.storage / chrome.permissions / fetch. It proves
 * the broker gates cloud work behind Pro + consent + key + host permission and
 * always keeps a local fallback available.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const backgroundSource = fs.readFileSync(path.join(root, "background.js"), "utf8");

const TRANSCRIPT = [
  "Human: We need to decide how invoices are exported for the pilot.",
  "Assistant: I will add a CSV export button and keep the JSON endpoint for the API.",
  "Human: Great, the open question is whether tax rounding should be per line or per invoice.",
  "Assistant: The current state is that the invoice total is rounded once at the end."
].join("\n");

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body)
  };
}

function readStore(store, area, keys) {
  const source = store[area] || {};
  if (keys == null) return clone(source);
  if (typeof keys === "string") {
    return keys in source ? { [keys]: clone(source[keys]) } : {};
  }
  if (Array.isArray(keys)) {
    const result = {};
    for (const key of keys) {
      if (key in source) result[key] = clone(source[key]);
    }
    return result;
  }
  const result = {};
  for (const key of Object.keys(keys)) {
    result[key] = key in source ? clone(source[key]) : clone(keys[key]);
  }
  return result;
}

function createBroker(options) {
  const opts = options || {};
  const store = {
    local: clone(opts.local || {}),
    session: clone(opts.session || {})
  };
  const fetchCalls = [];
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url: String(url), headers: (init && init.headers) || {}, body: init && init.body });
    if (opts.fetch) return opts.fetch(url, init);
    if (String(url).includes(":generateContent")) {
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: "Cloud summary from the provider." }] } }]
      });
    }
    if (String(url).includes(":embedContent")) {
      return jsonResponse({ embedding: { values: [0.5, 0.5, 0.5, 0.5] } });
    }
    if (String(url).includes("/embeddings")) {
      return jsonResponse({ data: [{ embedding: [0.5, 0.5, 0.5, 0.5] }] });
    }
    return jsonResponse({});
  };

  let listener = null;
  const chrome = {
    runtime: {
      onMessage: {
        addListener(fn) {
          listener = fn;
        }
      }
    },
    storage: {
      local: {
        get(keys, callback) {
          callback(readStore(store, "local", keys));
        },
        set(data, callback) {
          Object.assign(store.local, clone(data));
          if (callback) callback();
        },
        remove(keys, callback) {
          for (const key of [].concat(keys)) delete store.local[key];
          if (callback) callback();
        }
      },
      session: {
        get(keys, callback) {
          callback(readStore(store, "session", keys));
        },
        set(data, callback) {
          Object.assign(store.session, clone(data));
          if (callback) callback();
        },
        remove(keys, callback) {
          for (const key of [].concat(keys)) delete store.session[key];
          if (callback) callback();
        },
        setAccessLevel() {
          return Promise.resolve();
        }
      }
    },
    permissions: {
      contains(details, callback) {
        const origins = (details && details.origins) || [];
        const allowed = opts.grantedOrigins || [];
        callback(origins.every((origin) => allowed.includes(origin)));
      }
    }
  };

  const context = vm.createContext({
    chrome: chrome,
    console: console,
    fetch: fetchImpl,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    AbortController: AbortController
  });
  context.importScripts = (...files) => {
    for (const file of files) {
      const filePath = path.join(root, file);
      vm.runInContext(fs.readFileSync(filePath, "utf8"), context, { filename: file });
    }
  };
  vm.runInContext(backgroundSource, context, { filename: "background.js" });

  function send(message) {
    return new Promise((resolve, reject) => {
      if (!listener) {
        reject(new Error("background.js did not register a message listener"));
        return;
      }
      const timer = setTimeout(() => reject(new Error("broker message timed out")), 5000);
      try {
        listener(message, {}, (response) => {
          clearTimeout(timer);
          resolve(response);
        });
      } catch (error) {
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  return { send, store, fetchCalls };
}

const GEMINI_ORIGIN = "https://generativelanguage.googleapis.com/*";

function cloudLocal(overrides) {
  return Object.assign({
    isPro: true,
    mlSettings: { runtime: "cloud", cloudProvider: "gemini", cloudConsent: true }
  }, overrides);
}

test("non-Pro summarize is blocked before any network call", async () => {
  const { send, fetchCalls } = createBroker({ local: {} });
  const result = await send({ action: "ml:summarize", transcriptText: TRANSCRIPT });
  assert.equal(result.ok, false);
  assert.equal(fetchCalls.length, 0);
});

test("Pro heuristic summarize stays local and returns a summary", async () => {
  const { send, fetchCalls } = createBroker({
    local: { isPro: true, mlSettings: { runtime: "heuristic", cloudProvider: "gemini", cloudConsent: false } }
  });
  const result = await send({ action: "ml:summarize", transcriptText: TRANSCRIPT });
  assert.equal(result.ok, true);
  assert.equal(result.mode, "heuristic");
  assert.equal(fetchCalls.length, 0);
  assert.ok(result.text.length > 0);
});

test("cloud summarize without consent falls back locally", async () => {
  const { send, fetchCalls } = createBroker({
    local: cloudLocal({ mlSettings: { runtime: "cloud", cloudProvider: "gemini", cloudConsent: false } }),
    session: { mlApiKey: "test-key" }
  });
  const result = await send({ action: "ml:summarize", transcriptText: TRANSCRIPT });
  assert.equal(result.ok, true);
  assert.equal(result.mode, "heuristic-fallback");
  assert.match(result.warning, /consent/i);
  assert.equal(fetchCalls.length, 0);
});

test("cloud summarize without an API key falls back locally", async () => {
  const { send, fetchCalls } = createBroker({ local: cloudLocal() });
  const result = await send({ action: "ml:summarize", transcriptText: TRANSCRIPT });
  assert.equal(result.mode, "heuristic-fallback");
  assert.match(result.warning, /API key/i);
  assert.equal(fetchCalls.length, 0);
});

test("cloud summarize without host permission falls back locally", async () => {
  const { send, fetchCalls } = createBroker({
    local: cloudLocal(),
    session: { mlApiKey: "test-key" }
  });
  const result = await send({ action: "ml:summarize", transcriptText: TRANSCRIPT });
  assert.equal(result.mode, "heuristic-fallback");
  assert.match(result.warning, /not allowed/i);
  assert.equal(fetchCalls.length, 0);
});

test("cloud summarize sends the key in a header, not the URL, and uses the provider text", async () => {
  const { send, fetchCalls } = createBroker({
    local: cloudLocal(),
    session: { mlApiKey: "test-key" },
    grantedOrigins: [GEMINI_ORIGIN]
  });
  const result = await send({ action: "ml:summarize", transcriptText: TRANSCRIPT });
  assert.equal(result.ok, true);
  assert.equal(result.mode, "cloud");
  assert.equal(result.text, "Cloud summary from the provider.");
  assert.equal(fetchCalls.length, 1);
  assert.ok(!fetchCalls[0].url.includes("test-key"));
  assert.ok(!fetchCalls[0].url.includes("key="));
  assert.equal(fetchCalls[0].headers["x-goog-api-key"], "test-key");
});

test("a failed cloud call still returns the local fallback", async () => {
  const { send } = createBroker({
    local: cloudLocal(),
    session: { mlApiKey: "test-key" },
    grantedOrigins: [GEMINI_ORIGIN],
    fetch: async () => {
      throw new Error("network down");
    }
  });
  const result = await send({ action: "ml:summarize", transcriptText: TRANSCRIPT });
  assert.equal(result.ok, true);
  assert.equal(result.mode, "heuristic-fallback");
  assert.match(result.warning, /failed/i);
});

test("saving cloud runtime without consent is rejected", async () => {
  const { send, store } = createBroker({ local: { isPro: true } });
  const result = await send({
    action: "ml:saveSettings",
    settings: { runtime: "cloud", cloudProvider: "gemini", cloudConsent: false }
  });
  assert.equal(result.ok, false);
  assert.equal(store.local.mlSettings, undefined);
});

test("an API key stays in session storage unless the user opts in", async () => {
  const { send, store } = createBroker({ local: { isPro: true } });
  const result = await send({
    action: "ml:saveSettings",
    settings: {
      runtime: "heuristic",
      cloudProvider: "gemini",
      cloudConsent: false,
      apiKey: "session-only-key",
      rememberApiKey: false
    }
  });
  assert.equal(result.ok, true);
  assert.equal(store.session.mlApiKey, "session-only-key");
  assert.equal(store.local.mlApiKey, undefined);
});

test("remembering an API key mirrors it to local storage", async () => {
  const { send, store } = createBroker({ local: { isPro: true } });
  await send({
    action: "ml:saveSettings",
    settings: {
      runtime: "heuristic",
      cloudProvider: "gemini",
      cloudConsent: false,
      apiKey: "remembered-key",
      rememberApiKey: true
    }
  });
  assert.equal(store.session.mlApiKey, "remembered-key");
  assert.equal(store.local.mlApiKey, "remembered-key");
});

test("clearing the API key removes it from both storage areas", async () => {
  const { send, store } = createBroker({
    local: { isPro: true, mlApiKey: "remembered-key" },
    session: { mlApiKey: "remembered-key" }
  });
  await send({
    action: "ml:saveSettings",
    settings: { runtime: "heuristic", cloudProvider: "gemini", clearApiKey: true }
  });
  assert.equal(store.local.mlApiKey, undefined);
  assert.equal(store.session.mlApiKey, undefined);
});

test("search falls back to keywords for free users without a network call", async () => {
  const { send, fetchCalls } = createBroker({ local: {} });
  const result = await send({
    action: "ml:search",
    query: "invoice export",
    profiles: [
      { id: "p1", workspaceId: "w1", title: "Invoice export", context: "CSV invoice export work" },
      { id: "p2", workspaceId: "w1", title: "Auth", context: "OAuth login work" }
    ]
  });
  assert.equal(result.ok, true);
  assert.equal(result.mode, "heuristic");
  assert.deepEqual(result.ids, ["p1"]);
  assert.equal(fetchCalls.length, 0);
});

test("workspace suggestions are Pro-only and respect the off runtime", async () => {
  const free = createBroker({ local: {} });
  const freeResult = await free.send({
    action: "ml:suggestWorkspace",
    text: "We are working on invoice export CSV for the billing pilot.",
    workspaces: [{ id: "w1", name: "Billing" }, { id: "w2", name: "Auth" }],
    profiles: []
  });
  assert.equal(freeResult.suggestion, null);
  assert.equal(freeResult.mode, "pro-required");

  const off = createBroker({
    local: { isPro: true, mlSettings: { runtime: "off", cloudProvider: "gemini", cloudConsent: false } }
  });
  const offResult = await off.send({
    action: "ml:suggestWorkspace",
    text: "We are working on invoice export CSV for the billing pilot.",
    workspaces: [{ id: "w1", name: "Billing" }, { id: "w2", name: "Auth" }],
    profiles: []
  });
  assert.equal(offResult.suggestion, null);
  assert.equal(offResult.mode, "off");
});

test("capabilities describe readiness without leaking the API key", async () => {
  const { send } = createBroker({
    local: cloudLocal(),
    session: { mlApiKey: "secret-key" },
    grantedOrigins: [GEMINI_ORIGIN]
  });
  const caps = await send({ action: "ml:getCapabilities" });
  assert.equal(caps.ok, true);
  assert.equal(caps.pro, true);
  assert.equal(caps.hasApiKey, true);
  assert.equal(caps.hostPermission, true);
  assert.equal(caps.cloudAvailable, true);
  assert.ok(!JSON.stringify(caps).includes("secret-key"));
});
