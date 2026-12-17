import { handleSchedule } from "@vercel/schedules";
import { saveSkyScores } from "../../../utils/cameras";
import { saveObservations } from "../../../utils/observations";
import { savePredictions } from "../../../utils/predictions";

export const maxDuration = 300;

/**
 * Runs hourly (see vercel.json). Only Vercel's scheduler can call it: the
 * schedule trigger keeps the route off the public internet. Repeated runs are
 * harmless, because every write is keyed by event.
 */
export const POST = handleSchedule(async () => {
  const failures = [
    ...(await savePredictions()),
    ...(await saveObservations()),
    ...(await saveSkyScores()),
  ];
  // Everything that could be saved has been. Throwing marks the run as failed in
  // Vercel's history, and the next hourly run picks up whatever is missing.
  if (failures.length) throw new Error(`Snapshot incomplete: ${failures.join("; ")}`);
});
