/**
 * ContextBridge AI - background service worker
 *
 * Owns:
 *  - smart-feature settings and the cloud API key
 *  - the ML broker (cloud, on-device, heuristic)
 *  - the summary/embedding cache
 *
 * Does NOT own:
 *  - profiles or workspaces (popup.js remains the only writer)
 *  - chat content storage
 */
importScripts("config.js", "ml-core.js");

const SHARED_CONFIG = (() => {
  try {
    return globalThis.ContextBridgeConfig || {};
  } catch (error) {
    return {};
  }
})();

const ML = globalThis.ContextBridgeML;
const STORAGE_KEYS = SHARED_CONFIG.STORAGE_KEYS || {};
const ML_CONFIG = SHARED_CONFIG.ML || {};
const DEFAULT_SETTINGS = {
  runtime: ML_CONFIG.DEFAULT_RUNTIME || "heuristic",
  cloudProvider: ML_CONFIG.DEFAULT_CLOUD_PROVIDER || "gemini",
  cloudConsent: false
};

const CLOUD_ORIGINS = {
  gemini: ["https://generativelanguage.googleapis.com/*"],
  openai: ["https://api.openai.com/*"]
};

const CLOUD_MODELS = {
  gemini: {
    summary: ML_CONFIG.GEMINI_MODEL || "gemini-2.0-flash",
    embedding: ML_CONFIG.GEMINI_EMBEDDING_MODEL || "text-embedding-004"
  },
  openai: {
    summary: ML_CONFIG.OPENAI_MODEL || "gpt-4o-mini",
    embedding: ML_CONFIG.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small"
  }
};

const REQUEST_TIMEOUT_MS = ML_CONFIG.CLOUD_TIMEOUT_MS || 20000;
const CACHE_LIMIT = ML_CONFIG.CACHE_LIMIT || 40;
const SUMMARY_MAX_CHARS = ML_CONFIG.MAX_SUMMARY_CHARS || 5000;
const TRANSCRIPT_MAX_CHARS = ML_CONFIG.MAX_TRANSCRIPT_CHARS || 120000;

let cacheQueue = Promise.resolve();

try {
  if (chrome.storage && chrome.storage.session && chrome.storage.session.setAccessLevel) {
    chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});
  }
} catch (error) {
  // Older Chrome versions may not support session access levels.
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((result) => sendResponse(result))
    .catch((error) => {
      console.error("[ContextBridge] ML message failed:", error && error.message ? error.message : error);
      sendResponse({ ok: false, message: "The smart feature failed. Please try again." });
    });
  return true;
});

async function handleMessage(message, sender) {
  const action = message && message.action;

  if (action === "ml:getCapabilities") {
    return getCapabilities();
  }

  if (action === "ml:saveSettings") {
    return saveSettings(message.settings || {});
  }

  if (action === "ml:clearCache") {
    await setCache({ summaries: {}, embeddings: {} });
    return { ok: true };
  }

  if (action === "ml:summarize") {
    return summarize(message, sender);
  }

  if (action === "ml:search") {
    return searchProfiles(message);
  }

  if (action === "ml:suggestWorkspace") {
    return suggestWorkspace(message);
  }

  return { ok: false, message: "Unknown smart-feature action." };
}

// ============================================================
// STORAGE
// ============================================================
function storageGet(area, keys) {
  return new Promise((resolve) => {
    try {
      const storage = chrome.storage[area];
      storage.get(keys, (result) => {
        if (chrome.runtime.lastError) {
          console.warn("[ContextBridge] Storage read failed:", chrome.runtime.lastError.message);
          resolve({});
          return;
        }
        resolve(result || {});
      });
    } catch (error) {
      resolve({});
    }
  });
}

function storageSet(area, data) {
  return new Promise((resolve) => {
    try {
      chrome.storage[area].set(data, () => {
        if (chrome.runtime.lastError) {
          console.warn("[ContextBridge] Storage write failed:", chrome.runtime.lastError.message);
          resolve(false);
          return;
        }
        resolve(true);
      });
    } catch (error) {
      resolve(false);
    }
  });
}

function storageRemove(area, keys) {
  return new Promise((resolve) => {
    try {
      chrome.storage[area].remove(keys, () => {
        resolve(!chrome.runtime.lastError);
      });
    } catch (error) {
      resolve(false);
    }
  });
}

async function getSettings() {
  const data = await storageGet("local", [STORAGE_KEYS.ML_SETTINGS, STORAGE_KEYS.ML_REMEMBER_KEY]);
  const saved = data[STORAGE_KEYS.ML_SETTINGS] || {};
  return {
    runtime: ML.normalizeRuntime(saved.runtime || DEFAULT_SETTINGS.runtime),
    cloudProvider: saved.cloudProvider === "openai" ? "openai" : "gemini",
    cloudConsent: Boolean(saved.cloudConsent),
    rememberApiKey: Boolean(data[STORAGE_KEYS.ML_REMEMBER_KEY])
  };
}

async function getApiKey(settings) {
  const keyName = STORAGE_KEYS.ML_API_KEY || "mlApiKey";
  if (settings && settings.rememberApiKey) {
    const local = await storageGet("local", [keyName]);
    if (local[keyName]) return String(local[keyName]);
  }
  const session = await storageGet("session", [keyName]);
  if (session[keyName]) return String(session[keyName]);
  if (settings && settings.rememberApiKey) {
    const local = await storageGet("local", [keyName]);
    if (local[keyName]) return String(local[keyName]);
  }
  return "";
}

async function isPro() {
  const data = await storageGet("local", [STORAGE_KEYS.IS_PRO]);
  return Boolean(data[STORAGE_KEYS.IS_PRO]);
}

async function saveSettings(input) {
  const runtime = ML.normalizeRuntime(input.runtime);
  const cloudProvider = input.cloudProvider === "openai" ? "openai" : "gemini";
  const rememberApiKey = Boolean(input.rememberApiKey);
  const settings = {
    runtime: runtime,
    cloudProvider: cloudProvider,
    cloudConsent: Boolean(input.cloudConsent)
  };

  if (settings.runtime === "cloud" && !settings.cloudConsent) {
    return { ok: false, message: "Confirm what leaves your device before using the cloud runtime." };
  }

  const keyName = STORAGE_KEYS.ML_API_KEY || "mlApiKey";
  const apiKey = String(input.apiKey || "").trim();

  if (input.clearApiKey) {
    await storageRemove("session", [keyName]);
    await storageRemove("local", [keyName]);
  } else if (apiKey) {
    await storageSet("session", { [keyName]: apiKey });
    if (rememberApiKey) {
      await storageSet("local", { [keyName]: apiKey });
    } else {
      await storageRemove("local", [keyName]);
    }
  } else if (rememberApiKey) {
    // Persist an existing session key when the user asks to remember it.
    const session = await storageGet("session", [keyName]);
    if (session[keyName]) {
      await storageSet("local", { [keyName]: session[keyName] });
    }
  } else {
    const session = await storageGet("session", [keyName]);
    const local = await storageGet("local", [keyName]);
    if (!session[keyName] && local[keyName]) {
      await storageSet("session", { [keyName]: local[keyName] });
    }
    await storageRemove("local", [keyName]);
  }

  const saved = await storageSet("local", {
    [STORAGE_KEYS.ML_SETTINGS]: settings,
    [STORAGE_KEYS.ML_REMEMBER_KEY]: rememberApiKey
  });

  if (!saved) {
    return { ok: false, message: "Could not save smart-feature settings." };
  }

  return Object.assign({ ok: true, message: "Smart-feature settings saved." }, await getCapabilities());
}

async function getCapabilities() {
  const settings = await getSettings();
  const key = await getApiKey(settings);
  const pro = await isPro();
  const builtIn = await detectBuiltInAI();
  const hostPermission = settings.cloudProvider === "gemini"
    ? await hasHostPermission(CLOUD_ORIGINS.gemini[0])
    : await hasHostPermission(CLOUD_ORIGINS.openai[0]);

  return {
    ok: true,
    pro: pro,
    runtime: settings.runtime,
    cloudProvider: settings.cloudProvider,
    cloudConsent: settings.cloudConsent,
    rememberApiKey: settings.rememberApiKey,
    hasApiKey: Boolean(key),
    hostPermission: hostPermission,
    cloudAvailable: Boolean(pro && settings.cloudConsent && key && hostPermission),
    builtInAI: builtIn,
    capabilities: {
      heuristic: true,
      ondevice: builtIn.available ? "chrome-built-in-ai" : "local-fallback",
      cloud: Boolean(key && settings.cloudConsent && hostPermission)
    }
  };
}

async function hasHostPermission(origin) {
  if (!chrome.permissions || !chrome.permissions.contains) return false;
  return new Promise((resolve) => {
    try {
      chrome.permissions.contains({ origins: [origin] }, (result) => resolve(Boolean(result)));
    } catch (error) {
      resolve(false);
    }
  });
}

// ============================================================
// CACHE
// ============================================================
async function getCache() {
  const data = await storageGet("local", [STORAGE_KEYS.ML_CACHE || "mlCache"]);
  const cache = data[STORAGE_KEYS.ML_CACHE || "mlCache"];
  if (!cache || typeof cache !== "object") {
    return { summaries: {}, embeddings: {} };
  }
  return {
    summaries: cache.summaries && typeof cache.summaries === "object" ? cache.summaries : {},
    embeddings: cache.embeddings && typeof cache.embeddings === "object" ? cache.embeddings : {}
  };
}

async function setCache(cache) {
  return storageSet("local", {
    [STORAGE_KEYS.ML_CACHE || "mlCache"]: {
      summaries: cache.summaries || {},
      embeddings: cache.embeddings || {}
    }
  });
}

function updateCache(mutator) {
  const run = cacheQueue.then(async () => {
    const cache = await getCache();
    const result = mutator(cache);
    trimCache(cache);
    await setCache(cache);
    return result;
  });
  cacheQueue = run.catch(() => {});
  return run;
}

function trimCache(cache) {
  trimObject(cache.summaries, CACHE_LIMIT);
  trimObject(cache.embeddings, CACHE_LIMIT * 5);
}

function trimObject(object, limit) {
  const entries = Object.entries(object || {});
  if (entries.length <= limit) return;
  entries
    .sort((a, b) => (Number(b[1] && b[1].createdAt) || 0) - (Number(a[1] && a[1].createdAt) || 0))
    .slice(limit)
    .forEach(([key]) => { delete object[key]; });
}

// ============================================================
// SUMMARIES
// ============================================================
async function summarize(message, sender) {
  const pro = await isPro();
  if (!pro) {
    return { ok: false, message: "Smart features are included in Pro." };
  }

  const settings = await getSettings();
  const runtime = message && message.forceRuntime
    ? ML.normalizeRuntime(message.forceRuntime)
    : settings.runtime;

  if (runtime === "off") {
    return { ok: false, message: "Smart features are off. Enable a runtime in the extension popup." };
  }

  const transcriptText = ML.normalizeText(message && message.transcriptText).slice(0, TRANSCRIPT_MAX_CHARS);
  if (!transcriptText) {
    return { ok: false, message: "There is no conversation text to summarize." };
  }

  const profileContext = ML.normalizeText(message && message.profileContext).slice(0, 8000);
  const cacheKey = ML.hashText([
    runtime,
    settings.cloudProvider,
    CLOUD_MODELS[settings.cloudProvider] && CLOUD_MODELS[settings.cloudProvider].summary,
    profileContext,
    transcriptText
  ].join("|"));

  if (runtime !== "ondevice") {
    const cache = await getCache();
    const cached = cache.summaries[cacheKey];
    if (cached && cached.text) {
      return {
        ok: true,
        text: cached.text,
        mode: cached.mode || runtime,
        cached: true,
        warning: ""
      };
    }
  }

  if (runtime === "heuristic") {
    return finishSummary(cacheKey, {
      text: ML.extractiveSummary(transcriptText, { maxPoints: 10, maxChars: 1600 }),
      mode: "heuristic",
      cached: false,
      warning: ""
    });
  }

  if (runtime === "ondevice") {
    const result = await summarizeOnDevice(transcriptText, profileContext);
    if (result.ok) {
      return finishSummary(cacheKey, result);
    }
    return finishSummary(cacheKey, {
      text: ML.extractiveSummary(transcriptText, { maxPoints: 10, maxChars: 1600 }),
      mode: "ondevice-fallback",
      cached: false,
      warning: result.message || "The on-device model was unavailable, so a local summary was used."
    });
  }

  if (runtime === "cloud") {
    const apiKey = await getApiKey(settings);
    if (!settings.cloudConsent) {
      return localFallback(cacheKey, transcriptText, "Cloud summaries need consent. A local summary was used instead.");
    }
    if (!apiKey) {
      return localFallback(cacheKey, transcriptText, "No cloud API key is saved. A local summary was used instead.");
    }
    const hostPermission = await hasHostPermission(CLOUD_ORIGINS[settings.cloudProvider][0]);
    if (!hostPermission) {
      return localFallback(cacheKey, transcriptText, "Cloud access is not allowed yet. Allow the provider origin in the popup, then try again.");
    }

    try {
      const text = await callCloudSummary(settings.cloudProvider, apiKey, transcriptText, profileContext);
      return finishSummary(cacheKey, {
        text: ML.sanitizeModelText(text, SUMMARY_MAX_CHARS),
        mode: "cloud",
        cached: false,
        warning: ""
      });
    } catch (error) {
      return localFallback(cacheKey, transcriptText, "Cloud summary failed. A local summary was used instead.");
    }
  }

  return { ok: false, message: "Unknown smart-feature runtime." };
}

async function finishSummary(cacheKey, result) {
  if (result && result.ok === false) return result;
  if (result && result.text) {
    await updateCache((cache) => {
      cache.summaries[cacheKey] = {
        text: result.text,
        mode: result.mode,
        createdAt: Date.now()
      };
    });
  }
  return Object.assign({ ok: true }, result);
}

function localFallback(cacheKey, transcriptText, warning) {
  return finishSummary(cacheKey, {
    text: ML.extractiveSummary(transcriptText, { maxPoints: 10, maxChars: 1600 }),
    mode: "heuristic-fallback",
    cached: false,
    warning: warning
  });
}

async function summarizeOnDevice(transcriptText, profileContext) {
  const availability = await detectBuiltInAI();
  if (!availability.available) {
    return { ok: false, message: availability.reason || "Chrome's built-in AI is not available on this device." };
  }

  try {
    const prompt = ML.buildSummaryPrompt(transcriptText, profileContext);
    const candidate = getBuiltInLanguageModel();
    const session = await candidate.create({
      systemPrompt: prompt.system,
      temperature: 0.2,
      topK: 3
    });
    let text = "";
    try {
      text = await session.prompt(prompt.user);
    } finally {
      if (session && typeof session.destroy === "function") session.destroy();
    }
    if (!text || !String(text).trim()) {
      throw new Error("The built-in model returned an empty response.");
    }
    return {
      ok: true,
      text: ML.sanitizeModelText(text, SUMMARY_MAX_CHARS),
      mode: "ondevice",
      cached: false,
      warning: ""
    };
  } catch (error) {
    return { ok: false, message: "The on-device model failed. A local summary was used instead." };
  }
}

function getBuiltInLanguageModel() {
  if (globalThis.LanguageModel && typeof globalThis.LanguageModel.create === "function") {
    return globalThis.LanguageModel;
  }
  if (globalThis.ai && globalThis.ai.languageModel && typeof globalThis.ai.languageModel.create === "function") {
    return globalThis.ai.languageModel;
  }
  return null;
}

async function detectBuiltInAI() {
  const candidate = getBuiltInLanguageModel();
  if (!candidate) {
    return { available: false, reason: "Chrome's built-in AI is not available on this device." };
  }

  try {
    if (typeof candidate.availability === "function") {
      const status = String(await candidate.availability()).toLowerCase();
      if (status === "available" || status === "readily") {
        return { available: true, reason: "" };
      }
      if (status === "downloadable" || status === "downloading" || status === "after-download") {
        return { available: false, reason: "Chrome's built-in AI needs a model download. Use the local runtime for now." };
      }
      return { available: false, reason: "Chrome's built-in AI is not available on this device." };
    }
    if (typeof candidate.capabilities === "function") {
      const caps = await candidate.capabilities();
      if (caps && (caps.available === "readily" || caps.available === "available")) {
        return { available: true, reason: "" };
      }
    }
  } catch (error) {
    return { available: false, reason: "Chrome's built-in AI could not be checked." };
  }

  return { available: false, reason: "Chrome's built-in AI is not ready on this device." };
}

// ============================================================
// CLOUD ADAPTERS
// ============================================================
async function callCloudSummary(provider, apiKey, transcriptText, profileContext) {
  const prompt = ML.buildSummaryPrompt(transcriptText, profileContext);
  if (provider === "openai") {
    const data = await fetchJsonWithTimeout("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + apiKey
      },
      body: JSON.stringify({
        model: CLOUD_MODELS.openai.summary,
        temperature: 0.2,
        max_tokens: 700,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user }
        ]
      })
    });
    const text = data && data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content
      : "";
    if (!text) throw new Error("The cloud provider returned an empty summary.");
    return text;
  }

  const model = CLOUD_MODELS.gemini.summary;
  const data = await fetchJsonWithTimeout(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) + ":generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt.system }] },
        contents: [{ role: "user", parts: [{ text: prompt.user }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 700 }
      })
    }
  );
  const text = data &&
    data.candidates &&
    data.candidates[0] &&
    data.candidates[0].content &&
    Array.isArray(data.candidates[0].content.parts)
    ? data.candidates[0].content.parts.map((part) => part.text || "").join("")
    : "";
  if (!text) throw new Error("The cloud provider returned an empty summary.");
  return text;
}

async function callCloudEmbedding(provider, apiKey, text) {
  if (provider === "openai") {
    const data = await fetchJsonWithTimeout("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + apiKey
      },
      body: JSON.stringify({
        model: CLOUD_MODELS.openai.embedding,
        input: text
      })
    });
    const vector = data && data.data && data.data[0] && data.data[0].embedding;
    if (!Array.isArray(vector)) throw new Error("The cloud provider returned no embedding.");
    return vector;
  }

  const model = CLOUD_MODELS.gemini.embedding;
  const data = await fetchJsonWithTimeout(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) + ":embedContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        model: "models/" + model,
        content: { parts: [{ text: text }] }
      })
    }
  );
  const vector = data && data.embedding && data.embedding.values;
  if (!Array.isArray(vector)) throw new Error("The cloud provider returned no embedding.");
  return vector;
}

async function fetchJsonWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    const text = await response.text();
    if (!response.ok) {
      throw new Error("Cloud provider returned HTTP " + response.status + ".");
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch (error) {
      throw new Error("Cloud provider returned invalid JSON.");
    }
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================
// SEARCH
// ============================================================
async function searchProfiles(message) {
  const query = ML.collapseWhitespace(message && message.query);
  if (query.length < 2) {
    return { ok: true, ids: [], mode: "keyword", warning: "" };
  }

  const profiles = sanitizeProfiles(message && message.profiles);
  if (profiles.length === 0) {
    return { ok: true, ids: [], mode: "keyword", warning: "" };
  }

  const pro = await isPro();
  const settings = await getSettings();
  const runtime = settings.runtime;

  if (!pro || runtime === "off" || runtime === "heuristic") {
    return keywordSearch(query, profiles, runtime === "off" ? "keyword" : "heuristic");
  }

  if (runtime === "ondevice" || runtime === "cloud") {
    if (runtime === "cloud") {
      const apiKey = await getApiKey(settings);
      if (!settings.cloudConsent || !apiKey) {
        const result = keywordSearch(query, profiles, "keyword-fallback");
        result.warning = "Cloud search needs consent and an API key. Keyword search was used instead.";
        return result;
      }
      if (!(await hasHostPermission(CLOUD_ORIGINS[settings.cloudProvider][0]))) {
        const result = keywordSearch(query, profiles, "keyword-fallback");
        result.warning = "Cloud access is not allowed yet. Keyword search was used instead.";
        return result;
      }
      try {
        return await cloudSearch(query, profiles, settings, apiKey);
      } catch (error) {
        const result = keywordSearch(query, profiles, "keyword-fallback");
        result.warning = "Cloud search failed. Keyword search was used instead.";
        return result;
      }
    }

    return localEmbeddingSearch(query, profiles);
  }

  return keywordSearch(query, profiles, "heuristic");
}

function keywordSearch(query, profiles, mode) {
  const ranked = ML.scoreProfiles(query, profiles, { useEmbeddings: false });
  return {
    ok: true,
    ids: ranked.filter((item) => item.score > 0.02).map((item) => item.id),
    mode: mode || "keyword",
    warning: ""
  };
}

function localEmbeddingSearch(query, profiles) {
  const ranked = ML.scoreProfiles(query, profiles, { useEmbeddings: true });
  return {
    ok: true,
    ids: ranked.filter((item) => item.score > 0.03).map((item) => item.id),
    mode: "ondevice",
    warning: ""
  };
}

async function cloudSearch(query, profiles, settings, apiKey) {
  const provider = settings.cloudProvider;
  const queryVector = await getCachedEmbedding(provider, apiKey, query);
  const vectors = await mapLimit(profiles.slice(0, 60), 4, async (profile) => {
    const text = (profile.title || "") + "\n" + (profile.context || "");
    const vector = await getCachedEmbedding(provider, apiKey, text);
    return { id: profile.id, vector: vector };
  });

  const scored = profiles.slice(0, 60).map((profile, index) => {
    const vector = vectors[index] ? vectors[index].vector : null;
    const titleScore = ML.lexicalScore(query, profile.title) * 1.2;
    const contextScore = ML.lexicalScore(query, profile.context) * 0.6;
    const semantic = vector ? ML.cosineSimilarity(queryVector, vector) : 0;
    return {
      id: profile.id,
      score: semantic + titleScore + contextScore
    };
  }).sort((a, b) => b.score - a.score);

  return {
    ok: true,
    ids: scored.filter((item) => item.score > 0.05).map((item) => item.id),
    mode: "cloud",
    warning: ""
  };
}

async function getCachedEmbedding(provider, apiKey, text) {
  const model = provider === "openai" ? CLOUD_MODELS.openai.embedding : CLOUD_MODELS.gemini.embedding;
  const cacheKey = provider + ":" + model + ":" + ML.hashText(text);
  const cache = await getCache();
  const cached = cache.embeddings[cacheKey];
  if (cached && Array.isArray(cached.vector) && cached.vector.length > 0) {
    return cached.vector;
  }

  const vector = await callCloudEmbedding(provider, apiKey, text);
  await updateCache((next) => {
    next.embeddings[cacheKey] = { vector: vector, createdAt: Date.now() };
  });
  return vector;
}

function sanitizeProfiles(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list
    .filter((profile) => profile && typeof profile.id === "string")
    .slice(0, 200)
    .map((profile) => ({
      id: String(profile.id),
      workspaceId: typeof profile.workspaceId === "string" ? profile.workspaceId : "",
      title: typeof profile.title === "string" ? profile.title.slice(0, 120) : "",
      context: typeof profile.context === "string" ? profile.context.slice(0, 4200) : "",
      updatedAt: typeof profile.updatedAt === "number" ? profile.updatedAt : 0
    }));
}

function mapLimit(items, limit, mapper) {
  const list = Array.isArray(items) ? items : [];
  const size = Math.max(1, Number(limit) || 1);
  const results = new Array(list.length);
  let nextIndex = 0;

  return new Promise((resolve, reject) => {
    let active = 0;
    let completed = 0;

    function launch() {
      if (completed === list.length) {
        resolve(results);
        return;
      }
      while (active < size && nextIndex < list.length) {
        const index = nextIndex;
        nextIndex += 1;
        active += 1;
        Promise.resolve()
          .then(() => mapper(list[index], index))
          .then((value) => {
            results[index] = value;
          })
          .catch(reject)
          .finally(() => {
            active -= 1;
            completed += 1;
            launch();
          });
      }
    }

    if (list.length === 0) {
      resolve([]);
      return;
    }
    launch();
  });
}

// ============================================================
// WORKSPACE SUGGESTIONS
// ============================================================
async function suggestWorkspace(message) {
  const pro = await isPro();
  if (!pro) {
    return { ok: true, suggestion: null, mode: "pro-required", warning: "" };
  }

  const text = ML.collapseWhitespace(message && message.text);
  if (text.length < 24) {
    return { ok: true, suggestion: null, mode: "too-short", warning: "" };
  }

  const settings = await getSettings();
  if (settings.runtime === "off") {
    return { ok: true, suggestion: null, mode: "off", warning: "" };
  }

  const workspaces = Array.isArray(message && message.workspaces)
    ? message.workspaces
      .filter((workspace) => workspace && typeof workspace.id === "string")
      .slice(0, 30)
      .map((workspace) => ({
        id: String(workspace.id),
        name: typeof workspace.name === "string" ? workspace.name.slice(0, 80) : ""
      }))
    : [];
  const profiles = sanitizeProfiles(message && message.profiles);

  if (workspaces.length < 2) {
    return { ok: true, suggestion: null, mode: "single-workspace", warning: "" };
  }

  if (settings.runtime === "cloud") {
    const apiKey = await getApiKey(settings);
    if (settings.cloudConsent && apiKey &&
      await hasHostPermission(CLOUD_ORIGINS[settings.cloudProvider][0])) {
      try {
        const suggestion = await cloudSuggest(text, workspaces, profiles, settings, apiKey);
        if (suggestion) {
          return { ok: true, suggestion: suggestion, mode: "cloud", warning: "" };
        }
      } catch (error) {
        // Fall through to the local suggestion.
      }
    }
  }

  const suggestion = ML.suggestWorkspace(text, workspaces, profiles, {
    minimumConfidence: ML_CONFIG.WORKSPACE_SUGGEST_CONFIDENCE || 0.45,
    margin: ML_CONFIG.WORKSPACE_SUGGEST_MARGIN || 0.08
  });

  return {
    ok: true,
    suggestion: suggestion,
    mode: settings.runtime === "ondevice" ? "ondevice" : "heuristic",
    warning: ""
  };
}

async function cloudSuggest(text, workspaces, profiles, settings, apiKey) {
  const queryVector = await getCachedEmbedding(settings.cloudProvider, apiKey, text);
  const ranked = [];

  for (const workspace of workspaces) {
    const members = profiles.filter((profile) => profile.workspaceId === workspace.id);
    const vectors = await mapLimit(members.slice(0, 30), 4, async (profile) => {
      return getCachedEmbedding(
        settings.cloudProvider,
        apiKey,
        (profile.title || "") + "\n" + (profile.context || "")
      );
    });
    const centroid = ML.centroid(vectors.filter((vector) => Array.isArray(vector)));
    const profileScore = centroid.length > 0 ? ML.cosineSimilarity(queryVector, centroid) : 0;
    const nameScore = ML.lexicalScore(text, workspace.name) * 0.6;
    const bestMember = members.reduce((best, profile) => {
      return Math.max(best, ML.lexicalScore(text, (profile.title || "") + " " + (profile.context || "")));
    }, 0);
    ranked.push({
      workspaceId: workspace.id,
      name: workspace.name,
      score: Math.max(0, profileScore) + nameScore + bestMember * 0.6,
      memberCount: members.length
    });
  }

  ranked.sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const second = ranked[1] || { score: 0 };
  const confidence = ML_CONFIG.WORKSPACE_SUGGEST_CONFIDENCE || 0.45;
  const margin = ML_CONFIG.WORKSPACE_SUGGEST_MARGIN || 0.08;
  if (!best || best.score < confidence || best.score - second.score < margin) return null;

  return {
    workspaceId: best.workspaceId,
    name: best.name,
    confidence: Math.min(0.99, best.score),
    margin: best.score - second.score,
    memberCount: best.memberCount
  };
}
