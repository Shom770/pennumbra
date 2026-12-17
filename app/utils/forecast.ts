import "server-only";
import { isValidCoordinates, roundCoordinate } from "./place";

export type ForecastMode = "sunset" | "sunrise";
export type ForecastModel =
  | "ncep_hrrr_conus"
  | "ncep_rrfs_conus"
  | "gfs_global"
  | "ecmwf_ifs025";
/**
 * Saved with every prediction. Bump it whenever scoreMetrics, its inputs or the
 * way the two models are combined changes, so old and new scores never get mixed.
 */
export const FORMULA_VERSION = "1";
export type ModelRole = "alpha" | "beta";
type NumberSeries = Array<number | null>;

interface WeatherApiResponse {
  latitude: number;
  longitude: number;
  hourly: {
    time: number[];
    cloud_cover_high: NumberSeries;
    cloud_cover_low: NumberSeries;
    relative_humidity_2m: NumberSeries;
  };
}

interface SunApiResponse {
  timezone: string;
  daily: {
    time: number[];
    sunrise: NumberSeries;
    sunset: NumberSeries;
    daylight_duration: NumberSeries;
  };
}

interface AirQualityApiResponse {
  hourly: {
    time: number[];
    aerosol_optical_depth: NumberSeries;
  };
}

export interface ModelMetrics {
  role: ModelRole;
  model: ForecastModel;
  runAt: string;
  validAt: string;
  highCloudCover: number;
  lowCloudCover: number;
  relativeHumidity: number;
  aerosolOpticalDepth: number;
  score: number;
}

interface ForecastBase {
  location: { latitude: number; longitude: number };
  /** IANA zone of the location, for displaying every time below. */
  timezone: string;
  mode: ForecastMode;
  /** Null when the sun does not rise/set in the next few days (polar day or night). */
  sunriseAt: string | null;
  sunsetAt: string | null;
  fetchedAt: string;
}

/** The requested event isn't happening here soon, so there is nothing to score. */
export interface NoEventForecast extends ForecastBase {
  status: "no-event";
}

export interface ScoredForecast extends ForecastBase {
  status: "ok";
  eventAt: string;
  modelRunAt: string;
  validAt: string;
  models: ModelMetrics[];
  combinedScore: number;
  modelSpread: number;
  confidence: "high" | "medium" | "low";
  sources: {
    weather: string;
    aerosols: string;
  };
}

export type ForecastMetrics = ScoredForecast | NoEventForecast;

interface ModelPair {
  models: Record<ModelRole, ForecastModel>;
  /** Rough time from initialization until both models are in the archive. */
  publicationDelayHours: number;
  source: string;
}

const REGIONAL_PAIR: ModelPair = {
  models: { alpha: "ncep_hrrr_conus", beta: "ncep_rrfs_conus" },
  publicationDelayHours: 3,
  source: "NOAA HRRR CONUS and RRFS CONUS 3 km, synchronized single run via Open-Meteo",
};
const GLOBAL_PAIR: ModelPair = {
  models: { alpha: "gfs_global", beta: "ecmwf_ifs025" },
  publicationDelayHours: 7,
  source: "NOAA GFS and ECMWF IFS global, synchronized single run via Open-Meteo",
};

/** The model's grid does not include the requested coordinates. */
class OutsideCoverageError extends Error {}

const CACHE_SECONDS = 900;
const SINGLE_RUNS_API = "https://single-runs-api.open-meteo.com/v1/forecast";
const AIR_QUALITY_API =
  "https://air-quality-api.open-meteo.com/v1/air-quality";

function finite(value: number | null | undefined, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`The forecast feed did not return ${name}.`);
  }
  return value;
}

function nearestIndex(times: number[], target: number): number {
  if (!times.length) throw new Error("The forecast feed returned no timestamps.");
  return times.reduce(
    (best, time, index) =>
      Math.abs(time - target) < Math.abs(times[best] - target) ? index : best,
    0,
  );
}

function nearestCommonTime(left: number[], right: number[], target: number): number {
  const rightTimes = new Set(right);
  const common = left.filter((time) => rightTimes.has(time));
  if (!common.length) {
    throw new Error("The two models did not return a common forecast timestamp.");
  }
  return common.reduce((best, time) =>
    Math.abs(time - target) < Math.abs(best - target) ? time : best,
  );
}

function latestLikelyAvailableCommonRun(delayHours: number, now = Date.now()): Date {
  // Every pair shares the 00/06/12/18 UTC cycles. Allow time for both models to
  // finish and reach the archive before selecting the shared cycle.
  const delayed = new Date(now - delayHours * 60 * 60 * 1000);
  delayed.setUTCMinutes(0, 0, 0);
  delayed.setUTCHours(Math.floor(delayed.getUTCHours() / 6) * 6);
  return delayed;
}

function runParameter(run: Date): string {
  return run.toISOString().slice(0, 16);
}

function meanAtEvent(series: NumberSeries, times: number[], center: number, name: string): number {
  const values = times
    .map((time, index) => ({ time, value: series[index] }))
    .filter(({ time, value }) => Math.abs(time - center) <= 3600 && typeof value === "number")
    .map(({ value }) => value as number);
  if (!values.length) {
    const index = times.indexOf(center);
    return finite(series[index], name);
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function nextEvent({ daily }: SunApiResponse, mode: ForecastMode): number | null {
  const now = Date.now() / 1000;
  const event = daily[mode].find((value, index) => {
    // On polar days and nights the feed reports midnight instead of a real event.
    const daylight = finite(daily.daylight_duration[index], "daylight duration");
    return daylight > 0 && daylight < 86400 && typeof value === "number" && value > now;
  });
  return event ?? null;
}

function isoTime(seconds: number | null): string | null {
  return seconds === null ? null : new Date(seconds * 1000).toISOString();
}

function scoreMetrics(
  highCloudCover: number,
  lowCloudCover: number,
  aerosolOpticalDepth: number,
  relativeHumidity: number,
): number {
  const high = highCloudCover / 100;
  const low = lowCloudCover / 100;
  const humidity = relativeHumidity / 100;
  const highCloudTerm = Math.max(0, 1 - Math.abs(high - 0.45) / 0.55);
  const clarityTerm = Math.max(0, 1 - 2 * aerosolOpticalDepth);
  const score =
    100 *
    (0.35 * highCloudTerm +
      0.25 * (1 - low) +
      0.2 * clarityTerm +
      0.2 * (1 - humidity));
  return Math.round(Math.max(1, Math.min(100, score)));
}

async function fetchJson<T>(url: URL): Promise<T> {
  // Headers are part of the cache key, so each 15-minute window gets its own entry.
  // `revalidate` alone would serve an expired entry once more, however old, and for
  // a rarely viewed place that could be days-old sun times with no event left in them.
  const cacheWindow = Math.floor(Date.now() / (CACHE_SECONDS * 1000));
  const response = await fetch(url, {
    headers: { Accept: "application/json", "X-Cache-Window": String(cacheWindow) },
    next: { revalidate: CACHE_SECONDS },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { reason?: string } | null;
    if (response.status === 400 && body?.reason?.includes("No data is available for this location")) {
      throw new OutsideCoverageError(body.reason);
    }
    throw new Error(`Forecast provider returned HTTP ${response.status}.`);
  }
  return (await response.json()) as T;
}

function weatherUrl(
  latitude: number,
  longitude: number,
  model: ForecastModel,
  run: Date,
): URL {
  const url = new URL(SINGLE_RUNS_API);
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    models: model,
    run: runParameter(run),
    hourly: "cloud_cover_high,cloud_cover_low,relative_humidity_2m",
    forecast_days: "3",
    timeformat: "unixtime",
    timezone: "UTC",
  }).toString();
  return url;
}

async function fetchCommonModelRun(latitude: number, longitude: number, pair: ModelPair) {
  const { alpha, beta } = pair.models;
  const initialRun = latestLikelyAvailableCommonRun(pair.publicationDelayHours);
  let lastError: unknown;

  // Publication occasionally trails the usual delay, so walk backward through
  // common cycles rather than mixing a fresh run of one with an older run of the other.
  for (let offset = 0; offset < 4; offset++) {
    const run = new Date(initialRun.getTime() - offset * 6 * 60 * 60 * 1000);
    try {
      const responses = await Promise.all([
        fetchJson<WeatherApiResponse>(weatherUrl(latitude, longitude, alpha, run)),
        fetchJson<WeatherApiResponse>(weatherUrl(latitude, longitude, beta, run)),
      ]);
      return { pair, responses, run };
    } catch (error) {
      // An older run won't cover this location either.
      if (error instanceof OutsideCoverageError) throw error;
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No common model run was available.");
}

/** Prefers the 3 km regional models, falling back to global ones outside their grid. */
async function fetchWeather(latitude: number, longitude: number) {
  // Loose box around the regional grid: it only saves a doomed request for places
  // that are clearly elsewhere. Inside it, the API decides what is covered.
  const mayBeRegional =
    latitude > 20 && latitude < 55 && longitude > -136 && longitude < -58;
  if (mayBeRegional) {
    try {
      return await fetchCommonModelRun(latitude, longitude, REGIONAL_PAIR);
    } catch (error) {
      if (!(error instanceof OutsideCoverageError)) throw error;
    }
  }
  return fetchCommonModelRun(latitude, longitude, GLOBAL_PAIR);
}

function sunUrl(latitude: number, longitude: number): URL {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    daily: "sunrise,sunset,daylight_duration",
    forecast_days: "3",
    timeformat: "unixtime",
    timezone: "auto",
  }).toString();
  return url;
}

function airQualityUrl(latitude: number, longitude: number): URL {
  const url = new URL(AIR_QUALITY_API);
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    hourly: "aerosol_optical_depth",
    forecast_days: "3",
    timeformat: "unixtime",
    timezone: "UTC",
  }).toString();
  return url;
}

export async function getLatestForecastMetrics({
  latitude: exactLatitude,
  longitude: exactLongitude,
  mode = "sunset",
}: {
  latitude: number;
  longitude: number;
  mode?: ForecastMode;
}): Promise<ForecastMetrics> {
  if (!isValidCoordinates(exactLatitude, exactLongitude)) {
    throw new RangeError("Latitude or longitude is outside its valid range.");
  }
  const latitude = roundCoordinate(exactLatitude);
  const longitude = roundCoordinate(exactLongitude);

  const [{ pair, responses: weatherResponses, run }, air, sun] = await Promise.all([
    fetchWeather(latitude, longitude),
    fetchJson<AirQualityApiResponse>(airQualityUrl(latitude, longitude)),
    fetchJson<SunApiResponse>(sunUrl(latitude, longitude)),
  ]);
  const [alpha, beta] = weatherResponses;
  const sunriseAt = nextEvent(sun, "sunrise");
  const sunsetAt = nextEvent(sun, "sunset");
  const eventAt = mode === "sunrise" ? sunriseAt : sunsetAt;
  const base: ForecastBase = {
    location: { latitude, longitude },
    timezone: sun.timezone,
    mode,
    sunriseAt: isoTime(sunriseAt),
    sunsetAt: isoTime(sunsetAt),
    fetchedAt: new Date().toISOString(),
  };
  if (eventAt === null) return { ...base, status: "no-event" };

  const validAt = nearestCommonTime(alpha.hourly.time, beta.hourly.time, eventAt);
  const airIndex = nearestIndex(air.hourly.time, validAt);
  const aod = finite(
    air.hourly.aerosol_optical_depth[airIndex],
    "aerosol optical depth",
  );

  const metrics = weatherResponses.map((response, modelIndex): ModelMetrics => {
    const highCloudCover = meanAtEvent(response.hourly.cloud_cover_high, response.hourly.time, validAt, "high cloud cover");
    const lowCloudCover = meanAtEvent(response.hourly.cloud_cover_low, response.hourly.time, validAt, "low cloud cover");
    const relativeHumidity = meanAtEvent(response.hourly.relative_humidity_2m, response.hourly.time, validAt, "relative humidity");
    const role: ModelRole = modelIndex === 0 ? "alpha" : "beta";
    return {
      role,
      model: pair.models[role],
      runAt: run.toISOString(),
      validAt: new Date(validAt * 1000).toISOString(),
      highCloudCover,
      lowCloudCover,
      relativeHumidity,
      aerosolOpticalDepth: aod,
      score: scoreMetrics(highCloudCover, lowCloudCover, aod, relativeHumidity),
    };
  });

  const modelSpread = Math.abs(metrics[0].score - metrics[1].score);
  const mean = (key: "highCloudCover" | "lowCloudCover" | "relativeHumidity") =>
    (metrics[0][key] + metrics[1][key]) / 2;
  const combinedScore = scoreMetrics(
    mean("highCloudCover"),
    mean("lowCloudCover"),
    aod,
    mean("relativeHumidity"),
  );
  return {
    ...base,
    status: "ok",
    eventAt: new Date(eventAt * 1000).toISOString(),
    modelRunAt: run.toISOString(),
    validAt: new Date(validAt * 1000).toISOString(),
    models: metrics,
    combinedScore,
    modelSpread,
    confidence: modelSpread <= 5 ? "high" : modelSpread <= 12 ? "medium" : "low",
    sources: {
      weather: pair.source,
      aerosols: "CAMS global aerosol optical depth via Open-Meteo",
    },
  };
}
