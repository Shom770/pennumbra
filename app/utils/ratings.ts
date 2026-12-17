import "server-only";

import { MongoServerError, type ObjectId } from "mongodb";
import { getDb } from "./mongodb";
import { predictionsCollection, type EventKey, type PredictionDocument } from "./predictions";

export const RATINGS = ["dull", "nice", "wow", "missed"] as const;
export type Rating = (typeof RATINGS)[number];

interface RatingDocument extends EventKey {
  rating: Rating;
  /** Random browser ID from a cookie; says nothing about who it is. */
  raterId: string;
  /** The last prediction made before the event. */
  predictionId: ObjectId;
  createdAt: Date;
}

const MINUTE = 60_000;
/** Color often peaks after the sun is down, so don't ask too early. */
const ASK_AFTER_MS = 15 * MINUTE;
/** Long enough to ask about last night's sunset the next morning. */
const ASK_UNTIL_MS = 16 * 60 * MINUTE;

async function ratingsCollection() {
  return (await getDb()).collection<RatingDocument>("ratings");
}

/** Final predictions for events that just happened here, newest event first. */
async function recentEvents(placeKey: string): Promise<PredictionDocument[]> {
  const now = Date.now();
  const predictions = await (await predictionsCollection())
    .find({ placeKey, eventAt: { $gt: new Date(now - ASK_UNTIL_MS), $lt: new Date(now - ASK_AFTER_MS) } })
    .sort({ modelRunAt: -1, capturedAt: -1 })
    .toArray();
  const final = new Map<string, PredictionDocument>();
  for (const prediction of predictions) {
    const id = `${prediction.mode} ${prediction.eventDate}`;
    if (!final.has(id)) final.set(id, prediction);
  }
  return [...final.values()].sort((a, b) => b.eventAt.getTime() - a.eventAt.getTime());
}

/** The latest event here that this browser hasn't rated yet. */
export async function nextEventToRate(placeKey: string, raterId?: string): Promise<PredictionDocument | null> {
  const events = await recentEvents(placeKey);
  if (!events.length || !raterId) return events[0] ?? null;
  const rated = await (await ratingsCollection())
    .find({ raterId, placeKey, eventDate: { $in: events.map((event) => event.eventDate) } })
    .toArray();
  return (
    events.find(
      (event) => !rated.some((item) => item.mode === event.mode && item.eventDate === event.eventDate),
    ) ?? null
  );
}

/** Stores one rating per browser and event. Returns the score we had predicted, or null if the event can't be rated. */
export async function saveRating(key: EventKey, rating: Rating, raterId: string): Promise<number | null> {
  const event = (await recentEvents(key.placeKey)).find(
    (item) => item.mode === key.mode && item.eventDate === key.eventDate,
  );
  if (!event) return null;

  const ratings = await ratingsCollection();
  await ratings.createIndex({ placeKey: 1, mode: 1, eventDate: 1, raterId: 1 }, { unique: true });
  try {
    await ratings.insertOne({
      placeKey: event.placeKey,
      mode: event.mode,
      eventDate: event.eventDate,
      rating,
      raterId,
      predictionId: event._id,
      createdAt: new Date(),
    } as RatingDocument & { _id: ObjectId });
  } catch (error) {
    // Already rated: the first answer stands, since they've now seen the score.
    if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
  }
  return event.combinedScore;
}
