import type { Part, Point } from "./engine";

// Landmarks worth looking for. Those with parts are only plain blocks on the map, so they are shaped
// here from their published dimensions and judged by eye. Everything else is drawn from the map.

export interface Shape {
  name: string;
  at: [latitude: number, longitude: number];
  /** Map buildings centred within this many metres are replaced. */
  clear: number;
  weight: number;
  hero?: boolean;
  /** Leave out to use the pieces on the map. */
  parts?: Part[];
}

/** A regular polygon `width` metres across its flat sides, turned `turn` degrees. */
const ring = (width: number, sides = 4, turn = 0, [e, n]: Point = [0, 0], stretch = 1): Point[] =>
  Array.from({ length: sides }, (_, i) => {
    const angle = ((turn + 180 / sides + (i * 360) / sides) * Math.PI) / 180, r = width / 2 / Math.cos(Math.PI / sides);
    return [e + r * Math.cos(angle) * stretch, n + r * Math.sin(angle)];
  });
const box = (e: number, n: number, width: number, depth: number): Point[] => [
  [e - width / 2, n - depth / 2], [e + width / 2, n - depth / 2], [e + width / 2, n + depth / 2], [e - width / 2, n + depth / 2],
];
/** Stacks rings through a list of [height, width] pairs: a tower whose sides follow a curve. */
const lathe = (profile: Array<[height: number, width: number]>, sides = 4, turn = 0, center: Point = [0, 0]): Part[] =>
  profile.slice(1).map(([height, width], i) => ({
    ring: ring(profile[i][1], sides, turn, center), top: ring(width, sides, turn, center), z: [profile[i][0], height],
  }));
/** Four legs that lean in and meet. `spread` is the distance between opposite leg centres. */
const legs = (profile: Array<[height: number, spread: number, width: number]>, turn = 0): Part[] =>
  [45, 135, 225, 315].flatMap((angle) => {
    const at = (spread: number): Point => [(spread / Math.SQRT2) * Math.cos(((angle + turn) * Math.PI) / 180), (spread / Math.SQRT2) * Math.sin(((angle + turn) * Math.PI) / 180)];
    return profile.slice(1).map(([height, spread, width], i): Part => ({
      ring: ring(profile[i][2], 4, turn, at(profile[i][1])), top: ring(width, 4, turn, at(spread)), z: [profile[i][0], height],
    }));
  });

export const SHAPES: Shape[] = [
  // Washington, DC
  { name: "Washington Monument", at: [38.88948, -77.03524], clear: 25, weight: 6, hero: true, parts: lathe([[0, 16.8], [152.4, 10.5], [169, 0.6]]) },
  {
    name: "US Capitol", at: [38.88981, -77.00907], clear: 125, weight: 6, hero: true,
    parts: [
      { ring: box(0, 0, 58, 107), z: [0, 24] },
      { ring: box(0, 80, 70, 44), z: [0, 26] }, { ring: box(0, -80, 70, 44), z: [0, 26] },
      { ring: box(0, 0, 40, 46), z: [24, 31] },
      ...lathe([[31, 41], [38, 41]], 16), ...lathe([[38, 33], [52, 33]], 16), ...lathe([[52, 37], [54, 37]], 16),
      ...lathe([[54, 30], [60, 29.5], [66, 26], [71, 19], [74, 10]], 16),
      ...lathe([[74, 7.5], [80, 7]], 12), ...lathe([[80, 6], [83, 2.2], [88, 1.2]], 8),
    ],
  },
  { name: "Old Post Office", at: [38.89420, -77.02750], clear: 22, weight: 2, parts: [...lathe([[0, 14], [76, 14]]), ...lathe([[76, 14], [96, 1]])] },
  // London
  { name: "The Shard", at: [51.50450, -0.08655], clear: 45, weight: 5, hero: true, parts: [...lathe([[0, 62], [240, 22], [290, 13]], 8, 12), { ring: ring(12, 4, 12, [-1.5, 0], 0.6), top: ring(3, 4, 12, [-2, 0], 0.4), z: [290, 310] }, { ring: ring(8, 4, 12, [4, 1], 0.5), top: ring(1.5, 4, 12, [2, 1], 0.5), z: [290, 303] }] },
  { name: "The Gherkin", at: [51.51449, -0.08031], clear: 35, weight: 4, hero: true, parts: lathe([[0, 49], [30, 54], [65, 57], [95, 55], [120, 49], [140, 40], [157, 29], [169, 18], [176, 9], [180, 2]], 20) },
  // Tokyo
  {
    name: "Tokyo Tower", at: [35.65858, 139.74543], clear: 55, weight: 9, hero: true,
    parts: [
      ...legs([[0, 84, 13], [40, 59, 11], [80, 38, 10], [118, 23, 10]]),
      { ring: ring(62), z: [38, 42] }, { ring: ring(42), z: [78, 82] },
      { ring: ring(34), z: [118, 130] }, ...lathe([[130, 26], [134, 22]]), ...lathe([[134, 21], [190, 12], [222, 8.5]]),
      ...lathe([[222, 14], [231, 14]], 8), ...lathe([[231, 7.5], [252, 5]]), ...lathe([[252, 3.4], [333, 1.4]]),
    ],
  },
  {
    name: "Tokyo Skytree", at: [35.71006, 139.81070], clear: 45, weight: 5, hero: true,
    parts: [
      ...lathe([[0, 60], [60, 47], [150, 35], [250, 28], [335, 26]], 12),
      ...lathe([[335, 30], [350, 50], [362, 50], [372, 33]], 16), ...lathe([[372, 22], [440, 19]], 12),
      ...lathe([[440, 24], [448, 34], [456, 31], [466, 18]], 16), ...lathe([[466, 13], [497, 11]], 8), ...lathe([[497, 7.5], [560, 6], [634, 3]], 8),
    ],
  },
  { name: "Cocoon Tower", at: [35.69160, 139.69690], clear: 38, weight: 4, hero: true, parts: lathe([[0, 40], [30, 47], [75, 51], [115, 48], [150, 40], [178, 28], [195, 15], [204, 3]], 18) },
  // New York
  {
    name: "One World Trade Center", at: [40.71299, -74.01326], clear: 34, weight: 5, hero: true,
    parts: [
      { ring: ring(61), z: [0, 57] },
      // Eight tall triangles: the square base turns 45 degrees on the way up.
      ...Array.from({ length: 6 }, (_, i): Part => {
        const slice = (t: number): Point[] => Array.from({ length: 4 }, (_, k): Point[] => {
          const a = ring(61)[k], b = ring(61)[(k + 1) % 4], cut = t / 2;
          return [[a[0] + (b[0] - a[0]) * cut, a[1] + (b[1] - a[1]) * cut], [b[0] + (a[0] - b[0]) * cut, b[1] + (a[1] - b[1]) * cut]];
        }).flat();
        return { ring: slice(Math.max(0.01, i / 6)), top: slice((i + 1) / 6), z: [57 + i * 60, 57 + (i + 1) * 60] };
      }),
      ...lathe([[417, 36], [421, 36]], 12), ...lathe([[421, 5], [480, 3.6], [541, 1.2]], 8),
    ],
  },
  {
    name: "Chrysler Building", at: [40.75162, -73.97540], clear: 32, weight: 5, hero: true,
    parts: [
      { ring: ring(58, 4, 29), z: [0, 62] }, { ring: ring(44, 4, 29), z: [62, 110] }, { ring: ring(33, 4, 29), z: [110, 209] },
      ...lathe([[209, 32], [222, 30], [234, 26], [245, 20.5], [256, 14.5], [267, 9], [280, 4.6], [319, 0.8]], 4, 29),
    ],
  },
  {
    name: "Empire State Building", at: [40.74844, -73.98566], clear: 62, weight: 6, hero: true,
    parts: [
      { ring: ring(57, 4, 29, [0, 0], 1).map(([e, n]): Point => [e * 1.5, n]), z: [0, 25] },
      { ring: ring(54, 4, 29), z: [25, 90] }, { ring: ring(46, 4, 29), z: [90, 255] }, { ring: ring(40, 4, 29), z: [255, 300] }, { ring: ring(33, 4, 29), z: [300, 320] },
      { ring: ring(20, 4, 29), z: [320, 331] }, ...lathe([[331, 12], [360, 10.5], [373, 9], [381, 4]], 8), ...lathe([[381, 3], [443, 1]], 6),
    ],
  },
  // Paris
  {
    name: "Eiffel Tower", at: [48.85826, 2.29450], clear: 75, weight: 8, hero: true,
    parts: [
      ...legs([[0, 100, 25], [28, 77, 20], [57, 56, 16]], 45), { ring: ring(70, 4, 45), z: [56, 63] },
      ...legs([[63, 50, 15], [90, 36, 13], [115, 27, 11]], 45), { ring: ring(41, 4, 45), z: [114, 121] },
      ...lathe([[121, 33], [150, 23], [190, 15.5], [235, 10.5], [276, 8]], 4, 45), { ring: ring(17, 4, 45), z: [276, 282] },
      ...lathe([[282, 9], [294, 7], [300, 3]], 8), ...lathe([[300, 2.4], [330, 1.2]], 6),
    ],
  },
  // Beijing
  { name: "CITIC Tower", at: [39.91157, 116.46014], clear: 60, weight: 6, hero: true, parts: lathe([[0, 78], [60, 70], [170, 60], [300, 54], [385, 54], [460, 60], [528, 69]], 4) },
  {
    name: "CCTV Headquarters", at: [39.91355, 116.45795], clear: 95, weight: 5, hero: true,
    parts: [
      { ring: box(34, -28, 44, 50), top: box(22, -20, 40, 40), z: [0, 197] }, { ring: box(-36, 34, 46, 52), top: box(-24, 24, 40, 40), z: [0, 197] },
      { ring: box(0, 26, 92, 42), z: [178, 225] }, { ring: box(24, 0, 42, 88), z: [185, 225] },
    ],
  },
  // San Francisco
  { name: "Transamerica Pyramid", at: [37.79518, -122.40282], clear: 35, weight: 6, hero: true, parts: [...lathe([[0, 46], [195, 12], [260, 0.8]], 4, 9), { ring: box(0, -9, 9, 9), top: box(0, -3, 6, 5), z: [110, 205] }, { ring: box(0, 9, 9, 9), top: box(0, 3, 6, 5), z: [110, 205] }] },
  // Toronto
  {
    name: "CN Tower", at: [43.64257, -79.38706], clear: 40, weight: 9, hero: true,
    parts: [
      ...lathe([[0, 54], [60, 36], [160, 24], [335, 15]], 6), ...lathe([[335, 18], [342, 40], [350, 45], [358, 42], [366, 24]], 18),
      ...lathe([[366, 11], [444, 9]], 8), ...lathe([[444, 10], [448, 16], [454, 15], [458, 8]], 12), ...lathe([[458, 5], [553, 1.2]], 6),
    ],
  },
  // Already detailed on the map; listed so the camera looks for them.
  { name: "Big Ben", at: [51.50070, -0.12457], clear: 14, weight: 6, hero: true },
  { name: "Palace of Westminster", at: [51.49900, -0.12480], clear: 110, weight: 2 },
  { name: "London Eye", at: [51.50334, -0.11963], clear: 85, weight: 6, hero: true },
  { name: "St Paul's Cathedral", at: [51.51385, -0.09835], clear: 80, weight: 3 },
  { name: "Space Needle", at: [47.62051, -122.34930], clear: 35, weight: 8, hero: true },
  { name: "Oriental Pearl Tower", at: [31.24170, 121.49520], clear: 60, weight: 6, hero: true },
  { name: "Burj Khalifa", at: [25.19714, 55.27411], clear: 75, weight: 6, hero: true },
  { name: "Willis Tower", at: [41.87888, -87.63592], clear: 45, weight: 4, hero: true },
  { name: "US Bank Tower", at: [34.05106, -118.25440], clear: 35, weight: 4, hero: true },
  { name: "Los Angeles City Hall", at: [34.05371, -118.24270], clear: 40, weight: 4, hero: true },
];

/** Cities with a prepared view: searches anywhere near the centre get it, like Penn does. */
export interface City {
  name: string;
  center: [latitude: number, longitude: number];
  /** Metres from the centre that count as this city. */
  radius: number;
  /** What the camera looks at. */
  focus: [latitude: number, longitude: number];
}
const city = (name: string, center: City["center"], radius: number, focus: City["focus"]): City => ({ name, center, radius, focus });

/** After changing this list or a shape, run `npm run bake-skylines`. */
export const CITIES: City[] = [
  city("Washington", [38.8951, -77.0364], 8000, [38.88960, -77.02200]),
  city("London", [51.5085, -0.1257], 9000, [51.50600, -0.10500]),
  city("Tokyo", [35.6895, 139.6917], 12000, [35.65858, 139.74543]),
  city("New York", [40.7306, -73.9866], 9000, [40.74950, -73.98200]),
  city("Paris", [48.8534, 2.3488], 7000, [48.85826, 2.29450]),
  city("Los Angeles", [34.0522, -118.2437], 6000, [34.05150, -118.25000]),
  city("Beijing", [39.9075, 116.3972], 9000, [39.91250, 116.45900]),
  city("San Francisco", [37.7749, -122.4194], 6000, [37.79300, -122.40050]),
  city("Shanghai", [31.2222, 121.4581], 8000, [31.23760, 121.50250]),
  city("Chicago", [41.8500, -87.6500], 7000, [41.87950, -87.63300]),
  city("Seattle", [47.6062, -122.3321], 5000, [47.61500, -122.34400]),
  city("Toronto", [43.7064, -79.3986], 9000, [43.64257, -79.38706]),
  city("Dubai", [25.0772, 55.3093], 16000, [25.19714, 55.27411]),
  city("Hong Kong", [22.2783, 114.1747], 6000, [22.28300, 114.15900]),
];
