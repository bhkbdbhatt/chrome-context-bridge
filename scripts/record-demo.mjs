/**
 * UI Demo Video Recorder with English Voiceover Narration for ContextBridge AI
 * 
 * 1. Script & Storyboard definition
 * 2. Generate English narration audio via TTS (Google Translate TTS / Web Speech synthesis fallback)
 * 3. Record Synced Video via Playwright with 1280x800 resolution and custom cursor
 * 4. Merge Video & Voiceover with ffmpeg (adelay / amix) -> recordings/ui-demo-voiced.mp4
 */

import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RECORDINGS_DIR = path.join(ROOT_DIR, 'recordings');

// 1. Script & Storyboard
const STORYBOARD = [
  {
    id: 'step-1',
    text: "Welcome to ContextBridge AI, the local-first Chrome extension for prompt memory and cross-LLM switching.",
    action: async (page) => {
      await page.goto('http://localhost:3000', { waitUntil: 'networkidle' });
      await page.setViewportSize({ width: 1280, height: 800 });
      // Smooth scroll down to highlight hero
      await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'smooth' }));
      await page.waitForTimeout(1500);
    }
  },
  {
    id: 'step-2',
    text: "Save reusable context profiles once and inject them instantly into ChatGPT, Claude, and Gemini.",
    action: async (page) => {
      // Scroll to features section
      await page.evaluate(() => {
        const el = document.getElementById('features') || document.body;
        el.scrollIntoView({ behavior: 'smooth' });
      });
      await page.waitForTimeout(2000);
    }
  },
  {
    id: 'step-3',
    text: "Organize your prompts by client workspaces and bridge conversations across AI platforms seamlessly.",
    action: async (page) => {
      await page.evaluate(() => window.scrollBy({ top: 500, behavior: 'smooth' }));
      await page.waitForTimeout(2000);
    }
  },
  {
    id: 'step-4',
    text: "Unlock unlimited profiles and advanced bridging features with secure local-first storage.",
    action: async (page) => {
      await page.evaluate(() => {
        const pricing = document.getElementById('pricing') || document.body;
        pricing.scrollIntoView({ behavior: 'smooth' });
      });
      await page.waitForTimeout(2500);
    }
  }
];

async function generateTTSAudio(text, outputPath) {
  // Use Google Translate TTS endpoint for high quality English voiceover audio (.mp3)
  const encoded = encodeURIComponent(text);
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encoded}&tl=en&client=tw-ob`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
      }
    });
    if (!res.ok) throw new Error(`HTTP error ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(outputPath, buffer);
    console.log(`[TTS] Generated audio: ${path.basename(outputPath)} (${buffer.length} bytes)`);
  } catch (err) {
    console.warn(`[TTS] Network TTS failed for "${text}": ${err.message}. Generating silent fallback audio.`);
    // Fallback: generate 2 seconds of silence using ffmpeg or empty file
    try {
      execSync(`ffmpeg -f lavfi -i anullsrc=r=44100:cl=mono -t 3 -q:a 9 -acodec libmp3lame "${outputPath}" -y`, { stdio: 'ignore' });
    } catch {
      fs.writeFileSync(outputPath, Buffer.alloc(1000));
    }
  }
}

async function getAudioDurationMs(filePath) {
  try {
    const output = execSync(`ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${filePath}"`, { encoding: 'utf-8' });
    const durationSec = parseFloat(output.trim());
    if (!isNaN(durationSec) && durationSec > 0) {
      return Math.round(durationSec * 1000);
    }
  } catch (err) {
    console.warn(`[ffprobe] Could not get exact duration for ${filePath}: ${err.message}`);
  }
  return 3500; // default estimate 3.5s
}

async function main() {
  if (!fs.existsSync(RECORDINGS_DIR)) {
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
  }

  console.log('🎙️ Generating English narration audio clips...');
  const stepAudioData = [];
  let cumulativeOffsetMs = 0;

  for (const step of STORYBOARD) {
    const audioPath = path.join(RECORDINGS_DIR, `${step.id}.mp3`);
    await generateTTSAudio(step.text, audioPath);
    const durationMs = await getAudioDurationMs(audioPath);
    
    stepAudioData.push({
      ...step,
      audioPath,
      offsetMs: cumulativeOffsetMs,
      durationMs
    });

    cumulativeOffsetMs += durationMs + 500; // 500ms pause between steps
  }

  console.log('🎬 Launching Playwright browser for video recording...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: {
      dir: RECORDINGS_DIR,
      size: { width: 1280, height: 800 }
    }
  });

  const page = await context.newPage();

  // Inject custom visible cursor script
  await page.addInitScript(() => {
    window.addEventListener('DOMContentLoaded', () => {
      const cursor = document.createElement('div');
      cursor.id = 'playwright-custom-cursor';
      cursor.style.position = 'fixed';
      cursor.style.width = '20px';
      cursor.style.height = '20px';
      cursor.style.borderRadius = '50%';
      cursor.style.backgroundColor = 'rgba(94, 230, 176, 0.8)';
      cursor.style.border = '2px solid #ffffff';
      cursor.style.boxShadow = '0 0 10px rgba(0,0,0,0.5)';
      cursor.style.pointerEvents = 'none';
      cursor.style.zIndex = '999999';
      cursor.style.transition = 'transform 0.1s ease';
      document.body.appendChild(cursor);

      document.addEventListener('mousemove', (e) => {
        cursor.style.left = `${e.clientX - 10}px`;
        cursor.style.top = `${e.clientY - 10}px`;
      });
      document.addEventListener('mousedown', () => {
        cursor.style.transform = 'scale(0.8)';
      });
      document.addEventListener('mouseup', () => {
        cursor.style.transform = 'scale(1)';
      });
    });
  });

  console.log('▶️ Executing storyboard steps and timing sync...');
  const startTime = Date.now();

  for (const step of stepAudioData) {
    const elapsed = Date.now() - startTime;
    console.log(`[Step ${step.id}] at offset ${elapsed}ms (planned ${step.offsetMs}ms): ${step.text}`);
    
    // Execute browser action
    await step.action(page);

    // Wait to ensure audio duration matches step timing
    const stepElapsed = Date.now() - (startTime + step.offsetMs);
    const remainingWait = step.durationMs - stepElapsed;
    if (remainingWait > 0) {
      await page.waitForTimeout(remainingWait);
    }
  }

  // Wait extra 1 second at the end
  await page.waitForTimeout(1000);

  // Close page and context to flush video file
  const video = page.video();
  const videoPath = await video.path();
  await context.close();
  await browser.close();

  console.log(`📹 Raw video recorded at: ${videoPath}`);

  // 4. Merge Video & Voiceover with ffmpeg
  console.log('🎵 Merging video and voiceover audio tracks with ffmpeg...');
  const finalOutputPath = path.join(RECORDINGS_DIR, 'ui-demo-voiced.mp4');

  // Build ffmpeg filter command for delaying each audio clip to its offsetMs
  // Example: ffmpeg -i video.webm -i step-1.mp3 -i step-2.mp3 -filter_complex "[1:a]adelay=0|0[a1];[2:a]adelay=5000|5000[a2];[a1][a2]amix=inputs=2[aout]" -map 0:v -map "[aout]" final.mp4
  let inputs = `-i "${videoPath}"`;
  let filterComplex = '';
  let mixInputs = '';

  stepAudioData.forEach((step, idx) => {
    inputs += ` -i "${step.audioPath}"`;
    const inputIndex = idx + 1;
    filterComplex += `[${inputIndex}:a]adelay=${step.offsetMs}|${step.offsetMs}[a${inputIndex}];`;
    mixInputs += `[a${inputIndex}]`;
  });

  filterComplex += `${mixInputs}amix=inputs=${stepAudioData.length}:duration=first[aout]`;

  const ffmpegCmd = `ffmpeg ${inputs} -filter_complex "${filterComplex}" -map 0:v -map "[aout]" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${finalOutputPath}" -y`;

  try {
    execSync(ffmpegCmd, { stdio: 'inherit' });
    console.log(`✅ Success! Voiced demo video saved to: ${finalOutputPath}`);
  } catch (err) {
    console.error(`❌ ffmpeg merging failed: ${err.message}`);
    // Fallback: copy video without audio or simple mux
    fs.copyFileSync(videoPath, finalOutputPath);
    console.log(`⚠️ Copied raw video to ${finalOutputPath} as fallback.`);
  }
}

main().catch(err => {
  console.error('Fatal error in video recorder:', err);
  process.exit(1);
});
