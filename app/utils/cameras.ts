import "server-only";

import type { ObjectId } from "mongodb";
import { TRACKED_CITIES } from "./cities";
import type { ForecastMode } from "./forecast";
import { getDb } from "./mongodb";
import { pastEvents, type EventKey } from "./predictions";
import { RUBRIC_VERSION, scoreSky, SKY_MODEL, type SkyScore } from "./skyScore";

const BUOY_CAMS = "https://www.ndbc.noaa.gov";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Leaves time for the photo to be posted. */
const SETTLE_MS = 90 * MINUTE;
/** Photos are only kept for two or three days. */
const GIVE_UP_MS = 3 * 24 * HOUR;
/** Color lasts longer on the dark side of the event, but the cameras go black soon after. */
const DARK_SIDE_MS = 20 * MINUTE;
const BRIGHT_SIDE_MS = 15 * MINUTE;

/** How an event looked. The image itself is never stored. */
interface SkyScoreDocument extends EventKey {
  cameraId: string;
  eventAt: Date;
  frameAt: Date;
  minutesFromEvent: number;
  visualScore: number | null;
  checks: SkyScore["checks"];
  levels: SkyScore["levels"];
  predictedScore: number;
  predictionId: ObjectId;
  model: string;
  rubricVersion: string;
  inputTokens: number;
  scoredAt: Date;
}

interface BuoyCam {
  /** Starts every file name. Changes when the buoy is replaced. */
  prefix: string;
  /** Minute of the hour its photos are taken. */
  minute: number;
}

/** Cameras that are currently working, by buoy number. */
async function listBuoyCams(): Promise<Map<string, BuoyCam>> {
  const response = await fetch(`${BUOY_CAMS}/buoycams.php`, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`The buoy list returned HTTP ${response.status}.`);
  const buoys = (await response.json()) as Array<{ id: string; img?: string | null }>;
  return new Map(
    buoys.flatMap(({ id, img }) => {
      const match = /^(\w+?)_\d{4}_\d{2}_\d{2}_\d{2}(\d{2})\.jpg$/.exec(img ?? "");
      return match ? [[id, { prefix: match[1], minute: Number(match[2]) }] as const] : [];
    }),
  );
}

/** The hourly photo that falls in the event's best color, or null if none does. */
function photoTime(eventAt: Date, mode: ForecastMode, minute: number): Date | null {
  const [before, after] =
    mode === "sunrise" ? [DARK_SIDE_MS, BRIGHT_SIDE_MS] : [BRIGHT_SIDE_MS, DARK_SIDE_MS];
  const offset = minute * MINUTE;
  const photo = Math.ceil((eventAt.getTime() - before - offset) / HOUR) * HOUR + offset;
  return photo <= eventAt.getTime() + after ? new Date(photo) : null;
}

/** Returns null when the photo doesn't exist (yet). */
async function fetchPhoto(prefix: string, frameAt: Date): Promise<Uint8Array | null> {
  const stamp = frameAt.toISOString().slice(0, 16).replace(/[-T]/g, "_").replace(":", "");
  const response = await fetch(`${BUOY_CAMS}/images/buoycam/${prefix}_${stamp}.jpg`, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`The buoy camera returned HTTP ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Scores recent events that a buoy photographed. Does nothing without GEMINI_API_KEY. Returns the failures. */
export async function saveSkyScores(): Promise<string[]> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return [];

  const skyScores = (await getDb()).collection<SkyScoreDocument>("skyScores");
  await skyScores.createIndex(
    { placeKey: 1, mode: 1, eventDate: 1, cameraId: 1, rubricVersion: 1 },
    { unique: true },
  );

  let cams: Map<string, BuoyCam>;
  try {
    cams = await listBuoyCams();
  } catch (error) {
    console.error("Could not list the buoy cameras", error);
    return ["buoy camera list"];
  }

  const failures: string[] = [];
  for (const { key: event, eventAt, predictedScore, predictionId } of await pastEvents(SETTLE_MS, GIVE_UP_MS)) {
    const buoy = TRACKED_CITIES.find((item) => item.key === event.placeKey)?.buoy;
    const cam = buoy && cams.get(buoy);
    const frameAt = cam && photoTime(eventAt, event.mode, cam.minute);
    if (!frameAt) continue;

    const key = { ...event, cameraId: `ndbc-${buoy}`, rubricVersion: RUBRIC_VERSION };
    if (await skyScores.findOne(key)) continue;
    try {
      const photo = await fetchPhoto(cam.prefix, frameAt);
      if (!photo) continue;
      const { score, checks, levels, inputTokens } = await scoreSky(photo, "image/jpeg", apiKey, { strip: true });
      await skyScores.updateOne(
        key,
        {
          $setOnInsert: {
            eventAt,
            frameAt,
            minutesFromEvent: Math.round((frameAt.getTime() - eventAt.getTime()) / MINUTE),
            visualScore: score,
            checks,
            levels,
            predictedScore,
            predictionId,
            model: SKY_MODEL,
            inputTokens,
            scoredAt: new Date(),
          },
        },
        { upsert: true },
      );
    } catch (error) {
      console.error(`Could not score ${key.cameraId} for ${event.mode} ${event.eventDate}`, error);
      failures.push(`camera ${key.cameraId} ${event.mode} ${event.eventDate}`);
    }
  }
  return failures;
}
