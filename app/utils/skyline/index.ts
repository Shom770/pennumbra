import "server-only";
import { unstable_cache } from "next/cache";
import { isPenn, type Place } from "../place";
import { buildScene } from "./area";
import baked from "./cities.json";
import { H, RAD, W } from "./engine";
import { CITIES } from "./landmarks";
import penn from "./penn.json";
import type { SkylineScene } from "./types";

const PENN = penn as unknown as SkylineScene;
const BAKED = baked as unknown as Record<string, SkylineScene>;

const within = ({ latitude, longitude }: Place, [lat, lon]: [number, number], metres: number) =>
  Math.hypot((latitude - lat) * 111_200, (longitude - lon) * 111_320 * Math.cos(latitude * RAD)) < metres;

const cachedScene = unstable_cache(
  (latitude: number, longitude: number) => buildScene({ latitude, longitude, name: "" }),
  ["skyline-v4"],
  { revalidate: 30 * 24 * 60 * 60 },
);

/**
 * One view per place, for sunrise and sunset alike: Penn and big cities have prepared ones, and the
 * rest are drawn on the first visit. Never throws: a map outage leaves plain ground.
 */
export async function getSkyline(place: Place): Promise<SkylineScene> {
  if (isPenn(place) || within(place, [39.9526, -75.1652], 8000)) return PENN;
  const city = CITIES.find(({ center, radius }) => within(place, center, radius));
  if (city && BAKED[city.name]) return BAKED[city.name];
  try {
    return await cachedScene(place.latitude, place.longitude);
  } catch (error) {
    console.error("Skyline unavailable", error);
    return { layers: [{ t: 1, d: `M0 ${H}V${H - 18}H${W}V${H}z` }] };
  }
}
