// Generate one English TTS clip per storyboard step and measure durations.
//
// Uses edge-tts (Python) with en-US-AriaNeural by default:
//   pip install edge-tts
// Override the voice with UI_DEMO_VOICE, e.g. en-US-GuyNeural.
// Existing clips are reused unless --force is passed.

import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { STEPS } from "./storyboard.mjs";
import { AUDIO_DIR, NARRATION_MANIFEST, RECORDINGS_DIR, probeDurationSec } from "./util.mjs";

const VOICE = process.env.UI_DEMO_VOICE || "en-US-AriaNeural";
const PYTHON = process.env.PYTHON || "python";
const force = process.argv.includes("--force");

await fs.mkdir(AUDIO_DIR, { recursive: true });

const steps = [];
for (const [index, step] of STEPS.entries()) {
  const fileName = `${String(index + 1).padStart(2, "0")}-${step.id}.mp3`;
  const outPath = path.join(AUDIO_DIR, fileName);
  const alreadyThere = await fs.stat(outPath).then((s) => s.isFile(), () => false);

  if (!alreadyThere || force) {
    console.log(`[narration] ${step.id}: generating ${VOICE} clip -> recordings/audio/${fileName}`);
    const result = spawnSync(
      PYTHON,
      ["-m", "edge_tts", "--voice", VOICE, "--text", step.narration, "--write-media", outPath],
      { stdio: "inherit" }
    );
    if (result.error?.code === "ENOENT") {
      console.error(`[narration] "${PYTHON}" not found. Set PYTHON or install Python 3.`);
      process.exit(1);
    }
    if (result.status !== 0) {
      console.error("[narration] edge-tts failed. Install it with: pip install edge-tts");
      process.exit(result.status ?? 1);
    }
  } else {
    console.log(`[narration] ${step.id}: reusing recordings/audio/${fileName}`);
  }

  const durationSec = await probeDurationSec(outPath);
  steps.push({
    id: step.id,
    narration: step.narration,
    audio: `recordings/audio/${fileName}`,
    durationMs: Math.round(durationSec * 1000)
  });
  console.log(`[narration] ${step.id}: ${durationSec.toFixed(2)}s`);
}

const manifest = { voice: VOICE, generatedAt: new Date().toISOString(), steps };
await fs.mkdir(RECORDINGS_DIR, { recursive: true });
await fs.writeFile(NARRATION_MANIFEST, JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log(`[narration] wrote recordings/narration-manifest.json (${steps.length} clips)`);
