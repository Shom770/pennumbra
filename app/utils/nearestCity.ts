import "server-only";

import { unstable_cache } from "next/cache";
import { loadTiles, tilePosition } from "./mapTiles";
import { placeFromQuery, type Place } from "./place";

const ZOOM = 10, REACH = 25_000;

/** Bigger cities win over suburbs that are only a little closer. */
function pull(kind: unknown, rank: number): number {
  if (kind === "village") return 0.4;
  if (kind === "town") return 0.7;
  return rank <= 2 ? 3 : rank <= 4 ? 2.5 : rank <= 6 ? 1.8 : rank <= 8 ? 1.4 : 1;
}

const findCity = unstable_cache(
  async (latitude: number, longitude: number): Promise<string | null> => {
    const { x, y, metres } = tilePosition(latitude, longitude, ZOOM);
    let best: string | null = null, lowest = Infinity;
    for (const tile of await loadTiles(latitude, longitude, ZOOM, REACH, "place")) {
      for (let i = 0; i < tile.layer.length; i++) {
        const feature = tile.layer.feature(i), tags = feature.properties, name = tags["name:en"] ?? tags.name_en ?? tags.name;
        if (!name || !["city", "town", "village"].includes(String(tags.class))) continue;
        const [[point]] = feature.loadGeometry();
        const away = Math.hypot(tile.x + point.x / tile.layer.extent - x, tile.y + point.y / tile.layer.extent - y) * metres;
        const score = (away + 1500) / pull(tags.class, Number(tags.rank) || 99);
        if (away < REACH && score < lowest) { lowest = score; best = String(name); }
      }
    }
    return best;
  },
  ["nearest-city-v1"],
  { revalidate: 30 * 24 * 60 * 60 },
);

/** The place in a page URL. One without a name, like a device location, is called after its nearest city. */
export async function resolvePlace(query: Parameters<typeof placeFromQuery>[0]): Promise<Place> {
  const place = placeFromQuery(query);
  if (!place.unnamed) return place;
  try {
    return { ...place, name: (await findCity(place.latitude, place.longitude)) ?? place.name };
  } catch (error) {
    console.error("Could not name the location", error);
    return place;
  }
}
