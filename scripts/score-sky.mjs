/**
 * Scores your own photos with the same rubric the hourly job uses, to check
 * whether you agree with it. Nothing is saved.
 *
 *   npm run score-sky -- sunset.jpg another.png
 *   npm run score-sky -- --buoy strip.jpg      (a NOAA BuoyCAM strip)
 *
 * Reads GEMINI_API_KEY from .env.local.
 */
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { scoreSky } from "../app/utils/skyScore.ts";

const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic" };
const strip = process.argv.includes("--buoy");
const files = process.argv.slice(2).filter((argument) => argument !== "--buoy");
const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey || !files.length) {
  console.error(apiKey ? "Usage: npm run score-sky -- photo.jpg" : "Add GEMINI_API_KEY to .env.local first.");
  process.exit(1);
}

for (const file of files) {
  const type = TYPES[extname(file).toLowerCase()];
  if (!type) {
    console.error(`${file}: use a JPG, PNG, WebP or HEIC image.`);
    process.exitCode = 1;
    continue;
  }
  try {
    const { score, checks, levels } = await scoreSky(await readFile(file), type, apiKey, { strip });
    console.log(`${file}: ${score === null ? "can't be judged" : `${score} / 100`}`);
    console.log("  levels (0-4):", levels, "checks (0-1):", checks);
  } catch (error) {
    console.error(`${file}: ${error.message}`);
    process.exitCode = 1;
  }
}
