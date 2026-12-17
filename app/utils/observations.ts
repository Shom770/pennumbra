import "server-only";

import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TRACKED_CITIES, type TrackedCity } from "./cities";
import { getDb } from "./mongodb";
import { predictionsCollection, type EventKey } from "./predictions";

const METAR_API = "https://aviationweather.gov/api/data/metar";
const GOES_BUCKET = "https://noaa-goes19.s3.amazonaws.com";
const MINUTE = 60_000;
/** Wait for the airport report and satellite scan around the event to be published. */
const SETTLE_MS = 75 * MINUTE;
/** Stop retrying an event whose weather never turns up. */
const GIVE_UP_MS = 3 * 24 * 60 * MINUTE;
/** Open-Meteo counts cloud up to 3 km as low; METAR bases are in feet. */
const LOW_CLOUD_CEILING_FT = 10_000;

interface AirportWeather {
  station: string;
  observedAt: Date;
  raw: string;
  /** Percent. Reports use coarse steps, so compare loosely. */
  lowCloudCover: number | null;
  relativeHumidity: number | null;
}

interface SatelliteClouds {
  file: string;
  scannedAt: Date;
  /** Percent in each band: 0-5, 5-10, 10-18, 18-24 and 24+ thousand feet. Null if the scan was unusable here. */
  layers: number[] | null;
  /** Can read low when higher cloud hides the low cloud. */
  lowCloudCover: number | null;
  highCloudCover: number | null;
}

interface ObservationDocument extends EventKey {
  eventAt: Date;
  airport: AirportWeather | null;
  /** Null outside the US scan area. */
  satellite: SatelliteClouds | null;
  complete: boolean;
  updatedAt: Date;
}

interface Metar {
  obsTime: number;
  rawOb: string;
  temp?: number | null;
  dewp?: number | null;
  cover?: string | null;
  clouds?: Array<{ cover: string; base: number | null }>;
}

async function get(url: URL | string): Promise<Response> {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} returned HTTP ${response.status}.`);
  return response;
}

// Midpoints of the eighths each code stands for.
const COVER_PERCENT: Record<string, number> = { FEW: 19, SCT: 44, BKN: 75, OVC: 100, OVX: 100, VV: 100 };
const CLEAR_CODES = new Set(["CLR", "SKC", "NCD", "NSC", "CAVOK"]);

function metarLowCloud(metar: Metar): number | null {
  const layers = (metar.clouds ?? []).filter((layer) => layer.cover in COVER_PERCENT);
  if (layers.length) {
    return Math.max(
      0,
      ...layers
        .filter((layer) => (layer.base ?? 0) < LOW_CLOUD_CEILING_FT)
        .map((layer) => COVER_PERCENT[layer.cover]),
    );
  }
  if (metar.cover && metar.cover in COVER_PERCENT) return COVER_PERCENT[metar.cover];
  return metar.cover && CLEAR_CODES.has(metar.cover) ? 0 : null;
}

function relativeHumidity(temperature?: number | null, dewPoint?: number | null): number | null {
  if (typeof temperature !== "number" || typeof dewPoint !== "number") return null;
  const vapor = (celsius: number) => Math.exp((17.625 * celsius) / (243.04 + celsius));
  return Math.min(100, (100 * vapor(dewPoint)) / vapor(temperature));
}

async function airportWeather(station: string, eventAt: Date): Promise<AirportWeather | null> {
  const end = new Date(eventAt.getTime() + 60 * MINUTE).toISOString();
  const url = new URL(METAR_API);
  url.search = new URLSearchParams({
    ids: station,
    format: "json",
    hours: "2",
    date: `${end.slice(0, 10).replaceAll("-", "")}_${end.slice(11, 16).replace(":", "")}`,
  }).toString();
  const response = await get(url);
  // "No reports" comes back as an empty 204.
  const reports = response.status === 204 ? [] : ((await response.json()) as Metar[]);
  if (!reports.length) return null;
  const gap = (metar: Metar) => Math.abs(metar.obsTime * 1000 - eventAt.getTime());
  const nearest = reports.reduce((best, metar) => (gap(metar) < gap(best) ? metar : best));
  return {
    station,
    observedAt: new Date(nearest.obsTime * 1000),
    raw: nearest.rawOb,
    lowCloudCover: metarLowCloud(nearest),
    relativeHumidity: relativeHumidity(nearest.temp, nearest.dewp),
  };
}

/** Scan start from a name like ..._s20263502101180_..., i.e. year, day of year, HHMMSS, tenths. */
function scanStart(key: string): number {
  const match = /_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})/.exec(key);
  if (!match) return NaN;
  const [year, day, hour, minute, second] = match.slice(1).map(Number);
  return Date.UTC(year, 0, day, hour, minute, second);
}

/** Geostationary scan angles for a point on the ground (GOES-R Product User's Guide, vol. 5). */
function scanAngles(latitude: number, longitude: number) {
  const equatorial = 6378137;
  const polar = 6356752.31414;
  const orbit = 35786023 + equatorial;
  const radians = Math.PI / 180;
  const eccentricity2 = 1 - polar ** 2 / equatorial ** 2;
  const lat = Math.atan((polar ** 2 / equatorial ** 2) * Math.tan(latitude * radians));
  const lon = (longitude + 75) * radians;
  const radius = polar / Math.sqrt(1 - eccentricity2 * Math.cos(lat) ** 2);
  const sx = orbit - radius * Math.cos(lat) * Math.cos(lon);
  const sy = -radius * Math.cos(lat) * Math.sin(lon);
  const sz = radius * Math.sin(lat);
  return { x: Math.asin(-sy / Math.hypot(sx, sy, sz)), y: Math.atan(sz / sx) };
}

async function satelliteClouds(city: TrackedCity, eventAt: Date): Promise<SatelliteClouds | null> {
  const year = eventAt.getUTCFullYear();
  const day = Math.floor((eventAt.getTime() - Date.UTC(year, 0, 1)) / (24 * 60 * MINUTE)) + 1;
  const hour = String(eventAt.getUTCHours()).padStart(2, "0");
  const prefix = `ABI-L2-CCLC/${year}/${String(day).padStart(3, "0")}/${hour}/`;
  const listing = await (await get(`${GOES_BUCKET}/?list-type=2&prefix=${prefix}`)).text();
  const keys = [...listing.matchAll(/<Key>([^<]+\.nc)<\/Key>/g)].map((match) => match[1]);
  if (!keys.length) return null;
  const gap = (key: string) => Math.abs(scanStart(key) - eventAt.getTime());
  const key = keys.reduce((best, item) => (gap(item) < gap(best) ? item : best));

  const bytes = new Uint8Array(await (await get(`${GOES_BUCKET}/${key}`)).arrayBuffer());
  const path = join(tmpdir(), `goes-${crypto.randomUUID()}.nc`);
  await writeFile(path, bytes);
  try {
    const { default: h5wasm, Dataset } = await import("h5wasm/node");
    await h5wasm.ready;
    const file = new h5wasm.File(path, "r");
    try {
      const dataset = (name: string) => {
        const item = file.get(name);
        if (!(item instanceof Dataset)) throw new Error(`The satellite file has no ${name}.`);
        return item;
      };
      const { x, y } = scanAngles(city.latitude, city.longitude);
      const index = (axis: "x" | "y", angle: number) => {
        const { scale_factor: scale, add_offset: offset } = dataset(axis).attrs;
        return Math.round((angle - Number(offset.value)) / Number(scale.value));
      };
      const row = index("y", y);
      const column = index("x", x);
      const [rows, columns] = dataset("CF1").shape ?? [0, 0];
      if (row < 1 || column < 1 || row > rows - 2 || column > columns - 2) {
        throw new Error(`${city.key} is outside the satellite scan.`);
      }
      // A 3x3 block of 10 km pixels: roughly the sky someone there can see.
      const block = (name: string) =>
        Array.from(
          dataset(name).slice([[row - 1, row + 2], [column - 1, column + 2]]) as ArrayLike<number>,
        );
      const quality = block("DQF");
      const total = block("TCF");
      const totalScale = Number(dataset("TCF").attrs.scale_factor.value);
      const bands = ["CF1", "CF2", "CF3", "CF4", "CF5"].map(block);
      // Clear and nearly clear pixels are flagged "bad" because there is no cloud
      // to measure the height of. Dropping them would lose every clear evening.
      const usable = quality.flatMap((flag, pixel) =>
        bands.every((band) => band[pixel] <= 100) && (flag < 2 || total[pixel] * totalScale < 0.1)
          ? [pixel]
          : [],
      );
      const scan = { file: key, scannedAt: new Date(scanStart(key)) };
      if (usable.length < quality.length / 2) {
        return { ...scan, layers: null, lowCloudCover: null, highCloudCover: null };
      }
      const layers = bands.map(
        (band) => usable.reduce((sum, pixel) => sum + band[pixel], 0) / usable.length,
      );
      return {
        ...scan,
        layers,
        lowCloudCover: Math.max(layers[0], layers[1]),
        highCloudCover: layers[4],
      };
    } finally {
      file.close();
    }
  } finally {
    await unlink(path).catch(() => {});
  }
}

/** Attaches real weather to recent events that have saved predictions. Returns the failures. */
export async function saveObservations(): Promise<string[]> {
  const observations = (await getDb()).collection<ObservationDocument>("observations");
  await observations.createIndex({ placeKey: 1, mode: 1, eventDate: 1 }, { unique: true });

  const now = Date.now();
  const events = await (await predictionsCollection())
    .aggregate<{ _id: EventKey; eventAt: Date }>([
      { $match: { eventAt: { $gt: new Date(now - GIVE_UP_MS), $lt: new Date(now - SETTLE_MS) } } },
      { $sort: { modelRunAt: 1 } },
      {
        $group: {
          _id: { placeKey: "$placeKey", mode: "$mode", eventDate: "$eventDate" },
          eventAt: { $last: "$eventAt" },
        },
      },
    ])
    .toArray();

  const failures: string[] = [];
  for (const { _id: key, eventAt } of events) {
    const city = TRACKED_CITIES.find((item) => item.key === key.placeKey);
    const existing = await observations.findOne(key);
    if (!city || existing?.complete) continue;

    const attempt = async <T>(label: string, load: () => Promise<T | null>) => {
      try {
        return await load();
      } catch (error) {
        console.error(`Could not load ${label} for ${key.placeKey} ${key.mode} ${key.eventDate}`, error);
        failures.push(`${label} ${key.placeKey} ${key.mode} ${key.eventDate}`);
        return null;
      }
    };
    const airport = existing?.airport ?? (await attempt("airport weather", () => airportWeather(city.station, eventAt)));
    const satellite =
      existing?.satellite ??
      (city.goes ? await attempt("satellite clouds", () => satelliteClouds(city, eventAt)) : null);

    await observations.updateOne(
      key,
      {
        $set: {
          eventAt,
          airport,
          satellite,
          complete: airport !== null && (satellite !== null || !city.goes),
          updatedAt: new Date(),
        },
      },
      { upsert: true },
    );
  }
  return failures;
}
