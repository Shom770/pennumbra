import "server-only";

import type { Collection, ObjectId } from "mongodb";
import { TRACKED_CITIES, type TrackedCity } from "./cities";
import { FORMULA_VERSION, getLatestForecastMetrics, type ForecastMode, type ModelMetrics } from "./forecast";
import { getDb } from "./mongodb";

/** One sunrise or sunset at one tracked city. */
export interface EventKey {
  placeKey: string;
  mode: ForecastMode;
  /** Calendar date of the event where it happens, YYYY-MM-DD. */
  eventDate: string;
}

/** What the app said before an event, with everything needed to re-score it later. */
export interface PredictionDocument extends EventKey {
  _id: ObjectId;
  latitude: number;
  longitude: number;
  timezone: string;
  eventAt: Date;
  validAt: Date;
  modelRunAt: Date;
  capturedAt: Date;
  modelPair: string;
  models: Array<Omit<ModelMetrics, "runAt" | "validAt">>;
  combinedScore: number;
  modelSpread: number;
  confidence: "high" | "medium" | "low";
  formulaVersion: string;
}

export async function predictionsCollection(): Promise<Collection<PredictionDocument>> {
  return (await getDb()).collection<PredictionDocument>("predictions");
}

export function localDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone,
  }).format(date);
}

async function savePrediction(city: TrackedCity, mode: ForecastMode) {
  const { latitude, longitude } = city;
  const forecast = await getLatestForecastMetrics({ latitude, longitude, mode });
  if (forecast.status !== "ok") return;

  const eventAt = new Date(forecast.eventAt);
  const capturedAt = new Date();
  // Cached sun times can lag: a "prediction" saved after the event isn't one.
  if (eventAt <= capturedAt) return;

  const key = {
    placeKey: city.key,
    mode,
    eventDate: localDate(eventAt, forecast.timezone),
    modelRunAt: new Date(forecast.modelRunAt),
    modelPair: forecast.models.map((item) => item.model).join("+"),
    formulaVersion: FORMULA_VERSION,
  };
  // The job runs hourly but models update every six hours, so most runs find the
  // record already there. The first capture of each model run is kept as is.
  await (await predictionsCollection()).updateOne(
    key,
    {
      $setOnInsert: {
        latitude,
        longitude,
        timezone: forecast.timezone,
        eventAt,
        validAt: new Date(forecast.validAt),
        capturedAt,
        models: forecast.models.map((item) => ({
          role: item.role,
          model: item.model,
          highCloudCover: item.highCloudCover,
          lowCloudCover: item.lowCloudCover,
          relativeHumidity: item.relativeHumidity,
          aerosolOpticalDepth: item.aerosolOpticalDepth,
          score: item.score,
        })),
        combinedScore: forecast.combinedScore,
        modelSpread: forecast.modelSpread,
        confidence: forecast.confidence,
      },
    },
    { upsert: true },
  );
}

/** Saves the current forecast for every tracked city. Returns the failures, so one bad city can't stop the rest. */
export async function savePredictions(): Promise<string[]> {
  const predictions = await predictionsCollection();
  await predictions.createIndexes([
    {
      key: { placeKey: 1, mode: 1, eventDate: 1, modelRunAt: 1, modelPair: 1, formulaVersion: 1 },
      unique: true,
    },
    { key: { placeKey: 1, eventAt: -1 } },
    { key: { eventAt: 1 } },
  ]);

  const failures: string[] = [];
  for (const city of TRACKED_CITIES) {
    // In sequence, so the second mode reuses the first one's cached responses.
    for (const mode of ["sunrise", "sunset"] as const) {
      try {
        await savePrediction(city, mode);
      } catch (error) {
        console.error(`Could not save the ${mode} prediction for ${city.key}`, error);
        failures.push(`prediction ${city.key} ${mode}`);
      }
    }
  }
  return failures;
}

export interface PastEvent {
  key: EventKey;
  eventAt: Date;
  /** From the last prediction made before the event. */
  predictedScore: number;
  predictionId: ObjectId;
}

/** Events with saved predictions that happened between `minAgeMs` and `maxAgeMs` ago. */
export async function pastEvents(minAgeMs: number, maxAgeMs: number): Promise<PastEvent[]> {
  const now = Date.now();
  return (await predictionsCollection())
    .aggregate<PastEvent>([
      { $match: { eventAt: { $gt: new Date(now - maxAgeMs), $lt: new Date(now - minAgeMs) } } },
      { $sort: { modelRunAt: 1, capturedAt: 1 } },
      {
        $group: {
          _id: { placeKey: "$placeKey", mode: "$mode", eventDate: "$eventDate" },
          eventAt: { $last: "$eventAt" },
          predictedScore: { $last: "$combinedScore" },
          predictionId: { $last: "$_id" },
        },
      },
      { $project: { _id: 0, key: "$_id", eventAt: 1, predictedScore: 1, predictionId: 1 } },
    ])
    .toArray();
}
