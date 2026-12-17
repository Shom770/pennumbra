import "server-only";

import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

// OpenStreetMap data from OpenFreeMap's free vector tiles.

const MONTH = 30 * 24 * 60 * 60;
const TIMEOUT_MS = 6_000;

/** Returns null for areas with no data. */
export async function loadMap(url: string, revalidate = MONTH): Promise<Response | null> {
  const request = () => fetch(url, { next: { revalidate }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  // A view needs dozens of tiles, so one dropped connection shouldn't lose it.
  const response = await request().catch(request);
  if (response.status === 404 || response.status === 204) return null;
  if (!response.ok) throw new Error(`Map data request failed (${response.status})`);
  return response;
}

/** Fractional tile position of a point, and the width of a tile in metres there. */
export function tilePosition(latitude: number, longitude: number, zoom: number) {
  const n = 2 ** zoom, radians = (latitude * Math.PI) / 180;
  return {
    n,
    x: ((longitude + 180) / 360) * n,
    y: ((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2) * n,
    metres: (40_075_016.686 * Math.cos(radians)) / n,
  };
}

export interface MapTile { x: number; y: number; layer: VectorTile["layers"][string] }

/** One layer of every tile within `reach` metres of a point. */
export async function loadTiles(latitude: number, longitude: number, zoom: number, reach: number, name: string): Promise<MapTile[]> {
  const index = await loadMap("https://tiles.openfreemap.org/planet", 24 * 60 * 60);
  const template = ((await index!.json()) as { tiles: string[] }).tiles[0];
  const { n, x, y, metres } = tilePosition(latitude, longitude, zoom), span = reach / metres;
  const keys: Array<[number, number]> = [];
  for (let i = Math.floor(x - span); i <= Math.floor(x + span); i++)
    for (let j = Math.max(0, Math.floor(y - span)); j <= Math.min(n - 1, Math.floor(y + span)); j++) keys.push([i, j]);
  const tiles = await Promise.all(keys.map(async ([i, j]) => {
    const tile = await loadMap(template.replace("{z}", String(zoom)).replace("{x}", String((i + n) % n)).replace("{y}", String(j)));
    const layer = tile && new VectorTile(new PbfReader(new Uint8Array(await tile.arrayBuffer()))).layers[name];
    return layer ? [{ x: i, y: j, layer }] : [];
  }));
  return tiles.flat();
}
