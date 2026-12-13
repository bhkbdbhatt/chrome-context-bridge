/**
 * UI Demo Video Recorder with English Voiceover Narration for ContextBridge AI
 *
 * 1. Storyboard: discrete steps, each with a browser action + short narration.
 * 2. Narration: one English TTS clip per step (edge-tts en-US-AriaNeural by
 *    default; Google Translate TTS fallback), durations measured with ffprobe.
 * 3. Recording: Playwright recordVideo at 1280x800 with a visible custom
 *    cursor. The exact elapsed offsetMs is recorded BEFORE each step runs,
 *    and the browser waits at least that step's narration duration.
 * 4. Merge: ffmpeg adelay (at the ACTUAL recorded offsets) + amix ->
 *    recordings/ui-demo-voiced.mp4
 *
 * Requires the dev server on http://localhost:3000 (`npm run dev`), or set
 * UI_DEMO_BASE_URL to another base (e.g. a file:// URL for website/index.html).
 * Override the voice with UI_DEMO_VOICE (default en-US-AriaNeural).
 * Pass --force to regenerate narration clips instead of reusing existing ones.
 */

import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RECORDINGS_DIR = path.join(ROOT_DIR, 'recordings');
const RAW_VIDEO_DIR = path.join(RECORDINGS_DIR, 'raw-video');
const RAW_WEBM = path.join(RECORDINGS_DIR, 'raw.webm');
const FINAL_MP4 = path.join(RECORDINGS_DIR, 'ui-demo-voiced.mp4');
const BASE_URL = process.env.UI_DEMO_BASE_URL || 'http://localhost:3000';
const VOICE = process.env.UI_DEMO_VOICE || 'en-US-AriaNeural';
const PYTHON = process.env.PYTHON || 'python';
const FORCE_TTS = process.argv.includes('--force');
const STEP_PAD_MS = 400; // small breath between narration lines

// ---------------------------------------------------------------------------
// 1. Script & storyboard
// ---------------------------------------------------------------------------
async function moveTo(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`Element not visible: ${selector}`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 24 });
}

async function smoothScrollTo(page, selector) {
  await page.locator(selector).first().evaluate((el) =>
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  );
  await page.waitForTimeout(800);
}

const STORYBOARD = [
  {
    id: 'step-1',
    text: 'Welcome to ContextBridge AI, the local-first Chrome extension for prompt memory and cross-LLM switching.',
    action: async (page) => {
      await moveTo(page, '.hero-title');
      await page.waitForTimeout(400);
      await moveTo(page, '.hero-visual .mock-window');
      await page.waitForTimeout(400);
    }
  },
  {
    id: 'step-2',
    text: 'Save reusable context profiles once and inject them instantly into ChatGPT, Claude, and Gemini.',
    action: async (page) => {
      await page.locator('a[href="#features"]').first().click();
      await page.waitForTimeout(900);
      await moveTo(page, '#features .feature-card');
      await page.waitForTimeout(400);
    }
  },
  {
    id: 'step-3',
    text: 'Organize your prompts by client workspaces and bridge conversations across AI platforms seamlessly.',
    action: async (page) => {
      await smoothScrollTo(page, '#features .feature-card:nth-child(4)');
      await moveTo(page, '#features .feature-card:nth-child(4)');
      await page.waitForTimeout(400);
      await smoothScrollTo(page, '#how-it-works .step-card');
      await moveTo(page, '#how-it-works .step-card');
    }
  },
  {
    id: 'step-4',
    text: 'Unlock unlimited profiles and advanced bridging features with secure local-first storage.',
    action: async (page) => {
      await smoothScrollTo(page, '#pricing .pricing-card-pro');
      await moveTo(page, '#pricing .pricing-card-pro .pricing-price');
      await page.waitForTimeout(400);
      await moveTo(page, '#pricing .pricing-card-pro');
    }
  }
];

// ---------------------------------------------------------------------------
// 2. English narration (edge-tts -> Google TTS fallback -> silence)
// ---------------------------------------------------------------------------
function generateWithEdgeTTS(text, outputPath) {
  const result = spawnSync(
    PYTHON,
    ['-m', 'edge_tts', '--voice', VOICE, '--text', text, '--write-media', outputPath],
    { stdio: 'ignore' }
  );
  return !result.error && result.status === 0 && fs.existsSync(outputPath);
}

async function generateWithGoogleTTS(text, outputPath) {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text)}&tl=en&client=tw-ob`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  fs.writeFileSync(outputPath, Buffer.from(await res.arrayBuffer()));
}

function generateSilence(outputPath) {
  execFileSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
    '-t', '3', '-c:a', 'libmp3lame', '-q:a', '9', outputPath
  ], { stdio: 'ignore' });
}

async function generateTTSAudio(text, outputPath, label) {
  if (!FORCE_TTS && fs.existsSync(outputPath)) {
    console.log(`[TTS] ${label}: reusing ${path.basename(outputPath)} (pass --force to regenerate)`);
    return;
  }
  if (generateWithEdgeTTS(text, outputPath)) {
    console.log(`[TTS] ${label}: edge-tts (${VOICE}) -> ${path.basename(outputPath)}`);
    return;
  }
  try {
    await generateWithGoogleTTS(text, outputPath);
    console.log(`[TTS] ${label}: Google TTS fallback -> ${path.basename(outputPath)}`);
    return;
  } catch (err) {
    console.warn(`[TTS] ${label}: speech engines unavailable (${err.message}); writing silence (install edge-tts: pip install edge-tts)`);
  }
  generateSilence(outputPath);
}

function getAudioDurationMs(filePath) {
  try {
    const out = execFileSync('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', filePath
    ], { encoding: 'utf-8' });
    const sec = parseFloat(out.trim());
    if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
  } catch (err) {
    console.warn(`[ffprobe] could not measure ${filePath}: ${err.message}`);
  }
  return 3500; // last-resort estimate if ffprobe fails
}

function probeDurationSec(filePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1', filePath
  ], { encoding: 'utf-8' });
  return parseFloat(out.trim());
}

// ---------------------------------------------------------------------------
// 3 + 4. Record synced video, then merge with ffmpeg (adelay + amix)
// ---------------------------------------------------------------------------
async function main() {
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
  fs.mkdirSync(RAW_VIDEO_DIR, { recursive: true });

  // Fail clearly if the dev server is not up (no point recording a blank page).
  if (BASE_URL.startsWith('http')) {
    try {
      const res = await fetch(BASE_URL, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.error(`[record] cannot reach ${BASE_URL} (${err.message}).`);
      console.error('[record] Start the dev server first:  npm run dev');
      console.error('[record] Or set UI_DEMO_BASE_URL=file:///.../website/index.html');
      process.exit(1);
    }
  }

  console.log('Generating English narration audio clips...');
  const steps = [];
  for (const step of STORYBOARD) {
    const audioPath = path.join(RECORDINGS_DIR, `${step.id}.mp3`);
    await generateTTSAudio(step.text, audioPath, step.id);
    const durationMs = getAudioDurationMs(audioPath);
    steps.push({ ...step, audioPath, durationMs });
    console.log(`[TTS] ${step.id}: ${(durationMs / 1000).toFixed(2)}s`);
  }

  console.log('Launching Playwright browser for video recording (1280x800)...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    recordVideo: { dir: RAW_VIDEO_DIR, size: { width: 1280, height: 800 } }
  });
  const page = await context.newPage();

  // Visible custom cursor: headless video does not capture the native cursor.
  await page.addInitScript(() => {
    const install = () => {
      if (document.getElementById('playwright-custom-cursor')) return;
      const cursor = document.createElement('div');
      cursor.id = 'playwright-custom-cursor';
      cursor.setAttribute('aria-hidden', 'true');
      cursor.innerHTML =
        '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<path d="M4 2 L20 12 L12 13.5 L15.5 21 L12.5 22.5 L9 14.5 L5 19 Z" fill="#ffffff" stroke="#121417" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      cursor.style.cssText =
        'position:fixed;left:0;top:0;width:26px;height:26px;pointer-events:none;z-index:2147483647;' +
        'transform:translate(640px,400px);filter:drop-shadow(0 1px 2px rgba(0,0,0,.45));';
      document.documentElement.appendChild(cursor);
      addEventListener('mousemove', (e) => {
        cursor.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
      }, { passive: true });
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', install, { once: true });
    } else {
      install();
    }
  });

  // Pre-load the first page BEFORE the clock starts so step 1's narration
  // begins on the loaded hero, not on a blank loading page.
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);

  console.log('Executing storyboard steps and timing sync...');
  const t0 = Date.now();
  for (const step of steps) {
    const stepStart = Date.now();
    step.offsetMs = stepStart - t0; // exact elapsed offset, recorded BEFORE the action
    console.log(`[${step.id}] offset ${step.offsetMs}ms (narration ${step.durationMs}ms): ${step.text}`);

    await step.action(page);

    // Wait at least the narration duration (plus a small pad) before moving on.
    const waitUntil = stepStart + step.durationMs + STEP_PAD_MS;
    await page.waitForTimeout(Math.max(0, waitUntil - Date.now()));
  }
  await page.waitForTimeout(700); // tail so the last line is not clipped

  const video = page.video();
  await context.close();
  await browser.close();
  const rawVideoPath = await video.path();
  fs.copyFileSync(rawVideoPath, RAW_WEBM);
  console.log(`Raw video recorded: recordings/raw.webm`);

  // --- Merge with ffmpeg: adelay at ACTUAL offsets, amix longest -----------
  console.log('Merging video and voiceover with ffmpeg (adelay + amix)...');
  const videoDurationSec = probeDurationSec(RAW_WEBM);
  const audioEndSec = Math.max(...steps.map((s) => (s.offsetMs + s.durationMs) / 1000));
  const padSec = Math.max(0, audioEndSec + 0.5 - videoDurationSec);

  const args = ['-y', '-i', RAW_WEBM];
  for (const step of steps) args.push('-i', step.audioPath);

  const filters = [];
  filters.push(padSec > 0.05
    ? `[0:v]tpad=stop_mode=clone:stop_duration=${padSec.toFixed(3)},setpts=PTS-STARTPTS[vout]`
    : '[0:v]setpts=PTS-STARTPTS[vout]');
  steps.forEach((step, i) => {
    filters.push(
      `[${i + 1}:a]aresample=44100,pan=stereo|c0=c0|c1=c0,adelay=${step.offsetMs}|${step.offsetMs}[a${i}]`
    );
  });
  filters.push(`${steps.map((_, i) => `[a${i}]`).join('')}amix=inputs=${steps.length}:duration=longest:normalize=0[aout]`);

  args.push(
    '-filter_complex', filters.join(';'),
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '44100',
    '-movflags', '+faststart',
    FINAL_MP4
  );

  try {
    execFileSync('ffmpeg', args, { stdio: 'inherit' });
  } catch (err) {
    console.error(`ffmpeg merge failed: ${err.message}`);
    console.error('Raw video and narration clips are kept in recordings/ for debugging.');
    process.exit(1);
  }

  const finalDurationSec = probeDurationSec(FINAL_MP4);
  console.log(`Done: recordings/ui-demo-voiced.mp4 (${finalDurationSec.toFixed(2)}s, narration ends ${audioEndSec.toFixed(2)}s)`);
  for (const step of steps) {
    console.log(`  ${step.id}: offset ${step.offsetMs}ms, narration ${step.durationMs}ms`);
  }
}

main().catch((err) => {
  console.error('Fatal error in video recorder:', err);
  process.exit(1);
});
