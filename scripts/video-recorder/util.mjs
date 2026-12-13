// Shared helpers for the UI demo video recorder (dev tooling, not shipped).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);

export const RECORDER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(RECORDER_DIR, "..", "..");
export const RECORDINGS_DIR = path.join(ROOT, "recordings");
export const AUDIO_DIR = path.join(RECORDINGS_DIR, "audio");
export const RAW_VIDEO_DIR = path.join(RECORDINGS_DIR, "raw");
export const RAW_WEBM = path.join(RECORDINGS_DIR, "raw.webm");
export const FINAL_MP4 = path.join(RECORDINGS_DIR, "ui-demo-voiced.mp4");
export const NARRATION_MANIFEST = path.join(RECORDINGS_DIR, "narration-manifest.json");
export const TIMING_FILE = path.join(RECORDINGS_DIR, "timing.json");

export const WEBSITE_URL = "file://" + path.join(ROOT, "website", "index.html").replace(/\\/g, "/");
export const POPUP_URL = "file://" + path.join(ROOT, "popup.html").replace(/\\/g, "/");

export function run(file, args, options = {}) {
  return execFileAsync(file, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
}

export async function probeDurationSec(file) {
  const { stdout } = await run("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "json",
    file
  ]);
  const duration = Number(JSON.parse(stdout)?.format?.duration);
  if (!Number.isFinite(duration)) {
    throw new Error(`ffprobe could not read duration for ${file}`);
  }
  return duration;
}

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
