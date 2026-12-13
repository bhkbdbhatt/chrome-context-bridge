// Record the storyboard with Playwright (1280x800, visible custom cursor).
//
// For every step we record the exact elapsed timestamp (offsetMs) BEFORE
// running its browser action, then wait at least that step's narration
// duration (from narration-manifest.json) before the next step. The offsets
// are written to recordings/timing.json so merge.mjs can place each voice
// clip at its exact position in the video.

import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { STEPS } from "./storyboard.mjs";
import {
  NARRATION_MANIFEST,
  POPUP_URL,
  RAW_VIDEO_DIR,
  RAW_WEBM,
  RECORDINGS_DIR,
  TIMING_FILE,
  WEBSITE_URL,
  delay
} from "./util.mjs";

const VIEWPORT = { width: 1280, height: 800 };
const STEP_PAD_MS = 300; // small breath between narration lines

// Visible cursor overlay: headless video does not capture the native cursor,
// so draw our own arrow that follows real mouse movement (with a click ripple).
const CURSOR_INIT_SCRIPT = () => {
  const install = () => {
    if (document.getElementById("ui-demo-cursor")) return;
    const cursor = document.createElement("div");
    cursor.id = "ui-demo-cursor";
    cursor.setAttribute("aria-hidden", "true");
    cursor.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M4 2 L20 12 L12 13.5 L15.5 21 L12.5 22.5 L9 14.5 L5 19 Z" fill="#ffffff" stroke="#121417" stroke-width="1.6" stroke-linejoin="round"/>' +
      "</svg>";
    cursor.style.cssText =
      "position:fixed;left:0;top:0;width:26px;height:26px;pointer-events:none;z-index:2147483647;" +
      "transform:translate(640px,400px);filter:drop-shadow(0 1px 2px rgba(0,0,0,.45));";
    document.documentElement.appendChild(cursor);

    const ripple = document.createElement("div");
    ripple.style.cssText =
      "position:fixed;width:36px;height:36px;margin:-18px 0 0 -18px;border:2px solid #5ee6b0;border-radius:50%;" +
      "pointer-events:none;z-index:2147483647;opacity:0;transition:opacity .45s ease-out, transform .45s ease-out;";
    document.documentElement.appendChild(ripple);

    addEventListener("mousemove", (event) => {
      cursor.style.transform = `translate(${event.clientX}px,${event.clientY}px)`;
    }, { passive: true });
    addEventListener("mousedown", (event) => {
      ripple.style.left = event.clientX + "px";
      ripple.style.top = event.clientY + "px";
      ripple.style.opacity = "1";
      ripple.style.transform = "scale(1.5)";
      requestAnimationFrame(() => {
        ripple.style.opacity = "0";
        ripple.style.transform = "scale(0.6)";
      });
    }, { passive: true });
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", install, { once: true });
  } else {
    install();
  }
};

// In-memory chrome.* stub so the real popup.html/popup.js runs in a plain page.
// Mirrors the fake chrome.storage used by tests/workspace-handoff.test.mjs.
const CHROME_STUB_INIT_SCRIPT = () => {
  const store = {};
  const clone = (value) => JSON.parse(JSON.stringify(value ?? null));
  const readStore = (keys) => {
    if (keys == null) return clone(store);
    if (typeof keys === "string") return keys in store ? { [keys]: clone(store[keys]) } : {};
    if (Array.isArray(keys)) {
      const out = {};
      for (const key of keys) if (key in store) out[key] = clone(store[key]);
      return out;
    }
    const out = { ...keys };
    for (const key of Object.keys(keys)) if (key in store) out[key] = clone(store[key]);
    return out;
  };
  window.chrome = {
    runtime: {
      lastError: null,
      sendMessage(message, callback) {
        if (callback) callback({ ok: false, message: "unavailable in demo recording" });
      }
    },
    storage: {
      local: {
        get(keys, callback) { callback(readStore(keys)); },
        set(data, callback) {
          Object.assign(store, clone(data));
          if (callback) callback();
        },
        remove(keys, callback) {
          for (const key of [].concat(keys)) delete store[key];
          if (callback) callback();
        }
      },
      onChanged: { addListener() {} }
    },
    permissions: {
      request(_options, callback) { if (callback) callback(false); }
    }
  };
};

const manifest = JSON.parse(await fs.readFile(NARRATION_MANIFEST, "utf8"));
const durationById = new Map(manifest.steps.map((s) => [s.id, s.durationMs]));
for (const step of STEPS) {
  if (!durationById.has(step.id)) {
    console.error(`[record] no narration clip for step "${step.id}". Run narration first: node scripts/video-recorder/narration.mjs`);
    process.exit(1);
  }
}

await fs.mkdir(RAW_VIDEO_DIR, { recursive: true });
await fs.mkdir(RECORDINGS_DIR, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 1,
  recordVideo: { dir: RAW_VIDEO_DIR, size: VIEWPORT }
});
const page = await context.newPage();
await page.addInitScript(CURSOR_INIT_SCRIPT);

const helpers = {
  pause: delay,
  async moveTo(selector) {
    const box = await page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`[record] element not visible: ${selector}`);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 24 });
  },
  async clickSelector(selector) {
    const box = await page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`[record] element not visible: ${selector}`);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 24 });
    await delay(180);
    await page.mouse.down();
    await delay(120);
    await page.mouse.up();
    await delay(250);
  },
  async scrollTo(selector) {
    await page.locator(selector).first().evaluate((el) =>
      el.scrollIntoView({ behavior: "smooth", block: "center" })
    );
    await delay(800);
  },
  async waitFor(selector) {
    await page.locator(selector).first().waitFor({ state: "visible", timeout: 8000 });
  },
  async installChromeStub() {
    await page.addInitScript(CHROME_STUB_INIT_SCRIPT);
  },
  async centerPopup() {
    // Demo framing only: center the 380px-wide popup in the 1280px frame.
    await page.addStyleTag({
      content:
        "html{background:#121417} body{margin-left:auto;margin-right:auto;box-shadow:0 0 60px rgba(0,0,0,.55)}"
    });
    await delay(300);
  }
};

// Pre-load the first page before the clock starts so step 1's narration
// (offsetMs 0) begins on the hero, not on a blank loading page.
await page.goto(WEBSITE_URL, { waitUntil: "domcontentloaded" });
await delay(700);

const t0 = Date.now();
const timedSteps = [];
for (const step of STEPS) {
  const stepStart = Date.now();
  const offsetMs = stepStart - t0;
  const durationMs = durationById.get(step.id);
  console.log(`[record] step "${step.id}" at offset ${offsetMs}ms (narration ${durationMs}ms)`);
  timedSteps.push({ id: step.id, offsetMs, durationMs });

  await step.run({ page, helpers, urls: { website: WEBSITE_URL, popup: POPUP_URL } });

  const waitUntil = stepStart + durationMs + STEP_PAD_MS;
  await delay(Math.max(0, waitUntil - Date.now()));
}
await delay(600); // tail so the last line is not clipped

const video = page.video();
await context.close();
await browser.close();

const rawPath = await video.path();
await fs.copyFile(rawPath, RAW_WEBM);
console.log(`[record] raw video: recordings/raw.webm`);

const timing = {
  video: "recordings/raw.webm",
  viewport: VIEWPORT,
  recordedAt: new Date().toISOString(),
  steps: timedSteps
};
await fs.writeFile(TIMING_FILE, JSON.stringify(timing, null, 2) + "\n", "utf8");
console.log(`[record] wrote recordings/timing.json (${timedSteps.length} steps)`);
for (const s of timedSteps) {
  console.log(`[record]   ${s.id}: offsetMs=${s.offsetMs} durationMs=${s.durationMs}`);
}
