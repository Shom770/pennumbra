import "server-only";
import { inflateSync } from "node:zlib";
import { loadMap, loadTiles, tilePosition } from "../mapTiles";
import type { Place } from "../place";
import { areaOf, draw, H, RAD, rate, W, type Block, type Camera, type Landmark, type Part, type Point } from "./engine";
import { SHAPES } from "./landmarks";
import type { SkylineScene } from "./types";

// Draws the skyline of any place: OpenStreetMap buildings over the real horizon from public
// elevation tiles, seen from whichever nearby spot and direction shows the most.

const ZOOM = 14, REACH = 2600;

/** Buildings around the place, in metres east and north of it. */
async function loadBlocks({ latitude, longitude }: Place): Promise<Block[]> {
  const { x: fx, y: fy, metres } = tilePosition(latitude, longitude, ZOOM);
  const blocks: Block[] = [], seen = new Set<string>();
  for (const { x, y, layer } of await loadTiles(latitude, longitude, ZOOM, REACH, "building")) {
    for (let k = 0; k < layer.length; k++) {
      const feature = layer.feature(k), tags = feature.properties;
      if (tags.hide_3d) continue; // its parts are mapped separately
      for (const points of feature.loadGeometry()) {
        const ring = points.slice(0, -1).map((p): Point => [(x - fx + p.x / layer.extent) * metres, (fy - y - p.y / layer.extent) * metres]);
        const area = -areaOf(ring); // courtyards wind the other way
        if (area < 6) continue;
        const center: Point = [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length];
        const key = `${Math.round(center[0] / 2)},${Math.round(center[1] / 2)},${tags.render_height}`;
        if (seen.has(key)) continue; // neighbouring tiles overlap slightly
        seen.add(key);
        // The tiles say 5 when a building has no height or floor count, so size it from its footprint.
        const tagged = Number(tags.render_height);
        const height = tagged && tagged !== 5 ? tagged : area < 160 ? 5 : area < 700 ? 6.5 : 8;
        blocks.push({ ring, center, area, base: Number(tags.render_min_height) || 0, height });
      }
    }
  }
  return blocks;
}

function inside(ring: Point[], [e, n]: Point): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    if (ring[i][1] > n !== ring[j][1] > n && e < ((ring[j][0] - ring[i][0]) * (n - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) odd = !odd;
  return odd;
}
const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Below this, in metres, a place is a town: seen from just above the rooftops. */
const CITY_HEIGHT = 45;
/** Towns are drawn taller than life, or they would be a flat line. */
const stretch = (tallest: number) => (tallest < CITY_HEIGHT ? Math.max(1, Math.min(2.2, 50 / tallest)) : 1);
const HOUSE_HEIGHT = 20;

/** A pitched roof on a house's bounding box. The map has no roof shapes, and houses aren't flat-topped boxes. */
function house({ ring, height }: Block, at: Point): Part[] {
  let longest = 0, ux = 1, uy = 0;
  ring.forEach(([e, n], i) => {
    const [e2, n2] = ring[(i + 1) % ring.length], length = Math.hypot(e2 - e, n2 - n);
    if (length > longest) { longest = length; ux = (e2 - e) / length; uy = (n2 - n) / length; }
  });
  const along = ring.map(([e, n]) => (e - at[0]) * ux + (n - at[1]) * uy), across = ring.map(([e, n]) => (n - at[1]) * ux - (e - at[0]) * uy);
  const [a0, a1, c0, c1] = [Math.min(...along), Math.max(...along), Math.min(...across), Math.max(...across)];
  const point = (a: number, c: number): Point => [a * ux - c * uy, a * uy + c * ux], middle = (c0 + c1) / 2;
  const walls = [point(a0, c0), point(a1, c0), point(a1, c1), point(a0, c1)];
  return [
    { ring: walls, z: [0, height * 0.6] },
    { ring: walls, top: [point(a0, middle), point(a1, middle), point(a1, middle), point(a0, middle)], z: [height * 0.6, height * 1.2] },
  ];
}

/** Splits the buildings that shape the skyline from the rest, gathering each tower's separately mapped pieces. */
function findLandmarks(blocks: Block[], place: Place, town: boolean): { landmarks: Landmark[]; rest: Block[] } {
  const landmarks: Landmark[] = [], used = new Set<Block>();
  const gather = (id: string, at: Point, pieces: Block[], weight: number, hero?: boolean) => {
    pieces.forEach((b) => used.add(b));
    // Something mapped without what holds it up would float.
    if (!pieces.some((b) => b.base < 4)) return;
    landmarks.push({
      id, at, weight, hero, height: Math.max(...pieces.map((b) => b.height)),
      parts: pieces.flatMap((b) => town && b.area < 350 && b.height < HOUSE_HEIGHT
        ? house(b, at) : [{ ring: b.ring.map(([e, n]): Point => [e - at[0], n - at[1]]), z: [b.base, b.height] }]),
    });
  };
  const heights = blocks.map((b) => b.height).sort((a, b) => b - a), tallest = heights[0], ordinary = heights[Math.floor(heights.length * 0.1)];
  for (const [index, { at: [lat, lon], clear, parts, weight, hero }] of SHAPES.entries()) {
    const at: Point = [(lon - place.longitude) * 111_320 * Math.cos(place.latitude * RAD), (lat - place.latitude) * 111_200];
    if (Math.hypot(...at) > 5000) continue;
    const pieces = blocks.filter((b) => !used.has(b) && apart(b.center, at) < clear);
    if (!parts) { if (pieces.length) gather(`s${index}`, at, pieces, weight, hero); continue; }
    pieces.forEach((b) => used.add(b));
    landmarks.push({ id: `s${index}`, at, parts, height: Math.max(...parts.map((p) => p.z[1])), weight, hero });
  }
  const sorted = blocks.filter((b) => !used.has(b)).sort((a, b) => b.height - a.height || Math.hypot(...a.center) - Math.hypot(...b.center));
  const least = town ? 8 : Math.max(10, ordinary * 1.2, tallest * 0.22);
  let found = 0;
  for (const block of sorted) {
    if (block.height < least || found >= (town ? 150 : 26)) break;
    if (used.has(block) || (town && Math.hypot(...block.center) > 900)) continue;
    const reach = Math.max(town ? 4 : 14, Math.sqrt(block.area) * (town ? 0.4 : 0.8));
    const near = sorted.filter((b) => !used.has(b) && apart(b.center, block.center) < 70);
    const foot = near.filter((b) => b.base === 0 && b.area < 12_000 && inside(b.ring, block.center)).sort((a, b) => b.area - a.area)[0];
    const pieces = near.filter((b) => b === block || (foot && (b === foot || inside(foot.ring, b.center))) || apart(b.center, block.center) < reach);
    // Towers made of many pieces are the ones people recognise.
    gather(`m${found++}`, block.center, pieces, 2.2 * (block.height / tallest) ** 1.5 * (pieces.length > 4 ? 1.5 : 1));
  }
  return { landmarks, rest: blocks.filter((b) => !used.has(b) && b.base < 8) };
}

/** Tries spots all around the place and keeps the one that shows the most. */
function findCamera(blocks: Block[], landmarks: Landmark[], town: boolean): Camera {
  const tallest = Math.max(12, ...landmarks.map((l) => l.height)), high = !town, near = high ? 200 : 240, plain = high ? 200 : 800;
  const eye = high ? Math.min(45, tallest * 0.4) : 10;
  const big = blocks.filter((b) => b.height >= eye * 0.5), options: Array<{ camera: Camera; score: number }> = [];
  for (let bearing = 0; bearing < 360; bearing += 15) {
    const sin = Math.sin(bearing * RAD), cos = Math.cos(bearing * RAD);
    for (const back of high ? [500, 800, 1200, 1700, 2300] : [450, 600, 800]) for (const side of [-0.36, -0.18, 0, 0.18, 0.36]) {
      const at: Point = [-back * sin + back * side * cos, -back * cos - back * side * sin];
      for (const focal of high ? [650, 900, 1250, 1750, 2400] : [950, 1250, 1600]) {
        const camera = { at, eye, bearing, focal, near, plain };
        options.push({ camera, score: rate([], landmarks, camera) });
      }
    }
  }
  // Landmarks alone are quick to check; only the best spots are checked against every building.
  options.sort((a, b) => b.score - a.score);
  const clear = options.filter(({ camera: { at } }) => !big.some((b) => b.height > eye - 2 && apart(b.center, at) < 150 && (inside(b.ring, at) || (!high && apart(b.center, at) < 25))));
  let best = (clear[0] ?? options[0]).camera, top = -Infinity;
  for (const { camera } of clear.slice(0, 70)) {
    const score = rate(big, landmarks, camera);
    if (score > top) { top = score; best = camera; }
  }
  return best;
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
    const { x, y } = tilePosition(Math.max(-85, Math.min(85, lat)), lon, 9);
    return [(x + n) % n, Math.max(0, Math.min(n - 0.001, y))];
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
    const tile = await loadMap(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/${key}.png`);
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

export async function buildScene(place: Place): Promise<SkylineScene> {
  const blocks = await loadBlocks(place);
  if (!blocks.length) {
    // Nothing built there: the land (or sea) is the skyline.
    const slopes = await loadHorizon(place, 270), base = H - 18, scale = Math.min(W / (FIELD * RAD), 110 / Math.max(1e-6, ...slopes));
    const ridge = `M0 ${H}${slopes.map((s, i) => `L${i * 12} ${Math.round(base - 20 - s * scale)}`).join("")}V${H}z`;
    return { ridge: Math.max(...slopes) > 0.0005 ? ridge : undefined, layers: [{ t: 1, d: `M0 ${H}V${base}H${W}V${H}z` }] };
  }
  const tallest = blocks.reduce((most, b) => Math.max(most, b.height), 0), town = tallest < CITY_HEIGHT, tall = stretch(tallest);
  const { landmarks, rest } = findLandmarks(blocks.map((b) => ({ ...b, base: b.base * tall, height: b.height * tall })), place, town), camera = findCamera(rest, landmarks, town);
  return draw(rest, landmarks, camera, await loadHorizon(place, camera.bearing), FIELD);
}
