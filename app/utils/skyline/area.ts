import "server-only";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { inflateSync } from "node:zlib";
import { unstable_cache } from "next/cache";
import type { Place } from "../place";
import type { SkylineLayer, SkylineScene } from "./types";

// The automatic skyline for places without prepared landmarks: OpenStreetMap buildings from
// OpenFreeMap's zoom-14 tiles, over the real horizon from public elevation tiles. The place is
// drawn side-on, at one scale, from far off in the direction opposite the sun.

const W = 1440, H = 400, GROUND = 18, ZOOM = 14, RAD = Math.PI / 180, TIMEOUT_MS = 4_000;
const MONTH = 30 * 24 * 60 * 60;
type Point = [number, number];
interface Building { east: number; north: number; ring: Point[]; height: number }

const tileY = (latitude: number) => (1 - Math.asinh(Math.tan(latitude * RAD)) / Math.PI) / 2;

async function load(url: string, revalidate = MONTH): Promise<Response | null> {
  const response = await fetch(url, { next: { revalidate }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 404 || response.status === 204) return null;
  if (!response.ok) throw new Error(`Map data request failed (${response.status})`);
  return response;
}

/** Buildings within at least half a tile of the place, in metres east and north of it. */
async function loadBuildings({ latitude, longitude }: Place) {
  const index = await load("https://tiles.openfreemap.org/planet", 24 * 60 * 60);
  const template = ((await index!.json()) as { tiles: string[] }).tiles[0];
  const n = 2 ** ZOOM, fx = ((longitude + 180) / 360) * n, fy = tileY(latitude) * n;
  const metres = (40_075_016.686 * Math.cos(latitude * RAD)) / n;
  const x0 = Math.round(fx) - 1, y0 = Math.round(fy) - 1;
  const buildings: Building[] = [], seen = new Set<string>();
  await Promise.all([0, 1, 2, 3].map(async (i) => {
    const x = x0 + (i & 1), y = y0 + (i >> 1);
    if (y < 0 || y >= n) return;
    const tile = await load(template.replace("{z}", String(ZOOM)).replace("{x}", String((x + n) % n)).replace("{y}", String(y)));
    if (!tile) return;
    const layer = new VectorTile(new PbfReader(new Uint8Array(await tile.arrayBuffer()))).layers.building;
    for (let k = 0; k < (layer?.length ?? 0); k++) {
      const feature = layer.feature(k), tags = feature.properties;
      if (tags.hide_3d) continue; // its parts are mapped separately
      for (const points of feature.loadGeometry()) {
        const ring = points.map((p): Point => [(x - fx + p.x / layer.extent) * metres, (fy - y - p.y / layer.extent) * metres]);
        let area = 0, east = 0, north = 0;
        ring.forEach(([e, m], j) => { const [e2, m2] = ring[(j + 1) % ring.length]; area += (e * m2 - e2 * m) / 2; east += e / ring.length; north += m / ring.length; });
        area = Math.abs(area);
        const key = `${Math.round(east / 2)},${Math.round(north / 2)},${tags.render_height}`;
        if (area < 12 || seen.has(key)) continue; // neighbouring tiles overlap slightly
        seen.add(key);
        // The tiles say 5 when a building has no height or floor count, so size it from its footprint.
        const tagged = Number(tags.render_height);
        buildings.push({ east, north, ring, height: tagged && tagged !== 5 ? tagged : area < 160 ? 5 : area < 700 ? 6.5 : 8 });
      }
    }
  }));
  return { buildings, reach: metres / 2 };
}

/** Elevation lookup for an 8-bit, non-interlaced Terrarium PNG. */
function readElevation(file: Buffer) {
  let offset = 8, size = 0, channels = 3;
  const data: Buffer[] = [];
  while (offset < file.length) {
    const length = file.readUInt32BE(offset), type = file.toString("latin1", offset + 4, offset + 8);
    const body = file.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") { size = body.readUInt32BE(0); channels = body[9] === 6 ? 4 : 3; }
    if (type === "IDAT") data.push(body);
    offset += length + 12;
  }
  const raw = inflateSync(Buffer.concat(data)), stride = size * channels, out = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0, b = y ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? out[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      out[y * stride + x] = raw[y * (stride + 1) + 1 + x] + guess;
    }
  }
  return (x: number, y: number) => { const i = y * stride + x * channels; return out[i] * 256 + out[i + 1] + out[i + 2] / 256 - 32768; };
}

const FIELD = 60; // degrees of horizon across the drawing
/** How steeply the land rises above eye level in each direction, out to 110 km. */
async function loadHorizon({ latitude, longitude }: Place, bearing: number): Promise<number[]> {
  const n = 2 ** 9;
  const at = (distance: number, direction: number): Point => {
    const lat = latitude + (distance * Math.cos(direction)) / 111_320;
    const lon = longitude + (distance * Math.sin(direction)) / (111_320 * Math.cos(latitude * RAD));
    return [(((lon + 180) / 360) * n + n) % n, Math.max(0, Math.min(n - 0.001, tileY(Math.max(-85, Math.min(85, lat))) * n))];
  };
  const rays = Array.from({ length: 121 }, (_, i) => {
    const ray: Array<[number, Point]> = [];
    for (let d = 1500; d < 110_000; d *= 1.035) ray.push([d, at(d, (bearing + (i / 120 - 0.5) * FIELD) * RAD)]);
    return ray;
  });
  const keyOf = ([x, y]: Point) => `${Math.floor(x)}/${Math.floor(y)}`;
  const tiles = new Map<string, ReturnType<typeof readElevation>>();
  const keys = new Set([keyOf(at(0, 0)), ...rays.flat().map(([, p]) => keyOf(p))]);
  await Promise.all([...keys].map(async (key) => {
    const tile = await load(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/${key}.png`);
    if (tile) tiles.set(key, readElevation(Buffer.from(await tile.arrayBuffer())));
  }));
  const elevation = (p: Point) => {
    const tile = tiles.get(keyOf(p));
    if (!tile) return 0;
    const u = Math.max(0, Math.min(254.99, (p[0] % 1) * 256 - 0.5)), v = Math.max(0, Math.min(254.99, (p[1] % 1) * 256 - 0.5));
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    return Math.max(0, (tile(i, j) * (1 - a) + tile(i + 1, j) * a) * (1 - b) + (tile(i, j + 1) * (1 - a) + tile(i + 1, j + 1) * a) * b);
  };
  const eye = elevation(at(0, 0)) + 25;
  // The last term is the Earth's curve, eased by refraction.
  return rays.map((ray) => Math.max(0, ...ray.map(([d, p]) => (elevation(p) - eye - (d * d) / 14.87e6) / d)));
}

function drawArea(buildings: Building[], reach: number, slopes: number[], bearing: number): SkylineScene {
  const sin = Math.sin(bearing * RAD), cos = Math.cos(bearing * RAD);
  const near = buildings.filter(({ east, north }) => Math.abs(east * cos - north * sin) < reach && Math.abs(east * sin + north * cos) < reach);
  const heights = near.map((b) => b.height).sort((a, b) => a - b);
  const city = near.length >= 40 && heights[Math.floor(heights.length * 0.98)] > 22;
  // Low towns: a narrower slice, with heights stretched up to 2.5 times so they read as buildings.
  const half = Math.min(reach, city ? 800 : 420), depth = Math.min(reach, city ? 900 : 600), scale = W / 2 / half;
  const tallest = Math.max(1, ...near.filter((b) => Math.abs(b.east * cos - b.north * sin) < half).map((b) => b.height));
  const rise = scale * Math.min(city ? 1.25 : 2.5, 150 / (tallest * scale)), lift = city ? 50 : 34;
  const BANDS = 5, STEP = 2, columns = W / STEP, base = H - GROUND;
  const layers: SkylineLayer[] = [];
  for (let band = 0; band < BANDS; band++) {
    const far = depth - (band * 2 * depth) / BANDS, close = far - (2 * depth) / BANDS;
    const ground = Math.round(base - lift * (1 - band / (BANDS - 1))), tops = new Array<number>(columns).fill(ground);
    for (const { east, north, ring, height } of near) {
      const along = east * sin + north * cos;
      if (along > far || along <= close) continue;
      const xs = ring.map(([e, n]) => (e * cos - n * sin) * scale + W / 2), top = Math.round(ground - height * rise);
      for (let c = Math.max(0, Math.round(Math.min(...xs) / STEP)); c < Math.min(columns, Math.round(Math.max(...xs) / STEP)); c++) tops[c] = Math.min(tops[c], top);
    }
    let d = `M0 ${H}V${tops[0]}`;
    tops.forEach((top, c) => { if (c && top !== tops[c - 1]) d += `H${c * STEP}V${top}`; });
    layers.push({ t: 0.2 + (0.8 * band) / (BANDS - 1), d: `${d}H${W}V${H}z` });
  }
  const perRadian = Math.min((W / (FIELD * RAD)) * (city ? 1 : 2.5), 110 / Math.max(1e-6, ...slopes));
  const horizon = base - lift;
  // Open water has no horizon to draw.
  const land = near.length > 0 || Math.max(...slopes) > 0.0005;
  return {
    ridge: land ? `M0 ${H}${slopes.map((s, i) => `L${i * 12} ${Math.round(horizon - s * perRadian)}`).join("")}V${H}z` : undefined,
    // With next to nothing built there, the land (or sea) is the skyline.
    layers: near.length ? layers : [{ t: 1, d: `M0 ${H}V${base}H${W}V${H}z` }],
  };
}

const cachedScene = unstable_cache(
  async (latitude: number, longitude: number, bearing: number) => {
    const place = { latitude, longitude, name: "" };
    const [{ buildings, reach }, slopes] = await Promise.all([loadBuildings(place), loadHorizon(place, bearing)]);
    return drawArea(buildings, reach, slopes, bearing);
  },
  ["skyline-v2"],
  { revalidate: MONTH },
);

/** Never throws: a map outage leaves plain ground instead of breaking the forecast. */
export async function areaScene({ latitude, longitude }: Place, bearing: number): Promise<SkylineScene> {
  try {
    return await cachedScene(latitude, longitude, Math.round(bearing / 2) * 2);
  } catch (error) {
    console.error("Skyline unavailable", error);
    return { layers: [{ t: 1, d: `M0 ${H}V${H - GROUND}H${W}V${H}z` }] };
  }
}
