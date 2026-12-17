/** One thing in the skyline, far to near. `t` is nearness: 0 far, 1 near. */
export type SkylineLayer =
  | { t: number; d: string }
  | { t: number; id: string; hero?: boolean; rim: string; faces: Array<[path: string, light: number]> };

/** Drawn in a 1440 x 400 box. */
export interface SkylineScene {
  layers: SkylineLayer[];
  ridge?: string;
}
