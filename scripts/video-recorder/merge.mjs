// Merge the raw Playwright video with the English narration clips.
//
// Each clip is placed at its exact recorded offsetMs with ffmpeg's adelay
// filter, then all clips are mixed with amix. Output (H.264 + AAC, faststart):
//   recordings/ui-demo-voiced.mp4

import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  FINAL_MP4,
  NARRATION_MANIFEST,
  RAW_WEBM,
  ROOT,
  TIMING_FILE,
  probeDurationSec
} from "./util.mjs";

const timing = JSON.parse(await fs.readFile(TIMING_FILE, "utf8"));
const narration = JSON.parse(await fs.readFile(NARRATION_MANIFEST, "utf8"));
const audioById = new Map(narration.steps.map((s) => [s.id, s.audio]));

const audioInputs = timing.steps.map((step) => {
  const rel = audioById.get(step.id);
  if (!rel) throw new Error(`[merge] no narration audio for step "${step.id}"`);
  return { step, absPath: path.join(ROOT, rel) };
});

// Pad the video (freeze last frame) if the final narration ends after it.
const videoDurationSec = await probeDurationSec(RAW_WEBM);
const audioEndMs = Math.max(...audioInputs.map(({ step }) => step.offsetMs + step.durationMs));
const padSec = Math.max(0, audioEndMs / 1000 + 0.5 - videoDurationSec);
console.log(
  `[merge] video ${videoDurationSec.toFixed(2)}s, last narration ends ${(audioEndMs / 1000).toFixed(2)}s, pad ${padSec.toFixed(2)}s`
);

const inputs = ["-i", RAW_WEBM];
for (const { absPath } of audioInputs) inputs.push("-i", absPath);

const filters = [];
if (padSec > 0.05) {
  filters.push(`[0:v]tpad=stop_mode=clone:stop_duration=${padSec.toFixed(3)},setpts=PTS-STARTPTS[vout]`);
} else {
  filters.push("[0:v]setpts=PTS-STARTPTS[vout]");
}
audioInputs.forEach(({ step }, i) => {
  const delayMs = step.offsetMs;
  filters.push(
    `[${i + 1}:a]aresample=44100,pan=stereo|c0=c0|c1=c0,adelay=${delayMs}|${delayMs}[a${i}]`
  );
});
const mixInputs = audioInputs.map((_, i) => `[a${i}]`).join("");
filters.push(`${mixInputs}amix=inputs=${audioInputs.length}:duration=longest:normalize=0[aout]`);

const args = [
  "-y",
  ...inputs,
  "-filter_complex", filters.join(";"),
  "-map", "[vout]",
  "-map", "[aout]",
  "-c:v", "libx264",
  "-preset", "medium",
  "-crf", "20",
  "-pix_fmt", "yuv420p",
  "-c:a", "aac",
  "-b:a", "160k",
  "-ar", "44100",
  "-movflags", "+faststart",
  FINAL_MP4
];

console.log("[merge] ffmpeg: placing narration at recorded offsets -> recordings/ui-demo-voiced.mp4");
const result = spawnSync("ffmpeg", args, { stdio: "inherit" });
if (result.error?.code === "ENOENT") {
  console.error("[merge] ffmpeg not found on PATH. Install ffmpeg (https://ffmpeg.org/download.html).");
  process.exit(1);
}
if (result.status !== 0) {
  console.error("[merge] ffmpeg failed (is libx264 available in your ffmpeg build?).");
  process.exit(result.status ?? 1);
}

const finalDuration = await probeDurationSec(FINAL_MP4);
console.log(`[merge] done: recordings/ui-demo-voiced.mp4 (${finalDuration.toFixed(2)}s)`);
