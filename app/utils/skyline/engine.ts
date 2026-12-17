import type { SkylineLayer, SkylineScene } from "./types";

// Pure geometry: buildings, landmarks and a camera in, SVG layers out. No requests.
// Ground positions are [east, north] metres from the scene's origin.

export const W = 1440, H = 400, RAD = Math.PI / 180;
/** Height of the horizon line above the bottom of the drawing. */
const HORIZON = H - 70;
/** Half the width of the page's buttons, which sit about 210 above the bottom on a laptop. */
const BUTTONS = 185;
const STEP = 2, BANDS = 6, MAX_DEPTH = 4500;

export type Point = [number, number];
/** A solid between two heights. `top` gives the ring at the upper height when the walls lean. */
export interface Part { ring: Point[]; top?: Point[]; z: [number, number] }
export interface Block { ring: Point[]; center: Point; area: number; base: number; height: number }
export interface Landmark { id: string; at: Point; parts: Part[]; height: number; weight: number; hero?: boolean }
/** Landmarks closer than `near` and plain buildings closer than `plain` are left out, so nothing looms. */
export interface Camera { at: Point; eye: number; bearing: number; focal: number; near: number; plain: number }

interface Face { poly: Array<[x: number, y: number]>; light: number; distance: number }
interface Drawn { landmark: Landmark; faces: Face[]; near: number; distance: number; top: Float32Array }

export const areaOf = (ring: Point[]) =>
  ring.reduce((sum, [e, n], i) => { const [e2, n2] = ring[(i + 1) % ring.length]; return sum + (e * n2 - e2 * n) / 2; }, 0);

function project(camera: Camera) {
  const sin = Math.sin(camera.bearing * RAD), cos = Math.cos(camera.bearing * RAD);
  return (east: number, north: number) => {
    const e = east - camera.at[0], n = north - camera.at[1];
    const forward = e * sin + n * cos, scale = camera.focal / forward;
    return { x: W / 2 + (e * cos - n * sin) * scale, forward, scale };
  };
}

/** Lowers `top` to the outline of a face, column by column. */
function cover(top: Float32Array, poly: Face["poly"], step: number) {
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], from = Math.min(a[0], b[0]), to = Math.max(a[0], b[0]);
    for (let c = Math.max(0, Math.floor(from / step)); c <= Math.min(top.length - 1, Math.floor(to / step)); c++) {
      const x = Math.max(from, Math.min(to, c * step));
      const y = to - from < 0.01 ? Math.min(a[1], b[1]) : a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
      if (y < top[c]) top[c] = y;
    }
  });
}

/** The sides of a landmark that face the camera, far to near. Walls that catch the sky are lighter. */
function drawLandmark(landmark: Landmark, camera: Camera, step: number): Drawn | null {
  const at = project(camera), faces: Face[] = [], bearing = camera.bearing * RAD;
  const distance = at(...landmark.at).forward;
  let near = Infinity;
  if (distance < camera.near) return null;
  for (const { ring, top = ring, z } of landmark.parts) {
    const bottom = z[0] === 0 ? -60 : z[0]; // carry walls down behind the foreground
    const point = ([e, n]: Point, height: number) => {
      const { x, forward, scale } = at(e + landmark.at[0], n + landmark.at[1]);
      near = Math.min(near, forward);
      return { xy: [x, HORIZON - (height - camera.eye) * scale] as [number, number], forward };
    };
    const low = ring.map((p) => point(p, bottom)), high = top.map((p) => point(p, z[1]));
    const add = (points: typeof low, light: number) => {
      const poly = points.map((p) => p.xy);
      if (Math.abs(areaOf(poly)) > 0.4) faces.push({ poly, light, distance: points.reduce((sum, p) => sum + p.forward, 0) / points.length });
    };
    const turn = areaOf(ring) > 0 ? 1 : -1;
    ring.forEach((p, i) => {
      const j = (i + 1) % ring.length, q = ring[j];
      const dx = (q[0] - p[0] + top[j][0] - top[i][0]) / 2, dy = (q[1] - p[1] + top[j][1] - top[i][1]) / 2, length = Math.hypot(dx, dy);
      if (length < 0.1) return;
      const nx = (turn * dy) / length, ny = (-turn * dx) / length;
      if (nx * Math.sin(bearing) + ny * Math.cos(bearing) > 0.12) return; // faces the sun, so we can't see it
      const across = nx * Math.cos(bearing) - ny * Math.sin(bearing);
      add([low[i], low[j], high[j], high[i]], Math.min(1, Math.abs(across)) * (across > 0 ? 1 : 0.55));
    });
    if (z[1] < camera.eye) add(high, 0.5); // roofs show only from above
  }
  if (near < 15 || !faces.length) return null;
  faces.sort((a, b) => b.distance - a.distance);
  const outline = new Float32Array(W / step).fill(H);
  for (const face of faces) cover(outline, face.poly, step);
  return { landmark, faces, near, distance, top: outline };
}

interface Mass { from: number; to: number; y: number; distance: number }
function drawBlocks(blocks: Block[], camera: Camera): Mass[] {
  const at = project(camera), out: Mass[] = [];
  for (const { ring, center, height } of blocks) {
    const middle = at(...center).forward;
    if (middle < camera.plain || middle > MAX_DEPTH) continue;
    let from = Infinity, to = -Infinity, near = Infinity, scale = 0;
    for (const [e, n] of ring) {
      const p = at(e, n);
      from = Math.min(from, p.x); to = Math.max(to, p.x);
      if (p.forward < near) { near = p.forward; scale = p.scale; }
    }
    if (near > 25 && to > 0 && from < W) out.push({ from, to, y: HORIZON - (height - camera.eye) * scale, distance: middle });
  }
  return out;
}

function fill(top: Float32Array, { from, to, y }: Mass, step: number) {
  for (let c = Math.max(0, Math.round(from / step)), end = Math.min(top.length - 1, Math.round(to / step) - 1); c <= end; c++) if (y < top[c]) top[c] = y;
}

/** How good a view is: landmarks in the open, the sun's glow clear, nothing looming in front or over the text. */
export function rate(blocks: Block[], landmarks: Landmark[], camera: Camera): number {
  const step = 6, drawn = landmarks.flatMap((l) => drawLandmark(l, camera, step) ?? []).sort((a, b) => a.distance - b.distance);
  const masses = drawBlocks(blocks, camera).sort((a, b) => a.distance - b.distance), front = new Float32Array(W / step).fill(H);
  let next = 0, score = 0, loom = 0;
  const gains: number[] = [];
  for (const item of drawn) {
    while (next < masses.length && masses[next].distance < item.distance) fill(front, masses[next++], step);
    let seen = 0, total = 0, peak = H, peakSeen = H, left = W, right = 0;
    item.top.forEach((y, c) => {
      if (y >= HORIZON) return;
      total += HORIZON - y; seen += Math.max(0, Math.min(HORIZON, front[c]) - y);
      peak = Math.min(peak, y); left = Math.min(left, c * step); right = Math.max(right, c * step);
      if (y < front[c]) peakSeen = Math.min(peakSeen, y);
    });
    item.top.forEach((y, c) => { if (y < front[c]) front[c] = y; });
    if (item.distance < 450) score -= 2;
    if (!total || peak < 22 || peakSeen > peak + 2 || left < 24 || right > W - 30) continue;
    const middle = Math.abs((left + right) / 2 - W / 2), rise = Math.min(1, (HORIZON - peak) / 190);
    // Phones show only the middle third or so.
    gains.push(item.landmark.weight * (seen / total) * rise * (middle < 300 ? 1.3 : 1) * (middle < 70 && right - left > 60 ? 0.6 : 1) * Math.min(1, 180 / (right - left)) * (left < W / 2 + BUTTONS && right > W / 2 - BUTTONS && peak < H - 205 ? 0.15 : 1));
  }
  while (next < masses.length) fill(front, masses[next++], step);
  gains.sort((a, b) => b - a).forEach((gain, i) => { score += gain * 0.86 ** i; });
  for (const mass of masses) if (mass.distance < 900 && mass.y < H - 110) loom += (Math.min(W, mass.to) - Math.max(0, mass.from)) / W;
  let sun = 0;
  front.forEach((y, c) => {
    const off = Math.abs(c * step - W / 2);
    if (y < H - (off < BUTTONS ? 205 : off < 430 ? 300 : 385)) score -= 0.15;
    if (off < 60) sun += Math.min(1, Math.max(0, (y - (H - 190)) / 100)) / (120 / step);
  });
  return score + 2 * sun - 5 * loom;
}

function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const a = points[0], b = points[points.length - 1], length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let worst = 0, index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const off = Math.abs((points[i][0] - a[0]) * (b[1] - a[1]) - (points[i][1] - a[1]) * (b[0] - a[0])) / length;
    if (off > worst) { worst = off; index = i; }
  }
  return worst > tolerance ? [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)] : [a, b];
}

const half = (value: number) => Math.round(value * 2) / 2;

function massPath(top: Float32Array): string {
  let d = "", open = false, last = H;
  for (let c = 0; c <= top.length; c++) {
    const y = c < top.length ? Math.min(H, Math.round(top[c])) : H;
    if (y === last || (y < H && last < H && Math.abs(y - last) < 2)) continue;
    if (!open && y < H) { d += `M${c * STEP} ${H}V${y}`; open = true; }
    else if (open && y >= H) { d += `H${c * STEP}V${H}z`; open = false; }
    else d += `H${c * STEP}V${y}`;
    last = y;
  }
  return d;
}

function rimPath(top: Float32Array): string {
  let rim = "", run: Point[] = [];
  const flush = () => { if (run.length > 1) rim += `M${simplify(run, 0.5).map((p) => p.join(" ")).join("L")}`; run = []; };
  top.forEach((y, c) => { if (y >= H - 20) flush(); else run.push([c * STEP, Math.round(y * 10) / 10]); });
  flush();
  return rim;
}

/** Draws the view. Plain buildings are flat shapes in bands of distance; landmarks get walls and a lit edge. */
export function draw(blocks: Block[], landmarks: Landmark[], camera: Camera, slopes: number[], field: number): SkylineScene {
  const masses = drawBlocks(blocks, camera), drawn = landmarks.flatMap((l) => drawLandmark(l, camera, STEP) ?? []);
  const closest = Math.max(120, Math.min(MAX_DEPTH / 2, ...masses.map((m) => m.distance)));
  const nearness = (distance: number) =>
    Math.max(0, Math.min(1, 1 - Math.log(Math.max(1, distance / closest)) / Math.log((MAX_DEPTH * 1.3) / closest)));
  // Cut the mass at each landmark, so what's in front of it is in front of it.
  const cuts = [...drawn.map((l) => l.distance), ...Array.from({ length: BANDS - 1 }, (_, i) => closest * (MAX_DEPTH / closest) ** (1 - (i + 1) / BANDS)), -Infinity].sort((a, b) => b - a);
  const items: Array<{ distance: number; top: Float32Array; layer: SkylineLayer }> = [];
  let upper = Infinity;
  for (const cut of cuts) {
    const band = masses.filter((m) => m.distance <= upper && m.distance > cut);
    if (band.length) {
      const top = new Float32Array(W / STEP).fill(H), distance = (Math.min(upper, MAX_DEPTH) + Math.max(cut, closest)) / 2;
      for (const mass of band) fill(top, mass, STEP);
      const d = massPath(top);
      if (d) items.push({ distance, top, layer: { t: +nearness(distance).toFixed(2), d } });
    }
    upper = cut;
  }
  for (const { landmark, faces, distance, top } of drawn) {
    items.push({
      distance, top,
      layer: {
        t: +nearness(distance).toFixed(2), id: landmark.id, hero: landmark.hero, rim: rimPath(top),
        faces: faces.map(({ poly, light }) => [`M${poly.map(([x, y]) => `${half(x)} ${half(Math.min(y, H + 10))}`).join("L")}z`, +light.toFixed(1)]),
      },
    });
  }
  items.sort((a, b) => a.distance - b.distance);
  const front = new Float32Array(W / STEP).fill(H), layers: SkylineLayer[] = [];
  for (const { top, layer } of items) {
    let seen = 0;
    top.forEach((y, c) => { if (y < front[c]) { seen += front[c] - y; front[c] = y; } });
    if (seen > 12) layers.push(layer); // skip what's hidden
  }
  layers.reverse();
  // A strip of solid ground, so water and parks don't leave a hole.
  layers.unshift({ t: 0.12, d: `M0 ${H}V${HORIZON}H${W}V${H}z` });
  const perRadian = Math.min(camera.focal, 110 / Math.max(1e-6, ...slopes));
  const ridge = slopes.map((slope, i) => {
    const x = W / 2 + Math.tan((i / (slopes.length - 1) - 0.5) * field * RAD) * camera.focal;
    return `L${Math.round(x)} ${Math.round(HORIZON - slope * perRadian)}`;
  });
  return { layers, ridge: Math.max(...slopes) > 0.0005 ? `M-9999 ${H}V${HORIZON}${ridge.join("")}L9999 ${HORIZON}V${H}z` : undefined };
}
